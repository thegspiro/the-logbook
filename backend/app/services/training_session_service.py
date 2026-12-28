"""
Training Session Service

Business logic for training session management, approval workflows, and notifications.
"""

import copy
import secrets
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple
from uuid import UUID

from loguru import logger
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.constants import ROLE_TRAINING_OFFICER
from app.core.event_audience import INCLUDE_RESTRICTED, conflict_titles
from app.core.utils import generate_uuid
from app.models.event import (
    CheckInWindowType,
    Event,
    EventRSVP,
    EventType,
    default_reminder_target,
)
from app.models.location import Location
from app.models.pending_file_deletion import PendingDeletionReason
from app.models.training import (
    ApprovalStatus,
    EnrollmentStatus,
    ProgramEnrollment,
    ProgramPhase,
    RequirementProgress,
    RequirementType,
    TrainingApproval,
    TrainingCategory,
    TrainingCourse,
    TrainingProgram,
    TrainingRecord,
    TrainingRequirement,
    TrainingSession,
    TrainingSessionRequirement,
    TrainingStatus,
    TrainingType,
)
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, Role, User
from app.schemas.organization import mandatory_for_tiers
from app.schemas.training_session import (
    AttendeeApprovalData,
    RecurringTrainingSessionCreate,
    TrainingSessionAttach,
    TrainingSessionCreate,
    TrainingSessionDetailsUpdate,
    TrainingSessionLinkageUpdate,
)
from app.services.admin_hours_service import AdminHoursService
from app.services.attendance_waiver_service import add_months
from app.services.cert_alert_service import restart_expiry_alerts
from app.services.event_audience_service import EventAudienceService
from app.services.event_service import (
    EventService,
    attendance_is_finalized,
    attendance_locked_error,
)
from app.services.file_storage_service import StorageArea
from app.services.imported_signup_service import ImportedSignupService
from app.services.location_service import LocationService
from app.services.member_files import attachment_paths_by_area
from app.services.pending_file_deletions import (
    enqueue as enqueue_pending_file_deletions,
)
from app.services.training_compliance import (
    MandatoryTiers,
    TierExemptions,
    mandatory_tiers_for_requirements,
)
from app.services.training_credit_duplicates import (
    flag_duplicate_credit,
    submission_record_ids,
)
from app.utils.json_ids import json_array_contains
from app.utils.model_updates import apply_updates
from app.utils.org_scoping import assert_current_members, is_in_org
from app.utils.org_timezone import local_and_utc_dates, resolve_scheduling_timezone

# What a copied session takes from its source: the course, filing and credit
# settings. Not its id, event, finalized state or timestamps — the copy is a
# new session for a new occurrence that has not been held.
SESSION_CLONE_FIELDS = (
    "course_id",
    "category_id",
    "program_id",
    "phase_id",
    "requirement_id",
    "course_name",
    "course_code",
    "training_type",
    "credit_hours",
    "instructor",
    "instructor_id",
    "co_instructors",
    "apparatus_id",
    "issues_certification",
    "certification_number_prefix",
    "issuing_agency",
    "expiration_months",
    "counts_toward_certification",
    "auto_create_records",
    "require_completion_confirmation",
    "approval_deadline_days",
)

# A second set of training details for one event. training_sessions.event_id
# is unique; the endpoint answers this with a 409, not a 400.
TRAINING_DETAILS_EXIST = "This event already has training details"

# A session's requirement_id feeds a program requirement's progress; a
# session-attendance requirement is graded from training_session_requirements
# instead, so linking one here does nothing. Refused as a new or changed value
# only: a session stored with one before this rule keeps saving when an
# every-field form re-sends it.
ATTENDANCE_REQUIREMENT_NOT_LINKABLE = (
    "That requirement is graded by session attendance. "
    'Choose it under "Counts toward attendance" instead.'
)

# How far out an approval link stays usable, from when it is issued.
APPROVAL_TOKEN_TTL = timedelta(days=30)

# What an approving officer may change on a roster entry. Everything else —
# who the member is, the times finalize credited — stays as finalize wrote it.
_APPROVER_EDITABLE_FIELDS = frozenset(
    {
        "override_check_in_at",
        "override_check_out_at",
        "override_duration_minutes",
        "approved",
        "notes",
    }
)


def _display_name(user: User) -> str:
    return user.display_name or (user.username or "Member")


def course_blank_credit(course: Optional[TrainingCourse]) -> Optional[float]:
    """The hours a library course credits a session whose own were left blank.

    Its credit hours, else how long it takes; None for no course or a course
    with neither, where the caller falls back to the scheduled length. The
    same order as the form's courseCreditHours. Create (both paths) and an
    edit that clears the figure all read it, so the three cannot drift.
    """
    if course is None:
        return None
    if course.credit_hours is not None:
        return course.credit_hours
    return course.duration_hours


def _course_fills_blanks(
    session_data: TrainingSessionCreate, course: Optional[TrainingCourse]
) -> Tuple[float, str]:
    """The hours and type a POST /training/sessions create credits.

    As ``build_session_for_event`` reads them for POST /events: what was sent
    wins, a library course fills a blank, and with neither the session
    credits the scheduled length as Continuing Education (the schema's
    default type).
    """
    credit_hours = session_data.credit_hours
    if credit_hours is None:
        credit_hours = course_blank_credit(course)
    if credit_hours is None:
        credit_hours = scheduled_hours(
            session_data.start_datetime, session_data.end_datetime
        )
    training_type = session_data.training_type
    sent_type = "training_type" in session_data.model_fields_set
    if not sent_type and course is not None and course.training_type is not None:
        training_type = getattr(course.training_type, "value", course.training_type)
    return float(credit_hours), str(training_type)


def _as_utc(value: Optional[datetime]) -> Optional[datetime]:
    """Naive values from the database are UTC; a sent value is aware."""
    if value is None or value.tzinfo is not None:
        return value
    return value.replace(tzinfo=timezone.utc)


def scheduled_hours(start: Optional[datetime], end: Optional[datetime]) -> float:
    """An event's scheduled length in hours: the credit a session with no hours
    of its own, and no course giving it some, files under."""
    if start is None or end is None:
        return 0.0
    return round(max(0.0, (end - start).total_seconds()) / 3600, 2)


@dataclass
class EventTrainingCredit:
    """What finalizing a Training event's attendance credited.

    Built inside finalize's transaction and returned to it: the counts go back
    to the officer who pressed Finalize, and the rest drives the steps that
    must wait for the commit — pipeline credit and its reversal commit
    internally, and an officer email should not go out for an approval that
    might still roll back.
    """

    records_completed: int = 0
    approval_pending: bool = False
    attendees_pending: int = 0
    uncredited_names: List[str] = field(default_factory=list)
    session_id: Optional[str] = None
    program_id: Optional[str] = None
    approval_id: Optional[str] = None
    removed_user_ids: Set[str] = field(default_factory=set)
    pipeline_updates: List[Tuple[str, str, str, float, str]] = field(
        default_factory=list
    )
    sweep_session_id: Optional[str] = None
    notify: Optional[Dict[str, Any]] = None


# How an event edit's training details reach the session's columns.
_DETAIL_ID_FIELDS = (
    "category_id",
    "program_id",
    "phase_id",
    "requirement_id",
    "instructor_id",
)
_DETAIL_TEXT_FIELDS = ("instructor", "certification_number_prefix", "issuing_agency")
_DETAIL_VALUE_FIELDS = (
    "issues_certification",
    "expiration_months",
    "counts_toward_certification",
    "auto_create_records",
    "require_completion_confirmation",
    "approval_deadline_days",
)
# A null means nothing for these, so it is refused rather than stored.
_DETAIL_NOT_CLEARABLE = (
    "training_type",
    "issues_certification",
    "counts_toward_certification",
    "auto_create_records",
    "require_completion_confirmation",
    "approval_deadline_days",
)


@dataclass
class SessionDetailsPlan:
    """What an event edit does to one event's training session.

    Worked out for every event first, so a series edit refuses before it
    writes anything; then applied with ``apply_session_details``.
    """

    event: Event
    session: Optional[TrainingSession]
    # Columns of the existing session that change, and to what.
    changes: Dict[str, Any] = field(default_factory=dict)
    # The replacement attendance links, when they change.
    link_ids: Optional[List[str]] = None
    # A session to create, for a Training event that has none.
    attach: Optional[TrainingSessionAttach] = None
    course: Optional[TrainingCourse] = None

    @property
    def locked_fields(self) -> Set[str]:
        """What a finalized event refuses: everything but the links."""
        if not attendance_is_finalized(self.event):
            return set()
        if self.attach is not None:
            return {"training details"}
        return set(self.changes)


