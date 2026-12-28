"""
Course Cohort Service

Turns a course syllabus into a real, running class schedule.

A cohort is one run of a multi-class course — "Recruit School — Fall 2026",
starting 2026-09-08. Generating it walks the course's syllabus, converts each
class's relative timing into concrete UTC datetimes, and creates an Event plus a
linked TrainingSession for each. Students then see the classes on their
calendar, check in through the existing QR flow, and the resulting hours feed
the training pipeline through machinery that already exists.

Two design points worth knowing before editing this file:

* **The cohort class row is the stable identity.** The Event and TrainingSession
  are its current realization. Keeping them separate is what lets a class be
  rescheduled or cancelled without losing the cohort's record of it, and what
  makes regeneration idempotent (see ``uq_cohort_class_source``).
* **Generation is one transaction.** Every session is created with
  ``commit=False`` so a failure half-way cannot leave a cohort with seven of
  fifteen classes booked.
"""

import copy
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence, Tuple
from uuid import UUID
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.event_audience import INCLUDE_RESTRICTED, conflict_titles
from app.models.event import Event, EventRSVP, RSVPStatus
from app.models.location import Location
from app.models.training import (
    CohortClassStatus,
    CohortMemberStatus,
    CohortMissedClass,
    CohortStatus,
    CourseClass,
    CourseCohort,
    CourseCohortClass,
    CourseCohortMember,
    EnrollmentStatus,
    MissedClassResolution,
    ProgramEnrollment,
    ProgramPhase,
    TrainingCategory,
    TrainingCourse,
    TrainingProgram,
    TrainingRecord,
    TrainingRequirement,
    TrainingSession,
    TrainingStatus,
    TrainingType,
)
from app.models.user import Organization, User
from app.schemas.course_cohort import (
    CohortAdHocClassCreate,
    CohortClassOverride,
    CohortClassReschedule,
    CohortMakeupCreate,
    CohortMemberAdd,
    CohortSchedulePreviewRequest,
    CohortShiftRequest,
    CourseCohortCreate,
    CourseCohortUpdate,
)
from app.schemas.event import EventUpdate
from app.schemas.training_program import ProgramEnrollmentCreate
from app.schemas.training_session import TrainingSessionCreate
from app.services.attendance_waiver_service import add_months
from app.services.event_audience_service import hidden_event_ids
from app.services.event_service import (
    EventService,
    attendance_is_finalized,
    attendance_locked_error,
)
from app.services.imported_signup_service import ImportedSignupService
from app.services.location_service import LocationService
from app.services.separation_of_duties import assert_different_person
from app.utils.model_updates import apply_updates
from app.utils.org_scoping import assert_in_org
from app.utils.org_timezone import local_date, resolve_scheduling_timezone
from app.utils.scheduling_dates import (
    DEFAULT_TIMEZONE,
    class_length_minutes,
    resolve_class_datetimes,
    us_federal_holidays_between,
)

# Bounds the generation transaction. A syllabus longer than this is a data-entry
# mistake, not a course.
MAX_GENERATED_CLASSES = 200

PRIVATE_MAKEUP_REFUSAL = (
    "A class held as a private meeting has no make-up session; credit it instead."
)

PRIVATE_CLASS_REFUSAL = (
    "This includes a private meeting you cannot see, so only an events "
    "manager can change it."
)


def _shift_local_days(value: datetime, delta: timedelta, tz: ZoneInfo) -> datetime:
    """Move a stored UTC instant by whole days of *local* time.

    A weather delay moves a 19:00 class to 19:00 on a later date. Adding the
    delta to the UTC instant instead moves it by exact elapsed hours, so a
    shift that crosses a DST transition lands an hour out — a 19:00 class
    becomes 18:00 after the November change and 20:00 after the March one.
    `resolve_class_datetimes` already builds every generated class this way
    (local wall clock first, convert second); this keeps rescheduling on the
    same footing rather than quietly undoing it.

    Arithmetic on an aware datetime is applied to its naive fields and leaves
    the zone alone, so adding the delta in `tz` preserves the wall clock and
    the conversion back to UTC picks up whichever offset the new date is in.

    A value read back from the driver is naive and already UTC (MySQL
    ``datetime`` carries no offset); one built in Python is usually aware.
    Both arrive here, so the shape is normalized rather than assumed.
    """
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return (value.astimezone(tz) + delta).astimezone(timezone.utc)


def _as_utc(value: datetime) -> datetime:
    """MySQL DATETIME reads back naive; comparing it with an aware value raises."""
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def shown_class_status(
    cohort_class: CourseCohortClass, now: datetime
) -> CohortClassStatus:
    """The status a screen shows. Nothing stores "completed" when a class is
    held, so one still marked scheduled after it ended reads as completed."""
    if (
        cohort_class.status == CohortClassStatus.SCHEDULED
        and _as_utc(cohort_class.scheduled_end) <= now
    ):
        return CohortClassStatus.COMPLETED
    return cohort_class.status


def shown_cohort_status(
    cohort: CourseCohort,
    first_start: Optional[datetime],
    last_end: Optional[datetime],
    now: datetime,
) -> CohortStatus:
    """The status a screen shows: a running cohort's follows its classes, for
    the same reason. A draft, cancelled or closed one is what was set."""
    if cohort.status not in (CohortStatus.SCHEDULED, CohortStatus.IN_PROGRESS):
        return cohort.status
    if first_start is None or last_end is None:
        return cohort.status
    if _as_utc(last_end) <= now:
        return CohortStatus.COMPLETED
    if _as_utc(first_start) <= now:
        return CohortStatus.IN_PROGRESS
    return CohortStatus.SCHEDULED


def _shown_cohort_status_clause(
    wanted: CohortStatus, first_start: Any, last_end: Any, now: datetime
) -> ColumnElement[bool]:
    """``shown_cohort_status(...) == wanted`` in SQL, for the list's filter."""
    stored = CourseCohort.status == wanted
    if wanted in (CohortStatus.DRAFT, CohortStatus.CANCELLED):
        return stored
    running = CourseCohort.status.in_(
        [CohortStatus.SCHEDULED, CohortStatus.IN_PROGRESS]
    )
    if wanted == CohortStatus.COMPLETED:
        return or_(stored, and_(running, last_end <= now))
    if wanted == CohortStatus.IN_PROGRESS:
        begun = and_(running, first_start <= now, last_end > now)
    else:
        begun = and_(running, first_start > now)
    return or_(begun, and_(stored, first_start.is_(None)))


def _counts_toward_certification(value: Optional[bool]) -> bool:
    """Resolve the certification flag, treating an unset value as "counts".

    SQLAlchemy column defaults are applied at INSERT, so a row that has not
    been flushed yet reads ``None`` rather than the column's ``True``. Copying
    that ``None`` straight onto the session payload would fail validation, so
    the default is applied here instead of relying on the column.
    """
    return True if value is None else bool(value)