class TrainingSessionService:
    """Service for training session management"""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _validate_linkage_ids(
        self,
        session_data: (
            "TrainingSessionCreate | TrainingSessionLinkageUpdate"
            " | TrainingSessionAttach | TrainingSessionDetailsUpdate"
        ),
        organization_id: UUID | str,
        stored_requirement_id: UUID | str | None = None,
    ) -> Optional[str]:
        """Verify client-supplied linkage FKs belong to the caller's org (XC-1).

        Returns an error message, or None when everything checks out. Errors are
        deliberately generic so they cannot be used as a cross-tenant existence
        oracle. ProgramPhase has no organization_id of its own, so it is scoped
        through its (already-validated) program instead.

        ``stored_requirement_id`` is the requirement the session already
        carries, if any: re-sending it unchanged is accepted even when its type
        would be refused as a new link.
        """
        if session_data.category_id and not await is_in_org(
            self.db, TrainingCategory, session_data.category_id, organization_id
        ):
            return "Invalid training category"

        if session_data.program_id and not await is_in_org(
            self.db, TrainingProgram, session_data.program_id, organization_id
        ):
            return "Invalid training program"

        if session_data.requirement_id:
            requirement_error = await self._requirement_link_error(
                session_data.requirement_id, organization_id, stored_requirement_id
            )
            if requirement_error:
                return requirement_error

        if session_data.phase_id:
            # ProgramPhase carries no organization_id, so scope it through its
            # program. Deliberately NOT required to match session_data.program_id:
            # cohort-generated sessions can carry a class-level phase from a
            # different (or no) cohort program, and rejecting that would break
            # event generation for existing course setups.
            phase_result = await self.db.execute(
                select(ProgramPhase.id)
                .join(TrainingProgram, ProgramPhase.program_id == TrainingProgram.id)
                .where(
                    ProgramPhase.id == str(session_data.phase_id),
                    TrainingProgram.organization_id == str(organization_id),
                )
            )
            if phase_result.scalar_one_or_none() is None:
                return "Invalid program phase"

        # getattr: only the create schemas carry attendance requirements; an
        # existing session's are set through set_attendance_requirements.
        attendance_ids = getattr(session_data, "attendance_requirement_ids", None)
        if attendance_ids and not await self._attendance_requirements_valid(
            attendance_ids, organization_id
        ):
            return "Invalid attendance requirement"

        # getattr: the linkage-update schema carries no instructor_id
        instructor_id = getattr(session_data, "instructor_id", None)
        if instructor_id and not await is_in_org(
            self.db, User, instructor_id, organization_id
        ):
            return "Invalid instructor"

        # getattr: only the create schemas carry a location_id. It is stored on
        # the generated event, whose location name is read back with it.
        location_id = getattr(session_data, "location_id", None)
        if location_id and not await is_in_org(
            self.db, Location, location_id, organization_id
        ):
            return "Invalid location"

        return None

    async def _requirement_link_error(
        self,
        requirement_id: UUID | str,
        organization_id: UUID | str,
        stored_requirement_id: UUID | str | None,
    ) -> Optional[str]:
        result = await self.db.execute(
            select(TrainingRequirement.requirement_type).where(
                TrainingRequirement.id == str(requirement_id),
                TrainingRequirement.organization_id == str(organization_id),
            )
        )
        requirement_type = result.scalar_one_or_none()
        if requirement_type is None:
            return "Invalid training requirement"
        unchanged = stored_requirement_id is not None and str(requirement_id) == str(
            stored_requirement_id
        )
        if requirement_type == RequirementType.SESSION_ATTENDANCE and not unchanged:
            return ATTENDANCE_REQUIREMENT_NOT_LINKABLE
        return None

    async def _attendance_requirements_valid(
        self, requirement_ids: Sequence[UUID | str], organization_id: UUID | str
    ) -> bool:
        """Whether every id names a SESSION_ATTENDANCE requirement in the org.

        A session linked to another kind of requirement would never be read
        by anything, so it is refused rather than stored inert (pitfall 19).
        """
        wanted = {str(r) for r in requirement_ids}
        if not wanted:
            return True
        result = await self.db.execute(
            select(TrainingRequirement.id).where(
                TrainingRequirement.id.in_(wanted),
                TrainingRequirement.organization_id == str(organization_id),
                TrainingRequirement.requirement_type
                == RequirementType.SESSION_ATTENDANCE,
            )
        )
        return {str(r) for r in result.scalars().all()} == wanted

    def _link_attendance_requirements(
        self,
        session: TrainingSession,
        requirement_ids: Sequence[UUID | str],
    ) -> None:
        for requirement_id in dict.fromkeys(str(r) for r in requirement_ids):
            self.db.add(
                TrainingSessionRequirement(
                    organization_id=str(session.organization_id),
                    session_id=str(session.id),
                    requirement_id=requirement_id,
                )
            )

    async def attendance_requirement_ids(
        self, session_ids: Sequence[str]
    ) -> Dict[str, List[str]]:
        """The attendance requirements each session counts toward, by session id."""
        by_session: Dict[str, List[str]] = {str(sid): [] for sid in session_ids}
        if not by_session:
            return by_session
        result = await self.db.execute(
            select(
                TrainingSessionRequirement.session_id,
                TrainingSessionRequirement.requirement_id,
            )
            .where(TrainingSessionRequirement.session_id.in_(list(by_session)))
            .order_by(TrainingSessionRequirement.created_at)
        )
        for session_id, requirement_id in result.all():
            by_session[str(session_id)].append(str(requirement_id))
        return by_session

    async def events_counting_toward_attendance(
        self, event_ids: Sequence[UUID | str], organization_id: UUID | str
    ) -> Set[str]:
        """Which of ``event_ids`` have a session linked to an active attendance requirement.

        For the "Counts toward attendance" flag on event lists and pages: one
        query for a whole page of events rather than one per card.

        A link to a deactivated requirement does not count. Compliance grading
        and the waiver eligibility check read active requirements only, so such
        a session is charged to no one, and flagging it told members it counts
        while the same page refused to excuse them from it (pitfall #29).
        """
        ids = {str(e) for e in event_ids}
        if not ids:
            return set()
        result = await self.db.execute(
            select(TrainingSession.event_id)
            .join(
                TrainingSessionRequirement,
                TrainingSessionRequirement.session_id == TrainingSession.id,
            )
            .join(
                TrainingRequirement,
                TrainingRequirement.id == TrainingSessionRequirement.requirement_id,
            )
            .where(
                TrainingSession.event_id.in_(ids),
                TrainingSession.organization_id == str(organization_id),
                TrainingRequirement.organization_id == str(organization_id),
                TrainingRequirement.active.is_(True),
            )
            .distinct()
        )
        return {str(e) for e in result.scalars().all()}

    async def set_attendance_requirements(
        self,
        training_session_id: UUID | str,
        requirement_ids: Sequence[UUID | str],
        organization_id: UUID | str,
    ) -> Tuple[Optional[TrainingSession], Optional[str]]:
        """Replace the attendance requirements a session counts toward.

        Allowed whether or not attendance is finalized: the link changes
        what the session is graded as, not any record it wrote, so linking
        past drills to a requirement created after them takes effect at once.
        """
        result = await self.db.execute(
            select(TrainingSession).where(
                TrainingSession.id == str(training_session_id),
                TrainingSession.organization_id == str(organization_id),
            )
        )
        session = result.scalar_one_or_none()
        if session is None:
            return None, "Training session not found"
        if not await self._attendance_requirements_valid(
            requirement_ids, organization_id
        ):
            return None, "Invalid attendance requirement"
        await self.db.execute(
            delete(TrainingSessionRequirement).where(
                TrainingSessionRequirement.session_id == str(session.id)
            )
        )
        self._link_attendance_requirements(session, requirement_ids)
        await self.db.commit()
        await self.db.refresh(session)
        return session, None

    async def get_session_by_event(
        self,
        event_id: UUID | str,
        organization_id: UUID | str,
        *,
        include_restricted: bool = False,
    ) -> Optional[TrainingSession]:
        """Fetch the training session attached to an event, org-scoped.

        Joined to its event so the restricted-event rule reaches the session:
        a member outside a restricted meeting's audience gets no session,
        whose course name is usually the meeting's title.

        ``include_restricted`` is for bookkeeping on an event the caller was
        already allowed to change: an edit that restricts the event away from
        its editor must still carry the new title to the session.
        """
        query = (
            select(TrainingSession)
            .join(Event, Event.id == TrainingSession.event_id)
            .where(TrainingSession.event_id == str(event_id))
            .where(TrainingSession.organization_id == str(organization_id))
        )
        if include_restricted:
            query = query.execution_options(**{INCLUDE_RESTRICTED: True})
        result = await self.db.execute(query)
        training_session: Optional[TrainingSession] = result.scalar_one_or_none()
        return training_session

    async def update_session_linkage(
        self,
        training_session_id: UUID,
        updates: TrainingSessionLinkageUpdate,
        organization_id: UUID | str,
    ) -> Tuple[Optional[TrainingSession], Optional[str]]:
        """Update a session's course, type and category/program/phase/requirement links.

        Fields omitted from the payload are untouched; explicit nulls clear
        the link. A change applies the next time the event's attendance is
        finalized, which rewrites the members' records under the new links —
        so it is refused while attendance is finalized, where it would sit
        unapplied and disagree with the records until a reopen.

        Returns: (training_session, error_message)
        """
        result = await self.db.execute(
            select(TrainingSession)
            .where(TrainingSession.id == str(training_session_id))
            .where(TrainingSession.organization_id == str(organization_id))
        )
        training_session = result.scalar_one_or_none()
        if not training_session:
            return None, "Training session not found"

        payload = updates.model_dump(exclude_unset=True)
        if not payload:
            return training_session, None

        # Locked, and in the same order finalize takes (event, then session),
        # so a change cannot land between a finalize reading the links and
        # writing the records they steer.
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == training_session.event_id)
            .where(Event.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = event_result.scalar_one_or_none()
        if event is None:
            return None, "Training session not found"
        if attendance_is_finalized(event):
            return None, attendance_locked_error("changing its training details")

        linkage_error = await self._validate_linkage_ids(
            updates, organization_id, training_session.requirement_id
        )
        if linkage_error:
            return None, linkage_error

        if "training_type" in payload:
            if payload["training_type"] is None:
                return None, "Training type is required"
            training_session.training_type = TrainingType(payload.pop("training_type"))

        if "course_id" in payload:
            course_id = payload.pop("course_id")
            if course_id is None:
                training_session.course_id = None
                training_session.course_name = event.title
                training_session.course_code = None
            else:
                course = await self._course_in_org(course_id, organization_id)
                if course is None:
                    return None, "Training course not found"
                training_session.course_id = str(course.id)
                training_session.course_name = course.name
                training_session.course_code = course.code

        # The columns are String(36); UUIDs bound raw match/store nothing
        # sensible (same mismatch as the course lookup above).
        payload = {
            key: str(value) if value is not None else None
            for key, value in payload.items()
        }

        try:
            apply_updates(training_session, payload)
        except ValueError as e:
            return None, str(e)

        await self.db.commit()
        await self.db.refresh(training_session)
        return training_session, None

    async def _course_in_org(
        self, course_id: UUID, organization_id: UUID | str
    ) -> Optional[TrainingCourse]:
        # str(): the column is String(36) and the id arrives as a UUID.
        result = await self.db.execute(
            select(TrainingCourse)
            .where(TrainingCourse.id == str(course_id))
            .where(TrainingCourse.organization_id == str(organization_id))
        )
        training_course: Optional[TrainingCourse] = result.scalar_one_or_none()
        return training_course

    async def resolve_attach_details(
        self, details: TrainingSessionAttach, organization_id: UUID | str
    ) -> Tuple[Optional[TrainingCourse], Optional[str]]:
        """Validate picked training details against the caller's org (XC-1).

        Returns the chosen course (or None when none was picked) and an error.
        """
        linkage_error = await self._validate_linkage_ids(details, organization_id)
        if linkage_error:
            return None, linkage_error
        # A new session's lead instructor is picked from current members only.
        # Checked here, not in create_training_session, because cohort
        # generation creates sessions from class templates that may name an
        # instructor who has since left.
        try:
            await assert_current_members(
                self.db,
                [details.instructor_id],
                organization_id,
                label="the lead instructor",
            )
        except ValueError as e:
            return None, str(e)
        if details.course_id is None:
            return None, None
        course = await self._course_in_org(details.course_id, organization_id)
        if course is None:
            return None, "Training course not found"
        return course, None

    @staticmethod
    def build_session_for_event(
        event: Event,
        details: TrainingSessionAttach,
        course: Optional[TrainingCourse],
        organization_id: UUID | str,
        created_by: UUID | str | None,
    ) -> TrainingSession:
        """The session that files a Training event's credit.

        What the officer entered wins. A library course fills what they left
        blank (its name, code, type, hours, instructor and expiry), and with
        no course the session is filed under a one-off name, or else the
        event's title, crediting the scheduled length as Continuing Education
        — exactly what a Training event with no session credits.
        """
        if details.training_type:
            training_type = TrainingType(details.training_type)
        elif course is not None and course.training_type is not None:
            training_type = TrainingType(
                getattr(course.training_type, "value", course.training_type)
            )
        else:
            training_type = TrainingType.CONTINUING_EDUCATION

        # credit_hours is NOT NULL on the session.
        # The same order as the form's applyLibraryCourse: the course's credit
        # hours, else how long it takes, else the scheduled length.
        credit_hours = details.credit_hours
        if credit_hours is None:
            credit_hours = course_blank_credit(course)
        if credit_hours is None:
            credit_hours = scheduled_hours(event.start_datetime, event.end_datetime)

        if course is not None:
            course_name, course_code = course.name, course.code
        else:
            course_name = (details.course_name or "").strip() or event.title
            course_code = (details.course_code or "").strip() or None

        instructor = (details.instructor or "").strip() or (
            course.instructor if course is not None else None
        )
        expiration_months = details.expiration_months
        if expiration_months is None and course is not None:
            expiration_months = course.expiration_months

        return TrainingSession(
            organization_id=str(organization_id),
            event_id=str(event.id),
            course_id=str(course.id) if course is not None else None,
            category_id=str(details.category_id) if details.category_id else None,
            program_id=str(details.program_id) if details.program_id else None,
            phase_id=str(details.phase_id) if details.phase_id else None,
            requirement_id=(
                str(details.requirement_id) if details.requirement_id else None
            ),
            course_name=course_name,
            course_code=course_code,
            training_type=training_type,
            credit_hours=float(credit_hours),
            instructor=instructor,
            instructor_id=(
                str(details.instructor_id) if details.instructor_id else None
            ),
            issues_certification=details.issues_certification,
            certification_number_prefix=(
                (details.certification_number_prefix or "").strip() or None
            ),
            issuing_agency=(details.issuing_agency or "").strip() or None,
            expiration_months=expiration_months,
            counts_toward_certification=details.counts_toward_certification,
            auto_create_records=details.auto_create_records,
            require_completion_confirmation=details.require_completion_confirmation,
            approval_deadline_days=details.approval_deadline_days,
            created_by=str(created_by) if created_by else None,
        )

    async def add_sessions_for_events(
        self,
        events: Sequence[Event],
        details: TrainingSessionAttach,
        course: Optional[TrainingCourse],
        organization_id: UUID | str,
        created_by: UUID | str | None,
    ) -> List[TrainingSession]:
        """Give each event its session and attendance links. Does not commit.

        The events must already be added to the session. Flushes, so the
        events have ids for their sessions and the sessions for their links;
        the caller's commit writes all three together.
        """
        await self.db.flush()
        sessions = [
            self.build_session_for_event(
                event, details, course, organization_id, created_by
            )
            for event in events
        ]
        for training_session in sessions:
            self.db.add(training_session)
        await self.db.flush()
        for training_session in sessions:
            self._link_attendance_requirements(
                training_session, details.attendance_requirement_ids or []
            )
        return sessions

    async def plan_session_details(
        self,
        events: Sequence[Event],
        details: TrainingSessionDetailsUpdate,
        organization_id: UUID | str,
        previous_titles: Optional[Dict[str, str]] = None,
    ) -> List[SessionDetailsPlan]:
        """Work out what ``details`` does to each Training event's session.

        Raises ``ValueError`` for a field that fails validation. Does not
        refuse a finalized event: the caller reads each plan's
        ``locked_fields``, so a series edit can name every occurrence it
        would change. Run after the event's own fields are applied, so a
        session filed under the event's title is judged against the title
        the save leaves it with; ``previous_titles`` (event id to its title
        before the save) lets a form that restates the name it read, the old
        title, be read as following the title rather than as a change.
        """
        payload = details.model_dump(exclude_unset=True)
        links_sent = "attendance_requirement_ids" in payload
        raw_links = payload.pop("attendance_requirement_ids", None) or []
        link_ids = [str(r) for r in dict.fromkeys(raw_links)] if links_sent else None
        if not events or (not payload and not links_sent):
            return []
        for name in _DETAIL_NOT_CLEARABLE:
            if name in payload and payload[name] is None:
                raise ValueError(f"{name.replace('_', ' ').capitalize()} is required")

        # Org scope for every id, once for the whole batch. The requirement's
        # type is judged per session below, against what each one stores.
        error = await self._validate_linkage_ids(
            details, organization_id, stored_requirement_id=details.requirement_id
        )
        if error:
            raise ValueError(error)
        requirement_is_attendance = details.requirement_id is not None and (
            await self._requirement_link_error(
                details.requirement_id, organization_id, stored_requirement_id=None
            )
            == ATTENDANCE_REQUIREMENT_NOT_LINKABLE
        )
        course = None
        if details.course_id is not None:
            course = await self._course_in_org(details.course_id, organization_id)
            if course is None:
                raise ValueError("Training course not found")

        result = await self.db.execute(
            select(TrainingSession).where(
                TrainingSession.event_id.in_([str(e.id) for e in events]),
                TrainingSession.organization_id == str(organization_id),
            )
        )
        sessions = {str(s.event_id): s for s in result.scalars().all()}
        # A lead instructor is picked from current members only. One who has
        # since left may stay where already named, so an edit that leaves the
        # instructor alone still saves. Judged per session: a series edit
        # writes the instructor onto every occurrence, so one later session
        # naming a former member must not let the edit put them on the rest,
        # nor on an occurrence that has no session yet.
        instructor_id = payload.get("instructor_id")
        if instructor_id:
            named_everywhere = all(
                (session := sessions.get(str(event.id))) is not None
                and str(session.instructor_id) == str(instructor_id)
                for event in events
            )
            await assert_current_members(
                self.db,
                [instructor_id],
                organization_id,
                keep=[instructor_id] if named_everywhere else None,
                label="the lead instructor",
            )
        stored_links = await self.attendance_requirement_ids(
            [str(s.id) for s in sessions.values()]
        )
        stored_course_ids = {s.course_id for s in sessions.values() if s.course_id}
        stored_courses: Dict[str, TrainingCourse] = {}
        if stored_course_ids:
            course_result = await self.db.execute(
                select(TrainingCourse).where(
                    TrainingCourse.id.in_(stored_course_ids),
                    TrainingCourse.organization_id == str(organization_id),
                )
            )
            stored_courses = {str(c.id): c for c in course_result.scalars().all()}

        plans = []
        for event in events:
            session = sessions.get(str(event.id))
            stored_requirement = session.requirement_id if session else None
            if (
                requirement_is_attendance
                and str(details.requirement_id) != stored_requirement
            ):
                raise ValueError(ATTENDANCE_REQUIREMENT_NOT_LINKABLE)
            if session is None:
                plan = self._plan_new_session(event, payload, link_ids, course)
            else:
                plan = self._plan_session_changes(
                    event,
                    session,
                    payload,
                    course,
                    stored_courses.get(session.course_id or ""),
                    (previous_titles or {}).get(str(event.id)),
                )
                if link_ids is not None and set(link_ids) != set(
                    stored_links[str(session.id)]
                ):
                    plan.link_ids = link_ids
            if plan is not None:
                plans.append(plan)
        return plans

    def _plan_session_changes(
        self,
        event: Event,
        session: TrainingSession,
        payload: Dict[str, Any],
        course: Optional[TrainingCourse],
        stored_course: Optional[TrainingCourse],
        previous_title: Optional[str],
    ) -> SessionDetailsPlan:
        target: Dict[str, Any] = {}
        # Re-sending the stored course is no change, even if the library
        # course was renamed since: refiling would rewrite a finalized
        # session's name.
        if "course_id" in payload:
            sent = str(payload["course_id"]) if payload["course_id"] else None
            if sent != session.course_id:
                if course is not None:
                    target.update(
                        course_id=str(course.id),
                        course_name=course.name,
                        course_code=course.code,
                    )
                else:
                    target["course_id"] = None
        course_after = target.get("course_id", session.course_id)
        if course_after is None:
            refiled = "course_id" in target
            if refiled or "course_name" in payload:
                name = (payload.get("course_name") or "").strip() or event.title
                # The name the form read, restated on a save that also renamed
                # the event: the session already followed the new title, and
                # the old one is what it was filed under, not a new name.
                if (
                    previous_title is not None
                    and name == previous_title
                    and session.course_name == event.title
                ):
                    name = event.title
                target["course_name"] = name
            if refiled or "course_code" in payload:
                target["course_code"] = (payload.get("course_code") or "").strip() or (
                    None
                )
        elif payload.get("course_name") or payload.get("course_code"):
            raise ValueError(
                "Pick a course from the library or name a one-off course, not both"
            )

        # A blank hours, instructor or expiry means what it means on create:
        # the session's library course fills it (build_session_for_event).
        if "course_id" in target:
            course_for_blanks = course if target["course_id"] else None
        else:
            course_for_blanks = stored_course

        for name in _DETAIL_ID_FIELDS:
            if name in payload:
                target[name] = str(payload[name]) if payload[name] else None
        for name in _DETAIL_TEXT_FIELDS:
            if name in payload:
                target[name] = (payload[name] or "").strip() or None
        if "instructor" in target and target["instructor"] is None:
            target["instructor"] = (
                course_for_blanks.instructor if course_for_blanks else None
            )
        for name in _DETAIL_VALUE_FIELDS:
            if name in payload:
                target[name] = payload[name]
        if (
            "expiration_months" in target
            and target["expiration_months"] is None
            and course_for_blanks is not None
        ):
            target["expiration_months"] = course_for_blanks.expiration_months
        if "training_type" in payload:
            target["training_type"] = TrainingType(payload["training_type"])
        if "credit_hours" in payload:
            hours = payload["credit_hours"]
            if hours is None:
                hours = course_blank_credit(course_for_blanks)
            target["credit_hours"] = (
                float(hours)
                if hours is not None
                else scheduled_hours(event.start_datetime, event.end_datetime)
            )

        changes = {
            name: value
            for name, value in target.items()
            if getattr(session, name) != value
        }
        return SessionDetailsPlan(
            event=event, session=session, changes=changes, course=course
        )

    def _plan_new_session(
        self,
        event: Event,
        payload: Dict[str, Any],
        link_ids: Optional[List[str]],
        course: Optional[TrainingCourse],
    ) -> Optional[SessionDetailsPlan]:
        """A session for a Training event that has none, or None when the
        details credit exactly what the event already credits without one.

        The edit form sends every field, so an event made without details
        sends its defaults back on every save; that must not attach a
        session, least of all on a finalized event, where it is refused.
        """
        attach = TrainingSessionAttach(
            **{k: v for k, v in payload.items() if v is not None},
            attendance_requirement_ids=link_ids or None,
        )
        built = self.build_session_for_event(
            event, attach, course, event.organization_id, None
        )
        baseline = self.build_session_for_event(
            event, TrainingSessionAttach(), None, event.organization_id, None
        )
        if not link_ids and all(
            getattr(built, name) == getattr(baseline, name)
            for name in SESSION_CLONE_FIELDS
        ):
            return None
        return SessionDetailsPlan(
            event=event, session=None, attach=attach, course=course
        )

    async def follow_event_length(
        self,
        event: Event,
        old_start: Optional[datetime],
        old_end: Optional[datetime],
        organization_id: UUID | str,
    ) -> None:
        """Keep a session's credit hours on the event's length when it moves.

        A session with no course and hours equal to the event's old scheduled
        length is following the length (the form's own test, ``fromSession``,
        rounding the same way), so its hours become the new length. Hours an
        officer typed, or a course's, stay as they are. The training form
        recomputes them only when it sends ``credit_hours: null``, so every
        door that moves an event without the form — a training manager's
        edit, a series time change without details, a postponement — calls
        this; left alone, the stale figure was credited at finalize and then
        read by the form as typed, so it never followed again. A finalized
        session is skipped: its event's times cannot change.
        """
        old_length = scheduled_hours(_as_utc(old_start), _as_utc(old_end))
        new_length = scheduled_hours(
            _as_utc(event.start_datetime), _as_utc(event.end_datetime)
        )
        if old_length == new_length:
            return
        result = await self.db.execute(
            select(TrainingSession).where(
                TrainingSession.event_id == str(event.id),
                TrainingSession.organization_id == str(organization_id),
            )
        )
        session = result.scalar_one_or_none()
        if (
            session is None
            or session.is_finalized
            or session.course_id
            or session.credit_hours is None
            or round(float(session.credit_hours), 2) != old_length
        ):
            return
        session.credit_hours = new_length
        session.updated_at = datetime.now(timezone.utc)

    async def apply_session_details(
        self,
        plans: Sequence[SessionDetailsPlan],
        organization_id: UUID | str,
        created_by: UUID | str | None,
    ) -> None:
        """Write what ``plan_session_details`` worked out. Does not commit."""
        for plan in plans:
            if plan.session is not None:
                if plan.changes:
                    apply_updates(plan.session, plan.changes)
                if plan.link_ids is not None:
                    await self.db.execute(
                        delete(TrainingSessionRequirement).where(
                            TrainingSessionRequirement.session_id
                            == str(plan.session.id)
                        )
                    )
                    self._link_attendance_requirements(plan.session, plan.link_ids)
            elif plan.attach is not None:
                await self.add_sessions_for_events(
                    [plan.event], plan.attach, plan.course, organization_id, created_by
                )

    async def mandatory_tiers(
        self, requirement_ids: Sequence[UUID | str], organization_id: UUID | str
    ) -> Tuple[Optional[MandatoryTiers], Optional[str]]:
        """Who the given session-attendance requirements grade, as the tiers
        an event counting toward them is mandatory for.

        Every id must name a session-attendance requirement in the caller's
        organization; the tiers are the ones the event forms' "Mandatory
        for" offers.
        """
        wanted = list(dict.fromkeys(str(r) for r in requirement_ids))
        if not wanted:
            return MandatoryTiers(everyone=False, tier_ids=[], unmapped=[]), None
        result = await self.db.execute(
            select(TrainingRequirement).where(
                TrainingRequirement.id.in_(wanted),
                TrainingRequirement.organization_id == str(organization_id),
                TrainingRequirement.requirement_type
                == RequirementType.SESSION_ATTENDANCE,
            )
        )
        found = {str(r.id): r for r in result.scalars().all()}
        if set(found) != set(wanted):
            return None, "Invalid attendance requirement"
        settings_result = await self.db.execute(
            select(Organization.settings).where(Organization.id == str(organization_id))
        )
        settings = settings_result.scalar_one_or_none()
        ladder = [tier.id for tier in mandatory_for_tiers(settings)]
        return (
            mandatory_tiers_for_requirements(
                [found[r] for r in wanted],
                ladder,
                TierExemptions.from_settings(settings, str(organization_id)),
            ),
            None,
        )

    async def source_for_cloning(
        self, event: Event
    ) -> Tuple[Optional[TrainingSession], List[str]]:
        """An event's session and its attendance links, to copy onto another.

        ``(None, [])`` when the event has no session.
        """
        session = await self.get_session_by_event(event.id, event.organization_id)
        if session is None:
            return None, []
        links = await self.attendance_requirement_ids([str(session.id)])
        return session, links[str(session.id)]

    async def clone_sessions_for_events(
        self,
        source: TrainingSession,
        link_ids: Sequence[str],
        source_title: str,
        events: Sequence[Event],
        created_by: UUID | str | None,
    ) -> List[TrainingSession]:
        """Give each event a copy of ``source`` and its attendance links.

        For the next occurrences of a rolling series and for a duplicated
        event. A session filed under its own event's title (no course, no
        one-off name) is filed under each new event's title instead, as the
        source would have been. Does not commit; the events must already be
        added to the session.
        """
        await self.db.flush()
        files_under_title = (
            source.course_id is None and source.course_name == source_title
        )
        # A session-attendance requirement_id does nothing, and a new session
        # may not take one (ATTENDANCE_REQUIREMENT_NOT_LINKABLE). One a source
        # still carries from before that rule stays on the source only.
        drop_requirement = source.requirement_id is not None and (
            await self._requirement_link_error(
                source.requirement_id, source.organization_id, None
            )
            == ATTENDANCE_REQUIREMENT_NOT_LINKABLE
        )
        clones = []
        for event in events:
            clone = TrainingSession(
                organization_id=str(source.organization_id),
                event_id=str(event.id),
                created_by=str(created_by) if created_by else None,
            )
            for name in SESSION_CLONE_FIELDS:
                setattr(clone, name, copy.deepcopy(getattr(source, name)))
            if files_under_title:
                clone.course_name = event.title
            if drop_requirement:
                clone.requirement_id = None
            self.db.add(clone)
            clones.append(clone)
        await self.db.flush()
        for clone in clones:
            self._link_attendance_requirements(clone, link_ids)
        return clones

    async def attach_session_to_event(
        self,
        event_id: UUID,
        details: TrainingSessionAttach,
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Tuple[Optional[TrainingSession], Optional[str]]:
        """Give an existing Training event its training details.

        The way an event made from Events → Create Event gets a course,
        category or program requirement after the fact — including an event
        whose attendance was finalized with no details, which a department
        leader reopens so it can be filed properly and finalized again.

        Returns: (training_session, error_message)
        """
        from sqlalchemy.exc import IntegrityError

        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = event_result.scalar_one_or_none()
        if event is None:
            return None, "Event not found"
        if event.event_type != EventType.TRAINING:
            return None, "Training details can only be added to a Training event"
        if event.is_cancelled:
            return None, "Training details cannot be added to a cancelled event"
        if attendance_is_finalized(event):
            return None, attendance_locked_error("adding training details")
        if await self.get_session_by_event(event.id, organization_id) is not None:
            return None, TRAINING_DETAILS_EXIST

        course, error = await self.resolve_attach_details(details, organization_id)
        if error:
            return None, error

        try:
            [training_session] = await self.add_sessions_for_events(
                [event], details, course, organization_id, created_by
            )
            await self.db.commit()
        except IntegrityError:
            # training_sessions.event_id is unique: another request attached
            # details to this event between the check above and this commit.
            await self.db.rollback()
            return None, TRAINING_DETAILS_EXIST
        await self.db.refresh(training_session)
        return training_session, None

    async def create_training_session(
        self,
        session_data: TrainingSessionCreate,
        organization_id: UUID | str,
        created_by: UUID | str,
        commit: bool = True,
        stored_requirement_id: UUID | str | None = None,
    ) -> Tuple[Optional[TrainingSession], Optional[str]]:
        """
        Create a training session (Event + TrainingSession link)

        Args:
            commit: when False the rows are flushed but not committed, so a
                caller creating several sessions (course cohort generation)
                can wrap them all in one transaction and roll the whole batch
                back on failure rather than leaving a half-built cohort.
            stored_requirement_id: a requirement the caller already holds on
                record and is copying across (a cohort class's own link), so
                it is accepted as unchanged rather than judged as a new link.

        Returns: (training_session, error_message)
        """
        # Validate dates
        if session_data.end_datetime <= session_data.start_datetime:
            return None, "End date must be after start date"

        if session_data.requires_rsvp and session_data.rsvp_deadline:
            if session_data.rsvp_deadline >= session_data.start_datetime:
                return None, "RSVP deadline must be before event start"

        linkage_error = await self._validate_linkage_ids(
            session_data, organization_id, stored_requirement_id
        )
        if linkage_error:
            return None, linkage_error

        # Validate course data
        course: Optional[TrainingCourse] = None
        if session_data.use_existing_course:
            if not session_data.course_id:
                return None, "course_id is required when use_existing_course is true"

            # Get existing course.
            # str(): the column is String(36) and course_id arrives as a UUID
            # object from the schema, so binding it raw compares a UUID against
            # a char column and matches nothing. The organization filter beside
            # it was already cast; this one was not, which is why every cohort
            # class failed with "Training course not found" while the course
            # plainly existed.
            course_result = await self.db.execute(
                select(TrainingCourse)
                .where(TrainingCourse.id == str(session_data.course_id))
                .where(TrainingCourse.organization_id == str(organization_id))
            )
            course = course_result.scalar_one_or_none()

            if not course:
                return None, "Training course not found"

            course_name = course.name
            course_code = course.code
            course_id = course.id
        else:
            # No course: filed under a one-off name, or the event's title.
            course_name = session_data.course_name or session_data.title
            course_code = session_data.course_code
            course_id = None
        credit_hours, training_type = _course_fills_blanks(session_data, course)
        instructor = session_data.instructor or (course.instructor if course else None)
        expiration_months = session_data.expiration_months
        if expiration_months is None and course is not None:
            expiration_months = course.expiration_months or None

        # Check for location double-booking
        if session_data.location_id:
            location_service = LocationService(self.db)
            overlapping = await location_service.check_overlapping_events(
                location_id=session_data.location_id,
                organization_id=str(organization_id),
                start_datetime=session_data.start_datetime,
                end_datetime=session_data.end_datetime,
            )
            if overlapping:
                titles = conflict_titles(overlapping)
                return None, (
                    f"Location is already booked during this time. "
                    f"Conflicting event(s): {titles}"
                )

        # Create Event
        event = Event(
            organization_id=organization_id,
            title=session_data.title,
            description=session_data.description,
            event_type=EventType.TRAINING,
            location_id=session_data.location_id,
            location=session_data.location,
            location_details=session_data.location_details,
            start_datetime=session_data.start_datetime,
            end_datetime=session_data.end_datetime,
            requires_rsvp=session_data.requires_rsvp,
            rsvp_deadline=session_data.rsvp_deadline,
            max_attendees=session_data.max_attendees,
            is_mandatory=session_data.is_mandatory,
            allow_guests=False,  # Training sessions don't allow guests
            send_reminders=True,
            reminder_target=default_reminder_target(session_data.is_mandatory),
            reminder_schedule=[24],
            check_in_window_type=CheckInWindowType(session_data.check_in_window_type),
            check_in_minutes_before=session_data.check_in_minutes_before,
            check_in_minutes_after=session_data.check_in_minutes_after,
            require_checkout=session_data.require_checkout,
            custom_fields={
                "course_name": course_name,
                "course_code": course_code,
                "training_type": training_type,
                "credit_hours": credit_hours,
                "instructor": instructor,
                "issues_certification": session_data.issues_certification,
                "issuing_agency": session_data.issuing_agency,
                "expiration_months": expiration_months,
                "auto_create_records": session_data.auto_create_records,
            },
            created_by=created_by,
        )

        self.db.add(event)
        await self.db.flush()  # Get event ID

        # Create TrainingSession
        training_session = TrainingSession(
            organization_id=organization_id,
            event_id=event.id,
            course_id=course_id,
            category_id=(
                str(session_data.category_id) if session_data.category_id else None
            ),
            program_id=(
                str(session_data.program_id) if session_data.program_id else None
            ),
            phase_id=str(session_data.phase_id) if session_data.phase_id else None,
            requirement_id=(
                str(session_data.requirement_id)
                if session_data.requirement_id
                else None
            ),
            course_name=course_name,
            course_code=course_code,
            training_type=TrainingType(training_type),
            credit_hours=credit_hours,
            instructor=instructor,
            instructor_id=(
                str(session_data.instructor_id) if session_data.instructor_id else None
            ),
            issues_certification=session_data.issues_certification,
            certification_number_prefix=session_data.certification_number_prefix,
            issuing_agency=session_data.issuing_agency,
            expiration_months=expiration_months,
            counts_toward_certification=session_data.counts_toward_certification,
            auto_create_records=session_data.auto_create_records,
            require_completion_confirmation=session_data.require_completion_confirmation,
            approval_deadline_days=session_data.approval_deadline_days,
            created_by=created_by,
        )

        self.db.add(training_session)
        await self.db.flush()
        self._link_attendance_requirements(
            training_session, session_data.attendance_requirement_ids or []
        )
        if not commit:
            await self.db.flush()
            return training_session, None

        await self.db.commit()
        await self.db.refresh(training_session)

        return training_session, None

    async def create_recurring_training_session(
        self,
        session_data: RecurringTrainingSessionCreate,
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Tuple[list[TrainingSession], Optional[str]]:
        """
        Create a recurring training session series.

        Uses EventService to generate recurring events, then creates a
        TrainingSession record for each event in the series.

        Returns: (list_of_training_sessions, error_message)
        """
        # Validate dates
        if session_data.end_datetime <= session_data.start_datetime:
            return [], "End date must be after start date"

        if session_data.requires_rsvp and session_data.rsvp_deadline:
            if session_data.rsvp_deadline >= session_data.start_datetime:
                return [], "RSVP deadline must be before event start"

        linkage_error = await self._validate_linkage_ids(session_data, organization_id)
        if linkage_error:
            return [], linkage_error

        # Validate course data
        course: Optional[TrainingCourse] = None
        if session_data.use_existing_course:
            if not session_data.course_id:
                return [], "course_id is required when use_existing_course is true"

            # str(): same String(36)-versus-UUID mismatch as the single-session
            # path above.
            course_result = await self.db.execute(
                select(TrainingCourse)
                .where(TrainingCourse.id == str(session_data.course_id))
                .where(TrainingCourse.organization_id == str(organization_id))
            )
            course = course_result.scalar_one_or_none()
            if not course:
                return [], "Training course not found"

            course_name = course.name
            course_code = course.code
            course_id = course.id
        else:
            # No course: filed under a one-off name, or the event's title.
            course_name = session_data.course_name or session_data.title
            course_code = session_data.course_code
            course_id = None
        credit_hours, training_type = _course_fills_blanks(session_data, course)
        instructor = session_data.instructor or (course.instructor if course else None)
        expiration_months = session_data.expiration_months
        if expiration_months is None and course is not None:
            expiration_months = course.expiration_months or None

        # Build event data dict for EventService.create_recurring_event
        event_data = {
            "title": session_data.title,
            "description": session_data.description,
            "event_type": EventType.TRAINING.value,
            "location_id": (
                str(session_data.location_id) if session_data.location_id else None
            ),
            "location": session_data.location,
            "location_details": session_data.location_details,
            "start_datetime": session_data.start_datetime,
            "end_datetime": session_data.end_datetime,
            "requires_rsvp": session_data.requires_rsvp,
            "rsvp_deadline": session_data.rsvp_deadline,
            "max_attendees": session_data.max_attendees,
            "is_mandatory": session_data.is_mandatory,
            "allow_guests": False,
            "send_reminders": True,
            "reminder_target": default_reminder_target(session_data.is_mandatory),
            "reminder_schedule": [24],
            "check_in_window_type": CheckInWindowType(
                session_data.check_in_window_type
            ).value,
            "check_in_minutes_before": session_data.check_in_minutes_before,
            "check_in_minutes_after": session_data.check_in_minutes_after,
            "require_checkout": session_data.require_checkout,
            "custom_fields": {
                "course_name": course_name,
                "course_code": course_code,
                "training_type": training_type,
                "credit_hours": credit_hours,
                "instructor": instructor,
                "issues_certification": session_data.issues_certification,
                "issuing_agency": session_data.issuing_agency,
                "expiration_months": expiration_months,
                "auto_create_records": session_data.auto_create_records,
            },
            # Recurrence fields (popped by EventService.create_recurring_event)
            "recurrence_pattern": session_data.recurrence_pattern,
            "recurrence_end_date": session_data.recurrence_end_date,
            "recurrence_custom_days": session_data.recurrence_custom_days,
            "recurrence_weekday": session_data.recurrence_weekday,
            "recurrence_week_ordinal": session_data.recurrence_week_ordinal,
            "recurrence_month": session_data.recurrence_month,
            "recurrence_exceptions": session_data.recurrence_exceptions,
        }

        event_service = EventService(self.db)
        events, error = await event_service.create_recurring_event(
            event_data=event_data,
            organization_id=organization_id,
            created_by=created_by,
        )

        if error:
            return [], error

        # Create a TrainingSession for each event in the series
        training_sessions = []
        for event in events:
            training_session = TrainingSession(
                organization_id=organization_id,
                event_id=event.id,
                course_id=course_id,
                category_id=(
                    str(session_data.category_id) if session_data.category_id else None
                ),
                program_id=(
                    str(session_data.program_id) if session_data.program_id else None
                ),
                phase_id=(
                    str(session_data.phase_id) if session_data.phase_id else None
                ),
                requirement_id=(
                    str(session_data.requirement_id)
                    if session_data.requirement_id
                    else None
                ),
                course_name=course_name,
                course_code=course_code,
                training_type=TrainingType(training_type),
                credit_hours=credit_hours,
                instructor=instructor,
                instructor_id=(
                    str(session_data.instructor_id)
                    if session_data.instructor_id
                    else None
                ),
                issues_certification=session_data.issues_certification,
                certification_number_prefix=session_data.certification_number_prefix,
                issuing_agency=session_data.issuing_agency,
                expiration_months=expiration_months,
                counts_toward_certification=session_data.counts_toward_certification,
                auto_create_records=session_data.auto_create_records,
                require_completion_confirmation=session_data.require_completion_confirmation,
                approval_deadline_days=session_data.approval_deadline_days,
                created_by=created_by,
            )
            self.db.add(training_session)
            training_sessions.append(training_session)

        await self.db.flush()
        for ts in training_sessions:
            self._link_attendance_requirements(
                ts, session_data.attendance_requirement_ids or []
            )
        await self.db.commit()

        for ts in training_sessions:
            await self.db.refresh(ts)

        return training_sessions, None

    async def finalize_training_session(
        self,
        training_session_id: UUID,
        organization_id: UUID | str,
        finalized_by: UUID | str,
        can_manage_training: bool = False,
    ) -> Tuple[Optional[TrainingApproval], Optional[str]]:
        """Finalize a training session by finalizing its event's attendance.

        The event's Finalize Attendance is the one writer of training credit
        and the event lock its authority. This route predates that and wrote
        credit on its own: without the event lock, on an event whose
        attendance stayed open, in a different lock order, and on a cancelled
        or re-typed event. It now runs the event's finalize. Kept for API
        callers; the app finalizes from the event page.

        Returns: (the approval this finalize issued, error_message)
        """
        training_session = (
            await self.db.execute(
                select(TrainingSession)
                .where(TrainingSession.id == str(training_session_id))
                .where(TrainingSession.organization_id == str(organization_id))
            )
        ).scalar_one_or_none()
        if not training_session:
            return None, "Training session not found"
        if not training_session.event_id:
            return None, "Event not found"

        outcome = await EventService(self.db).finalize_event_attendance_detailed(
            training_session.event_id,
            organization_id,
            finalized_by=finalized_by,
            can_manage_training=can_manage_training,
            require_training=True,
        )
        if outcome.error:
            return None, outcome.error
        if not outcome.training_approval_id:
            return None, "Training session not found"

        approval = (
            await self.db.execute(
                select(TrainingApproval)
                .where(TrainingApproval.id == outcome.training_approval_id)
                .where(TrainingApproval.organization_id == str(organization_id))
            )
        ).scalar_one_or_none()
        if approval is None:
            return None, "Training session not found"
        return approval, None

    async def _revoke_pipeline_credit_for_user(
        self,
        program_service,
        user_id: str,
        training_session: Any,
        organization_id: UUID | str,
        verified_by: UUID | str | None,
        source_type,
    ) -> None:
        """Reverse this session's credit on every requirement it fed for a member.

        Found by the session as the credit's source, in whichever program it
        landed — not through the session's program as it stands now. A session
        re-linked (or unlinked) during a reopen still has its old credit in the
        old program, and resolving through the new link left that standing. It
        also reaches every enrollment the member holds, so a member who
        completed the program and enrolled again is not skipped.
        """
        await program_service.reverse_credits_for_source(
            organization_id=organization_id,
            source_id=str(training_session.id),
            source_type=source_type,
            verified_by=verified_by,
            user_id=user_id,
        )

    async def _resync_admin_hours(
        self,
        event_id: str,
        organization_id: UUID | str,
        rsvps: List[EventRSVP],
    ) -> None:
        """Push officer-corrected durations into the admin hours ledger.

        Credit is idempotent per (RSVP, category), so without an explicit
        resync the entry keeps whatever finalize wrote and the two records
        disagree for good. Failures are logged rather than raised: the approval
        and its training records are already committed, and losing them to a
        mapping problem in a downstream ledger would be the worse outcome.
        """
        if not rsvps:
            return

        event_result = await self.db.execute(
            select(Event).where(
                Event.id == str(event_id),
                Event.organization_id == str(organization_id),
            )
        )
        event = event_result.scalar_one_or_none()
        if not event:
            return

        effective_end = event.actual_end_time or event.end_datetime
        if effective_end is not None and effective_end.tzinfo is None:
            effective_end = effective_end.replace(tzinfo=timezone.utc)

        admin_hours = AdminHoursService(self.db)
        event_type_val = event.event_type.value if event.event_type else None

        for rsvp in rsvps:
            check_in = (
                rsvp.override_check_in_at or rsvp.checked_in_at or event.start_datetime
            )
            check_out = (
                rsvp.override_check_out_at or rsvp.checked_out_at or effective_end
            )
            # Derive from the corrected clock when the officer moved the
            # times but gave no explicit duration. Falling back to the stored
            # attendance_duration_minutes would write the new check-in/out
            # bounds against the old number of minutes, so the ledger entry
            # would disagree with itself as well as with the training record,
            # which _finalize_training_records computes from the same interval.
            # `is None`, not truthiness: an explicit 0 is "no credit" and must
            # not fall through to the measured minutes (credited_minutes).
            # One corrected time counts too, from it to the member's other tap,
            # as credited_minutes measures it.
            duration = rsvp.override_duration_minutes
            if duration is None:
                duration = EventService.override_span(event, rsvp, effective_end)
            if duration is None:
                duration = rsvp.attendance_duration_minutes
            if duration is None:
                continue
            if duration > 0 and (not check_in or not check_out):
                continue
            try:
                if duration <= 0:
                    # Approved for no credit: the hours finalize wrote go too.
                    await admin_hours.delete_event_attendance_entries(
                        str(rsvp.id), str(event.organization_id)
                    )
                    continue
                await admin_hours.credit_event_attendance(
                    organization_id=str(event.organization_id),
                    user_id=str(rsvp.user_id),
                    event_id=str(event.id),
                    rsvp_id=str(rsvp.id),
                    event_title=event.title or "Event",
                    check_in_at=check_in,
                    check_out_at=check_out,
                    duration_minutes=duration,
                    event_type=event_type_val,
                    custom_category=event.custom_category,
                    resync=True,
                )
            except Exception:
                logger.exception("Failed to resync admin hours for RSVP {}", rsvp.id)

        await self.db.commit()

    async def reopen_training_session(
        self,
        training_session_id: UUID,
        organization_id: UUID | str,
    ) -> Tuple[Optional[TrainingSession], Optional[str]]:
        """Reopen a finalized training session so it can be corrected.

        The session's finalized flag follows its event's attendance lock, so
        this reopens the event's attendance (``reopen_event_attendance``, which
        reopens the session and expires any pending approval with it). Reopening
        only the session left the event locked while a second finalize could
        write credit behind that lock.

        A session finalized by the old route has an event whose attendance was
        never closed; for that one the session alone is reopened, under the
        event's lock and in the order every writer uses.

        The caller audit-logs who reopened it and why.
        """
        training_session = (
            await self.db.execute(
                select(TrainingSession)
                .where(TrainingSession.id == str(training_session_id))
                .where(TrainingSession.organization_id == str(organization_id))
            )
        ).scalar_one_or_none()
        if not training_session:
            return None, "Training session not found"
        if not training_session.is_finalized:
            return None, "Training session is not finalized"

        event = (
            await self.db.execute(
                select(Event)
                .where(Event.id == str(training_session.event_id))
                .where(Event.organization_id == str(organization_id))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if event is None:
            return None, "Event not found"

        if attendance_is_finalized(event):
            _, error = await EventService(self.db).reopen_event_attendance(
                event.id, organization_id
            )
            if error:
                return None, error
        else:
            await self.reopen_for_event(
                event, organization_id, datetime.now(timezone.utc)
            )
            await self.db.commit()

        await self.db.refresh(training_session)
        return training_session, None

    # ------------------------------------------------------------------
    # Credit from event attendance
    #
    # Finalize Attendance on a Training event is the one place training credit
    # is written from attendance. EventService.finalize_event_attendance takes
    # the event lock and calls these inside its own transaction; nothing here
    # commits except ``after_event_attendance_recorded``, which runs once the
    # finalize has.
    # ------------------------------------------------------------------

    async def lock_for_event_finalize(
        self, event: Event, organization_id: UUID | str
    ) -> Tuple[Optional[TrainingSession], List[TrainingApproval]]:
        """Lock the event's session and its pending approvals.

        Taken straight after the event's own lock, in the order every path
        uses — event, session, approvals, RSVPs — so a finalize cannot deadlock
        against an officer submitting an approval or a leader reopening.
        """
        # populate_existing, as on the event: an identity-mapped session or
        # approval would otherwise be handed back as it was before this call
        # waited, and a flag another writer just committed would go unseen.
        session_result = await self.db.execute(
            select(TrainingSession)
            .where(TrainingSession.event_id == str(event.id))
            .where(TrainingSession.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        training_session = session_result.scalar_one_or_none()
        if training_session is None:
            return None, []
        pending_result = await self.db.execute(
            select(TrainingApproval)
            .where(TrainingApproval.training_session_id == training_session.id)
            .where(TrainingApproval.organization_id == str(organization_id))
            .where(TrainingApproval.status == ApprovalStatus.PENDING)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return training_session, list(pending_result.scalars().all())

    @staticmethod
    def _supersede(approvals: List[TrainingApproval], now: datetime) -> None:
        """Kill the links of approvals issued against numbers being replaced.

        Floored and a second back: MySQL DATETIME(0) *rounds* a fraction, so a
        raw ``now`` of 12:00:00.6 is stored as 12:00:01 and the link stays
        good for another 0.4 s — long enough for a submit queued behind this
        lock to approve the roster that was just superseded.
        """
        expired_at = now.replace(microsecond=0) - timedelta(seconds=1)
        for approval in approvals:
            approval.token_expires_at = expired_at

    async def record_event_attendance(
        self,
        event: Event,
        training_session: Optional[TrainingSession],
        pending_approvals: List[TrainingApproval],
        attended: List[EventRSVP],
        effective_end: datetime,
        actor: UUID | str | None,
        organization_id: UUID | str,
    ) -> EventTrainingCredit:
        """Credit every checked-in attendee of a Training event.

        Minutes follow ``EventService.credited_minutes``: a manager's override,
        then the measured duration, then the derived one. An attendee with no
        creditable minutes gets no record and is named back to the officer.

        * **No session** (an event made from Events with no training details):
          a completed record per attendee, filed under the event's title as
          Continuing Education.
        * **Session, no confirmation required:** an approved approval and
          completed records through ``_finalize_training_records``, with the
          session's course, category and program links.
        * **Session requiring confirmation:** a pending approval for training
          officers and an in-progress record per attendee; the records complete
          when an officer approves. A record already completed by an earlier
          finalize is left as it is until then.

        Anyone credited by an earlier finalize and not credited now has that
        record voided.
        """
        credit = EventTrainingCredit()
        now = datetime.now(timezone.utc)
        org = str(organization_id)
        tz = await resolve_scheduling_timezone(self.db, org)
        event_dates = local_and_utc_dates(event.start_datetime, tz)
        event_date = event_dates[0]

        user_ids = sorted({str(rsvp.user_id) for rsvp in attended})
        users: Dict[str, User] = {}
        if user_ids:
            user_result = await self.db.execute(
                select(User).where(User.id.in_(user_ids), User.organization_id == org)
            )
            users = {str(u.id): u for u in user_result.scalars().all()}

        credited: Dict[str, int] = {}
        rsvp_by_user: Dict[str, EventRSVP] = {}
        for rsvp in attended:
            user_id = str(rsvp.user_id)
            user = users.get(user_id)
            if user is None:
                continue
            minutes = EventService.credited_minutes(event, rsvp, effective_end)
            if minutes is None or minutes <= 0:
                credit.uncredited_names.append(_display_name(user))
                continue
            credited[user_id] = minutes
            rsvp_by_user[user_id] = rsvp
        credit.uncredited_names.sort()

        if training_session is None:
            written = await self._write_sessionless_records(
                event, credited, event_date, actor, org, now
            )
            credit.records_completed = len(credited)
            await self.void_event_records(
                event.id,
                org,
                event_title=event.title,
                keep_user_ids=set(credited),
            )
            await self.db.flush()
            await flag_duplicate_credit(
                self.db,
                written,
                event_title=event.title,
                dates=event_dates,
                organization_id=org,
            )
            return credit

        credit.session_id = str(training_session.id)
        credit.program_id = (
            str(training_session.program_id) if training_session.program_id else None
        )

        # An approval issued against the roster as it was is superseded: its
        # link would approve numbers this finalize is replacing.
        self._supersede(pending_approvals, now)

        prior_ids = await self._prior_credit_user_ids(training_session, event, org)
        removed = prior_ids - set(credited)
        credit.removed_user_ids = removed

        attendee_data = [
            self._attendee_snapshot_entry(
                event,
                rsvp_by_user[user_id],
                users[user_id],
                effective_end,
                minutes,
            )
            for user_id, minutes in credited.items()
        ]

        requires_confirmation = bool(training_session.require_completion_confirmation)
        # Every finalize leaves an approval, an empty one when it credited
        # nobody: the newest approval is how the event page knows where this
        # finalize stands, and without one it went on reporting an earlier
        # finalize's approval for members who no longer hold any credit.
        approval = TrainingApproval(
            # Assigned here rather than at flush: the legacy finalize route
            # returns this approval's id.
            id=generate_uuid(),
            organization_id=org,
            training_session_id=training_session.id,
            event_id=str(event.id),
            approval_token=secrets.token_urlsafe(48),
            token_expires_at=now + APPROVAL_TOKEN_TTL,
            status=ApprovalStatus.PENDING,
            # Counted from when attendance was finalized, as the form says; a
            # late finalize would otherwise send a deadline already past.
            approval_deadline=max(effective_end, now)
            + timedelta(days=training_session.approval_deadline_days or 7),
            attendee_data=attendee_data,
        )
        self.db.add(approval)
        credit.approval_id = str(approval.id)
        if not attendee_data:
            # Nothing to confirm; nothing waits on an officer.
            approval.status = ApprovalStatus.APPROVED
            approval.approved_by = str(actor) if actor else None
            approval.approved_at = now
        else:
            if requires_confirmation:
                await self._hold_pending_records(
                    training_session, event, credited, event_dates, actor, org
                )
                credit.approval_pending = True
                credit.attendees_pending = len(credited)
                credit.notify = {
                    "organization_id": organization_id,
                    "event_title": event.title,
                    "event_start": event.start_datetime,
                    "course_name": training_session.course_name,
                    "approval_token": approval.approval_token,
                    "attendee_count": len(attendee_data),
                    "approval_deadline": approval.approval_deadline,
                    "finalized_by": actor,
                    "event": event,
                }
            else:
                approval.status = ApprovalStatus.APPROVED
                approval.approved_by = str(actor) if actor else None
                approval.approved_at = now
                credit.pipeline_updates = await self._finalize_training_records(
                    approval=approval,
                    attendees=[AttendeeApprovalData(**a) for a in attendee_data],
                    approved_by=actor,
                    credited_minutes=credited,
                )
                credit.records_completed = len(credited)
                credit.sweep_session_id = str(training_session.id)

        await self.void_event_records(
            event.id,
            org,
            event_title=event.title,
            keep_user_ids=set(credited),
            legacy_course_name=training_session.course_name,
            legacy_dates=event_dates,
            legacy_user_ids=removed,
        )

        training_session.is_finalized = True
        training_session.finalized_at = now
        training_session.finalized_by = str(actor) if actor else None
        training_session.updated_at = now
        await self.db.flush()
        return credit

    async def _write_sessionless_records(
        self,
        event: Event,
        credited: Dict[str, int],
        event_date: date,
        actor: UUID | str | None,
        organization_id: str,
        now: datetime,
    ) -> List[TrainingRecord]:
        """Completed records for a Training event with no training details.

        Filed under the event's title as Continuing Education — the same
        default a session gets when nothing more specific is known. Matched on
        the source alone: a manual record that happens to share the title and
        date is somebody else's entry and is never taken over. Returns the
        records it wrote.
        """
        written: List[TrainingRecord] = []
        recredited: List[TrainingRecord] = []
        for user_id, minutes in credited.items():
            result = await self.db.execute(
                EventService.event_training_record_query(
                    organization_id, user_id, event.id, lock=True
                )
            )
            record = result.scalars().first()
            if record is None:
                record = TrainingRecord(
                    organization_id=organization_id,
                    user_id=user_id,
                    source_event_id=str(event.id),
                    created_by=str(actor) if actor else None,
                    hours_completed=0.0,
                    course_name=event.title,
                    training_type=TrainingType.CONTINUING_EDUCATION,
                )
                self.db.add(record)
            elif self._credit_differs(record, event_date, minutes):
                recredited.append(record)
            record.course_name = event.title
            record.course_id = None
            record.course_code = None
            record.category_id = None
            record.training_type = TrainingType.CONTINUING_EDUCATION
            record.scheduled_date = event_date
            record.completion_date = event_date
            record.hours_completed = round(minutes / 60.0, 2)
            record.status = TrainingStatus.COMPLETED
            # A record this event's credit was withdrawn from, credited again.
            record.void_reason = None
            record.location_id = str(event.location_id) if event.location_id else None
            # The record's column is shorter than the event's.
            record.location = (event.location or "")[:255] or None
            record.updated_at = now
            written.append(record)
        await self._weigh_signups_again(organization_id, recredited)
        return written

    @staticmethod
    def _credit_differs(record: TrainingRecord, day: date, minutes: int) -> bool:
        """Whether crediting this record again changes when it was or how long,
        or restores credit that had been withdrawn."""
        return (
            record.status != TrainingStatus.COMPLETED
            or record.completion_date != day
            or round(float(record.hours_completed or 0), 2) != round(minutes / 60.0, 2)
        )

    async def _weigh_signups_again(
        self, organization_id: UUID | str, records: Sequence[TrainingRecord]
    ) -> None:
        """Compare imported sign-ups again with credit that has changed: each
        record may answer a different one now, or none."""
        signups = ImportedSignupService(self.db)
        for record in records:
            await signups.record_changed(
                str(organization_id), str(record.id), str(record.user_id)
            )

    async def _adoptable_event_record(
        self, query, *, earlier_finalize_credited: bool
    ) -> Optional[TrainingRecord]:
        """The first record ``event_training_record_query`` found that may be used.

        Owner decision 2026-11-23 ("Double credit: flag, never merge"): a
        record that is not this event's is never taken over, even when it
        carries the course's exact name and the event's day. Of the unsourced
        rows the name-and-day lookup finds, only the two shapes this event's
        own writers left before ``source_event_id`` existed are adopted:

        * one that carries no credit (the member's check-in placeholder);
        * a completed one, when an earlier approved finalize of this session
          credited the member (``earlier_finalize_credited``) — the record that
          finalize wrote. With no such finalize, a completed record is a
          hand-entered one.

        A self-report's record is never adopted. Whatever is passed over gets
        its own event record beside it, and the pair is flagged for an officer.
        """
        records: List[TrainingRecord] = list(
            (await self.db.execute(query)).scalars().all()
        )
        unsourced = [str(r.id) for r in records if r.source_event_id is None]
        claimed = await submission_record_ids(self.db, unsourced)
        for record in records:
            if record.source_event_id is None:
                if str(record.id) in claimed:
                    continue
                status = getattr(record.status, "value", record.status)
                if (
                    status == TrainingStatus.COMPLETED.value
                    and not earlier_finalize_credited
                ):
                    continue
            return record
        return None

    async def _earlier_approved_user_ids(
        self,
        training_session_id: str,
        organization_id: str,
        exclude_approval_id: Optional[str] = None,
    ) -> Set[str]:
        """Members an earlier approved finalize of this session credited."""
        query = (
            select(TrainingApproval.id, TrainingApproval.attendee_data)
            .where(TrainingApproval.training_session_id == str(training_session_id))
            .where(TrainingApproval.organization_id == str(organization_id))
            .where(TrainingApproval.status == ApprovalStatus.APPROVED)
        )
        if exclude_approval_id:
            query = query.where(TrainingApproval.id != str(exclude_approval_id))
        user_ids: Set[str] = set()
        for _, attendee_data in (await self.db.execute(query)).all():
            for entry in attendee_data or []:
                if isinstance(entry, dict) and entry.get("user_id"):
                    user_ids.add(str(entry["user_id"]))
        return user_ids

    async def _hold_pending_records(
        self,
        training_session: TrainingSession,
        event: Event,
        credited: Dict[str, int],
        event_dates: List[date],
        actor: UUID | str | None,
        organization_id: str,
    ) -> None:
        """An in-progress record per attendee while the approval is pending.

        So the member's training history shows the class as in progress rather
        than nothing at all. A record an earlier finalize already completed is
        not taken back to in-progress: that credit stands until the officer's
        approval replaces it.
        """
        earlier = await self._earlier_approved_user_ids(
            str(training_session.id), organization_id
        )
        for user_id in credited:
            record = await self._adoptable_event_record(
                EventService.event_training_record_query(
                    organization_id,
                    user_id,
                    event.id,
                    adopt_course_name=training_session.course_name,
                    dates=event_dates,
                    lock=True,
                ),
                earlier_finalize_credited=user_id in earlier,
            )
            if record is not None:
                record.source_event_id = str(event.id)
                continue
            self.db.add(
                TrainingRecord(
                    organization_id=organization_id,
                    user_id=user_id,
                    source_event_id=str(event.id),
                    course_id=(
                        str(training_session.course_id)
                        if training_session.course_id
                        else None
                    ),
                    category_id=(
                        str(training_session.category_id)
                        if training_session.category_id
                        else None
                    ),
                    course_name=training_session.course_name,
                    course_code=training_session.course_code,
                    training_type=training_session.training_type
                    or TrainingType.CONTINUING_EDUCATION,
                    scheduled_date=event_dates[0],
                    completion_date=None,
                    status=TrainingStatus.IN_PROGRESS,
                    hours_completed=0.0,
                    credit_hours=float(training_session.credit_hours or 0),
                    instructor=training_session.instructor,
                    location=(event.location or "")[:255] or None,
                    created_by=str(actor) if actor else None,
                )
            )

    async def _prior_credit_user_ids(
        self, training_session: TrainingSession, event: Event, organization_id: str
    ) -> Set[str]:
        """Everyone an earlier finalize of this event credited or held.

        Every earlier approval's roster, not just the newest: approvals are
        ordered by a second-precision timestamp, and a reopen-and-finalize
        inside the same second would make "the newest" a coin toss. Plus
        anyone holding a live record this event wrote.
        """
        approvals_result = await self.db.execute(
            select(TrainingApproval.attendee_data)
            .where(TrainingApproval.training_session_id == training_session.id)
            .where(TrainingApproval.organization_id == organization_id)
        )
        user_ids: Set[str] = set()
        for (attendee_data,) in approvals_result.all():
            for entry in attendee_data or []:
                if isinstance(entry, dict) and entry.get("user_id"):
                    user_ids.add(str(entry["user_id"]))

        records_result = await self.db.execute(
            select(TrainingRecord.user_id)
            .where(TrainingRecord.organization_id == organization_id)
            .where(TrainingRecord.source_event_id == str(event.id))
            .where(TrainingRecord.status != TrainingStatus.CANCELLED)
        )
        user_ids.update(str(row[0]) for row in records_result.all())
        return user_ids

    @staticmethod
    def _attendee_snapshot_entry(
        event: Event,
        rsvp: EventRSVP,
        user: User,
        effective_end: datetime,
        minutes: int,
    ) -> Dict[str, Any]:
        """One row of an approval's roster, as the approval page shows it.

        The times are the credited ones — an early tap already clamped to the
        start, a manager's corrected check-out in place of the tap — so the
        officer reviews the same figure the member would be credited.
        """
        check_in = EventService._credited_check_in_time(event, rsvp) or (
            EventService._as_utc(event.start_datetime)
        )
        check_out = (
            EventService._as_utc(rsvp.override_check_out_at)
            or EventService._as_utc(rsvp.checked_out_at)
            or EventService._as_utc(effective_end)
        )

        def _iso(value: Optional[datetime]) -> Optional[str]:
            value = EventService._as_utc(value)
            return value.isoformat() if value else None

        return {
            "user_id": str(rsvp.user_id),
            # Legal name: the roster is stored on the approval that grants
            # training credit, a training record of note.
            "user_name": user.full_name or (user.username or "Member"),
            "user_email": user.email or "",
            "checked_in_at": _iso(check_in),
            "checked_out_at": _iso(check_out),
            "calculated_duration_minutes": minutes,
            "override_check_in_at": _iso(rsvp.override_check_in_at),
            "override_check_out_at": _iso(rsvp.override_check_out_at),
            "override_duration_minutes": rsvp.override_duration_minutes,
            "approved": False,
            "notes": None,
        }

    async def void_event_records(
        self,
        event_id: Any,
        organization_id: Any,
        *,
        event_title: Optional[str] = None,
        keep_user_ids: Optional[Set[str]] = None,
        only_user_ids: Optional[Set[str]] = None,
        legacy_course_name: Optional[str] = None,
        legacy_dates: Optional[List[date]] = None,
        legacy_user_ids: Optional[Set[str]] = None,
    ) -> int:
        """Take back the credit this event gave, for the members named.

        Covers the records this event's finalize wrote (``source_event_id``),
        optionally narrowed to ``only_user_ids`` and sparing ``keep_user_ids``.
        ``legacy_*`` also reaches records written before the source existed,
        for the listed members only, by course name and the event's day — and
        of those only a completed record or the member's own check-in
        placeholder, never a record somebody scheduled or entered by hand.

        A record that never carried credit — the in-progress placeholder a
        check-in or a pending approval started — is deleted. One that did is
        kept, marked CANCELLED with its hours zeroed and a note of what it had,
        so the member's history shows credit given and taken back rather than
        a record silently vanishing. Hours are zeroed because some totals
        (the profile's Total Hours) sum records of every status.

        Flushes; never commits. Returns how many records it changed.
        """
        from app.services.qualification_service import QualificationService

        org = str(organization_id)
        keep = {str(u) for u in (keep_user_ids or set())}

        sourced = (
            select(TrainingRecord)
            .where(TrainingRecord.organization_id == org)
            .where(TrainingRecord.source_event_id == str(event_id))
        )
        if only_user_ids is not None:
            sourced = sourced.where(
                TrainingRecord.user_id.in_([str(u) for u in only_user_ids])
            )
        if keep:
            sourced = sourced.where(TrainingRecord.user_id.notin_(sorted(keep)))
        records = list(
            (await self.db.execute(sourced.with_for_update())).scalars().all()
        )

        legacy_ids = {str(u) for u in (legacy_user_ids or set())} - keep
        if legacy_course_name and legacy_ids:
            day_dates = list(legacy_dates or [])
            legacy = (
                select(TrainingRecord)
                .where(TrainingRecord.organization_id == org)
                .where(TrainingRecord.source_event_id.is_(None))
                .where(TrainingRecord.user_id.in_(sorted(legacy_ids)))
                .where(TrainingRecord.course_name == legacy_course_name)
                .where(TrainingRecord.status != TrainingStatus.CANCELLED)
                .where(
                    or_(
                        TrainingRecord.scheduled_date.in_(day_dates),
                        TrainingRecord.completion_date.in_(day_dates),
                    )
                )
                .with_for_update()
            )
            # A same-named record on the same day is not necessarily this
            # event's: an officer may have scheduled the member for the class,
            # or entered it by hand. Only the two shapes this event's own
            # writers left before the source link existed are taken back — the
            # member's check-in placeholder (created by the member, never
            # credited) and a completed record, which the callers only look
            # for among members this session's approvals credited.
            legacy_records = list((await self.db.execute(legacy)).scalars().all())
            # A self-report's record is the member's own claim, never this
            # event's credit, whatever its name (owner decision 2026-11-23).
            claimed = await submission_record_ids(
                self.db, [str(r.id) for r in legacy_records]
            )
            for record in legacy_records:
                if str(record.id) in claimed:
                    continue
                status = getattr(record.status, "value", record.status)
                own_placeholder = (
                    status == TrainingStatus.IN_PROGRESS.value
                    and record.completion_date is None
                    and not record.hours_completed
                    and str(record.created_by or "") == str(record.user_id)
                )
                if own_placeholder or status == TrainingStatus.COMPLETED.value:
                    records.append(record)

        changed = 0
        withdrawn: List[str] = []
        touched_courses: List[Tuple[str, str]] = []
        orphaned: Dict[str, StorageArea] = {}
        for record in records:
            status = getattr(record.status, "value", record.status)
            if status == TrainingStatus.CANCELLED.value:
                continue
            if record.course_id:
                touched_courses.append((str(record.user_id), str(record.course_id)))
            never_credited = (
                status
                in (TrainingStatus.IN_PROGRESS.value, TrainingStatus.SCHEDULED.value)
                and record.completion_date is None
            )
            if never_credited:
                orphaned.update(
                    attachment_paths_by_area(
                        record.attachments,
                        org,
                        StorageArea.SELF_REPORTS,
                        StorageArea.TRAINING_RECORDS,
                    )
                )
                await self.db.delete(record)
            else:
                label = f"'{event_title}'" if event_title else "the event"
                note = (
                    f"[Voided: removed from {label} attendance; "
                    f"was {float(record.hours_completed or 0):.2f} h]"
                )
                record.notes = f"{record.notes}\n{note}" if record.notes else note
                # Shown to the member beside the cancelled record, which
                # otherwise read "Cancelled" with no explanation (workflow
                # review W80-15). voided_at stays empty on purpose: it marks
                # an officer's void, which locks the record against edits, and
                # re-adding the member and finalizing again must be able to
                # restore this one (the two restore sites clear the reason).
                record.void_reason = (
                    f"Credit withdrawn: removed from {label} attendance."
                )
                record.status = TrainingStatus.CANCELLED
                record.hours_completed = 0.0
                record.updated_at = datetime.now(timezone.utc)
                withdrawn.append(str(record.id))
            changed += 1

        # An imported sign-up this credit answered is asked about again.
        signups = ImportedSignupService(self.db)
        for record_id in withdrawn:
            await signups.reopen_unbacked(org, record_id)

        if orphaned:
            # Queued in the caller's transaction, so a rolled-back void leaves
            # no row, and the hourly sweep removes each file once it commits.
            # A file another row still names (a pending submission's
            # certificate copied onto the placeholder) is kept by the sweep.
            enqueue_pending_file_deletions(
                self.db, org, orphaned, PendingDeletionReason.EVENT_RECORDS_VOIDED
            )

        if touched_courses:
            await self.db.flush()
            qualifications = QualificationService(self.db)
            for user_id, course_id in touched_courses:
                await qualifications.sync_from_training_record(
                    SimpleNamespace(
                        organization_id=org, user_id=user_id, course_id=course_id
                    )
                )
        return changed

    async def void_event_credit(
        self,
        event: Event,
        organization_id: Any,
        *,
        only_user_ids: Optional[Set[str]] = None,
    ) -> Optional[Tuple[str, Optional[str]]]:
        """Take back the training credit an event's attendance gave.

        For an event about to be deleted, cancelled or re-typed away from
        Training (every attendee), or for one attendee being removed. Records
        this event wrote are voided; for a session-backed event, records from
        before the source link existed are reached by course name and date, for
        the members its approvals rostered (or the named attendee).

        Does not commit. Returns ``(session_id, program_id)`` when the event
        has a session, so the caller can reverse any pipeline credit it gave
        once it has committed (``reverse_event_pipeline_credit``) — the
        reversal commits internally, and a deleted event takes its session row
        with it, so the ids are captured here, before the delete.
        """
        org = str(organization_id)
        training_session = await self.get_session_by_event(event.id, org)
        legacy_ids: Set[str] = set()
        legacy_name = None
        legacy_dates: List[date] = []
        if training_session is not None:
            legacy_name = training_session.course_name
            # Pre-source records are reached only for members this session
            # actually credited or held; removing somebody it never rostered
            # must leave every same-named record of theirs alone.
            legacy_ids = await self._prior_credit_user_ids(training_session, event, org)
            if only_user_ids is not None:
                legacy_ids &= {str(u) for u in only_user_ids}
            if only_user_ids is None:
                # The whole event's credit is going, so a link still pending
                # would ask an officer to approve credit for an event that was
                # cancelled, deleted or is no longer training. Every caller
                # holds the event lock, so these are taken after it.
                pending = await self.db.execute(
                    select(TrainingApproval)
                    .where(TrainingApproval.training_session_id == training_session.id)
                    .where(TrainingApproval.organization_id == org)
                    .where(TrainingApproval.status == ApprovalStatus.PENDING)
                    .with_for_update()
                )
                self._supersede(
                    list(pending.scalars().all()), datetime.now(timezone.utc)
                )
            if event.start_datetime is not None:
                tz = await resolve_scheduling_timezone(self.db, org)
                legacy_dates = local_and_utc_dates(event.start_datetime, tz)

        await self.void_event_records(
            event.id,
            org,
            event_title=event.title,
            only_user_ids=only_user_ids,
            legacy_course_name=legacy_name,
            legacy_dates=legacy_dates,
            legacy_user_ids=legacy_ids,
        )
        # Whenever there is a session, whatever it links to now: its credit is
        # found by the session as source, and a link cleared or changed during
        # a reopen does not take back what the old link credited.
        if training_session is not None:
            return (
                str(training_session.id),
                (
                    str(training_session.program_id)
                    if training_session.program_id
                    else None
                ),
            )
        return None

    async def rename_event_records(
        self,
        event: Event,
        old_title: str,
        organization_id: Any,
        training_session: Optional[TrainingSession],
    ) -> int:
        """Carry an event's new title onto the records filed under its old one.

        The records this event wrote (``source_event_id``) and still hold
        credit — a cancelled one keeps the name its void note refers to. For a
        session-backed event, a record written before the source link existed
        is found the way finalize adopts one (course name and the event's day,
        for members this session credited) and is stamped with the source as
        it is renamed; renamed alone, it could no longer be found by either.
        Does not commit. Returns how many records were renamed.
        """
        org = str(organization_id)
        now = datetime.now(timezone.utc)
        new_title = (event.title or "")[:255]
        sourced = (
            (
                await self.db.execute(
                    select(TrainingRecord)
                    .where(TrainingRecord.organization_id == org)
                    .where(TrainingRecord.source_event_id == str(event.id))
                    .where(TrainingRecord.course_name == old_title)
                    .where(TrainingRecord.status != TrainingStatus.CANCELLED)
                    .with_for_update()
                )
            )
            .scalars()
            .all()
        )
        renamed = 0
        sourced_users = set()
        for record in sourced:
            record.course_name = new_title
            record.updated_at = now
            sourced_users.add(str(record.user_id))
            renamed += 1

        if training_session is None or event.start_datetime is None:
            return renamed
        prior = await self._prior_credit_user_ids(training_session, event, org)
        # One sourced record per member and event (the unique key): a member
        # who already has one keeps any older duplicate as it was.
        legacy_users = sorted(prior - sourced_users)
        if not legacy_users:
            return renamed
        tz = await resolve_scheduling_timezone(self.db, org)
        dates = local_and_utc_dates(event.start_datetime, tz)
        legacy = (
            (
                await self.db.execute(
                    select(TrainingRecord)
                    .where(TrainingRecord.organization_id == org)
                    .where(TrainingRecord.source_event_id.is_(None))
                    .where(TrainingRecord.user_id.in_(legacy_users))
                    .where(TrainingRecord.course_name == old_title)
                    .where(TrainingRecord.status != TrainingStatus.CANCELLED)
                    .where(
                        or_(
                            TrainingRecord.scheduled_date.in_(dates),
                            TrainingRecord.completion_date.in_(dates),
                        )
                    )
                    .with_for_update()
                )
            )
            .scalars()
            .all()
        )
        stamped = set()
        for record in legacy:
            user_id = str(record.user_id)
            if user_id in stamped:
                continue
            stamped.add(user_id)
            record.source_event_id = str(event.id)
            record.course_name = new_title
            record.updated_at = now
            renamed += 1
        return renamed

    async def reverse_event_pipeline_credit(
        self,
        session_ref: Tuple[str, Optional[str]],
        organization_id: Any,
        user_ids: Optional[Set[str]] = None,
    ) -> None:
        """Reverse the program credit a session gave, after the caller's commit.

        ``user_ids`` None reverses everything the session credited (the event
        is gone or no longer training); otherwise only those members'. Failures
        are logged: the records are already voided and durable, and a pipeline
        that could not be unwound is visible and correctable, where refusing
        the whole removal would not be.
        """
        from app.models.training import ProgressCreditSource
        from app.services.training_program_service import TrainingProgramService

        session_id, program_id = session_ref
        program_service = TrainingProgramService(self.db)
        try:
            if user_ids is None:
                await program_service.reverse_credits_for_source(
                    organization_id=organization_id,
                    source_id=session_id,
                    source_type=ProgressCreditSource.TRAINING_SESSION,
                )
                return
            reference = SimpleNamespace(id=session_id, program_id=program_id)
            for user_id in sorted(user_ids):
                await self._revoke_pipeline_credit_for_user(
                    program_service=program_service,
                    user_id=user_id,
                    training_session=reference,
                    organization_id=organization_id,
                    verified_by=None,
                    source_type=ProgressCreditSource.TRAINING_SESSION,
                )
        except Exception:
            logger.exception(
                "Failed to reverse pipeline credit for training session {}", session_id
            )

    async def reopen_for_event(
        self, event: Event, organization_id: UUID | str, now: datetime
    ) -> None:
        """Reopen the event's session alongside the event's attendance.

        The event lock is the authority; the session's flag follows it. Any
        approval still pending was issued against numbers the reopen exists to
        correct, so its link is expired — finalizing again issues a fresh one.
        Records are left as they are: the next finalize updates them in place.
        Never commits; the caller's reopen does.
        """
        training_session, pending = await self.lock_for_event_finalize(
            event, organization_id
        )
        if training_session is None:
            return
        self._supersede(pending, now)
        training_session.is_finalized = False
        training_session.finalized_at = None
        training_session.finalized_by = None
        training_session.updated_at = now

    async def after_event_attendance_recorded(
        self,
        credit: EventTrainingCredit,
        organization_id: UUID | str,
        actor: UUID | str | None,
        can_manage_training: bool,
    ) -> None:
        """The steps that must wait for finalize's commit.

        Pipeline credit and its reversal commit internally, so they cannot run
        inside the transaction holding the event lock. Each step logs its own
        failure: the records and the lock are already durable, and one failing
        member's pipeline must not take the rest with it.
        """
        from app.models.training import ProgressCreditSource
        from app.services.training_program_service import TrainingProgramService

        # Keyed on the session alone: a member dropped from the roster loses
        # the credit this session gave them in any program, including one the
        # session was linked to before a reopen changed it.
        if credit.session_id and credit.removed_user_ids and actor:
            program_service = TrainingProgramService(self.db)
            reference = SimpleNamespace(id=credit.session_id)
            for user_id in sorted(credit.removed_user_ids):
                try:
                    await self._revoke_pipeline_credit_for_user(
                        program_service=program_service,
                        user_id=user_id,
                        training_session=reference,
                        organization_id=organization_id,
                        verified_by=actor,
                        source_type=ProgressCreditSource.TRAINING_SESSION,
                    )
                except Exception:
                    logger.exception(
                        "Failed to revoke pipeline credit for removed attendee {}",
                        user_id,
                    )
            await self.db.commit()

        if actor and (credit.pipeline_updates or credit.sweep_session_id):
            try:
                await self._apply_pipeline_updates(
                    credit.pipeline_updates,
                    organization_id,
                    actor,
                    can_manage_training,
                    session_id=credit.sweep_session_id,
                )
            except Exception:
                logger.exception(
                    "Failed to apply pipeline credit for session {}", credit.session_id
                )

        if credit.notify and actor:
            await self._notify_training_officers(**credit.notify)

    async def get_approval_summary_for_event(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        include_token: bool,
    ) -> Optional[Dict[str, Any]]:
        """Where this event's training approval stands, or None if it has none.

        A pending, unexpired approval is the one that matters and wins;
        otherwise the most recent. The token is the approval link's secret and
        is returned only for a pending, unexpired approval and only when the
        caller may approve.
        """
        session = await self.get_session_by_event(event_id, organization_id)
        if session is None:
            return None
        result = await self.db.execute(
            select(TrainingApproval)
            .where(TrainingApproval.training_session_id == session.id)
            .where(TrainingApproval.organization_id == str(organization_id))
            .order_by(TrainingApproval.created_at.desc())
        )
        approvals = list(result.scalars().all())
        if not approvals:
            return None

        now = datetime.now(timezone.utc)

        def _expired(approval: TrainingApproval) -> bool:
            expires = EventService._as_utc(approval.token_expires_at)
            return expires is not None and now > expires

        chosen = next(
            (
                a
                for a in approvals
                if a.status == ApprovalStatus.PENDING and not _expired(a)
            ),
            approvals[0],
        )
        # The newest finalize credited nobody (record_event_attendance leaves an
        # empty approval for exactly this): there is nothing approved or
        # awaited to report, and an older approval would describe credit that
        # has since been taken back. "Newest" is by a one-second created_at, so
        # a reopen and re-finalize inside the second of the first finalize
        # would tie; nothing here depends on it but this display.
        if not chosen.attendee_data and chosen.status != ApprovalStatus.PENDING:
            return None
        status_value = getattr(chosen.status, "value", chosen.status)
        pending_and_live = chosen.status == ApprovalStatus.PENDING and not _expired(
            chosen
        )
        return {
            "approval_id": chosen.id,
            "status": status_value,
            "approval_deadline": chosen.approval_deadline,
            "approved_at": chosen.approved_at,
            "attendee_count": len(chosen.attendee_data or []),
            "expired": _expired(chosen),
            "token": (
                chosen.approval_token if include_token and pending_and_live else None
            ),
        }

    async def _notify_training_officers(
        self,
        organization_id: UUID,
        event_title: str,
        event_start: datetime,
        course_name: str,
        approval_token: str,
        attendee_count: int,
        approval_deadline: datetime,
        finalized_by: UUID,
        event: Optional[Event] = None,
    ) -> None:
        """
        Send email notifications to training officers about pending approval.
        """
        from app.models.user import user_roles
        from app.services.email_policy import (
            EmailKind,
            department_required_kinds,
            recipients_for,
        )
        from app.services.email_service import EmailService

        try:
            # Get training officer role
            role_result = await self.db.execute(
                select(Role)
                .where(Role.slug == ROLE_TRAINING_OFFICER)
                .where(Role.organization_id == str(organization_id))
            )
            training_officer_role = role_result.scalar_one_or_none()

            if not training_officer_role:
                # No training officer role configured, skip notification
                return

            # Get users with training officer role
            users_result = await self.db.execute(
                select(User)
                .join(user_roles, User.id == user_roles.c.user_id)
                .where(user_roles.c.position_id == training_officer_role.id)
                .where(User.organization_id == str(organization_id))
                # A former or suspended member keeps the position row.
                .where(User.status.in_(ACTIVE_ACCOUNT_STATUSES))
                .where(User.deleted_at.is_(None))
            )
            training_officers = list(users_result.scalars().all())
            if event is not None and event.is_restricted:
                keep = set(
                    await EventAudienceService(self.db).keep_audience(
                        event, (o.id for o in training_officers)
                    )
                )
                training_officers = [o for o in training_officers if str(o.id) in keep]

            if not training_officers:
                return

            # Load organization for org-specific email settings
            from app.models.user import Organization

            org_result = await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
            org = org_result.scalar_one_or_none()

            # Get officer emails
            to_emails = [
                officer.email
                for officer in recipients_for(
                    training_officers,
                    EmailKind.TRAINING_DUTIES,
                    department_required_kinds(org),
                )
                if officer.email
            ]

            if not to_emails:
                return

            # Get submitter name
            submitter_result = await self.db.execute(
                select(User).where(User.id == str(finalized_by))
            )
            submitter = submitter_result.scalar_one_or_none()
            submitter_name = submitter.display_name if submitter else None

            # Build approval URL
            approval_url = f"{settings.FRONTEND_URL}/training/approve/{approval_token}"

            # Send email
            email_service = EmailService(organization=org)
            await email_service.send_training_approval_request(
                to_emails=to_emails,
                event_title=event_title,
                course_name=course_name,
                event_date=event_start,
                approval_url=approval_url,
                attendee_count=attendee_count,
                approval_deadline=approval_deadline,
                submitter_name=submitter_name,
                db=self.db,
                organization_id=str(organization_id),
            )

        except Exception as e:
            # Log error but don't fail the finalization
            logger.error(f"Failed to send training officer notification: {e}")

    async def get_training_approval_by_token(
        self,
        token: str,
        organization_id: UUID | str,
    ) -> Tuple[Optional[dict], Optional[str]]:
        """
        Get training approval by token for approval page

        The approval response contains attendee PII (names, emails), so the
        lookup is scoped to the caller's organization — the token is not a
        standalone authorization boundary (see submit_training_approval).

        Returns: (approval_data, error_message)
        """
        approval_result = await self.db.execute(
            select(TrainingApproval).where(
                TrainingApproval.approval_token == token,
                TrainingApproval.organization_id == str(organization_id),
            )
        )
        approval = approval_result.scalar_one_or_none()

        if not approval:
            return None, "Invalid approval link"

        # Check if token is expired
        token_exp = (
            approval.token_expires_at.replace(tzinfo=timezone.utc)
            if approval.token_expires_at.tzinfo is None
            else approval.token_expires_at
        )
        if datetime.now(timezone.utc) > token_exp:
            return None, "This approval link has expired"

        # Get event and training session details. Org-scoped although the ids
        # come from an approval already scoped to the caller's org, so the rule
        # holds by inspection (pitfall #14a).
        event_result = await self.db.execute(
            select(Event).where(
                Event.id == approval.event_id,
                Event.organization_id == str(organization_id),
            )
        )
        event = event_result.scalar_one_or_none()

        session_result = await self.db.execute(
            select(TrainingSession).where(
                TrainingSession.id == approval.training_session_id,
                TrainingSession.organization_id == str(organization_id),
            )
        )
        training_session = session_result.scalar_one_or_none()

        if not event or not training_session:
            return None, "Training session or event not found"

        approval_data = {
            "id": approval.id,
            "training_session_id": approval.training_session_id,
            "event_id": approval.event_id,
            "status": approval.status.value if approval.status else None,
            "approval_deadline": approval.approval_deadline,
            "event_title": event.title,
            "event_start_datetime": event.start_datetime,
            "event_end_datetime": event.end_datetime,
            "course_name": training_session.course_name,
            "credit_hours": training_session.credit_hours,
            "attendees": approval.attendee_data,
            "approved_by": approval.approved_by,
            "approved_at": approval.approved_at,
            "approval_notes": approval.approval_notes,
            "created_at": approval.created_at,
        }

        return approval_data, None

    async def submit_training_approval(
        self,
        token: str,
        attendees: list[AttendeeApprovalData],
        approval_notes: Optional[str],
        approved_by: UUID | str,
        organization_id: UUID | str,
        can_manage_training: bool = False,
    ) -> Tuple[bool, Optional[str]]:
        """
        Submit training approval and update training records

        Returns: (success, error_message)
        """
        # Get approval. The token alone is not an authorization boundary:
        # it travels by email and can leak, so the approving user must
        # belong to the approval's organization. Filtering here (rather
        # than comparing after fetch) also avoids revealing whether a
        # foreign-org token exists. A plain read, for its event and session:
        # the locks below are taken in the order every writer uses.
        found = await self.db.execute(
            select(TrainingApproval.event_id, TrainingApproval.training_session_id)
            .where(TrainingApproval.approval_token == token)
            .where(TrainingApproval.organization_id == str(organization_id))
        )
        ids = found.one_or_none()
        if ids is None:
            return False, "Invalid approval link"
        event_id, session_id = ids

        # Event, session, approval — the order finalize, reopen, cancel and
        # retype lock in. Each of those can make this approval stand for
        # nothing, and whichever commits first, the other sees its outcome:
        # a reopen or re-finalize has expired the link, a cancel or a retype
        # has marked the event, and an approval that won leaves nothing
        # pending for them to void.
        event = (
            await self.db.execute(
                select(Event)
                .where(Event.id == str(event_id))
                .where(Event.organization_id == str(organization_id))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        training_session = (
            await self.db.execute(
                select(TrainingSession)
                .where(TrainingSession.id == str(session_id))
                .where(TrainingSession.organization_id == str(organization_id))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if event is None or training_session is None:
            return False, "Training session or event not found"
        approval = (
            await self.db.execute(
                select(TrainingApproval)
                .where(TrainingApproval.approval_token == token)
                .where(TrainingApproval.organization_id == str(organization_id))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if approval is None:
            return False, "Invalid approval link"

        if approval.status != ApprovalStatus.PENDING:
            return False, "This training session has already been processed"

        # Check if token is expired
        token_exp = (
            approval.token_expires_at.replace(tzinfo=timezone.utc)
            if approval.token_expires_at.tzinfo is None
            else approval.token_expires_at
        )
        if datetime.now(timezone.utc) > token_exp:
            return False, "This approval link has expired"
        # A reopen clears the flag and expires the link together; checked
        # separately so the refusal does not depend on a timestamp alone.
        if not training_session.is_finalized:
            return False, "This approval link has expired"
        if event.is_cancelled or not EventService.event_credits_training(event):
            return False, "This event was cancelled or is no longer a Training event"

        # The roster is the one this approval was issued for, exactly. The
        # request names attendees by user id: without the membership check an
        # approver could write a completed record — and an attendance override
        # — for any member of the organization (XC-1); without the coverage
        # check a partial submission approved the rest into limbo, their
        # in-progress records left with nothing pending to complete them.
        roster = {
            str(entry.get("user_id")): entry
            for entry in (approval.attendee_data or [])
            if isinstance(entry, dict) and entry.get("user_id")
        }
        # An approver may not sign off a roster they appear on. Approved
        # minutes are free-form, so approving one's own entry is awarding
        # oneself whatever credit one types (owner decision, 2026-11-08:
        # instructors may attend, but another officer or the Chief approves).
        # Refused whole rather than per entry: the approval completes every
        # record at once, and leaving one entry pending would strand it.
        if str(approved_by) in roster:
            return (
                False,
                "You are on this roster, so you cannot approve it. Another "
                "training officer or the Chief must approve this training credit.",
            )
        submitted_ids = [str(a.user_id) for a in attendees]
        if any(uid not in roster for uid in submitted_ids):
            return False, "Attendee is not part of this approval"
        if len(submitted_ids) != len(set(submitted_ids)):
            return False, "An attendee is listed more than once"
        if set(submitted_ids) != set(roster):
            return (
                False,
                "Every attendee on this approval must be included; approve 0 "
                "minutes to give a member no credit",
            )
        # Checked here rather than on the schema: AttendeeApprovalData also
        # parses the stored snapshot, where a bound would reject old rows.
        if any(
            a.override_duration_minutes is not None and a.override_duration_minutes < 0
            for a in attendees
        ):
            return False, "Approved minutes cannot be negative"
        if any(
            a.override_check_in_at is not None
            and a.override_check_out_at is not None
            and a.override_check_out_at <= a.override_check_in_at
            for a in attendees
        ):
            return False, "A member's check-out must be after their check-in"

        # Every member approved still has their attendance on the event. One
        # removed since cannot be credited from the officer's figure alone —
        # the roster changed, and finalizing again is what reflects that.
        rsvp_result = await self.db.execute(
            select(EventRSVP)
            .where(EventRSVP.event_id == str(event.id))
            .where(EventRSVP.organization_id == str(organization_id))
            .where(EventRSVP.user_id.in_(sorted(roster)))
        )
        rsvps = {str(r.user_id): r for r in rsvp_result.scalars().all()}
        if set(rsvps) != set(roster):
            return (
                False,
                "A member on this approval is no longer on the event's attendance; "
                "reopen the event's attendance and finalize it again",
            )

        # Update approval record
        approval.status = ApprovalStatus.APPROVED
        approval.approved_by = str(approved_by)
        approval.approved_at = datetime.now(timezone.utc)
        approval.approval_notes = approval_notes
        # The stored roster is the server's, with only what an officer may
        # change taken from the request — a client-sent name or email must not
        # rewrite the record of who attended. mode="json": attendee_data is a
        # JSON column and the engine has no custom serializer, so the UUIDs and
        # datetimes a python-mode dump carries failed every submission at flush.
        approval.attendee_data = [
            {
                **roster[str(a.user_id)],
                **a.model_dump(mode="json", include=set(_APPROVER_EDITABLE_FIELDS)),
            }
            for a in attendees
        ]

        # Update RSVP records with overrides.
        #
        # This writes attendance on an event whose own attendance lock may
        # already be closed, and that is deliberate: the officer approval is
        # the designated correction path for training time, gated on the
        # officer rather than on events.manage. Because it can move a duration
        # after finalize credited one, each corrected RSVP is resynced into the
        # hours ledger below — otherwise the training record shows the
        # officer's number while admin hours keeps the finalized one.
        corrected_rsvps = []
        for attendee in attendees:
            rsvp = rsvps.get(str(attendee.user_id))

            if rsvp:
                if attendee.override_check_in_at is not None:
                    rsvp.override_check_in_at = attendee.override_check_in_at
                if attendee.override_check_out_at is not None:
                    rsvp.override_check_out_at = attendee.override_check_out_at
                if attendee.override_duration_minutes is not None:
                    rsvp.override_duration_minutes = attendee.override_duration_minutes
                elif (
                    attendee.override_check_in_at is not None
                    and attendee.override_check_out_at is not None
                ):
                    # Times without minutes: derive the duration from them, as
                    # Edit Times does, so the RSVP and the record it feeds agree.
                    span = (
                        attendee.override_check_out_at - attendee.override_check_in_at
                    ).total_seconds() / 60
                    rsvp.override_duration_minutes = max(0, int(span))

                rsvp.overridden_by = str(approved_by)
                rsvp.overridden_at = datetime.now(timezone.utc)
                corrected_rsvps.append(rsvp)

        # Create/Update TrainingRecords with final hours and mark as completed.
        # Do this BEFORE committing so that approval + records are atomic.
        # If _finalize_training_records fails, the entire transaction rolls back.
        try:
            pipeline_updates = await self._finalize_training_records(
                approval=approval,
                attendees=attendees,
                approved_by=approved_by,
            )
            await self.db.commit()
        except Exception:
            await self.db.rollback()
            raise

        # Feed the pipeline after the approval+records commit — the real updater
        # commits internally, so it must run outside the atomic block above.
        await self._apply_pipeline_updates(
            pipeline_updates,
            organization_id,
            approved_by,
            can_manage_training,
            session_id=str(approval.training_session_id),
        )

        await self._resync_admin_hours(
            approval.event_id, organization_id, corrected_rsvps
        )

        return True, None

    async def _finalize_training_records(
        self,
        approval: TrainingApproval,
        attendees: list[AttendeeApprovalData],
        approved_by: UUID | str | None,
        credited_minutes: Optional[Dict[str, int]] = None,
    ) -> List[Tuple[str, str, str, float, str]]:
        """
        Create or update TrainingRecords for all approved attendees.

        Every record written here carries ``source_event_id``: it is the credit
        for this event, and finalizing again after a reopen updates that same
        row. A row from before the source existed (a member's own check-in
        started it, or a pre-upgrade finalize completed it) is adopted by the
        course name and the event's day and stamped.

        Minutes come from ``credited_minutes`` when the event's finalize
        supplies them — the credited-minutes rule applied to each RSVP. An
        officer approving on the approval page supplies the approved figure as
        the attendee's override instead; with neither, the RSVP is read and the
        same rule applied. An attendee with nothing to credit has any record
        this event wrote voided rather than kept at stale hours.

        Returns a list of ``(user_id, program_id, requirement_id, hours)`` pipeline
        updates for program-linked sessions. These are NOT applied here — the real
        progress updater commits internally, so the caller applies them via
        ``_apply_pipeline_updates`` after its own approval+records commit.
        """
        pipeline_updates: List[Tuple[str, str, str, float, str]] = []
        completed_records: List[Any] = []
        recredited: List[TrainingRecord] = []
        # Courses whose qualification has to be recomputed because a record
        # stopped pointing at them (the session's course was cleared or
        # changed).
        detached_courses: List[Tuple[str, str]] = []

        # Get training session details
        session_result = await self.db.execute(
            select(TrainingSession)
            .options(selectinload(TrainingSession.course))
            .where(TrainingSession.id == approval.training_session_id)
        )
        training_session = session_result.scalar_one_or_none()

        if not training_session:
            return pipeline_updates

        # Get event details for dates
        event_result = await self.db.execute(
            select(Event).where(Event.id == approval.event_id)
        )
        event = event_result.scalar_one_or_none()

        if not event:
            return pipeline_updates

        organization_id = str(training_session.organization_id)
        event_id = str(approval.event_id)

        # A record's date is the session's day on the department's calendar:
        # the event's UTC date is already tomorrow for an evening session, which
        # filed an 8 PM drill on the 31st under the next month's compliance.
        # Records written before that carry the UTC date, so lookups accept both.
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        event_dates = local_and_utc_dates(event.start_datetime, tz)
        event_date = event_dates[0]

        # A session marked ineligible for certification still creates records
        # (members keep general credit) but never feeds pipeline/certificate
        # requirements — skip resolving them entirely.
        feeds_certificate = getattr(
            training_session, "counts_toward_certification", True
        )

        # When a session is tied to a program + category (but no explicit
        # requirement), resolve the program's requirements in that category once,
        # so attendance advances them too. Same for everyone on this session.
        category_requirement_ids: List[str] = []
        if (
            feeds_certificate
            and training_session.program_id
            and training_session.category_id
            and not training_session.requirement_id
        ):
            category_requirement_ids = await self._resolve_category_requirement_ids(
                training_session.program_id,
                training_session.category_id,
                training_session.phase_id,
            )

        course_code = getattr(training_session, "course_code", None) or (
            training_session.course.code if training_session.course else None
        )
        # The form's certification settings, on every record the session writes.
        # The session holds the course's own renewal period when the form left
        # it blank.
        expires_on = (
            add_months(event_date, training_session.expiration_months)
            if training_session.expiration_months
            else None
        )
        issuing_agency = (
            training_session.issuing_agency
            if training_session.issues_certification
            else None
        )
        credit_hours = float(training_session.credit_hours or 0)
        # The record's column is shorter than the event's.
        location = (getattr(event, "location", None) or "")[:255] or None
        now = datetime.now(timezone.utc)
        earlier_credited = await self._earlier_approved_user_ids(
            str(training_session.id),
            organization_id,
            exclude_approval_id=str(approval.id) if approval.id else None,
        )

        for attendee in attendees:
            user_id = str(attendee.user_id)
            minutes: Optional[int]
            if credited_minutes is not None and user_id in credited_minutes:
                minutes = credited_minutes[user_id]
            elif attendee.override_duration_minutes is not None:
                minutes = max(0, int(attendee.override_duration_minutes))
            else:
                rsvp_result = await self.db.execute(
                    select(EventRSVP)
                    .where(EventRSVP.event_id == event_id)
                    .where(EventRSVP.user_id == user_id)
                    .where(EventRSVP.organization_id == organization_id)
                )
                rsvp = rsvp_result.scalar_one_or_none()
                minutes = (
                    EventService.credited_minutes(
                        event, rsvp, EventService.effective_end(event)
                    )
                    if rsvp is not None
                    else None
                )

            if not minutes or minutes <= 0:
                await self.void_event_records(
                    event_id,
                    organization_id,
                    event_title=getattr(event, "title", None),
                    only_user_ids={user_id},
                )
                continue

            hours_completed = round(minutes / 60.0, 2)

            existing_record = await self._adoptable_event_record(
                EventService.event_training_record_query(
                    organization_id,
                    user_id,
                    event_id,
                    adopt_course_name=training_session.course_name,
                    dates=event_dates,
                    lock=True,
                ),
                earlier_finalize_credited=user_id in earlier_credited,
            )

            if existing_record:
                if self._credit_differs(existing_record, event_date, minutes):
                    recredited.append(existing_record)
                existing_record.source_event_id = event_id
                existing_record.hours_completed = hours_completed
                existing_record.scheduled_date = event_date
                existing_record.completion_date = event_date
                existing_record.status = TrainingStatus.COMPLETED
                # A record this event's credit was withdrawn from, credited
                # again (void_event_records): its withdrawal note no longer holds.
                existing_record.void_reason = None
                # Carry the session's current details across too. Reopening is
                # what makes this reachable: a leader corrects a session filed
                # against the wrong category or course, re-finalizes, and the
                # screen says it worked — while the member's stored record kept
                # the old one and kept reporting under it.
                existing_record.course_name = training_session.course_name
                existing_record.course_code = course_code
                existing_record.training_type = (
                    training_session.training_type or TrainingType.CONTINUING_EDUCATION
                )
                existing_record.category_id = (
                    str(training_session.category_id)
                    if training_session.category_id
                    else None
                )
                # Moved off a course — cleared, or switched to another — the
                # old course's qualification is recomputed without this record,
                # or the member keeps a credential nothing supports any more.
                old_course_id = (
                    str(existing_record.course_id)
                    if existing_record.course_id
                    else None
                )
                new_course_id = (
                    str(training_session.course_id)
                    if training_session.course_id
                    else None
                )
                if old_course_id and old_course_id != new_course_id:
                    detached_courses.append((user_id, old_course_id))
                existing_record.course_id = new_course_id
                existing_record.credit_hours = credit_hours
                existing_record.instructor = training_session.instructor
                existing_record.location = location
                # A blank here leaves an officer's own entry on the record.
                if expires_on and existing_record.expiration_date != expires_on:
                    existing_record.expiration_date = expires_on
                    restart_expiry_alerts(existing_record)
                if issuing_agency:
                    existing_record.issuing_agency = issuing_agency
                existing_record.updated_at = now
                completed_records.append(existing_record)
            else:
                training_record = TrainingRecord(
                    organization_id=organization_id,
                    user_id=user_id,
                    source_event_id=event_id,
                    course_id=(
                        str(training_session.course_id)
                        if training_session.course_id
                        else None
                    ),
                    category_id=(
                        str(training_session.category_id)
                        if training_session.category_id
                        else None
                    ),
                    course_name=training_session.course_name,
                    course_code=course_code,
                    training_type=training_session.training_type
                    or TrainingType.CONTINUING_EDUCATION,
                    scheduled_date=event_date,
                    completion_date=event_date,
                    hours_completed=hours_completed,
                    credit_hours=credit_hours,
                    status=TrainingStatus.COMPLETED,
                    instructor=training_session.instructor,
                    location=location,
                    expiration_date=expires_on,
                    issuing_agency=issuing_agency,
                    created_by=str(approved_by) if approved_by else None,
                )
                self.db.add(training_record)
                completed_records.append(training_record)

            # Queue pipeline progress updates to apply AFTER this transaction
            # commits (the real updater commits internally). Only positive hours
            # advance, and only when the session counts toward certification. An
            # explicit requirement link wins; otherwise fan out to the program's
            # requirements matching the session's category.
            if feeds_certificate and training_session.program_id:
                if training_session.requirement_id:
                    pipeline_updates.append(
                        (
                            user_id,
                            str(training_session.program_id),
                            str(training_session.requirement_id),
                            hours_completed,
                            str(training_session.id),
                        )
                    )
                else:
                    for req_id in category_requirement_ids:
                        pipeline_updates.append(
                            (
                                user_id,
                                str(training_session.program_id),
                                req_id,
                                hours_completed,
                                str(training_session.id),
                            )
                        )

        # Grant the qualifications these completions certify. Approving
        # attendance is the ordinary way a scheduled class becomes a completed
        # record, so a course carrying ``grants_qualification`` has to confer it
        # here too -- otherwise the credential is recorded and the member is
        # still not cleared for the seat it qualifies them for.
        #
        # Flushed rather than committed, and no exception is swallowed: this
        # runs inside the caller's approval+records transaction, and a failure
        # here should roll the whole thing back rather than finalize attendance
        # against a half-written qualification.
        if completed_records or detached_courses:
            from app.services.qualification_service import QualificationService

            await self.db.flush()
            qualifications = QualificationService(self.db)
            for completed in completed_records:
                await qualifications.sync_from_training_record(completed)
            # A record that no longer names a course no longer supports the
            # qualification that course confers; recompute it without them.
            # After the flush above, so the recompute sees the record moved.
            for user_id, course_id in detached_courses:
                await qualifications.sync_from_training_record(
                    SimpleNamespace(
                        organization_id=organization_id,
                        user_id=user_id,
                        course_id=course_id,
                    )
                )

        await self._weigh_signups_again(organization_id, recredited)

        # A member who already holds this class from a self-report or a
        # hand-entered record is flagged for an officer, never merged.
        await flag_duplicate_credit(
            self.db,
            completed_records,
            event_title=getattr(event, "title", None),
            dates=event_dates,
            organization_id=organization_id,
        )

        # NOTE: Callers are responsible for commit/rollback to keep approval +
        # record creation atomic; they apply the returned pipeline updates only
        # after that commit succeeds.
        return pipeline_updates

    async def _resolve_category_requirement_ids(
        self, program_id: str, category_id: str, phase_id: Optional[str]
    ) -> List[str]:
        """HOURS requirement ids in ``program_id`` whose training requirement is
        tagged with ``category_id`` and belongs to ``phase_id`` — used to advance
        category-linked (rather than requirement-linked) sessions. A null phase
        only matches program-level requirements, never requirements in a phase.

        Restricted to HOURS requirements on purpose: a session credits *hours*,
        so fanning those hours out to a COURSES/SHIFTS/CALLS requirement would
        misread e.g. 3.5 hours as 3.5 courses. Non-hours requirements must be
        satisfied by an explicit requirement link on the session, a skills test,
        or officer sign-off — never by a category-matched hours feed."""
        from app.models.training import ProgramRequirement

        result = await self.db.execute(
            select(ProgramRequirement.requirement_id)
            .join(
                TrainingRequirement,
                ProgramRequirement.requirement_id == TrainingRequirement.id,
            )
            .where(
                ProgramRequirement.program_id == str(program_id),
                ProgramRequirement.phase_id
                == (str(phase_id) if phase_id is not None else None),
                json_array_contains(TrainingRequirement.category_ids, category_id),
                TrainingRequirement.requirement_type == RequirementType.HOURS,
            )
        )
        return [row[0] for row in result.all()]

    async def _apply_pipeline_updates(
        self,
        updates: List[Tuple[str, str, str, float, str]],
        organization_id: UUID | str,
        verified_by: UUID | str,
        can_manage_training: bool = False,
        session_id: Optional[str] = None,
    ) -> None:
        """Apply queued session→pipeline progress updates after the approval has
        committed. Each update commits independently; a failure on one is logged
        and never blocks the others (the training records are already saved).

        Then sweep: anything this session previously credited that it no longer
        feeds is reversed. Restating only the current destinations is not
        enough on a re-finalize, because a reopen can change where the session
        points. Correcting its program, requirement or category linkage moves
        the credit to different requirement rows with different ``progress_id``
        values, leaving the old ones standing and the member counted twice; and
        correcting a member down to zero hours never queues an update at all
        (the queue is gated on positive hours), so their previous credit would
        otherwise survive the correction untouched.
        """
        credited_progress_ids: set = set()
        session_ids: set = set()
        all_resolved = True
        for user_id, program_id, requirement_id, hours, update_session_id in updates:
            session_ids.add(str(update_session_id))
            progress_id, resolved = await self._apply_pipeline_progress(
                user_id=user_id,
                program_id=program_id,
                requirement_id=requirement_id,
                hours_completed=hours,
                organization_id=organization_id,
                verified_by=verified_by,
                session_id=update_session_id,
                can_manage_training=can_manage_training,
            )
            if progress_id:
                credited_progress_ids.add(str(progress_id))
            if not resolved:
                all_resolved = False

        if session_id:
            session_ids.add(str(session_id))
        if not session_ids:
            return

        # The sweep reverses everything outside ``credited_progress_ids``, so it
        # is only safe while that set is the complete picture of what this
        # session still feeds. One unresolved update means it is not, and the
        # two failure directions are not equally bad: leaving stale credit
        # standing is visible and correctable on the next re-finalize, whereas
        # revoking live credit because an update errored is silent and takes
        # away hours the member actually earned. An events.manage caller
        # without training.manage hits this deterministically on every
        # attendee they do not own, which would otherwise turn one refused
        # correction into a wholesale revocation.
        if not all_resolved:
            logger.warning(
                "Skipping stale-credit reconciliation for session(s) {}: "
                "at least one pipeline update could not be resolved, so the "
                "current destination set is incomplete",
                ", ".join(sorted(session_ids)),
            )
            return

        from app.models.training import ProgressCreditSource
        from app.services.training_program_service import TrainingProgramService

        program_service = TrainingProgramService(self.db)
        for session_id in session_ids:
            try:
                await program_service.reverse_credits_for_source_except(
                    organization_id=organization_id,
                    source_id=session_id,
                    keep_progress_ids=credited_progress_ids,
                    source_type=ProgressCreditSource.TRAINING_SESSION,
                    verified_by=verified_by,
                )
            except Exception:
                logger.exception(
                    "Failed to reconcile stale pipeline credit for session {}",
                    session_id,
                )

    async def _resolve_pipeline_enrollment(
        self,
        user_id: str,
        program_id: str,
        session_id: str,
        organization_id: UUID | str,
    ) -> Optional[ProgramEnrollment]:
        """Pick the one enrollment this session's credit belongs to.

        COMPLETED counts as well as ACTIVE. When this session's own credit is
        what carried the member over 100%, the enrollment is no longer active —
        and an active-only lookup would then skip the correction for precisely
        the member whose credit mattered most.
        ``update_enrollment_progress`` already reactivates an enrollment whose
        progress falls back below 100%, so a downward restatement lands
        correctly rather than stranding a completion nobody earned.

        Widening the status filter makes the result ambiguous, though, because
        ``enroll_member`` rejects only an *active* enrollment: a member who
        finished a program and was enrolled in it again holds a COMPLETED row
        and an ACTIVE row at once. A ``scalar_one_or_none()`` over both raises
        ``MultipleResultsFound``, which the caller's except clause swallows into
        "unresolved" — so the re-enrolled member is the one who silently stops
        being credited.

        The order below resolves it. The enrollment already carrying this
        session's credit wins, because a re-finalize is restating its own
        earlier figure and that figure lives on the enrollment it was first
        applied to; moving it to a newer enrollment would rewrite a completed
        program's history. Failing that the active enrollment is the live one
        and takes new credit, and the most recent completed enrollment is used
        only when there is no active one to prefer. The ordering is what makes
        that last tier a decision rather than whatever the database happened to
        return first.
        """
        result = await self.db.execute(
            select(ProgramEnrollment)
            .where(ProgramEnrollment.user_id == str(user_id))
            .where(ProgramEnrollment.program_id == str(program_id))
            .where(ProgramEnrollment.organization_id == str(organization_id))
            .where(
                ProgramEnrollment.status.in_(
                    (EnrollmentStatus.ACTIVE, EnrollmentStatus.COMPLETED)
                )
            )
            .order_by(ProgramEnrollment.enrolled_at.desc())
        )
        enrollments: List[ProgramEnrollment] = list(result.scalars().all())
        if not enrollments:
            return None
        if len(enrollments) == 1:
            return enrollments[0]

        from app.models.training import (
            ProgressCreditSource,
            RequirementProgressCredit,
        )

        credited = await self.db.execute(
            select(RequirementProgress.enrollment_id)
            .join(
                RequirementProgressCredit,
                RequirementProgressCredit.progress_id == RequirementProgress.id,
            )
            .where(
                RequirementProgressCredit.source_type
                == ProgressCreditSource.TRAINING_SESSION,
                RequirementProgressCredit.source_id == str(session_id),
                RequirementProgress.enrollment_id.in_([e.id for e in enrollments]),
            )
        )
        credited_ids = {row[0] for row in credited.all()}
        for enrollment in enrollments:
            if enrollment.id in credited_ids:
                return enrollment

        for enrollment in enrollments:
            if enrollment.status == EnrollmentStatus.ACTIVE:
                return enrollment

        return enrollments[0]

    async def _apply_pipeline_progress(
        self,
        user_id: str,
        program_id: str,
        requirement_id: str,
        hours_completed: float,
        organization_id: UUID | str,
        verified_by: UUID | str,
        session_id: str,
        can_manage_training: bool = False,
    ) -> Tuple[Optional[str], bool]:
        """
        Advance a member's linked pipeline requirement when a program-linked
        training session is approved.

        Returns ``(progress_id, resolved)``. ``progress_id`` is the destination
        this session now feeds, so the caller can tell which credit is current
        and reverse the rest. ``resolved`` says whether that answer is
        trustworthy, and the distinction is what keeps the caller's sweep from
        destroying data: a member with no enrollment or no progress row has no
        destination and is resolved (``(None, True)``) — there is genuinely
        nothing here to keep. A permission refusal or an unexpected error is
        NOT (``(None, False)``): the destination may well still be fed, we
        simply could not confirm it, and a sweep that reads that silence as
        "no longer fed" revokes credit the member earned.

        Routes through ``TrainingProgramService.apply_requirement_credit`` — the
        same real updater shift completion uses, wrapped in the idempotency
        ledger keyed on this session — so the requirement percentage,
        auto-completion, enrollment rollup, and phase advancement all run, and
        re-approving/re-finalizing the same session cannot double-credit the
        member's hours. (This previously hand-mutated ``progress_value`` only,
        leaving the pipeline stuck at 0%.)

        Passes ``restate=True``: a session that was reopened and finalized again
        is correcting its own earlier figure, so the credit is restated rather
        than skipped. Replaying the same hours is still a no-op.
        """
        from app.models.training import ProgressCreditSource
        from app.services.training_program_service import TrainingProgramService

        try:
            enrollment = await self._resolve_pipeline_enrollment(
                user_id=user_id,
                program_id=program_id,
                session_id=session_id,
                organization_id=organization_id,
            )
            if not enrollment:
                return None, True

            # Find the requirement progress row for this enrollment
            progress_result = await self.db.execute(
                select(RequirementProgress)
                .where(RequirementProgress.enrollment_id == enrollment.id)
                .where(RequirementProgress.requirement_id == str(requirement_id))
            )
            progress = progress_result.scalar_one_or_none()
            if not progress:
                return None, True

            program_service = TrainingProgramService(self.db)
            _, error = await program_service.apply_requirement_credit(
                progress_id=progress.id,
                organization_id=organization_id,
                source_type=ProgressCreditSource.TRAINING_SESSION,
                source_id=str(session_id),
                units=float(hours_completed),
                verified_by=verified_by,
                applied_by=verified_by,
                # Session lifecycle routes require events.manage, not
                # training.manage. Carry the real actor into the progress
                # updater so an event manager is never elevated to a trusted
                # system caller for training-pipeline writes.
                acting_user_id=verified_by,
                can_manage=can_manage_training,
                # A re-finalize after a reopen is a correction, not a replay.
                # Without this the ledger's idempotency swallows the new figure
                # and the pipeline keeps the hours from the first finalize while
                # the training record shows the corrected ones.
                restate=True,
            )
            if error:
                logger.error(
                    f"Session pipeline feed failed: user={user_id} "
                    f"requirement={requirement_id}: {error}"
                )
                return None, False
            return str(progress.id), True
        except Exception as e:
            logger.error(f"Failed to apply session pipeline progress: {e}")
            return None, False