class CourseCohortService:
    """Service for generating and managing course cohorts"""

    def __init__(self, db: AsyncSession):
        self.db = db
        # Enrolled by this call and not yet told: the notice waits for the
        # transaction that enrolls them to commit.
        self._new_enrollment_ids: List[str] = []

    # ── lookups (all org-scoped) ─────────────────────────────────────

    async def _get_org_timezone(self, organization_id: UUID | str) -> str:
        """The organization's IANA timezone, used to resolve wall-clock times."""
        result = await self.db.execute(
            select(Organization.timezone).where(Organization.id == str(organization_id))
        )
        return result.scalar_one_or_none() or DEFAULT_TIMEZONE

    async def _get_course(
        self, course_id: UUID | str, organization_id: UUID | str
    ) -> Optional[TrainingCourse]:
        result = await self.db.execute(
            select(TrainingCourse).where(
                TrainingCourse.id == str(course_id),
                TrainingCourse.organization_id == str(organization_id),
            )
        )
        training_course: Optional[TrainingCourse] = result.scalar_one_or_none()
        return training_course

    async def get_cohort(
        self, cohort_id: UUID, organization_id: UUID | str
    ) -> Optional[CourseCohort]:
        result = await self.db.execute(
            select(CourseCohort).where(
                CourseCohort.id == str(cohort_id),
                CourseCohort.organization_id == str(organization_id),
            )
        )
        course_cohort: Optional[CourseCohort] = result.scalar_one_or_none()
        return course_cohort

    async def _get_cohort_class(
        self,
        cohort_class_id: UUID,
        organization_id: UUID | str,
        cohort_id: Optional[UUID] = None,
    ) -> Optional[CourseCohortClass]:
        conditions = [
            CourseCohortClass.id == str(cohort_class_id),
            CourseCohortClass.organization_id == str(organization_id),
        ]
        if cohort_id is not None:
            conditions.append(CourseCohortClass.cohort_id == str(cohort_id))
        result = await self.db.execute(select(CourseCohortClass).where(*conditions))
        course_cohort_class: Optional[CourseCohortClass] = result.scalar_one_or_none()
        return course_cohort_class

    async def _syllabus(
        self, course_id: UUID, organization_id: UUID | str
    ) -> List[Tuple[CourseClass, Optional[TrainingCourse]]]:
        # Org predicate on the JOIN — see the matching note in
        # course_syllabus_service.list_classes. Keeps a foreign catalog course
        # out of the generated cohort's class titles.
        result = await self.db.execute(
            select(CourseClass, TrainingCourse)
            .outerjoin(
                TrainingCourse,
                (CourseClass.class_course_id == TrainingCourse.id)
                & (TrainingCourse.organization_id == str(organization_id)),
            )
            .where(
                CourseClass.course_id == str(course_id),
                CourseClass.organization_id == str(organization_id),
                CourseClass.active.is_(True),
            )
            .order_by(CourseClass.sequence)
        )
        return [(row[0], row[1]) for row in result.all()]

    @staticmethod
    def _class_location(
        course_class: CourseClass,
        cohort_location_id: Optional[UUID],
        override: Optional[CohortClassOverride],
    ) -> Tuple[Optional[str], Optional[str]]:
        """The room a generated class books, and where that choice came from.

        An officer's per-class pick in the wizard wins; then the syllabus row's
        own room (a live-fire class that always runs at the burn building);
        then the cohort's room. One definition, shared by the preview and by
        generation, so the room the preview conflict-checks is the room the
        generated class books.
        """
        if override is not None and override.location_id:
            return str(override.location_id), "class"
        if course_class.location_id:
            return str(course_class.location_id), "syllabus"
        if cohort_location_id:
            return str(cohort_location_id), "cohort"
        return None, None

    async def _assert_locations_in_org(
        self,
        cohort_location_id: Optional[UUID],
        overrides: Sequence[CohortClassOverride],
        organization_id: UUID | str,
    ) -> None:
        if cohort_location_id:
            await assert_in_org(
                self.db, Location, cohort_location_id, organization_id, label="location"
            )
        for override in overrides:
            if override.location_id:
                await assert_in_org(
                    self.db,
                    Location,
                    override.location_id,
                    organization_id,
                    label="location",
                )

    async def _location_names(self, organization_id: UUID | str) -> Dict[str, str]:
        result = await self.db.execute(
            select(Location.id, Location.name).where(
                Location.organization_id == str(organization_id)
            )
        )
        return {str(location_id): name for location_id, name in result.all()}

    # ── preview ──────────────────────────────────────────────────────

    async def preview_schedule(
        self, request: CohortSchedulePreviewRequest, organization_id: UUID | str
    ) -> Dict[str, Any]:
        """Compute the dates a cohort would get, without creating anything.

        Read-only by design: the officer sees every computed date, any date that
        had to move, and any room conflict *before* fifteen events land on the
        department calendar.
        """
        course = await self._get_course(request.course_id, organization_id)
        if not course:
            raise ValueError("Training course not found")

        syllabus = await self._syllabus(request.course_id, organization_id)
        if not syllabus:
            raise ValueError("This course has no classes on its syllabus yet")

        overrides = {str(o.course_class_id): o for o in (request.classes or [])}
        await self._assert_locations_in_org(
            request.location_id, list(overrides.values()), organization_id
        )

        tz_name = await self._get_org_timezone(organization_id)
        org_tz = await resolve_scheduling_timezone(self.db, organization_id)
        location_service = LocationService(self.db)
        location_names = await self._location_names(organization_id)

        classes: List[Dict[str, Any]] = []
        warnings: List[str] = []
        last_date: Optional[date] = None

        for course_class, class_course in syllabus:
            start_utc, end_utc, roll_warning = resolve_class_datetimes(
                start_date=request.start_date,
                day_offset=course_class.day_offset,
                start_time=course_class.start_time,
                duration_minutes=course_class.duration_minutes,
                tz_name=tz_name,
                roll_policy=request.date_roll_policy,
                meeting_days=request.meeting_days,
                blackout_dates=request.blackout_dates,
                default_start_time=request.default_start_time,
                default_duration_minutes=request.default_duration_minutes,
            )

            override = overrides.get(str(course_class.id))
            if override and override.scheduled_start:
                # The officer's own date, so nothing was moved for them.
                roll_warning = None
                start_utc = override.scheduled_start
                end_utc = override.scheduled_end or (
                    start_utc
                    + timedelta(
                        minutes=class_length_minutes(
                            course_class.duration_minutes,
                            request.default_duration_minutes,
                        )
                    )
                )

            class_warnings: List[str] = []
            if roll_warning:
                class_warnings.append(roll_warning)
            if class_course is not None and class_course.active is False:
                class_warnings.append(
                    f'The course "{class_course.name}" is archived — '
                    "reactivate it or pick another course."
                )

            # Resolved exactly as generation resolves it, so a clash reported
            # here is a clash on the room the class will actually book.
            location_id, location_source = self._class_location(
                course_class, request.location_id, override
            )
            if location_id and not (override and override.skip):
                # A preview books nothing, so it neither needs nor should hold
                # the department's booking lock while it walks every class.
                overlapping = await location_service.check_overlapping_events(
                    location_id=location_id,
                    organization_id=str(organization_id),
                    start_datetime=start_utc,
                    end_datetime=end_utc,
                    for_booking=False,
                )
                if overlapping:
                    titles = conflict_titles(overlapping)
                    class_warnings.append(f"Location already booked: {titles}")

            classes.append(
                {
                    "course_class_id": course_class.id,
                    "sequence": course_class.sequence,
                    "title": course_class.title
                    or (class_course.name if class_course else "Class"),
                    "class_course_name": class_course.name if class_course else None,
                    "section_name": course_class.section_name,
                    "scheduled_start": start_utc,
                    "scheduled_end": end_utc,
                    "credit_hours": course_class.credit_hours,
                    "instructor": course_class.instructor,
                    "location_id": location_id,
                    "location_name": (
                        location_names.get(location_id) if location_id else None
                    ),
                    "location_source": location_source,
                    "warnings": class_warnings,
                }
            )
            class_date = local_date(start_utc, org_tz)
            if last_date is None or class_date > last_date:
                last_date = class_date

        if len(classes) > MAX_GENERATED_CLASSES:
            warnings.append(
                f"Only the first {MAX_GENERATED_CLASSES} classes can be generated."
            )

        suggested = us_federal_holidays_between(
            request.start_date, last_date or request.start_date
        )

        return {
            "course_id": course.id,
            "course_name": course.name,
            "start_date": request.start_date,
            "timezone": tz_name,
            "classes": classes,
            "suggested_blackout_dates": [d.isoformat() for d in suggested],
            "warnings": warnings,
        }

    # ── generation ───────────────────────────────────────────────────

    async def create_cohort(
        self,
        data: CourseCohortCreate,
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Tuple[CourseCohort, List[str]]:
        """Generate a cohort: dated classes, optional pipeline, and a roster.

        Everything happens under one transaction. Returns the cohort plus any
        non-fatal warnings (a member who could not be enrolled, a room clash the
        officer chose to accept) so the UI can surface them without failing the
        whole generation.
        """
        course = await self._get_course(data.course_id, organization_id)
        if not course:
            raise ValueError("Training course not found")

        syllabus = await self._syllabus(data.course_id, organization_id)
        if not syllabus:
            raise ValueError("This course has no classes on its syllabus yet")
        if len(syllabus) > MAX_GENERATED_CLASSES:
            raise ValueError(
                f"A cohort cannot generate more than {MAX_GENERATED_CLASSES} classes"
            )

        await self._assert_locations_in_org(
            data.location_id, list(data.classes or []), organization_id
        )
        if data.program_id:
            await assert_in_org(
                self.db,
                TrainingProgram,
                data.program_id,
                organization_id,
                label="training program",
            )

        warnings: List[str] = []
        tz_name = await self._get_org_timezone(organization_id)
        overrides = {str(o.course_class_id): o for o in (data.classes or [])}

        program_id: Optional[str] = str(data.program_id) if data.program_id else None
        phase_by_section: Dict[str, str] = {}
        requirement_by_class: Dict[str, str] = {}

        if not program_id and data.generate_program:
            program_id, phase_by_section, requirement_by_class = (
                await self._generate_program(
                    course=course,
                    cohort_name=data.name,
                    syllabus=syllabus,
                    organization_id=organization_id,
                    created_by=created_by,
                )
            )
            # Remember the pipeline on the course so the next cohort reuses it
            # instead of building a duplicate.
            if program_id and not course.program_id:
                course.program_id = program_id

        cohort = CourseCohort(
            organization_id=str(organization_id),
            course_id=str(data.course_id),
            name=data.name,
            code=data.code,
            description=data.description,
            start_date=data.start_date,
            status=CohortStatus.SCHEDULED,
            program_id=program_id,
            meeting_days=data.meeting_days,
            default_start_time=data.default_start_time,
            default_duration_minutes=data.default_duration_minutes,
            date_roll_policy=data.date_roll_policy,
            blackout_dates=data.blackout_dates,
            location_id=str(data.location_id) if data.location_id else None,
            location=data.location,
            requires_rsvp=data.requires_rsvp,
            auto_create_records=data.auto_create_records,
            notes=data.notes,
            generated_at=datetime.now(timezone.utc),
            generated_by=str(created_by),
            created_by=str(created_by),
        )
        self.db.add(cohort)
        await self.db.flush()

        sequence = 0
        for course_class, class_course in syllabus:
            override = overrides.get(str(course_class.id))
            if override and override.skip:
                continue

            sequence += 1
            start_utc, end_utc, _ = resolve_class_datetimes(
                start_date=data.start_date,
                day_offset=course_class.day_offset,
                start_time=course_class.start_time,
                duration_minutes=course_class.duration_minutes,
                tz_name=tz_name,
                roll_policy=data.date_roll_policy,
                meeting_days=data.meeting_days,
                blackout_dates=data.blackout_dates,
                default_start_time=data.default_start_time,
                default_duration_minutes=data.default_duration_minutes,
            )
            if override and override.scheduled_start:
                start_utc = override.scheduled_start
                end_utc = override.scheduled_end or (
                    start_utc
                    + timedelta(
                        minutes=class_length_minutes(
                            course_class.duration_minutes, data.default_duration_minutes
                        )
                    )
                )

            instructor_id = course_class.instructor_id
            if override and override.instructor_id:
                await assert_in_org(
                    self.db,
                    User,
                    override.instructor_id,
                    organization_id,
                    label="instructor",
                )
                instructor_id = str(override.instructor_id)
            location_id, _ = self._class_location(
                course_class, data.location_id, override
            )

            requirement_id = course_class.requirement_id or requirement_by_class.get(
                str(course_class.id)
            )
            phase_id = course_class.phase_id or phase_by_section.get(
                course_class.section_name or ""
            )

            cohort_class = CourseCohortClass(
                organization_id=str(organization_id),
                cohort_id=cohort.id,
                course_class_id=course_class.id,
                sequence=sequence,
                title=course_class.title
                or (class_course.name if class_course else "Class"),
                description=course_class.description,
                scheduled_start=start_utc,
                scheduled_end=end_utc,
                status=CohortClassStatus.SCHEDULED,
                class_course_id=course_class.class_course_id,
                credit_hours=course_class.credit_hours,
                instructor_id=instructor_id,
                instructor=course_class.instructor,
                location_id=location_id,
                location=course_class.location or data.location,
                category_id=course_class.category_id,
                requirement_id=requirement_id,
                phase_id=phase_id,
                counts_toward_certification=_counts_toward_certification(
                    course_class.counts_toward_certification
                ),
                cohort=cohort,
            )
            self.db.add(cohort_class)
            await self.db.flush()

            session, error = await self._create_session_for_class(
                cohort=cohort,
                cohort_class=cohort_class,
                class_course=class_course,
                organization_id=organization_id,
                created_by=created_by,
            )
            if error:
                warnings.append(f"{cohort_class.title}: {error}")
            elif session is not None:
                cohort_class.training_session_id = session.id
                cohort_class.event_id = session.event_id

        _, member_warnings = await self._add_members(
            cohort=cohort,
            user_ids=list(data.member_user_ids or []),
            organization_id=organization_id,
            actor_id=created_by,
            enroll_in_program=True,
            invite_to_events=True,
            future_only=False,
        )
        warnings.extend(member_warnings)

        await self.db.commit()
        await self._announce_enrollments(organization_id)
        await self.db.refresh(cohort)
        return cohort, warnings

    @staticmethod
    def _class_credit_hours(
        cohort_class: CourseCohortClass, class_course: Optional[TrainingCourse]
    ) -> float:
        """What a class credits: its own figure, else its course's (credit
        hours, then length), else its scheduled length. One rule for the class
        attended and the class credited to a late joiner."""
        from app.services.training_session_service import (
            course_blank_credit,
            scheduled_hours,
        )

        hours = cohort_class.credit_hours
        if hours is None:
            hours = course_blank_credit(class_course)
        if hours is None:
            hours = scheduled_hours(
                cohort_class.scheduled_start, cohort_class.scheduled_end
            )
        return float(hours)

    async def _create_session_for_class(
        self,
        cohort: CourseCohort,
        cohort_class: CourseCohortClass,
        class_course: Optional[TrainingCourse],
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Tuple[Optional[TrainingSession], Optional[str]]:
        """Create the Event + TrainingSession backing one cohort class.

        Delegates to TrainingSessionService so this path inherits the existing
        validation, location double-booking check, check-in window defaults, and
        pipeline linkage rather than duplicating them.
        """
        # Imported here to avoid a circular import: TrainingSessionService pulls
        # in EventService, which this module also uses.
        from app.services.training_session_service import TrainingSessionService

        training_type = (
            class_course.training_type.value
            if class_course and class_course.training_type
            else "continuing_education"
        )
        credit_hours = self._class_credit_hours(cohort_class, class_course)

        # Event titles stop at 200 characters. The class's own title is the
        # part that tells one event from the next, so the cohort's name gives.
        room = max(0, 198 - len(cohort_class.title))
        title = f"{cohort.name[:room].rstrip()}: {cohort_class.title}"[:200]
        payload = TrainingSessionCreate(
            title=title if room else cohort_class.title[:200],
            description=cohort_class.description,
            location_id=cohort_class.location_id,
            location=cohort_class.location,
            start_datetime=cohort_class.scheduled_start,
            end_datetime=cohort_class.scheduled_end,
            requires_rsvp=cohort.requires_rsvp,
            is_mandatory=True,
            use_existing_course=bool(cohort_class.class_course_id),
            course_id=cohort_class.class_course_id,
            category_id=cohort_class.category_id,
            program_id=cohort.program_id,
            phase_id=cohort_class.phase_id,
            requirement_id=cohort_class.requirement_id,
            course_name=cohort_class.title,
            training_type=training_type,
            credit_hours=credit_hours,
            instructor=cohort_class.instructor,
            instructor_id=cohort_class.instructor_id,
            expiration_months=(
                class_course.expiration_months if class_course else None
            ),
            counts_toward_certification=_counts_toward_certification(
                cohort_class.counts_toward_certification
            ),
            auto_create_records=cohort.auto_create_records,
        )

        service = TrainingSessionService(self.db)
        return await service.create_training_session(
            session_data=payload,
            organization_id=organization_id,
            created_by=created_by,
            commit=False,
            stored_requirement_id=cohort_class.requirement_id,
        )

    async def _generate_program(
        self,
        course: TrainingCourse,
        cohort_name: str,
        syllabus: Sequence[Tuple[CourseClass, Optional[TrainingCourse]]],
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Tuple[Optional[str], Dict[str, str], Dict[str, str]]:
        """Build a pipeline whose phases mirror the syllabus's sections.

        Each class becomes a ``courses`` requirement satisfied by that class's
        catalog course, so the existing compliance evaluator measures progress
        with no bespoke logic. Classes with no section land in a single default
        phase, which keeps a flat fifteen-class syllabus working.

        Returns ``(program_id, phase_id_by_section, requirement_id_by_class_id)``.
        """
        from app.schemas.training_program import (
            ProgramBuildPhaseInput,
            ProgramBuildRequest,
            ProgramBuildRequirementInput,
            TrainingProgramCreate,
        )
        from app.services.training_program_service import TrainingProgramService

        sections: List[str] = []
        for course_class, _ in syllabus:
            section = course_class.section_name or "Coursework"
            if section not in sections:
                sections.append(section)

        phases: List[ProgramBuildPhaseInput] = []
        for index, section in enumerate(sections, start=1):
            requirements = [
                ProgramBuildRequirementInput(
                    name=(
                        course_class.title
                        or (class_course.name if class_course else "Class")
                    ),
                    description=course_class.description,
                    requirement_type="courses",
                    frequency="one_time",
                    required_courses=[str(course_class.class_course_id)],
                    is_required=course_class.is_required,
                    sort_order=order,
                )
                for order, (course_class, class_course) in enumerate(
                    [
                        (cc, lc)
                        for cc, lc in syllabus
                        if (cc.section_name or "Coursework") == section
                    ]
                )
            ]
            phases.append(
                ProgramBuildPhaseInput(
                    phase_number=index,
                    name=section,
                    requirements=requirements,
                )
            )

        payload = ProgramBuildRequest(
            program=TrainingProgramCreate(
                name=f"{course.name} Pipeline",
                description=(
                    f"Generated from the {course.name} syllabus for {cohort_name}."
                ),
                structure_type="phases",
            ),
            phases=phases,
        )

        service = TrainingProgramService(self.db)
        program, error = await service.build_program(
            payload=payload,
            organization_id=organization_id,
            created_by=created_by,
            commit=False,
        )
        if error or program is None:
            raise ValueError(error or "Could not build the training pipeline")

        # Map the generated phases/requirements back onto the syllabus so each
        # generated session carries the right pipeline linkage.
        from app.models.training import ProgramPhase, ProgramRequirement
        from app.models.training import TrainingRequirement as ReqModel

        phase_result = await self.db.execute(
            select(ProgramPhase).where(ProgramPhase.program_id == program.id)
        )
        phase_by_section = {p.name: p.id for p in phase_result.scalars().all()}

        req_result = await self.db.execute(
            select(ReqModel, ProgramRequirement)
            .join(ProgramRequirement, ProgramRequirement.requirement_id == ReqModel.id)
            .where(ProgramRequirement.program_id == program.id)
        )
        requirement_by_course: Dict[str, str] = {}
        for requirement, _link in req_result.all():
            for course_id in requirement.required_courses or []:
                requirement_by_course.setdefault(str(course_id), requirement.id)

        requirement_by_class = {
            str(cc.id): requirement_by_course[str(cc.class_course_id)]
            for cc, _ in syllabus
            if str(cc.class_course_id) in requirement_by_course
        }
        return program.id, phase_by_section, requirement_by_class

    async def regenerate_missing(
        self, cohort_id: UUID, organization_id: UUID | str, actor_id: UUID | str
    ) -> Tuple[int, List[str]]:
        """Create events only for classes that have none.

        Safe to run repeatedly: a class that already has an event is skipped, so
        this repairs a partial generation (or a manually deleted event) without
        ever duplicating a class.
        """
        cohort = await self.get_cohort(cohort_id, organization_id)
        if not cohort:
            raise ValueError("Cohort not found")

        result = await self.db.execute(
            select(CourseCohortClass)
            .where(
                CourseCohortClass.cohort_id == str(cohort_id),
                CourseCohortClass.organization_id == str(organization_id),
                CourseCohortClass.event_id.is_(None),
                CourseCohortClass.status != CohortClassStatus.CANCELLED,
            )
            .order_by(CourseCohortClass.sequence)
        )
        pending = list(result.scalars().all())

        created = 0
        warnings: List[str] = []
        for cohort_class in pending:
            class_course = None
            if cohort_class.class_course_id:
                class_course = await self._get_course(
                    cohort_class.class_course_id, organization_id
                )
            session, error = await self._create_session_for_class(
                cohort=cohort,
                cohort_class=cohort_class,
                class_course=class_course,
                organization_id=organization_id,
                created_by=actor_id,
            )
            if error:
                warnings.append(f"{cohort_class.title}: {error}")
                continue
            if session is not None:
                cohort_class.training_session_id = session.id
                cohort_class.event_id = session.event_id
                created += 1

        if created:
            await self._invite_roster_to_class_events(
                cohort_id=cohort_id,
                organization_id=organization_id,
                actor_id=actor_id,
                cohort_classes=pending,
            )

        await self.db.commit()
        return created, warnings

    # ── cohort management ────────────────────────────────────────────

    async def reschedule_class(
        self,
        cohort_class_id: UUID,
        data: CohortClassReschedule,
        organization_id: UUID | str,
        actor_id: UUID | str,
        cohort_id: Optional[UUID] = None,
    ) -> CourseCohortClass:
        """Move one class. The linked event moves with it; RSVPs are untouched."""
        cohort_class = await self._get_cohort_class(
            cohort_class_id, organization_id, cohort_id=cohort_id
        )
        if not cohort_class:
            raise ValueError("Class not found")
        if cohort_class.status == CohortClassStatus.CANCELLED:
            raise ValueError("This class is cancelled, so it cannot be moved")
        await self._refuse_private_events([cohort_class])

        if data.instructor_id:
            await assert_in_org(
                self.db, User, data.instructor_id, organization_id, label="instructor"
            )
        if data.location_id:
            await assert_in_org(
                self.db, Location, data.location_id, organization_id, label="location"
            )

        cohort_class.scheduled_start = data.scheduled_start
        cohort_class.scheduled_end = data.scheduled_end
        if data.instructor_id:
            instructor = await self.db.scalar(
                select(User).where(
                    User.id == str(data.instructor_id),
                    User.organization_id == str(organization_id),
                )
            )
            cohort_class.instructor_id = str(data.instructor_id)
            cohort_class.instructor = instructor.display_name if instructor else None
            if cohort_class.training_session_id:
                # Attendance is credited from the session, so its records name
                # whoever the session names.
                session = await self.db.scalar(
                    select(TrainingSession).where(
                        TrainingSession.id == cohort_class.training_session_id,
                        TrainingSession.organization_id == str(organization_id),
                    )
                )
                if session is not None:
                    session.instructor_id = cohort_class.instructor_id
                    session.instructor = cohort_class.instructor
        if data.location_id and str(data.location_id) != str(cohort_class.location_id):
            cohort_class.location_id = str(data.location_id)
            # Typed for the old room.
            cohort_class.location = None

        await self._sync_event(cohort_class, organization_id, actor_id)
        await self.db.commit()
        await self.db.refresh(cohort_class)
        return cohort_class

    async def _sync_event(
        self,
        cohort_class: CourseCohortClass,
        organization_id: UUID | str,
        actor_id: UUID | str,
        event_service: Optional[EventService] = None,
    ) -> None:
        """Push a cohort class's schedule onto its linked event.

        With ``event_service`` the write is deferred into that service's batch
        (see ``EventService.update_event``'s ``defer_commit``); without one it
        commits on its own, as a single-class move always has.
        """
        if not cohort_class.event_id:
            return
        defer = event_service is not None
        event_service = event_service or EventService(self.db)
        await event_service.update_event(
            event_id=cohort_class.event_id,
            organization_id=organization_id,
            event_data=EventUpdate(
                start_datetime=cohort_class.scheduled_start,
                end_datetime=cohort_class.scheduled_end,
                **(
                    {"location_id": cohort_class.location_id}
                    if cohort_class.location_id
                    else {}
                ),
            ),
            updated_by=actor_id,
            defer_commit=defer,
        )

    async def cancel_class(
        self,
        cohort_class_id: UUID,
        reason: str,
        organization_id: UUID | str,
        actor_id: UUID | str,
        cohort_id: Optional[UUID] = None,
    ) -> CourseCohortClass:
        """Cancel one class.

        The event is *cancelled*, not deleted, so members who RSVP'd see the
        cancellation on their calendar instead of the class silently vanishing.
        """
        cohort_class = await self._get_cohort_class(
            cohort_class_id, organization_id, cohort_id=cohort_id
        )
        if not cohort_class:
            raise ValueError("Class not found")
        if cohort_class.status == CohortClassStatus.CANCELLED:
            raise ValueError("This class is already cancelled")
        await self._refuse_private_events([cohort_class])
        events = await self._class_events([cohort_class], organization_id)

        cohort_class.status = CohortClassStatus.CANCELLED
        cohort_class.cancellation_reason = reason

        # An event somebody already cancelled from the calendar is in the
        # state this asks for; cancel_event would refuse it.
        for event in events.values():
            if event.is_cancelled:
                continue
            await EventService(self.db).cancel_event(
                event_id=event.id,
                organization_id=organization_id,
                reason=reason,
                send_notifications=False,
                actor_id=actor_id,
            )

        await self.db.commit()
        await self.db.refresh(cohort_class)
        return cohort_class

    async def add_ad_hoc_class(
        self,
        cohort_id: UUID,
        data: CohortAdHocClassCreate,
        organization_id: UUID | str,
        actor_id: UUID | str,
    ) -> CourseCohortClass:
        """Add a class that was never on the syllabus (make-ups, add-ons)."""
        cohort = await self.get_cohort(cohort_id, organization_id)
        if not cohort:
            raise ValueError("Cohort not found")

        cohort_class = await self._insert_ad_hoc_class(
            cohort, data, organization_id, actor_id
        )
        await self.db.commit()
        await self.db.refresh(cohort_class)
        return cohort_class

    async def _insert_ad_hoc_class(
        self,
        cohort: CourseCohort,
        data: CohortAdHocClassCreate,
        organization_id: UUID | str,
        actor_id: UUID | str,
        makeup_for_class_id: Optional[str] = None,
    ) -> CourseCohortClass:
        """Build an ad-hoc class with its event and session, without committing.

        Shared by ``add_ad_hoc_class`` and ``schedule_makeup_class``, so a
        make-up session is validated, sequenced and realized exactly like any
        other added class.
        """
        cohort_id = cohort.id
        class_course = await self._get_course(data.class_course_id, organization_id)
        if not class_course:
            raise ValueError("Invalid class course")
        # Validate every client-supplied FK in-org (XC-1), mirroring the
        # syllabus path's _validate_references — the ad-hoc path previously
        # checked only instructor/location and stored category/requirement/phase
        # (which flow into the generated TrainingSession) unvalidated.
        for value, model, label in (
            (data.instructor_id, User, "instructor"),
            (data.location_id, Location, "location"),
            (data.category_id, TrainingCategory, "training category"),
            (data.requirement_id, TrainingRequirement, "training requirement"),
        ):
            if value:
                await assert_in_org(self.db, model, value, organization_id, label=label)

        # ProgramPhase has no organization_id of its own; scope it through its
        # program, exactly as _validate_references does.
        if data.phase_id:
            phase_result = await self.db.execute(
                select(ProgramPhase.id)
                .join(TrainingProgram, ProgramPhase.program_id == TrainingProgram.id)
                .where(
                    ProgramPhase.id == str(data.phase_id),
                    TrainingProgram.organization_id == str(organization_id),
                )
            )
            if phase_result.scalar_one_or_none() is None:
                raise ValueError("Invalid program phase")

        count_result = await self.db.execute(
            select(func.count(CourseCohortClass.id)).where(
                CourseCohortClass.cohort_id == str(cohort_id)
            )
        )
        if (count_result.scalar() or 0) >= MAX_GENERATED_CLASSES:
            raise ValueError(
                f"A cohort cannot hold more than {MAX_GENERATED_CLASSES} classes"
            )

        max_result = await self.db.execute(
            select(func.max(CourseCohortClass.sequence)).where(
                CourseCohortClass.cohort_id == str(cohort_id)
            )
        )
        cohort_class = CourseCohortClass(
            organization_id=str(organization_id),
            cohort_id=str(cohort_id),
            course_class_id=None,
            sequence=(max_result.scalar() or 0) + 1,
            title=data.title,
            description=data.description,
            scheduled_start=data.scheduled_start,
            scheduled_end=data.scheduled_end,
            status=CohortClassStatus.SCHEDULED,
            class_course_id=str(data.class_course_id),
            credit_hours=(
                data.credit_hours
                if data.credit_hours is not None
                else class_course.credit_hours
            ),
            instructor_id=str(data.instructor_id) if data.instructor_id else None,
            instructor=data.instructor,
            location_id=str(data.location_id) if data.location_id else None,
            location=data.location,
            category_id=str(data.category_id) if data.category_id else None,
            requirement_id=str(data.requirement_id) if data.requirement_id else None,
            phase_id=str(data.phase_id) if data.phase_id else None,
            counts_toward_certification=_counts_toward_certification(
                data.counts_toward_certification
            ),
            makeup_for_class_id=makeup_for_class_id,
        )
        self.db.add(cohort_class)
        await self.db.flush()

        session, error = await self._create_session_for_class(
            cohort=cohort,
            cohort_class=cohort_class,
            class_course=class_course,
            organization_id=organization_id,
            created_by=actor_id,
        )
        if error:
            raise ValueError(error)
        if session is not None:
            cohort_class.training_session_id = session.id
            cohort_class.event_id = session.event_id

        if data.invite_roster:
            await self._invite_roster_to_class_events(
                cohort_id=cohort_id,
                organization_id=organization_id,
                actor_id=actor_id,
                cohort_classes=[cohort_class],
            )
        return cohort_class

    async def shift_remaining(
        self,
        cohort_id: UUID,
        data: CohortShiftRequest,
        organization_id: UUID | str,
        actor_id: UUID | str,
    ) -> int:
        """Shift classes by N days of local time — weather, instructor illness.

        Only classes still in the future move. ``from_sequence = n`` narrows
        that to the future classes from position *n* on; it never reaches back
        to a class whose date has passed, finalized or not, because members
        may already have attended it (owner decision CC-7: both bounds apply).

        A class whose event has finalized attendance is refused either way, and
        refused for the whole batch before anything moves: finalize derived the
        credited durations from the event's clock and those minutes are already
        in the hours ledger. The moves themselves are one transaction, so any
        other refusal partway down the list (a room taken on the new date)
        leaves every class where it was too.

        Days are local days. A delay moves the date and leaves the wall clock
        alone, so a 19:00 class is still 19:00 after a shift that crosses a
        daylight-saving transition.
        """
        cohort = await self.get_cohort(cohort_id, organization_id)
        if not cohort:
            raise ValueError("Cohort not found")

        now = datetime.now(timezone.utc)
        query = select(CourseCohortClass).where(
            CourseCohortClass.cohort_id == str(cohort_id),
            CourseCohortClass.organization_id == str(organization_id),
            CourseCohortClass.status != CohortClassStatus.CANCELLED,
            CourseCohortClass.scheduled_start > now,
        )
        if data.from_sequence:
            query = query.where(CourseCohortClass.sequence >= data.from_sequence)

        result = await self.db.execute(query.order_by(CourseCohortClass.sequence))
        rows = list(result.scalars().all())

        # Refuse the whole shift before moving anything. `_sync_event` goes
        # through `EventService.update_event`, which commits on this same
        # session — so a lock discovered partway down the list would leave
        # every class before it already moved and committed while the caller
        # receives a 409 reporting that nothing happened.
        await self._assert_shiftable(rows, organization_id)
        await self._refuse_private_events(rows)

        # The shared resolver rather than `ZoneInfo(await _get_org_timezone(...))`:
        # a timezone typed into org settings by hand can be nonsense, and this
        # one falls back to the scheduling default instead of raising a
        # `ZoneInfoNotFoundError` that the endpoint would surface as a 500.
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        delta = timedelta(days=data.days)
        event_service = EventService(self.db)
        try:
            for cohort_class in rows:
                cohort_class.scheduled_start = _shift_local_days(
                    cohort_class.scheduled_start, delta, tz
                )
                cohort_class.scheduled_end = _shift_local_days(
                    cohort_class.scheduled_end, delta, tz
                )
                await self._sync_event(
                    cohort_class, organization_id, actor_id, event_service
                )
            await self.db.commit()
        except Exception:
            await self.db.rollback()
            raise
        await event_service.complete_deferred_writes(organization_id)
        return len(rows)

    async def _event_is_restricted(self, event_id: Any, organization_id: Any) -> bool:
        return bool(
            (
                await self.db.execute(
                    select(Event.is_restricted)
                    .where(Event.id == str(event_id))
                    .where(Event.organization_id == str(organization_id))
                    .execution_options(**{INCLUDE_RESTRICTED: True})
                )
            ).scalar_one_or_none()
        )

    async def _refuse_private_events(self, rows: Sequence[CourseCohortClass]) -> None:
        """Refuse, before anything is written, a change that would reach an
        event the caller cannot see. The audience rule hides that event from
        the event writes below, so the class would move or cancel while its
        calendar entry, which the audience reads, stayed as it was."""
        if await hidden_event_ids(self.db, (row.event_id for row in rows)):
            raise ValueError(PRIVATE_CLASS_REFUSAL)

    async def _class_events(
        self, rows: Sequence[CourseCohortClass], organization_id: UUID | str
    ) -> Dict[str, Event]:
        """The org-scoped events behind these classes, keyed by event id."""
        event_ids = [str(row.event_id) for row in rows if row.event_id]
        if not event_ids:
            return {}
        result = await self.db.execute(
            select(Event).where(
                Event.id.in_(event_ids),
                Event.organization_id == str(organization_id),
            )
        )
        return {str(event.id): event for event in result.scalars().all()}

    async def _assert_shiftable(
        self, rows: Sequence[CourseCohortClass], organization_id: UUID | str
    ) -> None:
        """Raise if any of these classes has an event whose attendance is closed.

        One query for the whole set rather than one per class, and before the
        first write rather than during it — see the caller. Only classes that
        reached an event can be locked; one never generated has no credited
        durations to contradict.
        """
        events = await self._class_events(rows, organization_id)
        locked = sum(1 for event in events.values() if attendance_is_finalized(event))
        if locked:
            # Built from a count and fixed text only: this sentence reaches the
            # client verbatim, bypassing `safe_error_detail`.
            raise ValueError(
                attendance_locked_error(
                    f"moving {locked} class(es) whose attendance is already finalized"
                )
            )

    async def update_cohort(
        self, cohort_id: UUID, data: CourseCohortUpdate, organization_id: UUID | str
    ) -> CourseCohort:
        """Patch cohort metadata. Rescheduling goes through the class endpoints."""
        cohort = await self.get_cohort(cohort_id, organization_id)
        if not cohort:
            raise ValueError("Cohort not found")

        if data.location_id:
            await assert_in_org(
                self.db, Location, data.location_id, organization_id, label="location"
            )

        updates = data.model_dump(exclude_unset=True)
        if updates.get("status"):
            updates["status"] = CohortStatus(updates["status"])
        if "location_id" in updates:
            updates["location_id"] = (
                str(updates["location_id"]) if updates["location_id"] else None
            )
        if "blackout_dates" in updates:
            # Plain JSON columns do not track in-place mutation; assigning a
            # fresh list is what makes SQLAlchemy issue the UPDATE.
            updates["blackout_dates"] = (
                copy.deepcopy(updates["blackout_dates"])
                if updates["blackout_dates"]
                else None
            )

        apply_updates(cohort, updates)

        await self.db.commit()
        await self.db.refresh(cohort)
        return cohort

    async def cancel_cohort(
        self,
        cohort_id: UUID,
        reason: str,
        organization_id: UUID | str,
        actor_id: UUID | str,
    ) -> CourseCohort:
        """Cancel a cohort and every one of its remaining classes.

        All or nothing. A class whose attendance is finalized refuses the whole
        cancellation before anything changes — it happened and credited hours,
        so cancelling it would contradict its own record — and the
        cancellations are one transaction, so nothing is left half-cancelled
        behind a refusal.
        """
        cohort = await self.get_cohort(cohort_id, organization_id)
        if not cohort:
            raise ValueError("Cohort not found")

        result = await self.db.execute(
            select(CourseCohortClass).where(
                CourseCohortClass.cohort_id == str(cohort_id),
                CourseCohortClass.organization_id == str(organization_id),
                CourseCohortClass.status != CohortClassStatus.CANCELLED,
            )
        )
        rows = list(result.scalars().all())
        await self._refuse_private_events(rows)
        events = await self._class_events(rows, organization_id)
        locked = sum(1 for event in events.values() if attendance_is_finalized(event))
        if locked:
            # Built from a count and fixed text only: this sentence reaches the
            # client verbatim, bypassing `safe_error_detail`.
            raise ValueError(
                attendance_locked_error(
                    f"cancelling {locked} class(es) whose attendance is already "
                    "finalized"
                )
            )

        event_service = EventService(self.db)
        try:
            for cohort_class in rows:
                cohort_class.status = CohortClassStatus.CANCELLED
                cohort_class.cancellation_reason = reason
                event = events.get(str(cohort_class.event_id))
                # An event somebody already cancelled from the calendar is in
                # the state this asks for; cancel_event would refuse it.
                if event is not None and not event.is_cancelled:
                    await event_service.cancel_event(
                        event_id=str(event.id),
                        organization_id=organization_id,
                        reason=reason,
                        send_notifications=False,
                        defer_commit=True,
                        actor_id=actor_id,
                    )

            cohort.status = CohortStatus.CANCELLED
            await self.db.commit()
        except Exception:
            await self.db.rollback()
            raise
        await event_service.complete_deferred_writes(organization_id)
        await self.db.refresh(cohort)
        return cohort

    # ── roster ───────────────────────────────────────────────────────

    async def add_members(
        self,
        cohort_id: UUID,
        data: CohortMemberAdd,
        organization_id: UUID | str,
        actor_id: UUID | str,
    ) -> Tuple[List[str], List[str]]:
        """Add members to the roster, enrol them, and invite them to classes."""
        cohort = await self.get_cohort(cohort_id, organization_id)
        if not cohort:
            raise ValueError("Cohort not found")

        added, warnings = await self._add_members(
            cohort=cohort,
            user_ids=list(data.user_ids),
            organization_id=organization_id,
            actor_id=actor_id,
            enroll_in_program=data.enroll_in_program,
            invite_to_events=data.invite_to_events,
            future_only=True,
        )
        await self.db.commit()
        await self._announce_enrollments(organization_id)
        return added, warnings

    async def _add_members(
        self,
        cohort: CourseCohort,
        user_ids: List[UUID],
        organization_id: UUID | str,
        actor_id: UUID | str,
        enroll_in_program: bool,
        invite_to_events: bool,
        future_only: bool,
    ) -> Tuple[List[str], List[str]]:
        """Roster addition shared by generation and later add-member calls.

        Returns the ids put on the roster and any warnings. A member withdrawn
        earlier is put back on it, on their old row; what they missed while
        away is then theirs to make up, like any other late joiner's.

        A member who cannot be enrolled (unmet prerequisite, for example) is
        still added to the roster and reported as a warning — the officer knows
        their department better than the eligibility rules do, and losing the
        whole generation over one member would be worse. They are not enrolled
        in the pipeline, though: a prerequisite holds here exactly as it does in
        the enroll picker and bulk enrollment.
        """
        if not user_ids:
            return [], []

        warnings: List[str] = []

        user_result = await self.db.execute(
            select(User).where(
                User.id.in_([str(uid) for uid in user_ids]),
                User.organization_id == str(organization_id),
            )
        )
        valid_users = {u.id: u for u in user_result.scalars().all()}

        existing_result = await self.db.execute(
            select(CourseCohortMember).where(CourseCohortMember.cohort_id == cohort.id)
        )
        rows = {str(m.user_id): m for m in existing_result.scalars().all()}
        existing = {
            uid for uid, m in rows.items() if m.status != CohortMemberStatus.WITHDRAWN
        }

        missing_prereqs: Dict[str, List[str]] = {}
        if enroll_in_program and cohort.program_id:
            missing_prereqs = await self._missing_prerequisites(
                program_id=cohort.program_id,
                user_ids=[uid for uid in valid_users if uid not in existing],
                organization_id=organization_id,
            )

        added: List[str] = []
        for user_id in dict.fromkeys(user_ids):
            key = str(user_id)
            if key not in valid_users:
                warnings.append("A selected member is not in this organization.")
                continue
            if key in existing:
                continue
            # Only current members are enrolled. Like a member from another
            # organization, a former one is skipped with a warning rather than
            # failing the whole generation.
            if not valid_users[key].is_active:
                warnings.append(
                    f"{valid_users[key].display_name} is no longer a current member, "
                    "so they were not added."
                )
                continue

            enrollment_id: Optional[str] = None
            if enroll_in_program and cohort.program_id:
                enrollment_id, enroll_error = await self._enroll_member(
                    user_id=user_id,
                    program_id=cohort.program_id,
                    organization_id=organization_id,
                    actor_id=actor_id,
                    missing_prerequisites=missing_prereqs.get(key),
                )
                if enroll_error:
                    warnings.append(f"{valid_users[key].display_name}: {enroll_error}")

            withdrawn = rows.get(key)
            if withdrawn is not None:
                withdrawn.status = CohortMemberStatus.ACTIVE
                withdrawn.withdrawn_at = None
                withdrawn.added_at = datetime.now(timezone.utc)
                withdrawn.added_by = str(actor_id)
                withdrawn.enrollment_id = enrollment_id or withdrawn.enrollment_id
                added.append(key)
                continue

            self.db.add(
                CourseCohortMember(
                    organization_id=str(organization_id),
                    cohort_id=cohort.id,
                    user_id=key,
                    enrollment_id=enrollment_id,
                    status=CohortMemberStatus.ACTIVE,
                    added_by=str(actor_id),
                )
            )
            added.append(key)

        await self.db.flush()

        if added and invite_to_events:
            query = select(CourseCohortClass).where(
                CourseCohortClass.cohort_id == cohort.id,
                CourseCohortClass.status != CohortClassStatus.CANCELLED,
            )
            if future_only:
                # A member joining mid-run must not be RSVP'd to classes that
                # already happened: those would land on their calendar as
                # sessions they were expected at, and would show them as a
                # no-show on training they could not have made. Generation
                # passes future_only=False so a deliberately back-dated cohort
                # still records its full roster.
                query = query.where(
                    CourseCohortClass.scheduled_start > datetime.now(timezone.utc)
                )

            class_result = await self.db.execute(query)
            await self._rsvp_users_to_classes(
                user_ids=added,
                cohort_classes=list(class_result.scalars().all()),
                organization_id=organization_id,
            )

        return added, warnings

    async def _missing_prerequisites(
        self,
        program_id: str,
        user_ids: Sequence[str],
        organization_id: UUID | str,
    ) -> Dict[str, List[str]]:
        """``{user_id: [unfinished prerequisite names]}`` for the cohort's
        pipeline, from the same rule the enroll picker and bulk enrollment use."""
        from app.services.training_program_service import TrainingProgramService

        if not user_ids:
            return {}
        result = await self.db.execute(
            select(TrainingProgram.prerequisite_program_ids).where(
                TrainingProgram.id == str(program_id),
                TrainingProgram.organization_id == str(organization_id),
            )
        )
        prerequisite_ids = result.scalar_one_or_none()
        return await TrainingProgramService(self.db).missing_prerequisites(
            prerequisite_ids, user_ids, organization_id
        )

    async def _enroll_member(
        self,
        user_id: UUID,
        program_id: str,
        organization_id: UUID | str,
        actor_id: UUID | str,
        missing_prerequisites: Optional[List[str]] = None,
    ) -> Tuple[Optional[str], Optional[str]]:
        """Enrol one member, reusing the existing enrollment rules.

        An open enrollment (active or on hold) is reused rather than
        duplicated, so a member added to a second cohort of the same course
        keeps one progress record. A closed one is history: attendance does not
        advance it, so the member is enrolled again. Otherwise a member with ``missing_prerequisites`` is not
        enrolled, and the names come back as the reason.
        """
        from app.services.training_program_service import TrainingProgramService

        existing = await self.db.execute(
            select(ProgramEnrollment).where(
                ProgramEnrollment.user_id == str(user_id),
                ProgramEnrollment.program_id == str(program_id),
                ProgramEnrollment.organization_id == str(organization_id),
                ProgramEnrollment.status.in_(
                    [EnrollmentStatus.ACTIVE, EnrollmentStatus.ON_HOLD]
                ),
            )
        )
        open_enrollments = list(existing.scalars().all())
        for found in open_enrollments:
            if found.status == EnrollmentStatus.ACTIVE:
                return found.id, None
        if open_enrollments:
            return open_enrollments[0].id, (
                "their enrollment in the pipeline is on hold, so attendance does "
                "not count toward it until it is resumed"
            )

        if missing_prerequisites:
            return None, (
                "added to the roster but not enrolled in the pipeline — must "
                f"first complete: {', '.join(missing_prerequisites)}"
            )

        service = TrainingProgramService(self.db)
        try:
            # Its own savepoint: one member the database refuses must not
            # poison the transaction the rest of the cohort is written in.
            async with self.db.begin_nested():
                enrollment, error = await service.enroll_member(
                    enrollment_data=ProgramEnrollmentCreate(
                        user_id=user_id, program_id=UUID(str(program_id))
                    ),
                    organization_id=organization_id,
                    enrolled_by=actor_id,
                    commit=False,
                )
        except Exception as exc:  # noqa: BLE001 - reported, never fatal
            logger.warning(f"Cohort enrollment failed for {user_id}: {exc}")
            return None, "could not be enrolled in the pipeline"

        if error or enrollment is None:
            return None, error or "could not be enrolled in the pipeline"
        self._new_enrollment_ids.append(str(enrollment.id))
        return enrollment.id, None

    async def _announce_enrollments(self, organization_id: UUID | str) -> None:
        """Tell the members enrolled here, once the cohort is saved."""
        from app.services.training_program_service import TrainingProgramService

        enrolled, self._new_enrollment_ids = self._new_enrollment_ids, []
        service = TrainingProgramService(self.db)
        for enrollment_id in enrolled:
            await service.announce_enrollment(enrollment_id, organization_id)

    async def _invite_roster_to_class_events(
        self,
        cohort_id: UUID | str,
        organization_id: UUID | str,
        actor_id: UUID | str,
        cohort_classes: Sequence[CourseCohortClass],
    ) -> None:
        """RSVP the whole active roster to the given cohort classes."""
        member_result = await self.db.execute(
            select(CourseCohortMember.user_id).where(
                CourseCohortMember.cohort_id == str(cohort_id),
                CourseCohortMember.status == CohortMemberStatus.ACTIVE,
            )
        )
        user_ids = list(member_result.scalars().all())
        if user_ids:
            await self._rsvp_users_to_classes(
                user_ids=user_ids,
                cohort_classes=cohort_classes,
                organization_id=organization_id,
            )

    async def _rsvp_users_to_classes(
        self,
        user_ids: Sequence[str],
        cohort_classes: Sequence[CourseCohortClass],
        organization_id: UUID | str,
    ) -> None:
        """Create GOING RSVPs so classes appear on members' calendars.

        Written directly rather than through ``manager_add_attendee`` because
        that method commits per call, and generation must stay in one
        transaction. Existing RSVPs are left alone, keeping this idempotent.
        """
        event_ids = [c.event_id for c in cohort_classes if c.event_id]
        if not event_ids or not user_ids:
            return

        existing_result = await self.db.execute(
            select(EventRSVP.event_id, EventRSVP.user_id).where(
                EventRSVP.event_id.in_(event_ids),
                EventRSVP.user_id.in_([str(u) for u in user_ids]),
            )
        )
        existing = {(row[0], row[1]) for row in existing_result.all()}

        for event_id in event_ids:
            for user_id in user_ids:
                if (event_id, str(user_id)) in existing:
                    continue
                self.db.add(
                    EventRSVP(
                        organization_id=str(organization_id),
                        event_id=event_id,
                        user_id=str(user_id),
                        status=RSVPStatus.GOING,
                        guest_count=0,
                    )
                )
        await self.db.flush()

    async def remove_member(
        self, cohort_id: UUID, user_id: UUID, organization_id: UUID | str
    ) -> None:
        """Withdraw a member from the roster and clear their upcoming classes.

        Soft on history, clean on the calendar. The enrollment, the training
        records, and any class they already checked into stay put — matching
        how program withdrawal behaves elsewhere in the module. But their RSVPs
        on classes that have not started are removed: a withdrawn member left
        on the attendee list keeps the course on their calendar and counts them
        as an expected no-show for every remaining class.
        """
        result = await self.db.execute(
            select(CourseCohortMember).where(
                CourseCohortMember.cohort_id == str(cohort_id),
                CourseCohortMember.user_id == str(user_id),
                CourseCohortMember.organization_id == str(organization_id),
            )
        )
        member = result.scalar_one_or_none()
        if not member:
            raise ValueError("Member is not on this cohort's roster")

        member.status = CohortMemberStatus.WITHDRAWN
        member.withdrawn_at = datetime.now(timezone.utc)

        upcoming = await self.db.execute(
            select(CourseCohortClass.event_id).where(
                CourseCohortClass.cohort_id == str(cohort_id),
                CourseCohortClass.organization_id == str(organization_id),
                CourseCohortClass.event_id.isnot(None),
                CourseCohortClass.scheduled_start > datetime.now(timezone.utc),
            )
        )
        event_ids = [e for e in upcoming.scalars().all() if e]
        if event_ids:
            rsvps = await self.db.execute(
                select(EventRSVP).where(
                    EventRSVP.event_id.in_(event_ids),
                    EventRSVP.user_id == str(user_id),
                    # Never touch an RSVP that already recorded attendance —
                    # that is a training record, not a calendar entry.
                    EventRSVP.checked_in.is_(False),
                )
            )
            for rsvp in rsvps.scalars().all():
                await self.db.delete(rsvp)

        await self.db.commit()

    # ── reads ────────────────────────────────────────────────────────

    # ── late joiners (W27-3) ─────────────────────────────────────────

    async def _active_roster_member(
        self,
        cohort_id: UUID,
        user_id: UUID,
        organization_id: UUID | str,
        *,
        for_update: bool = False,
    ) -> CourseCohortMember:
        query = select(CourseCohortMember).where(
            CourseCohortMember.cohort_id == str(cohort_id),
            CourseCohortMember.user_id == str(user_id),
            CourseCohortMember.organization_id == str(organization_id),
            CourseCohortMember.status == CohortMemberStatus.ACTIVE,
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        member: Optional[CourseCohortMember] = result.scalar_one_or_none()
        if member is None:
            raise ValueError("That member is not on this cohort's roster")
        return member

    async def _missed_class_rows(
        self, member: CourseCohortMember, organization_id: UUID | str
    ) -> List[CourseCohortClass]:
        """Classes held before this member joined that they were not on.

        A class counts when it started before the member was added, is not
        cancelled, and is not somebody's make-up session — and the member holds
        no RSVP for it. The last condition keeps out everyone placed by
        generation, which RSVPs the whole roster to every class, past ones
        included, for a deliberately back-dated cohort.
        """
        if member.added_at is None:
            return []
        result = await self.db.execute(
            select(CourseCohortClass)
            .where(
                CourseCohortClass.cohort_id == member.cohort_id,
                CourseCohortClass.organization_id == str(organization_id),
                CourseCohortClass.status != CohortClassStatus.CANCELLED,
                CourseCohortClass.makeup_for_class_id.is_(None),
                CourseCohortClass.scheduled_start < member.added_at,
            )
            .order_by(CourseCohortClass.sequence)
        )
        rows = list(result.scalars().all())
        event_ids = [r.event_id for r in rows if r.event_id]
        invited: set = set()
        if event_ids:
            rsvp_result = await self.db.execute(
                select(EventRSVP.event_id).where(
                    EventRSVP.event_id.in_(event_ids),
                    EventRSVP.user_id == member.user_id,
                )
            )
            invited = set(rsvp_result.scalars().all())
        return [r for r in rows if not r.event_id or r.event_id not in invited]

    async def _missed_class_resolutions(
        self, member: CourseCohortMember, *, for_update: bool = False
    ) -> Dict[str, CohortMissedClass]:
        query = select(CohortMissedClass).where(
            CohortMissedClass.cohort_member_id == member.id
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        return {r.cohort_class_id: r for r in result.scalars().all()}

    async def list_missed_classes(
        self, cohort_id: UUID, user_id: UUID, organization_id: UUID | str
    ) -> List[Dict[str, Any]]:
        """Each class this member joined too late for, with the decision taken."""
        member = await self._active_roster_member(cohort_id, user_id, organization_id)
        rows = await self._missed_class_rows(member, organization_id)
        resolutions = await self._missed_class_resolutions(member)
        makeup_ids = [
            r.makeup_class_id for r in resolutions.values() if r.makeup_class_id
        ]
        makeups: Dict[str, CourseCohortClass] = {}
        if makeup_ids:
            makeup_result = await self.db.execute(
                select(CourseCohortClass).where(
                    CourseCohortClass.id.in_(makeup_ids),
                    CourseCohortClass.organization_id == str(organization_id),
                )
            )
            makeups = {c.id: c for c in makeup_result.scalars().all()}
        out = []
        for row in rows:
            resolution = resolutions.get(row.id)
            makeup = (
                makeups.get(resolution.makeup_class_id)
                if resolution and resolution.makeup_class_id
                else None
            )
            out.append(
                {
                    "cohort_class": row,
                    "resolution": resolution,
                    "makeup_class": makeup,
                    "pending": self._is_pending(resolution, makeup),
                }
            )
        return out

    @staticmethod
    def _is_pending(
        resolution: Optional[CohortMissedClass],
        makeup: Optional[CourseCohortClass],
    ) -> bool:
        """Still needs a decision: none taken, or the make-up was cancelled."""
        if resolution is None:
            return True
        if resolution.resolution == MissedClassResolution.MAKEUP_SCHEDULED:
            return makeup is None or makeup.status == CohortClassStatus.CANCELLED
        return False

    async def _missed_class_for_decision(
        self,
        cohort_id: UUID,
        user_id: UUID,
        cohort_class_id: UUID,
        organization_id: UUID | str,
    ) -> Tuple[CourseCohortMember, CourseCohortClass, Optional[CohortMissedClass]]:
        # A decision is a read-then-write (is there one? then record one), so two
        # officers acting at once both read "pending". The unique key catches two
        # first decisions only as a bare 500; once a cancelled make-up has left a
        # row behind, the second decision is an UPDATE of it, nothing conflicts,
        # and both a credit and a second make-up stand. Lock the roster row to
        # serialize the pair (CLAUDE.md pitfall #27), then re-read the decision
        # with a locking read, because REPEATABLE READ answers a plain SELECT
        # from a snapshot taken before the lock was won. The roster row is
        # locked first so the decision read cannot gap-lock against a rival.
        member = await self._active_roster_member(
            cohort_id, user_id, organization_id, for_update=True
        )
        rows = await self._missed_class_rows(member, organization_id)
        cohort_class = next((r for r in rows if r.id == str(cohort_class_id)), None)
        if cohort_class is None:
            raise ValueError("That class is not one this member joined too late for")
        resolution = (
            await self._missed_class_resolutions(member, for_update=True)
        ).get(cohort_class.id)
        makeup = None
        if resolution and resolution.makeup_class_id:
            makeup = await self._get_cohort_class(
                UUID(resolution.makeup_class_id), organization_id, cohort_id=cohort_id
            )
        if not self._is_pending(resolution, makeup):
            if resolution and resolution.resolution == MissedClassResolution.CREDITED:
                raise ValueError("This member has already been credited for that class")
            raise ValueError(
                "A make-up session is already scheduled for that class; cancel it "
                "first to decide differently"
            )
        return member, cohort_class, resolution

    def _record_decision(
        self,
        existing: Optional[CohortMissedClass],
        member: CourseCohortMember,
        cohort_class: CourseCohortClass,
        resolution: MissedClassResolution,
        actor_id: UUID | str,
        *,
        training_record_id: Optional[str] = None,
        makeup_class_id: Optional[str] = None,
    ) -> CohortMissedClass:
        row = existing or CohortMissedClass(
            organization_id=member.organization_id,
            cohort_id=member.cohort_id,
            cohort_member_id=member.id,
            cohort_class_id=cohort_class.id,
        )
        row.resolution = resolution
        row.training_record_id = training_record_id
        row.makeup_class_id = makeup_class_id
        row.recorded_by = str(actor_id)
        row.recorded_at = datetime.now(timezone.utc)
        if existing is None:
            self.db.add(row)
        return row

    async def credit_missed_class(
        self,
        cohort_id: UUID,
        user_id: UUID,
        cohort_class_id: UUID,
        organization_id: UUID | str,
        actor_id: UUID | str,
    ) -> Tuple[CohortMissedClass, TrainingRecord, List[str]]:
        """Credit a late joiner for a class held before they joined.

        Writes a completed training record for the class — its course, its
        credit hours, its date on the department's calendar — and, when the
        class feeds a pipeline requirement, applies it to the member's
        enrollment as an officer sign-off. The credit is keyed on the record
        (``OFFICER_APPLY``), not the class's session, so re-finalizing that
        session's attendance can neither double it nor sweep it away.

        Returns the decision, the record, and any warnings: a pipeline that
        refuses the credit leaves the record standing, because the member did
        cover the class, and says why.

        Separation of duties (TRX7-1): this writes a COMPLETED record on the
        officer's sign-off alone, the same shape as a submission approval
        (``TrainingSubmissionService.review_submission``'s ``approve`` path),
        so an officer who is also a late-joining member of their own cohort
        must not be able to credit themselves.
        """
        cohort = await self.get_cohort(cohort_id, organization_id)
        if not cohort:
            raise ValueError("Cohort not found")
        member, cohort_class, existing = await self._missed_class_for_decision(
            cohort_id, user_id, cohort_class_id, organization_id
        )
        assert_different_person(
            str(actor_id), member.user_id, action="credit", record="missed class"
        )

        course = (
            await self._get_course(UUID(cohort_class.class_course_id), organization_id)
            if cohort_class.class_course_id
            else None
        )
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        class_date = local_date(cohort_class.scheduled_start, tz)
        hours = self._class_credit_hours(cohort_class, course)

        record = TrainingRecord(
            organization_id=str(organization_id),
            user_id=member.user_id,
            course_id=course.id if course else None,
            category_id=cohort_class.category_id,
            course_name=(course.name if course else cohort_class.title)[:255],
            training_type=(
                course.training_type
                if course and course.training_type
                else TrainingType.CONTINUING_EDUCATION
            ),
            completion_date=class_date,
            expiration_date=(
                add_months(class_date, course.expiration_months)
                if course and course.expiration_months
                else None
            ),
            hours_completed=hours,
            credit_hours=hours,
            status=TrainingStatus.COMPLETED,
            instructor=cohort_class.instructor,
            location=cohort_class.location,
            notes=(
                f"Credited by an officer for {cohort.name}, class "
                f"{cohort_class.sequence} ({cohort_class.title}): the member "
                "joined the cohort after it was held."
            ),
            created_by=str(actor_id),
        )
        self.db.add(record)
        await self.db.flush()
        decision = self._record_decision(
            existing,
            member,
            cohort_class,
            MissedClassResolution.CREDITED,
            actor_id,
            training_record_id=record.id,
        )
        # It may answer an imported sign-up still waiting on an officer.
        await ImportedSignupService(self.db).recheck_records(
            str(organization_id), {str(record.id): str(record.user_id)}
        )
        await self.db.commit()

        warnings: List[str] = []
        if (
            cohort.program_id
            and cohort_class.requirement_id
            and cohort_class.counts_toward_certification
        ):
            from app.services.training_program_service import TrainingProgramService

            applied, error = await TrainingProgramService(
                self.db
            ).apply_training_to_requirement(
                user_id=member.user_id,
                organization_id=organization_id,
                program_id=cohort.program_id,
                requirement_id=cohort_class.requirement_id,
                hours=float(hours),
                verified_by=actor_id,
                source_id=record.id,
                completed_on=class_date,
            )
            if not applied and error:
                warnings.append(f"Recorded, but not applied to the pipeline: {error}")

        try:
            from app.services.qualification_service import QualificationService

            if await QualificationService(self.db).sync_from_training_record(record):
                await self.db.commit()
        except Exception as e:  # The record is saved; a qualification can follow.
            logger.error(f"Failed to sync qualification from cohort credit: {e}")

        await self.db.refresh(decision)
        return decision, record, warnings

    async def schedule_makeup_class(
        self,
        cohort_id: UUID,
        user_id: UUID,
        cohort_class_id: UUID,
        data: CohortMakeupCreate,
        organization_id: UUID | str,
        actor_id: UUID | str,
    ) -> Tuple[CohortMissedClass, CourseCohortClass]:
        """Schedule a make-up session for one late joiner.

        The session copies the missed class — course, credit hours, pipeline
        linkage, certification eligibility — onto the new date, and only this
        member is RSVP'd to it. It is credited the ordinary way, when its
        attendance is finalized; nothing is credited by scheduling it.
        """
        cohort = await self.get_cohort(cohort_id, organization_id)
        if not cohort:
            raise ValueError("Cohort not found")
        member, cohort_class, existing = await self._missed_class_for_decision(
            cohort_id, user_id, cohort_class_id, organization_id
        )
        if not cohort_class.class_course_id:
            raise ValueError(
                "That class has no course to schedule a make-up of; credit it instead"
            )
        if cohort_class.event_id and await self._event_is_restricted(
            cohort_class.event_id, organization_id
        ):
            # The make-up would be an ordinary class on the calendar, carrying
            # the private meeting's title, description and instructor.
            raise ValueError(PRIVATE_MAKEUP_REFUSAL)

        makeup = await self._insert_ad_hoc_class(
            cohort,
            CohortAdHocClassCreate(
                title=f"Make-up: {cohort_class.title}"[:255],
                description=cohort_class.description,
                class_course_id=UUID(cohort_class.class_course_id),
                scheduled_start=data.scheduled_start,
                scheduled_end=data.scheduled_end,
                credit_hours=cohort_class.credit_hours,
                instructor_id=data.instructor_id
                or (
                    UUID(cohort_class.instructor_id)
                    if cohort_class.instructor_id
                    else None
                ),
                instructor=data.instructor or cohort_class.instructor,
                location_id=data.location_id
                or (
                    UUID(cohort_class.location_id) if cohort_class.location_id else None
                ),
                location=data.location or cohort_class.location,
                category_id=(
                    UUID(cohort_class.category_id) if cohort_class.category_id else None
                ),
                requirement_id=(
                    UUID(cohort_class.requirement_id)
                    if cohort_class.requirement_id
                    else None
                ),
                phase_id=(
                    UUID(cohort_class.phase_id) if cohort_class.phase_id else None
                ),
                counts_toward_certification=cohort_class.counts_toward_certification,
                invite_roster=False,
            ),
            organization_id,
            actor_id,
            makeup_for_class_id=cohort_class.id,
        )
        await self._rsvp_users_to_classes(
            user_ids=[member.user_id],
            cohort_classes=[makeup],
            organization_id=organization_id,
        )
        decision = self._record_decision(
            existing,
            member,
            cohort_class,
            MissedClassResolution.MAKEUP_SCHEDULED,
            actor_id,
            makeup_class_id=makeup.id,
        )
        await self.db.commit()
        await self.db.refresh(decision)
        await self.db.refresh(makeup)
        return decision, makeup

    async def _pending_missed_counts(
        self, members: Sequence[CourseCohortMember], organization_id: UUID
    ) -> Dict[str, int]:
        """How many missed classes still need a decision, per roster row.

        The roster detail's view of ``list_missed_classes``, batched: four
        queries for the whole roster rather than several per member, since it
        runs on every load of the cohort page.
        """
        joined_at: Dict[str, datetime] = {
            m.id: _as_utc(m.added_at)
            for m in members
            if m.status == CohortMemberStatus.ACTIVE and m.added_at is not None
        }
        if not joined_at:
            return {}
        active = [m for m in members if m.id in joined_at]
        latest_join = max(joined_at.values())
        class_result = await self.db.execute(
            select(CourseCohortClass).where(
                CourseCohortClass.cohort_id == active[0].cohort_id,
                CourseCohortClass.organization_id == str(organization_id),
                CourseCohortClass.status != CohortClassStatus.CANCELLED,
                CourseCohortClass.makeup_for_class_id.is_(None),
                CourseCohortClass.scheduled_start < latest_join,
            )
        )
        classes = list(class_result.scalars().all())
        if not classes:
            return {}

        event_ids = [c.event_id for c in classes if c.event_id]
        invited: set = set()
        if event_ids:
            rsvp_result = await self.db.execute(
                select(EventRSVP.event_id, EventRSVP.user_id).where(
                    EventRSVP.event_id.in_(event_ids),
                    EventRSVP.user_id.in_([m.user_id for m in active]),
                )
            )
            invited = {(row[0], row[1]) for row in rsvp_result.all()}

        decision_result = await self.db.execute(
            select(CohortMissedClass).where(
                CohortMissedClass.cohort_member_id.in_([m.id for m in active])
            )
        )
        decisions = {
            (d.cohort_member_id, d.cohort_class_id): d
            for d in decision_result.scalars().all()
        }
        makeup_ids = [
            d.makeup_class_id for d in decisions.values() if d.makeup_class_id
        ]
        makeups: Dict[str, CourseCohortClass] = {}
        if makeup_ids:
            makeup_result = await self.db.execute(
                select(CourseCohortClass).where(
                    CourseCohortClass.id.in_(makeup_ids),
                    CourseCohortClass.organization_id == str(organization_id),
                )
            )
            makeups = {c.id: c for c in makeup_result.scalars().all()}

        counts: Dict[str, int] = {}
        for member in active:
            joined = joined_at[member.id]
            pending = 0
            for cohort_class in classes:
                if _as_utc(cohort_class.scheduled_start) >= joined:
                    continue
                if (cohort_class.event_id, member.user_id) in invited:
                    continue
                decision = decisions.get((member.id, cohort_class.id))
                makeup = (
                    makeups.get(decision.makeup_class_id)
                    if decision and decision.makeup_class_id
                    else None
                )
                if self._is_pending(decision, makeup):
                    pending += 1
            if pending:
                counts[member.id] = pending
        return counts

    async def list_cohorts(
        self,
        organization_id: UUID | str,
        course_id: Optional[UUID] = None,
        status: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[Dict[str, Any]]:
        """Cohort list view, with the counts the list page needs."""
        query = (
            select(CourseCohort, TrainingCourse.name, TrainingProgram.name)
            .outerjoin(
                TrainingCourse,
                (CourseCohort.course_id == TrainingCourse.id)
                & (TrainingCourse.organization_id == str(organization_id)),
            )
            .outerjoin(
                TrainingProgram,
                (CourseCohort.program_id == TrainingProgram.id)
                & (TrainingProgram.organization_id == str(organization_id)),
            )
        )
        query = query.where(CourseCohort.organization_id == str(organization_id))
        if course_id:
            query = query.where(CourseCohort.course_id == str(course_id))
        if status:
            held = (
                select(
                    CourseCohortClass.cohort_id,
                    func.min(CourseCohortClass.scheduled_start).label("first_start"),
                    func.max(CourseCohortClass.scheduled_end).label("last_end"),
                )
                .where(
                    CourseCohortClass.organization_id == str(organization_id),
                    CourseCohortClass.status != CohortClassStatus.CANCELLED,
                )
                .group_by(CourseCohortClass.cohort_id)
                .subquery()
            )
            query = query.outerjoin(held, held.c.cohort_id == CourseCohort.id).where(
                _shown_cohort_status_clause(
                    CohortStatus(status),
                    held.c.first_start,
                    held.c.last_end,
                    datetime.now(timezone.utc),
                )
            )

        result = await self.db.execute(
            query.order_by(CourseCohort.start_date.desc()).offset(skip).limit(limit)
        )
        rows = result.all()
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        cohorts: List[Dict[str, Any]] = []
        for cohort, course_name, program_name in rows:
            counts = await self._cohort_counts(cohort.id, organization_id, tz=tz)
            cohorts.append(
                {
                    "cohort": cohort,
                    "course_name": course_name,
                    "program_name": program_name,
                    **counts,
                }
            )
        return cohorts

    async def _cohort_counts(
        self,
        cohort_id: str,
        organization_id: UUID | str,
        *,
        tz: ZoneInfo,
        include_member_count: bool = True,
    ) -> Dict[str, Any]:
        """Class/member counts, when the cohort's classes begin and end, and
        its last class date. A cancelled class is none of them: it is not held.

        The last class date is its day on the department's calendar: an
        evening class's UTC start is already the next day.
        """
        class_result = await self.db.execute(
            select(
                func.count(CourseCohortClass.id),
                func.max(CourseCohortClass.scheduled_start),
                func.min(CourseCohortClass.scheduled_start),
                func.max(CourseCohortClass.scheduled_end),
            ).where(
                CourseCohortClass.cohort_id == cohort_id,
                CourseCohortClass.organization_id == str(organization_id),
                CourseCohortClass.status != CohortClassStatus.CANCELLED,
            )
        )
        class_count, last_start, first_start, last_end = class_result.one()

        member_count = 0
        if include_member_count:
            member_result = await self.db.execute(
                select(func.count(CourseCohortMember.id)).where(
                    CourseCohortMember.cohort_id == cohort_id,
                    CourseCohortMember.organization_id == str(organization_id),
                    CourseCohortMember.status == CohortMemberStatus.ACTIVE,
                )
            )
            member_count = member_result.scalar() or 0
        return {
            "class_count": class_count or 0,
            "member_count": member_count,
            "end_date": local_date(last_start, tz) if last_start else None,
            "first_start": first_start,
            "last_end": last_end,
        }

    async def class_course_name(
        self, cohort_class: CourseCohortClass, organization_id: UUID | str
    ) -> Optional[str]:
        if not cohort_class.class_course_id:
            return None
        course = await self._get_course(cohort_class.class_course_id, organization_id)
        return course.name if course else None

    async def cohort_summary(
        self, cohort: CourseCohort, organization_id: UUID | str
    ) -> Dict[str, Any]:
        """The names and counts the cohort's response carries beside its row."""
        course = await self._get_course(str(cohort.course_id), organization_id)
        program_name = None
        if cohort.program_id:
            program_name = await self.db.scalar(
                select(TrainingProgram.name).where(
                    TrainingProgram.id == cohort.program_id,
                    TrainingProgram.organization_id == str(organization_id),
                )
            )
        counts = await self._cohort_counts(
            cohort.id,
            organization_id,
            tz=await resolve_scheduling_timezone(self.db, organization_id),
        )
        return {
            "course_name": course.name if course else None,
            "program_name": program_name,
            **counts,
        }

    async def get_cohort_detail(
        self,
        cohort_id: UUID,
        organization_id: UUID,
        *,
        include_member_data: bool = False,
    ) -> Dict[str, Any]:
        """Return cohort details, omitting peer data unless explicitly requested."""
        cohort = await self.get_cohort(cohort_id, organization_id)
        if not cohort:
            raise ValueError("Cohort not found")

        course = await self._get_course(UUID(cohort.course_id), organization_id)
        program_name = None
        if cohort.program_id:
            program_result = await self.db.execute(
                select(TrainingProgram.name).where(
                    TrainingProgram.id == cohort.program_id,
                    TrainingProgram.organization_id == str(organization_id),
                )
            )
            program_name = program_result.scalar_one_or_none()

        class_result = await self.db.execute(
            select(CourseCohortClass, TrainingCourse.name)
            .outerjoin(
                TrainingCourse,
                (CourseCohortClass.class_course_id == TrainingCourse.id)
                & (TrainingCourse.organization_id == str(organization_id)),
            )
            .where(
                CourseCohortClass.cohort_id == str(cohort_id),
                CourseCohortClass.organization_id == str(organization_id),
            )
            .order_by(CourseCohortClass.sequence)
        )
        class_rows = class_result.all()

        event_ids = [c.event_id for c, _ in class_rows if c.event_id]
        rsvp_counts: Dict[str, Tuple[int, int]] = {}
        if include_member_data and event_ids:
            rsvp_result = await self.db.execute(
                select(
                    EventRSVP.event_id,
                    func.sum(case((EventRSVP.status == RSVPStatus.GOING, 1), else_=0)),
                    func.sum(case((EventRSVP.checked_in.is_(True), 1), else_=0)),
                )
                .where(
                    EventRSVP.event_id.in_(event_ids),
                    EventRSVP.organization_id == str(organization_id),
                )
                .group_by(EventRSVP.event_id)
            )
            for event_id, rsvp_total, attended in rsvp_result.all():
                rsvp_counts[event_id] = (int(rsvp_total or 0), int(attended or 0))

        classes = []
        for cohort_class, class_course_name in class_rows:
            total, checked_in = (
                rsvp_counts.get(cohort_class.event_id or "", (0, 0))
                if include_member_data
                else (None, None)
            )
            classes.append(
                {
                    "row": cohort_class,
                    "class_course_name": class_course_name,
                    "rsvp_count": total,
                    "checked_in_count": checked_in,
                }
            )

        members = []
        if include_member_data:
            member_result = await self.db.execute(
                select(CourseCohortMember, User, ProgramEnrollment)
                .outerjoin(
                    User,
                    (CourseCohortMember.user_id == User.id)
                    & (User.organization_id == str(organization_id)),
                )
                .outerjoin(
                    ProgramEnrollment,
                    (CourseCohortMember.enrollment_id == ProgramEnrollment.id)
                    & (ProgramEnrollment.organization_id == str(organization_id)),
                )
                .where(
                    CourseCohortMember.cohort_id == str(cohort_id),
                    CourseCohortMember.organization_id == str(organization_id),
                )
                .order_by(CourseCohortMember.added_at)
            )
            member_rows = member_result.all()
            pending = await self._pending_missed_counts(
                [member for member, _, _ in member_rows], organization_id
            )
            members = [
                {
                    "row": member,
                    "full_name": (
                        f"{user.first_name} {user.last_name}".strip() if user else None
                    ),
                    "display_name": user.display_name if user else None,
                    "email": user.email if user else None,
                    "progress_percentage": (
                        enrollment.progress_percentage if enrollment else None
                    ),
                    "missed_classes_pending": pending.get(member.id, 0),
                }
                for member, user, enrollment in member_rows
            ]

        counts = await self._cohort_counts(
            cohort.id,
            organization_id,
            tz=await resolve_scheduling_timezone(self.db, organization_id),
            include_member_count=include_member_data,
        )
        return {
            "cohort": cohort,
            "course_name": course.name if course else None,
            "program_name": program_name,
            "classes": classes,
            "members": members,
            **counts,
        }

    async def list_member_cohorts(
        self, user_id: UUID | str, organization_id: UUID | str
    ) -> List[Dict[str, Any]]:
        """Cohorts a member is on the roster for — their 'my classes' view."""
        result = await self.db.execute(
            select(CourseCohort, TrainingCourse.name, TrainingProgram.name)
            .join(CourseCohortMember, CourseCohortMember.cohort_id == CourseCohort.id)
            .outerjoin(
                TrainingCourse,
                (CourseCohort.course_id == TrainingCourse.id)
                & (TrainingCourse.organization_id == str(organization_id)),
            )
            .outerjoin(
                TrainingProgram,
                (CourseCohort.program_id == TrainingProgram.id)
                & (TrainingProgram.organization_id == str(organization_id)),
            )
            .where(
                CourseCohortMember.user_id == str(user_id),
                CourseCohortMember.status == CohortMemberStatus.ACTIVE,
                CourseCohort.organization_id == str(organization_id),
            )
            .order_by(CourseCohort.start_date.desc())
        )
        cohorts = []
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        for cohort, course_name, program_name in result.all():
            counts = await self._cohort_counts(
                cohort.id, organization_id, tz=tz, include_member_count=False
            )
            cohorts.append(
                {
                    "cohort": cohort,
                    "course_name": course_name,
                    "program_name": program_name,
                    **counts,
                }
            )
        return cohorts

    async def is_roster_member(
        self, cohort_id: UUID, user_id: UUID | str, organization_id: UUID | str
    ) -> bool:
        """Whether a user is on this cohort's roster (gates member-facing reads)."""
        result = await self.db.execute(
            select(CourseCohortMember.id).where(
                CourseCohortMember.cohort_id == str(cohort_id),
                CourseCohortMember.user_id == str(user_id),
                CourseCohortMember.organization_id == str(organization_id),
            )
        )
        return result.scalar_one_or_none() is not None
