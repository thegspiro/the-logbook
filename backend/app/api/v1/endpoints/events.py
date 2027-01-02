"""
Event API Endpoints

Endpoints for event management including events, RSVPs, and attendance tracking.
"""

import copy
import uuid as uuid_lib
from datetime import date, datetime, timedelta
from datetime import timezone as dt_timezone
from typing import Annotated, Any, Dict, List, Optional, Sequence, Set
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from loguru import logger
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import String, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.attendance_lock import (
    attendance_lock_http_error,
    correction_confirm_http_error,
)
from app.api.dependencies import (
    AtStation,
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.api.draft_visibility import can_see_draft, visible_draft_types
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.core.event_audience import audience_fields, audit_title
from app.core.permissions import position_mirrors_rank
from app.core.security_middleware import get_client_ip, public_rate_limit
from app.core.utils import generate_uuid, safe_error_detail
from app.models.event import (
    AttendeeVisibility,
    Event,
    EventExternalAttendee,
    EventRSVP,
    EventType,
    RSVPStatus,
)
from app.models.forms import Form as FeedbackFormModel
from app.models.forms import FormStatus
from app.models.historical_import import ImportedRecordKind
from app.models.location import Location
from app.models.notification import NotificationChannel
from app.models.user import Organization, Position, User
from app.schemas.base import as_utc
from app.schemas.documents import DocumentFolderResponse
from app.schemas.event import (
    MANDATORY_RSVP_WINDOW_DAYS_DEFAULT,
    MANDATORY_RSVP_WINDOW_DAYS_MAX,
    MANDATORY_RSVP_WINDOW_DAYS_MIN,
    AnalyticsSummary,
    AttachmentUploadResponse,
    BulkAddAttendees,
    BulkAddAttendeesResponse,
    CancelSeriesResponse,
    CheckInMonitoringStats,
    CheckInRequest,
    EligibleMemberResponse,
    EndEventResponse,
    EventAttendeeResponse,
    EventBusyBlock,
    EventCancel,
    EventCreate,
    EventListItem,
    EventNotificationRequest,
    EventNotificationResponse,
    EventPostpone,
    EventResponse,
    EventSettingsUpdate,
    EventStats,
    EventTemplateCreate,
    EventTemplateResponse,
    EventTemplateStarter,
    EventTemplateUpdate,
    EventTransferRequest,
    EventTransferResponse,
    EventUpdate,
    EventVolunteerSeatBoard,
    ExternalAttendeeCheckInResponse,
    FinalizeAttendanceResponse,
    GuestCheckInLinkResponse,
    GuestHeadcountUpdate,
    ManagerAddAttendee,
    OutreachCalendarItem,
    OutreachCloseoutUpdate,
    QRCheckInData,
    RecordActualTimes,
    RecurringEventCreate,
    ReopenAttendanceRequest,
    RSVPCreate,
    RSVPHistoryResponse,
    RSVPOverride,
    RSVPResponse,
    RSVPToSeriesResponse,
    SelfCheckInRequest,
    SendRemindersResponse,
    UserRSVPSummary,
    VisibleEventTypesResponse,
)
from app.schemas.event_request import (
    EventRequestStaffingCreate,
    EventRequestVolunteerCall,
    EventRequestVolunteerCallResult,
    EventStaffingResponse,
    StaffingRequiredUpdate,
)
from app.schemas.organization import mandatory_for_tiers
from app.schemas.training_session import TrainingSessionAttach
from app.services import event_check_in_code
from app.services import file_storage_service as file_storage
from app.services.attendance_waiver_service import excuse_request_statuses
from app.services.community_engagement_service import CommunityEngagementService
from app.services.dashboard_widget_service import (
    can_open_signup_sheet,
    is_outreach_event,
)
from app.services.documents_service import DocumentsService
from app.services.event_attendance_petition_service import (
    EventAttendancePetitionService,
)
from app.services.event_audience_service import EventAudienceService
from app.services.event_leave import as_leave_event, events_member_is_on_leave_for
from app.services.event_organizer_service import (
    EVENT_MANAGER_PERMISSION,
    FALLBACK_POSITIONS_SETTING,
    EventOrganizerService,
    can_manage_organizers,
    is_event_organizer,
)
from app.services.event_request_service import get_pipeline_settings
from app.services.event_service import (
    ALREADY_ANSWERED,
    BULK_ADD_MAX_SIZE,
    CHANGES_MEMBERS_ARE_TOLD_OF,
    DEFAULT_ALLOWED_RSVP_STATUSES,
    PHASE_GATE_PREFIX,
    EventNotFoundError,
    EventService,
    FinalizeOutcome,
    SeriesPhaseGateWarning,
    attendance_lock_reason,
    crew_seat_label,
    describe_changes,
    members_to_tell_of_a_change,
    promotable_party,
    resolve_attendee_visibility,
    rsvp_seats,
)
from app.services.event_staffing_service import (
    get_event_staffing,
    member_signup_sheet,
    open_event_staffing,
    open_planned_staffing,
    open_volunteer_seats,
    seat_board,
    send_event_volunteer_call,
    set_event_required_seats,
)
from app.services.event_template_starters import (
    get_starter,
    list_starters,
    starter_template_data,
)
from app.services.file_storage_service import (
    FileRules,
    FileStorageService,
    StorageArea,
)
from app.services.guest_check_in_service import GuestCheckInService
from app.services.import_provenance import (
    imported_event_ids,
    imported_record_ids,
    kind_for,
    label_for,
)
from app.services.integration_services.notification_dispatch import (
    notify_entity_created,
)
from app.services.membership_pipeline_service import MembershipPipelineService
from app.services.notifications_service import NotificationsService
from app.services.outreach_calendar_service import OutreachCalendarService
from app.services.outreach_feedback_service import (
    OutreachFeedbackService,
    is_rating_field,
)
from app.services.public_events import upcoming_public_events
from app.services.qr_check_in_analytics import (
    device_type_from_user_agent,
    record_check_in_outcome,
    record_qr_scan,
)
from app.services.sheet_waitlist_service import waitable_roles, waitlist_board
from app.services.suspension_policy import load_suspension_policy
from app.services.training_session_service import (
    SessionDetailsPlan,
    TrainingSessionService,
)
from app.services.upload_scanning import reject_if_malicious
from app.utils import download_names
from app.utils.contact_visibility import load_contact_policy
from app.utils.counted import counted
from app.utils.model_updates import apply_updates
from app.utils.org_locks import lock_organization_row
from app.utils.org_scoping import assert_current_members, assert_in_org
from app.utils.org_timezone import resolve_scheduling_timezone
from app.utils.outreach_reminders import DEFAULTS as OUTREACH_REMINDER_DEFAULTS
from app.utils.outreach_reminders import SETTINGS_KEY as OUTREACH_REMINDER_SETTINGS_KEY
from app.utils.outreach_roles import settle_type_role_presets

router = APIRouter()


def _event_error(
    error: str, default_status: int = status.HTTP_400_BAD_REQUEST
) -> HTTPException:
    """Map a service error string onto the right HTTP status.

    A refusal from the attendance lock is a 409, not a 400: nothing is wrong
    with the request, the event is closed. The sentinel prefix is stripped so
    the client shows the sentence and not the marker.
    """
    return (
        attendance_lock_http_error(error)
        or correction_confirm_http_error(error)
        or HTTPException(status_code=default_status, detail=error)
    )


def _training_credit_fields(outcome: Optional[FinalizeOutcome]) -> Dict[str, Any]:
    """The training-credit report of a finalize, as response fields."""
    if outcome is None:
        return {}
    return {
        "training_credit": outcome.training_credit,
        "training_records_completed": outcome.training_records_completed,
        "training_approval_pending": outcome.training_approval_pending,
        "training_attendees_pending": outcome.training_attendees_pending,
        "training_attendees_uncredited": outcome.training_attendees_uncredited,
        "training_uncredited_names": outcome.training_uncredited_names,
        "admin_hours_entries_removed": outcome.admin_hours_entries_removed,
    }


async def _assert_attendance_open(
    db: AsyncSession,
    event_id: UUID,
    organization_id,
    action: str,
) -> None:
    """Reject the request when this event's attendance is finalized.

    For endpoints that do their own inline ORM work (external attendees) or
    that loop over many members (bulk add) rather than routing through a
    single guarded service call.
    """
    error = await EventService(db).attendance_lock_error_for(
        event_id, organization_id, action
    )
    if error:
        raise _event_error(error)


# How a caller was admitted to an event's attendance tools; also the audit
# trail's "acting_as".
ACCESS_EVENTS_MANAGER = "events_manager"
ACCESS_TRAINING_MANAGER = "training_manager"
ACCESS_ORGANIZER = "organizer"

TRAINING_MANAGER_PERMISSION = "training.manage"


def attendance_access(event: Event, user: User) -> Optional[str]:
    """Who may run this event's attendance, and in what capacity.

    * ``events.manage`` — any event.
    * ``training.manage`` — any Training event. The minutes recorded there
      become training credit, which is the training officer's to oversee.
    * The event's organizer or alternate — their own event. On a Training
      event they add, check in and remove, but do not correct times or hours
      (see ``may_correct_attendance_times``).

    One definition for the gate below and the ``attendance_access`` field on
    the event, so the page offers exactly what the API accepts (#29).
    """
    if user_has_permission(user, EVENT_MANAGER_PERMISSION):
        return ACCESS_EVENTS_MANAGER
    if event.event_type == EventType.TRAINING and user_has_permission(
        user, TRAINING_MANAGER_PERMISSION
    ):
        return ACCESS_TRAINING_MANAGER
    if is_event_organizer(event, user):
        return ACCESS_ORGANIZER
    return None


def may_correct_attendance_times(event: Event, access: Optional[str]) -> bool:
    if access is None:
        return False
    return not (access == ACCESS_ORGANIZER and event.event_type == EventType.TRAINING)


async def _authorize_attendance_manager(
    db: AsyncSession,
    event_id: UUID,
    user: User,
    *,
    corrects_times: bool = False,
) -> str:
    """Admit the caller to an event's attendance tools — the roster, its
    history and counts, the member picker, and adding, checking in,
    correcting and removing attendees — and return how (an ``ACCESS_*``).

    An ``events.manage`` holder is let through before any read, so their
    behaviour (including a missing event's error) is what it was when these
    routes gated on ``require_permission``. Everyone else is decided against
    the event read org-scoped, so an organizer id on another department's row
    cannot admit anyone (#14b).
    """
    if user_has_permission(user, EVENT_MANAGER_PERMISSION):
        return ACCESS_EVENTS_MANAGER
    result = await db.execute(
        select(Event)
        .where(Event.id == str(event_id))
        .where(Event.organization_id == str(user.organization_id))
    )
    event = result.scalar_one_or_none()
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    access = attendance_access(event, user)
    if access is None:
        raise CodedHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Insufficient permissions",
            error_code=ErrorCode.PERM_INSUFFICIENT,
        )
    if corrects_times and not may_correct_attendance_times(event, access):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "On a training event, check-in times and credited hours are "
                "corrected by a training manager or an event manager."
            ),
        )
    return access


def _refuse_own_attendance(access: str, user: User, target_user_id) -> None:
    """An organizer admitted on the event alone may not write their own
    attendance. Attendance requests hold the same line — the point is that
    someone else vouches for you — and an organizer could otherwise credit
    themselves on an event nobody else oversees. They check in like any
    member, or ask the alternate or a manager."""
    if access == ACCESS_ORGANIZER and str(target_user_id) == str(user.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "You cannot record your own attendance at an event you organize. "
                "Check in yourself, or ask the alternate organizer or a manager."
            ),
        )


def training_manager_administers(event: Event, user: User) -> bool:
    """Whether *user* runs this event as its training manager: a Training event
    and ``training.manage``. Such a holder edits the event and closes and
    reopens its attendance without ``events.manage`` or
    ``events.reopen_attendance``, because what those steps decide on a Training
    event is training credit, the training officer's to oversee. One definition
    for the gate below and the ``can_*`` flags on the event (#29)."""
    return event.event_type == EventType.TRAINING and user_has_permission(
        user, TRAINING_MANAGER_PERMISSION
    )


async def _authorize_event_admin(
    db: AsyncSession, event_id: UUID, user: User, permission: str
) -> str:
    """Admit a holder of *permission* (as the route always did), or a training
    manager on a Training event. Returns how, for the audit trail's
    ``acting_as``: *permission* itself, or ``training_manager``.

    The grant is tested before any read, so its holders see what they saw when
    the route gated on ``require_permission``. Everyone else is decided against
    the event read org-scoped (#14b): 404 outside the caller's org, 403 for an
    event that is not Training or a caller without ``training.manage``.
    """
    if user_has_permission(user, permission):
        return permission
    result = await db.execute(
        select(Event)
        .where(Event.id == str(event_id))
        .where(Event.organization_id == str(user.organization_id))
    )
    event = result.scalar_one_or_none()
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    if not training_manager_administers(event, user):
        raise CodedHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Insufficient permissions",
            error_code=ErrorCode.PERM_INSUFFICIENT,
        )
    return ACCESS_TRAINING_MANAGER


async def _refuse_training_credit_at_station(
    db: AsyncSession, event_id: UUID, user: User, at_station: bool
) -> None:
    """Closing out a Training event writes its attendees' training records, and
    a course can certify a qualification. The next person at a shared station
    could do that in an absent officer's name, so there the event's times and
    its close-out wait for the officer's own device. Checking members in does
    not credit them, and still works.
    """
    if not at_station:
        return
    event_type = await db.scalar(
        select(Event.event_type)
        .where(Event.id == str(event_id))
        .where(Event.organization_id == str(user.organization_id))
    )
    if event_type == EventType.TRAINING:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "A training event is closed out from your own phone or "
                "computer, not at a shared station."
            ),
        )


def _refuse_type_change_off_training(access: str, update_fields: dict) -> None:
    """A training manager edits a Training event but may not make it something
    else: that would take the event, and its attendance, out of training
    oversight and out of their own reach in the same save."""
    if access != ACCESS_TRAINING_MANAGER or "event_type" not in update_fields:
        return
    if update_fields["event_type"] != EventType.TRAINING.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "A training manager cannot change a training event's type. "
                "Ask an event manager."
            ),
        )


def _refuse_training_details_from_training_manager(
    access: str, event_data: EventUpdate
) -> None:
    """Every write to a training session needs events.manage, including
    which sessions count toward an attendance requirement (TR14-2). A
    training manager admitted to edit a Training event's own fields does not
    gain that through this route."""
    if access == ACCESS_TRAINING_MANAGER and event_data.training_details is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Training details are changed by an event manager.",
        )


async def _audit_training_details_updated(
    db: AsyncSession,
    current_user: User,
    event_id: UUID,
    plans: Sequence[SessionDetailsPlan],
    scope: str,
) -> None:
    """Record what an edit's training details changed, if anything.

    Judged from the plans the save applied, not from the payload: the edit
    form sends every field it owns on every save (pitfall #1), so a
    description fix restates the attendance links, and recording each of
    those as a "set" buried the saves that changed which sessions count
    toward an attendance requirement (TR14-2). The links are recorded only
    when the set changes on some session.
    """
    fields: Set[str] = set()
    links: Optional[List[str]] = None
    for plan in plans:
        fields.update(plan.changes)
        if plan.link_ids is not None:
            links = plan.link_ids
        if plan.attach is not None:
            attached = plan.attach.model_dump(exclude_unset=True, exclude_none=True)
            attached_links = attached.pop("attendance_requirement_ids", None)
            fields.update(attached)
            if attached_links:
                links = [str(r) for r in attached_links]
    if links is not None:
        fields.add("attendance_requirement_ids")
    if not fields:
        return
    entry: Dict[str, Any] = {
        "event_id": str(event_id),
        "scope": scope,
        "fields": sorted(fields),
    }
    if links is not None:
        entry["action"] = "attendance_requirements_set"
        entry["attendance_requirement_ids"] = links
    await log_audit_event(
        db=db,
        event_type="training_session_updated",
        event_category="training",
        severity="info",
        event_data=entry,
        user_id=str(current_user.id),
        username=current_user.username,
    )


async def _audit_training_details_created(
    db: AsyncSession,
    current_user: User,
    events: List[Event],
    details: TrainingSessionAttach,
) -> None:
    """Record the training details an event (or series) was created with.

    Which sessions count toward an attendance requirement moves members'
    attendance percentages, and any events.manage holder may choose it
    (TR14-2, accepted 2026-11-10), so the choice is kept on the audit trail.
    """
    if not events:
        return
    await log_audit_event(
        db=db,
        event_type="training_session_created",
        event_category="training",
        severity="info",
        event_data={
            "event_id": str(events[0].id),
            "occurrences": len(events),
            "fields": sorted(details.model_dump(exclude_unset=True).keys()),
            "attendance_requirement_ids": [
                str(r) for r in details.attendance_requirement_ids or []
            ],
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


def _may_edit_event(event: Event, user: User) -> bool:
    return user_has_permission(
        user, EVENT_MANAGER_PERMISSION
    ) or training_manager_administers(event, user)


def _attachments_for(event: Event, user: User) -> Optional[List[Dict[str, Any]]]:
    """The event's attachments as ``user`` may see them.

    ``file_path`` is where the file sits in storage. The forms that copy an
    event send it back, so whoever may edit the event keeps it; a member
    downloads by attachment id and has no use for it (owner decision
    2026-12-16, EV2-44).
    """
    if event.attachments is None or _may_edit_event(event, user):
        return event.attachments
    return [
        {key: value for key, value in attachment.items() if key != "file_path"}
        for attachment in event.attachments
    ]


def _street_address(location: Location | None) -> str | None:
    """The location's address on one line, or None when it has no street."""
    if location is None or not (location.address or "").strip():
        return None
    state_zip = " ".join(p.strip() for p in (location.state, location.zip) if p)
    parts = (location.address, location.city, state_zip)
    return ", ".join(p.strip() for p in parts if p and p.strip())


def _build_event_response(event: Event, **extra_fields) -> EventResponse:
    """Build an EventResponse from an Event model, including location and allowed_rsvp_statuses."""
    location_name = None
    if event.location_obj:
        location_name = event.location_obj.name

    # Empty for a caller who does not run the meeting, and where the audience
    # was not loaded; see audience_fields.
    audience = audience_fields(event)

    recurrence_pattern_val = None
    if event.recurrence_pattern:
        recurrence_pattern_val = (
            event.recurrence_pattern.value
            if hasattr(event.recurrence_pattern, "value")
            else event.recurrence_pattern
        )

    return EventResponse(
        id=event.id,
        organization_id=event.organization_id,
        title=event.title,
        description=event.description,
        event_type=(
            (
                event.event_type.value
                if hasattr(event.event_type, "value")
                else event.event_type
            )
            if event.event_type
            else "other"
        ),
        custom_category=event.custom_category,
        location_id=event.location_id,
        location=event.location,
        location_name=location_name,
        location_address=_street_address(event.location_obj),
        location_details=event.location_details,
        start_datetime=event.start_datetime,
        end_datetime=event.end_datetime,
        volunteer_setup_minutes=event.volunteer_setup_minutes,
        actual_start_time=event.actual_start_time,
        actual_end_time=event.actual_end_time,
        requires_rsvp=event.requires_rsvp,
        rsvp_deadline=event.rsvp_deadline,
        max_attendees=event.max_attendees,
        allowed_rsvp_statuses=event.allowed_rsvp_statuses,
        is_mandatory=event.is_mandatory,
        mandatory_membership_types=event.mandatory_membership_types,
        allow_guests=event.allow_guests,
        ask_dietary_restrictions=event.ask_dietary_restrictions,
        attendee_visibility=event.attendee_visibility,
        send_reminders=event.send_reminders,
        reminder_target=event.reminder_target,
        reminder_schedule=event.reminder_schedule or [24],
        check_in_window_type=(
            (
                event.check_in_window_type.value
                if hasattr(event.check_in_window_type, "value")
                else event.check_in_window_type
            )
            if event.check_in_window_type
            else "flexible"
        ),
        check_in_minutes_before=event.check_in_minutes_before,
        check_in_minutes_after=event.check_in_minutes_after,
        require_checkout=event.require_checkout,
        # Both guest flags have to be listed explicitly. This builder names
        # every field rather than validating from the ORM object, so a field it
        # forgets falls back to the schema default — and for these two that
        # default is False, which is a plausible value rather than an error.
        # The read reported guest check-in as off however it was stored, and
        # because the edit form loads from here, opening that form and saving
        # anything wrote the false back and switched the feature off.
        allow_guest_check_in=event.allow_guest_check_in,
        guest_check_in_creates_prospect=event.guest_check_in_creates_prospect,
        custom_fields=event.custom_fields,
        attachments=event.attachments,
        is_recurring=event.is_recurring or False,
        recurrence_pattern=recurrence_pattern_val,
        recurrence_end_date=event.recurrence_end_date,
        recurrence_custom_days=event.recurrence_custom_days,
        recurrence_weekday=event.recurrence_weekday,
        recurrence_week_ordinal=event.recurrence_week_ordinal,
        recurrence_month=event.recurrence_month,
        recurrence_parent_id=event.recurrence_parent_id,
        recurrence_exceptions=event.recurrence_exceptions,
        rolling_recurrence=event.rolling_recurrence or False,
        template_id=event.template_id,
        is_draft=event.is_draft or False,
        is_cancelled=event.is_cancelled,
        cancellation_reason=event.cancellation_reason,
        cancelled_at=event.cancelled_at,
        postponed_at=event.postponed_at,
        postponed_from_start=event.postponed_from_start,
        postponement_reason=event.postponement_reason,
        attendance_finalized_at=event.attendance_finalized_at,
        attendance_finalized_by=event.attendance_finalized_by,
        guest_headcount=event.guest_headcount,
        outreach_outcome_note=event.outreach_outcome_note,
        outreach_apparatus_ids=event.outreach_apparatus_ids,
        outreach_materials=event.outreach_materials,
        outreach_photos=event.outreach_photos,
        created_by=event.created_by,
        organizer_id=event.organizer_id,
        alternate_organizer_id=event.alternate_organizer_id,
        updated_by=event.updated_by,
        created_at=event.created_at,
        updated_at=event.updated_at,
        check_in_opens_at=EventService._get_check_in_window(event)[0],
        check_in_closes_at=EventService._get_check_in_window(event)[1],
        is_restricted=event.is_restricted,
        attendance_mode=event.attendance_mode,
        virtual_meeting_url=event.virtual_meeting_url,
        minutes_publish_target=event.minutes_publish_target,
        audience_position_ids=audience.get("audience_position_ids", []),
        audience_added_member_ids=audience.get("audience_added_member_ids", []),
        audience_removed_member_ids=audience.get("audience_removed_member_ids", []),
        **extra_fields,
    )


def _may_view_attendees(event: Event, org_settings: Any, user: User) -> bool:
    """Whether ``user`` may read the event's going-list.

    The one rule: ``list_event_attendees`` enforces it and the detail response
    reports it, so the page asks only when the answer will be yes.
    """
    return resolve_attendee_visibility(
        event, org_settings
    ) == AttendeeVisibility.MEMBERS or user_has_permission(user, "events.manage")


def _display_name(user: Optional[User]) -> Optional[str]:
    """Human-readable name for a roster row, falling back to the username.

    A member whose first/last names are both blank would otherwise appear as an
    empty row on the attendee list — present, but nameless.
    """
    if not user:
        return None
    return user.display_name or user.username


async def _resolve_display_names(
    db: AsyncSession, user_ids: Set[str], organization_id
) -> Dict[str, str]:
    """Names for a set of user ids stored on an event, keyed by id.

    Batched because the detail endpoint resolves two of them (the organizer and
    whoever closed the event) and one round trip is enough for both.

    Org-scoped: the ids are not client-supplied, but a bare by-id read on
    `users` is the shape the 2026-07 audit kept finding, and a user outside the
    caller's organization must not be named back. An id that does not resolve is
    simply absent from the result, so the caller reports no name rather than
    inventing one.

    Deliberately does not filter `deleted_at` / `is_active`: a member who
    organized an event and has since left the department is still who organized
    it, and hiding the name would read as missing data rather than as a
    departure.
    """
    if not user_ids:
        return {}
    result = await db.execute(
        select(User).where(
            User.id.in_(user_ids),
            User.organization_id == organization_id,
        )
    )
    resolved = {}
    for user in result.scalars().all():
        name = _display_name(user)
        if name:
            resolved[str(user.id)] = name
    return resolved


def _names_to_resolve(event, current_user) -> Dict[str, str]:
    """Which display names the detail view should resolve, as field -> user id.

    Keyed by response field rather than by user id: the organizer is usually the
    same person who closed their own event, and keying by id would collapse the
    two fields onto one another and drop a name.

    The organizer is gated on events.manage. Closing an event and correcting its
    check-ins are the same grant in code but different jobs in a department, so
    whoever is about to finalize needs to know whose event it is — and nobody
    else does. The gate lives here rather than in the client because this
    endpoint's response is cached client-side: a field withheld only in JSX is
    still delivered to every member who opens an event.

    The finalizer's name stays ungated, as it has been. The attendance-lock badge
    that names it renders for every member, and moving that behind a permission
    would be a regression dressed up as a new feature.
    """
    wanted = {}
    if event.attendance_finalized_by:
        wanted["attendance_finalized_by_name"] = str(event.attendance_finalized_by)
    if event.created_by and user_has_permission(current_user, "events.manage"):
        wanted["created_by_name"] = str(event.created_by)
    # The organizer pair is shown to whoever may hand the event over, which
    # includes the organizer and alternate themselves without events.manage:
    # the transfer dialog has to say who holds the roles now.
    if can_manage_organizers(event, current_user):
        if event.organizer_id:
            wanted["organizer_name"] = str(event.organizer_id)
        if event.alternate_organizer_id:
            wanted["alternate_organizer_name"] = str(event.alternate_organizer_id)
    return wanted


def _build_rsvp_response(
    rsvp, user=None, event=None, *, at_station: bool = False
) -> RSVPResponse:
    """Build an RSVPResponse from an EventRSVP model and optional User.

    ``credited_check_in_at``, ``credited_check_out_at`` and
    ``credited_duration_minutes`` need the event's schedule, so they are
    reported only when the caller passes the event. A shared station's screen
    gets neither the email nor the two answers that can be medical.
    """
    status_val = rsvp.status.value if hasattr(rsvp.status, "value") else rsvp.status
    return RSVPResponse(
        id=rsvp.id,
        event_id=rsvp.event_id,
        user_id=rsvp.user_id,
        status=status_val,
        guest_count=rsvp.guest_count,
        notes=rsvp.notes,
        dietary_restrictions=None if at_station else rsvp.dietary_restrictions,
        accessibility_needs=None if at_station else rsvp.accessibility_needs,
        responded_at=rsvp.responded_at,
        updated_at=rsvp.updated_at,
        checked_in=rsvp.checked_in,
        checked_in_at=rsvp.checked_in_at,
        checked_out_at=rsvp.checked_out_at,
        present_without_seat=bool(getattr(rsvp, "present_without_seat", False)),
        attendance_duration_minutes=rsvp.attendance_duration_minutes,
        early_check_in_minutes=rsvp.early_check_in_minutes,
        credited_check_in_at=(
            EventService.credited_check_in_time(event, rsvp)
            if event is not None
            else None
        ),
        credited_check_out_at=(
            EventService.credited_check_out_time(event, rsvp)
            if event is not None
            else None
        ),
        credited_duration_minutes=(
            EventService.measured_minutes(
                event, rsvp, EventService.effective_end(event)
            )
            if event is not None
            else None
        ),
        override_check_in_at=rsvp.override_check_in_at,
        override_check_out_at=rsvp.override_check_out_at,
        override_duration_minutes=rsvp.override_duration_minutes,
        overridden_by=rsvp.overridden_by,
        overridden_at=rsvp.overridden_at,
        user_name=user.display_name if user else None,
        user_email=user.email if user and not at_station else None,
    )


# ============================================
# Event Endpoints
# ============================================


async def _list_items(
    db: AsyncSession,
    organization_id: str,
    rows: list[dict],
    user_id: str | None = None,
) -> list[EventListItem]:
    event_ids = [str(row["event"].id) for row in rows]
    # Which of these the caller is on leave for: shown "On leave", not asked
    # to RSVP (owner decision 2026-12-01, event_leave).
    away = (
        await events_member_is_on_leave_for(
            db,
            organization_id,
            user_id,
            [as_leave_event(row["event"]) for row in rows],
        )
        if user_id
        else set()
    )
    counted = await TrainingSessionService(db).events_counting_toward_attendance(
        event_ids, organization_id
    )
    imported = await imported_event_ids(db, organization_id, event_ids)
    seats_open = await open_volunteer_seats(
        db, organization_id, [row["event"] for row in rows]
    )
    outsiders = (
        await EventAudienceService(db).outside_audience(
            [row["event"] for row in rows], user_id
        )
        if user_id
        else set()
    )
    items = []
    for row in rows:
        item = _to_list_item(row, str(row["event"].id) in counted)
        item.volunteer_seats_open = seats_open.get(str(row["event"].id))
        was_imported = str(row["event"].id) in imported
        item.source = kind_for(was_imported)
        item.source_label = label_for(was_imported)
        item.user_on_leave = str(row["event"].id) in away
        item.user_outside_audience = str(row["event"].id) in outsiders
        items.append(item)
    return items


def _to_list_item(row: dict, counts_toward_attendance: bool = False) -> EventListItem:
    """Project one ``EventService.list_events`` row onto the list schema."""
    event = row["event"]
    return EventListItem(
        id=event.id,
        title=event.title,
        description=event.description,
        event_type=(
            (
                event.event_type.value
                if hasattr(event.event_type, "value")
                else event.event_type
            )
            if event.event_type
            else "other"
        ),
        custom_category=event.custom_category,
        start_datetime=event.start_datetime,
        end_datetime=event.end_datetime,
        location_id=event.location_id,
        location=event.location,
        location_name=event.location_obj.name if event.location_obj else None,
        requires_rsvp=event.requires_rsvp,
        is_mandatory=event.is_mandatory,
        mandatory_membership_types=event.mandatory_membership_types,
        is_draft=event.is_draft or False,
        is_restricted=event.is_restricted,
        attendance_mode=event.attendance_mode,
        is_cancelled=event.is_cancelled,
        postponed_from_start=event.postponed_from_start,
        is_recurring=event.is_recurring or False,
        recurrence_parent_id=event.recurrence_parent_id,
        attendance_finalized_at=event.attendance_finalized_at,
        rsvp_count=row["rsvp_count"],
        going_count=row["going_count"],
        waitlist_count=row.get("waitlist_count"),
        occupied_seats=row.get("occupied_seats"),
        allowed_rsvp_statuses=(
            event.allowed_rsvp_statuses or DEFAULT_ALLOWED_RSVP_STATUSES
        ),
        user_rsvp_status=row["user_rsvp_status"],
        rsvp_deadline=event.rsvp_deadline,
        max_attendees=event.max_attendees,
        check_in_opens_at=row["check_in_opens_at"],
        check_in_closes_at=row["check_in_closes_at"],
        user_attended=row["user_attended"],
        credited_hours=row["credited_hours"],
        hour_category_label=row["hour_category_label"],
        counts_toward_attendance=counts_toward_attendance,
    )


@router.get("", response_model=list[EventListItem])
async def list_events(
    event_type: str | None = None,
    custom_category: str | None = None,
    exclude_event_types: str | None = None,
    start_after: datetime | None = None,
    start_before: datetime | None = None,
    end_after: datetime | None = None,
    end_before: datetime | None = None,
    include_cancelled: bool = False,
    include_drafts: bool = False,
    mandatory_only: bool = False,
    recurrence_series_id: UUID | None = None,
    newest_first: bool = False,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List all events with optional filtering

    Use `exclude_event_types` (comma-separated) to hide certain event types.
    Hall coordinators can use `exclude_event_types=training` to see only
    non-training events while double-booking prevention still applies.

    Use `end_after` to filter events that end on or after a given time
    (useful for showing only current and future events).

    Use `mandatory_only` to narrow to mandatory events — the events list uses
    it to find recent mandatory events the member never checked in to.

    Use `recurrence_series_id` (a series' first event) to list that series
    alone: the first event and every occurrence created from it.

    Events come soonest first. `newest_first` reverses that, for paging back
    through past events from the most recent.

    **Authentication required**
    """
    # Parse comma-separated exclude list
    exclude_list = None
    if exclude_event_types:
        exclude_list = [t.strip() for t in exclude_event_types.split(",") if t.strip()]

    draft_types = visible_draft_types(current_user)
    service = EventService(db)
    rows = await service.list_events(
        organization_id=current_user.organization_id,
        user_id=current_user.id,
        event_type=event_type,
        custom_category=custom_category,
        exclude_event_types=exclude_list,
        start_after=start_after,
        start_before=start_before,
        end_after=end_after,
        end_before=end_before,
        include_cancelled=include_cancelled,
        # Drafts are unannounced and for those who may see them
        # (draft_visibility). The flag is the client's request, not its
        # authority: a member who sends it anyway gets published events, and
        # a training manager gets Training drafts only.
        include_drafts=include_drafts and draft_types is None,
        include_draft_types=draft_types if include_drafts else None,
        mandatory_only=mandatory_only,
        recurrence_series_id=recurrence_series_id,
        newest_first=newest_first,
        skip=skip,
        limit=limit,
    )

    return await _list_items(
        db, str(current_user.organization_id), rows, str(current_user.id)
    )


@router.get("/missed-mandatory", response_model=list[EventListItem])
async def list_missed_mandatory_events(
    since_days: int = Query(30, ge=1, le=365),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Recent mandatory events the caller was expected at and has no check-in for.

    Narrower than `GET /events?mandatory_only=true&end_before=…` on purpose:
    that one would also return events held before the member was hired, events
    held during an approved leave of absence, events a training waiver excuses
    (blanket, or naming a requirement the event's session counts toward), and
    events mandatory only for a membership type the member does not hold. The
    events list shows these under a heading promising they "clear as you
    respond", and none of them can be cleared by responding — so the exclusion
    belongs on the server, where a forgetful client cannot skip it.

    **Authentication required**
    """
    now = datetime.now(dt_timezone.utc)
    service = EventService(db)
    rows = await service.list_missed_mandatory_events(
        organization_id=current_user.organization_id,
        user_id=current_user.id,
        since=now - timedelta(days=since_days),
        until=now,
    )
    return await _list_items(
        db, str(current_user.organization_id), rows, str(current_user.id)
    )


async def _announce_new_event(
    db: AsyncSession,
    background_tasks: BackgroundTasks,
    organization_id: Any,
    event: Event,
) -> None:
    """Fan a new event out to the org's chat integrations (Slack/Discord/
    Teams) and webhooks after the response — best-effort, in its own DB
    session. A series is announced once, by its first occurrence.

    A draft is not announced: it is announced when published (INT2-11). A
    restricted meeting is never announced: a channel is read by the whole
    department, and often by people outside it.
    """
    if getattr(event, "is_draft", False) or getattr(event, "is_restricted", False):
        return
    event_type_value = (
        event.event_type.value
        if hasattr(event.event_type, "value")
        else event.event_type
    )
    background_tasks.add_task(
        notify_entity_created,
        str(organization_id),
        "event",
        {
            "title": event.title,
            "event_type": event_type_value,
            "start_time": (
                event.start_datetime.isoformat() if event.start_datetime else "TBD"
            ),
            # A picked location is stored by id, with no text of its own.
            "location": await EventService(db).event_location_name(
                event, organization_id
            )
            or "",
        },
    )


async def _open_planned_sheet(db: AsyncSession, current_user: User, event: Event):
    """Open the signup sheet a new or newly published event carries roles for.

    Returns the event to answer with. The event is already saved, so a sheet
    that cannot open is logged and left for the organizer to open from the
    event page (``open_planned_staffing``).
    """
    if not event.staffing_roles or event.staffing_shift_id:
        return event
    # Read before opening: a sheet that cannot open rolls the session back,
    # which expires every loaded row, the signed-in user included, and an
    # expired attribute cannot be read from here without a server error.
    event_id = str(event.id)
    organization_id = str(current_user.organization_id)
    user_id, username = str(current_user.id), current_user.username
    org = await db.scalar(
        select(Organization).where(Organization.id == organization_id)
    )
    opened, _error = await open_planned_staffing(db, event, org, user_id)
    if not opened:
        # The caller goes on reading the user (the announcement, the
        # response), so the row the rollback expired is read again here.
        await db.refresh(current_user)
    # Opening commits or rolls back, and either one expires the instance the
    # response is built from, its location included.
    reloaded = (
        await db.execute(
            select(Event)
            .where(
                Event.id == event_id,
                Event.organization_id == organization_id,
            )
            .options(selectinload(Event.location_obj))
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    if opened:
        await log_audit_event(
            db=db,
            event_type="event_staffing_opened",
            event_category="events",
            severity="info",
            event_data={
                "event_id": event_id,
                "staffing_roles": reloaded.staffing_roles,
            },
            user_id=user_id,
            username=username,
        )
    return reloaded


@router.post("", response_model=EventResponse, status_code=status.HTTP_201_CREATED)
async def create_event(
    event_data: EventCreate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Create a new event

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)

    try:
        event = await service.create_event(
            event_data=event_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )

        await log_audit_event(
            db=db,
            event_type="event_created",
            event_category="events",
            severity="info",
            event_data={
                "event_id": str(event.id),
                "title": await audit_title(db, event),
                "event_type": event.event_type.value,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        if event_data.training_details is not None:
            await _audit_training_details_created(
                db, current_user, [event], event_data.training_details
            )

        if not event.is_draft:
            event = await _open_planned_sheet(db, current_user, event)

        await _announce_new_event(
            db, background_tasks, current_user.organization_id, event
        )

        return _build_event_response(event)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


@router.post("/{event_id}/publish", response_model=EventResponse)
async def publish_event(
    event_id: UUID,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Publish a draft event (sets is_draft to False)

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)

    try:
        event = await service.publish_event(
            event_id=event_id,
            organization_id=current_user.organization_id,
        )

        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
            )

        await log_audit_event(
            db=db,
            event_type="event_published",
            event_category="events",
            severity="info",
            event_data={
                "event_id": str(event.id),
                "title": await audit_title(db, event),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        # A draft created with signup-sheet roles opens the sheet now, when
        # members can open the event it is for.
        event = await _open_planned_sheet(db, current_user, event)

        # A draft was not announced when it was created; it is now.
        await _announce_new_event(
            db, background_tasks, current_user.organization_id, event
        )

        return _build_event_response(event)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


# ============================================
# Event Module Settings
# ============================================

EVENT_SETTINGS_DEFAULTS = {
    "enabled_event_types": [
        "business_meeting",
        "public_education",
        "training",
        "social",
        "fundraiser",
        "ceremony",
        "other",
        # Not in visible_event_types: recruitment is an occasional outreach
        # type, so it lands under the "Other" tab rather than taking a primary
        # filter slot. A department that runs them regularly can promote it in
        # Events settings.
        "recruitment",
    ],
    "visible_event_types": [
        "business_meeting",
        "public_education",
        "training",
        "other",
    ],
    "event_type_labels": {},
    "custom_event_categories": [],
    "visible_custom_categories": [],
    "outreach_event_types": [
        {"value": "fire_safety_demo", "label": "Fire Safety Demo"},
        {"value": "station_tour", "label": "Station Tour"},
        {"value": "cpr_first_aid", "label": "CPR / First Aid Class"},
        {"value": "career_talk", "label": "Career Talk"},
        {"value": "other", "label": "Other"},
    ],
    # Roles a member fills at a community event. Deliberately a separate
    # vocabulary from ShiftPosition: nobody rides a seat on an engine at a
    # school visit, and "Firefighter / Driver / Officer" tells a member
    # nothing about what they would actually be doing. Configurable because
    # departments run different programmes — a smoke-trailer operator, a car
    # seat technician, a puppet show — and a fixed list cannot hold those.
    "outreach_roles": [
        {"value": "tour_guide", "label": "Tour Guide"},
        {"value": "educator", "label": "Educator"},
        {"value": "facilitator", "label": "Facilitator"},
        {"value": "demonstrator", "label": "Demonstrator"},
        {"value": "greeter", "label": "Greeter"},
        {"value": "apparatus_operator", "label": "Apparatus Operator"},
        {"value": "setup_teardown", "label": "Setup & Teardown"},
    ],
    "request_pipeline": {
        "min_lead_time_days": 21,
        "default_assignee_id": None,
        "public_progress_visible": False,
        # Public intake is opt-in (EV-5). The endpoint takes an organization_id
        # from the query string, and those are discoverable through the public
        # calendar, so every active department was reachable by anyone who
        # looked one up. A department that has never configured outreach should
        # not be accepting internet submissions that write rows and email a
        # coordinator. Defaults merge over stored settings, so existing
        # organizations read False until an admin turns it on deliberately.
        "accept_public_requests": False,
        # Per-organization ceiling for public submissions in a day, counted
        # only for submissions that pass validation and the honeypot — parity
        # with the forms module, where counting rejects let anonymous traffic
        # exhaust a department's allowance and lock out legitimate submitters.
        "public_daily_limit": 50,
        # The form a requester is offered once their request is Completed, and
        # the question on it whose answer the report averages as the rating.
        # None until a department chooses one: no feedback is asked for.
        "feedback_form_id": None,
        "feedback_rating_field_id": None,
        "tasks": [
            {
                "id": "review_request",
                "label": "Review Request",
                "description": "Review the incoming request details",
            },
            {
                "id": "assign_coordinator",
                "label": "Assign Coordinator",
                "description": "Assign a team member to coordinate this event",
            },
            {
                "id": "confirm_date",
                "label": "Confirm Date",
                "description": "Confirm the event date with the requester",
            },
            {
                "id": "plan_content",
                "label": "Plan Content",
                "description": "Prepare lesson plan or presentation content",
            },
            {
                "id": "arrange_volunteers",
                "label": "Arrange Volunteers",
                "description": "Recruit and assign volunteers",
            },
            {
                "id": "prepare_equipment",
                "label": "Prepare Equipment",
                "description": "Gather and prepare necessary equipment",
            },
        ],
        "email_triggers": {
            "on_submitted": {
                "enabled": True,
                "notify_assignee": True,
                "notify_requester": True,
            },
            # Internal hand-off: the coordinator hears about it, the member of
            # the public does not. Reassignment used to reuse "on_submitted",
            # which emailed the requester "we have received your request" again.
            "on_assigned": {
                "enabled": True,
                "notify_assignee": True,
                "notify_requester": False,
            },
            "on_in_progress": {"enabled": True, "notify_requester": True},
            "on_scheduled": {"enabled": True, "notify_requester": True},
            "on_postponed": {"enabled": True, "notify_requester": True},
            "on_completed": {"enabled": True, "notify_requester": True},
            "on_declined": {"enabled": True, "notify_requester": True},
            "on_cancelled": {"enabled": True, "notify_requester": True},
            # notify_requester matters: _send_request_notification only mails
            # the requester when it is set, so without it the reminder task
            # runs, marks the reminder sent, and delivers nothing.
            "days_before_event": {
                "enabled": True,
                "notify_requester": True,
                "days": [7, 1],
            },
            # Sent to the membership, not the requester: "we need help staffing
            # this". Manual (a coordinator presses the button) — this entry is
            # what lets a department turn the button off entirely.
            "volunteer_call": {"enabled": True},
        },
    },
    "defaults": {
        "event_type": "other",
        "check_in_window_type": "flexible",
        "check_in_minutes_before": 60,
        "check_in_minutes_after": 15,
        "require_checkout": False,
        "requires_rsvp": False,
        "allowed_rsvp_statuses": DEFAULT_ALLOWED_RSVP_STATUSES,
        "allow_guests": False,
        # Ships as "managers", which is the behavior every installation had
        # before the attendee list was reachable without events.manage. An org
        # opts into member-visible rosters deliberately.
        "attendee_visibility": AttendeeVisibility.MANAGERS.value,
        "is_mandatory": False,
        "send_reminders": True,
        "reminder_target": "going",
        "reminder_schedule": [24],
        "default_reminder_time": "12:00",
        "default_duration_minutes": 60,
    },
    "qr_code": {
        "show_event_description": True,
        "show_location_details": True,
        "custom_instructions": "",
    },
    "cancellation": {
        "require_reason": True,
        "notify_attendees": True,
    },
    # Event type -> position id. Whose members are asked about an attendance
    # request the event's organizer and alternate cannot take; an unset type
    # goes to the Secretary (event_organizer_service).
    FALLBACK_POSITIONS_SETTING: {},
    # Days before an unanswered mandatory event starts that members are asked
    # to respond. Served to every member through /visible-event-types, since
    # the events page needs it and /settings is gated on events.manage.
    "mandatory_rsvp_window_days": MANDATORY_RSVP_WINDOW_DAYS_DEFAULT,
    OUTREACH_REMINDER_SETTINGS_KEY: dict(OUTREACH_REMINDER_DEFAULTS),
}


def mandatory_rsvp_window_days(org_settings: Any) -> int:
    """The organization's mandatory-RSVP window, or the default.

    The PATCH validates the value, but organization settings are free-form
    JSON that other paths can write, so a stored value outside the accepted
    range falls back to the default rather than reaching every member's page.
    """
    events_settings = (org_settings or {}).get("events") or {}
    value = events_settings.get("mandatory_rsvp_window_days")
    if (
        isinstance(value, int)
        and not isinstance(value, bool)
        and MANDATORY_RSVP_WINDOW_DAYS_MIN <= value <= MANDATORY_RSVP_WINDOW_DAYS_MAX
    ):
        return value
    return MANDATORY_RSVP_WINDOW_DAYS_DEFAULT


@router.get("/analytics/summary", response_model=AnalyticsSummary)
async def get_analytics_summary(
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("analytics.view", "events.manage")),
):
    """
    Get aggregated event analytics for the attendance trends dashboard.

    Features #44 (attendance trends), #46 (event type distribution),
    #47 (check-in analytics).

    **Authentication required**
    **Requires permission: analytics.view OR events.manage**
    """
    try:
        service = EventService(db)
        result = await service.get_analytics_summary(
            organization_id=current_user.organization_id,
            start_date=start_date,
            end_date=end_date,
        )
        return AnalyticsSummary(**result)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/settings")
async def get_event_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Get event module settings for the organization.

    **Authentication required**
    **Requires permission: events.manage**
    """
    result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = result.scalar_one_or_none()
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    settings = (org.settings or {}).get("events", {})
    # Merge with defaults so frontend always gets a complete object
    merged = {**EVENT_SETTINGS_DEFAULTS}
    for key, default_val in EVENT_SETTINGS_DEFAULTS.items():
        if key in settings:
            if isinstance(default_val, dict):
                merged[key] = {**default_val, **settings[key]}
            else:
                merged[key] = settings[key]

    return merged


@router.get("/settings/position-options")
async def list_fallback_position_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    The department's positions, by id and name, for choosing who takes
    attendance requests an event's organizers cannot.

    Served here rather than through ``/roles`` because that list is gated on
    positions.view, which an events manager need not hold — and this needs
    only the names, not the grants each position carries.

    **Authentication required**
    **Requires permission: events.manage**
    """
    result = await db.execute(
        select(Position.id, Position.name, Position.slug, Position.is_system)
        .where(Position.organization_id == str(current_user.organization_id))
        .order_by(Position.name)
    )
    # mirrors_rank lets a restricted meeting's picker leave the seeded rank
    # mirrors out: a member carries the rank, not the mirrored position, and
    # the audience matches positions held.
    return [
        {
            "id": r.id,
            "name": r.name,
            "slug": r.slug,
            "mirrors_rank": position_mirrors_rank(r.slug, r.is_system),
        }
        for r in result.all()
    ]


@router.get("/settings/feedback-forms")
async def list_feedback_form_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    The department's published forms, each with the questions that can serve
    as its rating, for choosing the outreach feedback form in settings.

    Listed here rather than read from Forms because choosing one is an events
    setting: an officer who runs outreach need not be able to open Forms.

    **Requires permission: events.manage**
    """
    forms = (
        (
            await db.execute(
                select(FeedbackFormModel)
                .where(
                    FeedbackFormModel.organization_id
                    == str(current_user.organization_id),
                    FeedbackFormModel.status == FormStatus.PUBLISHED,
                )
                .options(selectinload(FeedbackFormModel.fields))
                .order_by(FeedbackFormModel.name)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(form.id),
            "name": form.name,
            "rating_fields": [
                {"id": str(f.id), "label": f.label}
                for f in sorted(form.fields, key=lambda f: f.sort_order)
                if is_rating_field(f)
            ],
        }
        for form in forms
    ]


@router.post("/settings/feedback-forms/starter")
async def create_starter_feedback_form(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Create the starter outreach feedback form and make it the department's.

    A rating from 1 to 5, "What went well?", and "What could we do better?"
    shown at a rating of 3 or less. The department can then edit it in Forms.
    Calling it again returns the form already chosen rather than a second one.

    **Requires permission: events.manage**
    """
    org = await db.get(Organization, str(current_user.organization_id))
    if org is None:
        raise HTTPException(status_code=404, detail="Organization not found")
    form = await OutreachFeedbackService(db).create_starter_form(
        org, str(current_user.id)
    )
    org = await db.get(Organization, str(current_user.organization_id))
    pipeline = get_pipeline_settings(org)
    await log_audit_event(
        db=db,
        event_type="events.feedback_form_set",
        event_category="events",
        severity="info",
        event_data={"form_id": str(form.id), "starter": True},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return {
        "form_id": str(form.id),
        "form_name": form.name,
        "rating_field_id": pipeline.get("feedback_rating_field_id"),
    }


@router.patch("/settings")
async def update_event_settings(
    updates: EventSettingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Update event module settings for the organization.

    **Authentication required**
    **Requires permission: events.manage**
    """
    org = await lock_organization_row(db, current_user.organization_id)
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    # Deep copy to avoid mutating SQLAlchemy's committed state via shared
    # nested references, which would prevent change detection on JSON columns.
    current_settings = copy.deepcopy(dict(org.settings or {}))
    current_events = current_settings.get("events", {})

    # Deep merge the validated updates into existing event settings
    updates_dict = updates.model_dump(exclude_unset=True)

    # XC-1: a fallback position is a client-supplied id that later decides who
    # is sent members' attendance requests, so it must be one of this org's.
    fallback_ids = {
        position_id
        for position_id in (updates_dict.get(FALLBACK_POSITIONS_SETTING) or {}).values()
        if position_id
    }
    if fallback_ids:
        found = set(
            (
                await db.execute(
                    select(Position.id).where(
                        Position.id.in_(fallback_ids),
                        Position.organization_id == str(current_user.organization_id),
                    )
                )
            )
            .scalars()
            .all()
        )
        if fallback_ids - {str(f) for f in found}:
            raise HTTPException(status_code=400, detail="Position not found")

    # XC-1: the default coordinator is a client-supplied user id that every new
    # request is then assigned to. apply_default_assignee re-checks it at read
    # time and skips a foreign one, but it should not be stored to begin with.
    pipeline_update = updates_dict.get("request_pipeline") or {}
    if "default_assignee_id" in pipeline_update:
        try:
            await assert_in_org(
                db,
                User,
                pipeline_update["default_assignee_id"],
                current_user.organization_id,
                allow_none=True,
                label="default coordinator",
            )
            # Only a current member can be made the default coordinator. The
            # one already saved may stay after leaving; that is a separate
            # decision from choosing them again.
            await assert_current_members(
                db,
                [pipeline_update["default_assignee_id"]],
                current_user.organization_id,
                keep=[
                    (current_events.get("request_pipeline") or {}).get(
                        "default_assignee_id"
                    )
                ],
                label="default coordinator",
            )
        except ValueError as e:
            raise HTTPException(status_code=400, detail=safe_error_detail(e))
    # XC-1: the feedback form and its rating question are client-supplied ids
    # the public status page then serves, so both are checked against this
    # department, as the pair they will be after the save.
    # Checked only when either value changes: the settings screen sends the
    # whole pipeline on every save, and an unrelated save (a reordered task)
    # must not fail because the chosen form has since been unpublished.
    stored_pipeline = current_events.get("request_pipeline") or {}
    form_id = pipeline_update.get(
        "feedback_form_id", stored_pipeline.get("feedback_form_id")
    )
    rating_id = pipeline_update.get(
        "feedback_rating_field_id", stored_pipeline.get("feedback_rating_field_id")
    )
    form_changed = form_id != stored_pipeline.get("feedback_form_id")
    if form_changed and "feedback_rating_field_id" not in pipeline_update:
        # A new form cannot keep the old form's question.
        rating_id = None
        pipeline_update["feedback_rating_field_id"] = None
    if form_changed or rating_id != stored_pipeline.get("feedback_rating_field_id"):
        try:
            await OutreachFeedbackService(db).validate_settings(
                str(current_user.organization_id), form_id, rating_id
            )
        except ValueError as e:
            raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if updates_dict.get("outreach_event_types") is not None:
        try:
            updates_dict["outreach_event_types"] = settle_type_role_presets(
                updates_dict["outreach_event_types"],
                (
                    updates_dict.get("outreach_roles")
                    if updates_dict.get("outreach_roles") is not None
                    else current_events.get(
                        "outreach_roles", EVENT_SETTINGS_DEFAULTS["outreach_roles"]
                    )
                ),
            )
        except ValueError as e:
            raise HTTPException(status_code=400, detail=safe_error_detail(e))
    for key, value in updates_dict.items():
        if key in EVENT_SETTINGS_DEFAULTS:
            if isinstance(value, dict) and isinstance(current_events.get(key), dict):
                current_events[key] = {**current_events.get(key, {}), **value}
            else:
                current_events[key] = value

    current_settings["events"] = current_events
    org.settings = current_settings
    await db.commit()
    await db.refresh(org)

    await log_audit_event(
        db=db,
        event_type="events.settings_updated",
        event_category="events",
        severity="info",
        event_data={"updated_keys": list(updates_dict.keys())},
        user_id=str(current_user.id),
        username=current_user.username,
    )

    # Return merged result
    merged = {**EVENT_SETTINGS_DEFAULTS}
    for key, default_val in EVENT_SETTINGS_DEFAULTS.items():
        if key in current_events:
            if isinstance(default_val, dict):
                merged[key] = {**default_val, **current_events[key]}
            else:
                merged[key] = current_events[key]

    return merged


@router.get("/visible-event-types", response_model=VisibleEventTypesResponse)
async def get_visible_event_types(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get the list of event types visible as primary filter categories.

    Types not in this list are grouped under the "Other" tab.
    Available to all authenticated users.
    """
    result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = result.scalar_one_or_none()
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    settings = (org.settings or {}).get("events", {})
    visible = settings.get(
        "visible_event_types",
        EVENT_SETTINGS_DEFAULTS["visible_event_types"],
    )
    custom_categories = settings.get(
        "custom_event_categories",
        EVENT_SETTINGS_DEFAULTS["custom_event_categories"],
    )
    visible_custom = settings.get(
        "visible_custom_categories",
        EVENT_SETTINGS_DEFAULTS["visible_custom_categories"],
    )
    return {
        "visible_event_types": visible,
        "custom_event_categories": custom_categories,
        "visible_custom_categories": visible_custom,
        "membership_types": [
            {"value": tier.id, "label": tier.name}
            for tier in mandatory_for_tiers(org.settings)
        ],
        "mandatory_rsvp_window_days": mandatory_rsvp_window_days(org.settings),
    }


@router.get("/templates", response_model=list[EventTemplateResponse])
async def list_event_templates(
    include_inactive: bool = False,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    List all event templates

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)
    templates = await service.list_templates(
        organization_id=current_user.organization_id,
        include_inactive=include_inactive,
        skip=skip,
        limit=limit,
    )
    return [EventTemplateResponse.model_validate(t) for t in templates]


# ============================================
# Public Calendar (no auth required)
# ============================================


class PublicEventItem(BaseModel):
    id: str
    title: str
    description: str | None = None
    event_type: str
    start_datetime: str
    end_datetime: str
    location: str | None = None
    location_details: str | None = None


async def _rate_limit_public_calendar(request: Request) -> None:
    """240 reads a minute per address, before the database is asked.

    The calendar answers anyone who names a department (EV2-65). The same
    allowance as the public website's (``_rate_limit_site``), which lists the
    same events: a portal's visitors can share one address. The address comes
    from ``get_client_ip``, which honours ``TRUSTED_PROXY_IPS``.
    """
    is_limited, _ = await public_rate_limit(
        key=f"pub_event_calendar:{get_client_ip(request)}",
        max_requests=240,
        window_seconds=60,
    )
    if is_limited:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
        )


@router.get(
    "/public-calendar",
    response_model=list[PublicEventItem],
    dependencies=[Depends(_rate_limit_public_calendar)],
)
async def get_public_calendar(
    organization_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    Public-facing event calendar. Returns upcoming public events.
    No authentication required — intended for community-facing portals.
    Rate limited to 240 reads a minute per address.
    """
    events = await upcoming_public_events(db, organization_id)

    return [
        PublicEventItem(
            id=e.id,
            title=e.title,
            description=e.description,
            event_type=(
                e.event_type.value
                if hasattr(e.event_type, "value")
                else str(e.event_type)
            ),
            start_datetime=e.start_datetime.isoformat(),
            end_datetime=e.end_datetime.isoformat(),
            location=e.location,
            location_details=e.location_details,
        )
        for e in events
    ]


@router.get("/outreach-calendar", response_model=list[OutreachCalendarItem])
async def get_outreach_calendar(
    start: datetime = Query(...),
    end: datetime = Query(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Outreach events in a date range, with their signup-sheet and crew fill,
    for the Community Outreach Manager's Overview. At most 93 days.

    **Requires permission: events.manage**
    """
    try:
        rows = await OutreachCalendarService(db).calendar(
            str(current_user.organization_id), start, end
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    return [OutreachCalendarItem(**row) for row in rows]


@router.get("/busy-blocks", response_model=list[EventBusyBlock])
async def list_busy_blocks(
    start: datetime = Query(...),
    end: datetime = Query(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The rooms restricted meetings hold in a date range, for a member outside
    their audience: start, end and room only. At most 93 days. Empty for a
    viewer who sees every event.

    **Authentication required**
    """
    try:
        rows = await EventService(db).list_busy_blocks(
            current_user.organization_id, start, end
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    return [EventBusyBlock(**row) for row in rows]


@router.get("/{event_id}", response_model=EventResponse)
async def get_event(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get a specific event

    **Authentication required**
    """
    service = EventService(db)
    event, user_rsvp = await service.get_event(
        event_id=event_id,
        organization_id=current_user.organization_id,
        user_id=current_user.id,
    )

    # A draft answers 404 to a caller who may not see it (can_see_draft), as
    # the attachments route does, so a guessed id does not confirm an
    # unannounced event exists.
    if not event or (event.is_draft and not can_see_draft(event, current_user)):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    # Shown "On leave" rather than asked to RSVP (owner decision 2026-12-01).
    on_leave = str(event.id) in await events_member_is_on_leave_for(
        db,
        str(current_user.organization_id),
        str(current_user.id),
        [as_leave_event(event)],
    )

    # Count RSVPs
    rsvp_count = len(event.rsvps) if event.rsvps else 0
    going_count = (
        sum(1 for rsvp in event.rsvps if rsvp.status == RSVPStatus.GOING)
        if event.rsvps
        else 0
    )
    not_going_count = (
        sum(1 for rsvp in event.rsvps if rsvp.status == RSVPStatus.NOT_GOING)
        if event.rsvps
        else 0
    )
    maybe_count = (
        sum(1 for rsvp in event.rsvps if rsvp.status == RSVPStatus.MAYBE)
        if event.rsvps
        else 0
    )

    # Waitlist standing, computed in Python from the already eager-loaded
    # rsvps — no extra query. Ordered by (responded_at, id) because that is
    # the tiebroken order promote_from_waitlist promotes on (EV-24); ordering
    # by updated_at would send a member to the back of the line for editing a
    # note, and dropping the id tiebreaker would disagree with promotion
    # whenever two RSVPs land in the same second — MySQL's DATETIME column is
    # only second-precision, so that tie is routine, not an edge case.
    #
    # Filtered to the parties promotion can actually reach, by the rule
    # promote_from_waitlist applies: a party needing more seats than the event
    # holds, or bringing guests to an event that no longer takes them, is
    # passed over there, so counting it here would put a
    # position on somebody who will never be promoted and shift everybody
    # behind them by one. The two have to agree or the number is a guess.
    # (New RSVPs of that size are refused outright; these rows exist only where
    # an organizer lowered max_attendees after somebody had already queued.)
    all_waitlisted = sorted(
        (r for r in (event.rsvps or []) if r.status == RSVPStatus.WAITLISTED),
        key=lambda r: (r.responded_at, r.id),
    )
    waitlisted = [r for r in all_waitlisted if promotable_party(event, r)]
    waitlist_count = len(waitlisted)
    # Seats, not members: the cap counts 1 + guest_count per going RSVP, so the
    # capacity bar has to as well or it reports room the RSVP path will refuse.
    # Only the audience holds seats on a restricted meeting (rsvp_holds_seat).
    audience = await EventAudienceService(db).member_ids(event)
    occupied_seats = sum(
        rsvp_seats(r)
        for r in (event.rsvps or [])
        if r.status == RSVPStatus.GOING
        and (audience is None or str(r.user_id) in audience)
    )
    user_waitlist_position = next(
        (
            index + 1
            for index, rsvp in enumerate(waitlisted)
            if str(rsvp.user_id) == str(current_user.id)
        ),
        None,
    )
    # Distinguishes "waiting, position unknown" from "waiting for something
    # that cannot happen". Without it a member whose party outgrew the event
    # would be told they will be moved up automatically, which is not true for
    # them — they need to hear that their party is too large, not a reassurance.
    # A party held back only by its guests has something to do about it, so it
    # is told that instead.
    own_waiting = next(
        (r for r in all_waitlisted if str(r.user_id) == str(current_user.id)), None
    )
    user_waitlist_exceeds_capacity = bool(
        own_waiting
        and event.max_attendees
        and 1 + (own_waiting.guest_count or 0) > event.max_attendees
    )
    user_waitlist_held_for_guests = bool(
        own_waiting and own_waiting.guest_count and not event.allow_guests
    )

    # Both names are resolved only on the detail view, which is the one screen
    # that shows who closed the event and who organized it. Rows backfilled from
    # the pre-column marker carry no actor, so the badge reads "Attendance
    # finalized" without a name rather than inventing one. _names_to_resolve
    # owns which of the two this caller may see.
    wanted = _names_to_resolve(event, current_user)
    names = await _resolve_display_names(
        db, set(wanted.values()), current_user.organization_id
    )
    resolved_names = {field: names.get(user_id) for field, user_id in wanted.items()}

    # The list card's per-caller fields, from the same helpers the list uses,
    # so the detail screen states the credit and the member's check-in exactly
    # as the card does. The check-in window itself is set by the builder.
    credited_hours, hour_category_label = await service.resolve_credited_hours(
        event, current_user.organization_id, current_user.id
    )
    # Present by scan or by an officer's override, the list's rule for the same
    # flag: an override writes override_check_in_at without setting checked_in.
    user_attended = bool(
        user_rsvp
        and (user_rsvp.checked_in or user_rsvp.override_check_in_at is not None)
    )
    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    organization = org_result.scalar_one_or_none()
    access = attendance_access(event, current_user)

    counts_toward_attendance = str(event.id) in (
        await TrainingSessionService(db).events_counting_toward_attendance(
            [str(event.id)], current_user.organization_id
        )
    )

    response = _build_event_response(
        event,
        counts_toward_attendance=counts_toward_attendance,
        rsvp_count=rsvp_count,
        going_count=going_count,
        not_going_count=not_going_count,
        maybe_count=maybe_count,
        attendance_finalized_by_name=resolved_names.get("attendance_finalized_by_name"),
        created_by_name=resolved_names.get("created_by_name"),
        organizer_name=resolved_names.get("organizer_name"),
        alternate_organizer_name=resolved_names.get("alternate_organizer_name"),
        can_manage_organizers=can_manage_organizers(event, current_user),
        can_review_attendance_requests=await EventAttendancePetitionService(
            db
        ).may_review(event, current_user),
        attendance_access=access,
        can_correct_attendance_times=may_correct_attendance_times(event, access),
        can_edit_event=_may_edit_event(event, current_user),
        can_reopen_attendance=(
            user_has_permission(current_user, "events.reopen_attendance")
            or training_manager_administers(event, current_user)
        ),
        can_record_guest_headcount=await guest_headcount_offered(
            db, event, current_user
        ),
        can_staff_event=(
            user_has_permission(current_user, EVENT_MANAGER_PERMISSION)
            and not event.is_cancelled
            and await can_open_signup_sheet(db, current_user.organization_id, event.id)
        ),
        can_record_crr=await crr_recording_offered(db, event, current_user),
        volunteer_signup=await member_signup_sheet(
            db, event, organization, str(current_user.id)
        ),
        user_attended=user_attended,
        user_checked_out=bool(
            user_attended
            and user_rsvp
            and (
                user_rsvp.checked_out_at is not None
                or user_rsvp.override_check_out_at is not None
            )
        ),
        credited_hours=credited_hours,
        hour_category_label=hour_category_label,
        can_view_attendees=_may_view_attendees(
            event, organization.settings if organization else None, current_user
        ),
        user_on_leave=on_leave,
        user_outside_audience=(
            audience is not None and str(current_user.id) not in audience
        ),
        user_rsvp_status=(
            (
                user_rsvp.status.value
                if hasattr(user_rsvp.status, "value")
                else user_rsvp.status
            )
            if user_rsvp
            else None
        ),
        user_crew_seat=await crew_seat_label(
            db, event.id, current_user.id, current_user.organization_id
        ),
        waitlist_count=waitlist_count,
        user_waitlist_position=user_waitlist_position,
        user_waitlist_exceeds_capacity=user_waitlist_exceeds_capacity,
        user_waitlist_held_for_guests=user_waitlist_held_for_guests,
        occupied_seats=occupied_seats,
        user_rsvp=(
            UserRSVPSummary(
                status=(
                    user_rsvp.status.value
                    if hasattr(user_rsvp.status, "value")
                    else user_rsvp.status
                ),
                guest_count=user_rsvp.guest_count or 0,
                notes=user_rsvp.notes,
            )
            if user_rsvp
            else None
        ),
    )
    response.attachments = _attachments_for(event, current_user)
    return response


@router.patch("/{event_id}", response_model=EventResponse)
async def update_event(
    event_id: UUID,
    event_data: EventUpdate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Update an event

    **Authentication required**
    **Allowed: events.manage, or training.manage on a Training event**
    """
    access = await _authorize_event_admin(
        db, event_id, current_user, EVENT_MANAGER_PERMISSION
    )
    update_fields = event_data.model_dump(exclude_unset=True)
    _refuse_type_change_off_training(access, update_fields)
    _refuse_training_details_from_training_manager(access, event_data)
    service = EventService(db)
    service.may_move_requests = access != ACCESS_TRAINING_MANAGER
    service.may_change_audience = access != ACCESS_TRAINING_MANAGER

    try:
        changed_significant = set(CHANGES_MEMBERS_ARE_TOLD_OF) & set(
            update_fields.keys()
        )

        # Snapshot old values and RSVPs before update
        old_values: dict = {}
        # Plain ids, not RSVP rows: a planned signup sheet that cannot open
        # rolls the session back before the notices go out, and a row loaded
        # here would be expired by then.
        notify_ids: list[str] = []
        if changed_significant:
            result = await service.get_event(
                event_id=event_id,
                organization_id=current_user.organization_id,
            )
            # get_event answers a missing event with (None, None), which is a
            # truthy tuple: test the event itself, and let the update below
            # report the 404.
            old_event_obj = result[0] if result else None
            if old_event_obj is not None:
                for field in changed_significant:
                    old_values[field] = getattr(old_event_obj, field, None)
                # The waitlist too: a freed seat confirms them into the event
                # as it now stands, and a cancellation already tells them.
                notify_ids = members_to_tell_of_a_change(old_event_obj.rsvps)

        # Unticking Save as Draft on Edit Event publishes the event as surely
        # as Publish does, so it opens the planned signup sheet too. Read
        # before the update: afterwards a draft just published and an event
        # that was already published look the same, and an ordinary edit of
        # the second must not open a sheet its organizer is holding back.
        publishing = update_fields.get("is_draft") is False and bool(
            await db.scalar(
                select(Event.is_draft).where(
                    Event.id == str(event_id),
                    Event.organization_id == str(current_user.organization_id),
                )
            )
        )

        event = await service.update_event(
            event_id=event_id,
            organization_id=current_user.organization_id,
            event_data=event_data,
            updated_by=current_user.id,
        )

        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
            )

        if publishing:
            event = await _open_planned_sheet(db, current_user, event)
            # Publish announces an event kept quiet as a draft, so this does.
            await _announce_new_event(
                db, background_tasks, current_user.organization_id, event
            )

        await log_audit_event(
            db=db,
            event_type="event_updated",
            event_category="events",
            severity="info",
            event_data={
                "event_id": str(event_id),
                "title": await audit_title(db, event),
                "acting_as": access,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await _audit_training_details_updated(
            db, current_user, event_id, service.last_training_plans, scope="this_event"
        )

        # Notify members who answered if significant fields changed. Not for
        # an event that is a draft after the save: members cannot open one,
        # and /notify and Send reminders refuse it for the same reason.
        if changed_significant and notify_ids and not event.is_draft:
            changes_desc = describe_changes(old_values, event)
            if changes_desc:
                try:
                    # Inside the guard: the edit is already saved, and the
                    # email below filters to current members on its own.
                    bell_ids = await service.current_member_ids(
                        notify_ids, current_user.organization_id, event=event
                    )
                    notifications_service = NotificationsService(db)
                    for uid in bell_ids:
                        await notifications_service.log_notification(
                            organization_id=current_user.organization_id,
                            log_data={
                                "channel": NotificationChannel.IN_APP,
                                "recipient_id": uid,
                                "category": "event_update",
                                "subject": f"Event Updated: {event.title}",
                                "message": (
                                    f'The event "{event.title}" has been '
                                    f"updated ({changes_desc}). "
                                    f"Please review the latest details."
                                ),
                                # The message asks the member to review the
                                # event; without this the card offers no way
                                # to open it.
                                "action_url": f"/events/{event.id}",
                            },
                        )
                except Exception as notif_err:
                    logger.error(f"Failed to send update notifications: {notif_err}")
                # And by email, the channel of record (CLAUDE.md pitfall 18),
                # gated by the member's "Event changes and cancellations"
                # switch. Non-fatal for the same reason as the bell: the
                # update is already saved.
                try:
                    await service.email_event_change(
                        event,
                        notify_ids,
                        current_user.organization_id,
                        changes_desc,
                    )
                except Exception as email_err:
                    logger.error(f"Failed to email update notifications: {email_err}")

        return _build_event_response(event)
    except PermissionError as e:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=safe_error_detail(e)
        )
    except ValueError as e:
        # The lock is mapped on the raw error: sanitizing first capped a
        # refusal that names many fields and replaced it with a generic one.
        raise attendance_lock_http_error(e) or HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


@router.patch("/{event_id}/update-future")
async def update_future_events(
    event_id: UUID,
    event_data: EventUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Update this event and all future events in the same recurring series.

    Applies the same update to this event and all subsequent occurrences.

    **Authentication required**
    **Allowed: events.manage, or training.manage on a Training event** — and
    then only when every occurrence it would change is a Training event
    """
    access = await _authorize_event_admin(
        db, event_id, current_user, EVENT_MANAGER_PERMISSION
    )
    _refuse_type_change_off_training(access, event_data.model_dump(exclude_unset=True))
    _refuse_training_details_from_training_manager(access, event_data)
    service = EventService(db)
    service.may_move_requests = access != ACCESS_TRAINING_MANAGER
    service.may_change_audience = access != ACCESS_TRAINING_MANAGER

    try:
        updated_count = await service.update_future_events(
            event_id=event_id,
            organization_id=current_user.organization_id,
            event_data=event_data,
            updated_by=current_user.id,
            only_event_type=(
                EventType.TRAINING if access == ACCESS_TRAINING_MANAGER else None
            ),
        )

        if updated_count == 0:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No events found to update",
            )

        await log_audit_event(
            db=db,
            event_type="event.future_series_updated",
            event_category="events",
            severity="info",
            event_data={
                "event_id": str(event_id),
                "updated_count": updated_count,
                "acting_as": access,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await _audit_training_details_updated(
            db,
            current_user,
            event_id,
            service.last_training_plans,
            scope="this_and_future",
        )
        # Non-fatal: the edit is saved, and a notice that cannot be built must
        # not report it as failed.
        try:
            await service.tell_of_series_change(current_user.organization_id)
        except Exception as notify_err:
            logger.error("Failed to tell members of a series edit: {}", notify_err)

        return {
            "message": f"Successfully updated {counted(updated_count, 'event')}",
            "updated_count": updated_count,
        }
    except EventNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    except PermissionError as e:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=safe_error_detail(e)
        )
    except ValueError as e:
        raise attendance_lock_http_error(e) or HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post(
    "/{event_id}/duplicate",
    response_model=EventResponse,
    status_code=status.HTTP_201_CREATED,
)
async def duplicate_event(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Duplicate an event

    Creates a copy of the event with all settings but without RSVPs or attendance data.

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)
    new_event = await service.duplicate_event(
        event_id=event_id,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
    )

    if not new_event:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )

    await log_audit_event(
        db=db,
        event_type="event_duplicated",
        event_category="events",
        severity="info",
        event_data={
            "source_event_id": str(event_id),
            "new_event_id": str(new_event.id),
            "title": await audit_title(db, new_event),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return _build_event_response(new_event)


@router.delete("/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_event(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Delete an event

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)
    # delete_event raises ValueError for a refusal the caller can act on — the
    # attendance lock, or linked records blocking the cascade. Without this the
    # linked-records message surfaced as a 500 with a generic body.
    try:
        success = await service.delete_event(
            event_id=event_id,
            organization_id=current_user.organization_id,
            actor_id=current_user.id,
        )
    except ValueError as e:
        # Mapped on the raw error like every route, so the next refusal added
        # here cannot be capped by the sanitizer; this one is short fixed text.
        raise attendance_lock_http_error(e) or HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )

    await log_audit_event(
        db=db,
        event_type="event_deleted",
        event_category="events",
        severity="info",
        event_data={"event_id": str(event_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.delete("/{event_id}/series", status_code=status.HTTP_204_NO_CONTENT)
async def delete_event_series(
    event_id: UUID,
    delete_future_only: bool = False,
    from_event_id: Optional[UUID] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Delete all events in a recurring series.

    If from_event_id names an occurrence of the series, deletes that
    occurrence and every later one and keeps the earlier ones ("this and
    future occurrences"); delete_future_only is then ignored. Otherwise, if
    delete_future_only is True, only deletes occurrences that have not
    started yet.

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)

    try:
        deleted_count = await service.delete_event_series(
            parent_event_id=event_id,
            organization_id=current_user.organization_id,
            delete_future_only=delete_future_only,
            from_event_id=from_event_id,
            actor_id=current_user.id,
        )

        if deleted_count == 0:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No events found in this series",
            )

        await log_audit_event(
            db=db,
            event_type="event.series_deleted",
            event_category="events",
            severity="warning",
            event_data={
                "parent_event_id": str(event_id),
                "deleted_count": deleted_count,
                "future_only": delete_future_only,
                "from_event_id": str(from_event_id) if from_event_id else None,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    except ValueError as e:
        raise attendance_lock_http_error(e) or HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post("/{event_id}/cancel", response_model=EventResponse)
async def cancel_event(
    event_id: UUID,
    cancel_data: EventCancel,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Cancel an event

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)

    try:
        event = await service.cancel_event(
            event_id=event_id,
            organization_id=current_user.organization_id,
            reason=cancel_data.cancellation_reason,
            send_notifications=cancel_data.send_notifications,
            actor_id=current_user.id,
        )

        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
            )

        await log_audit_event(
            db=db,
            event_type="event.cancelled",
            event_category="events",
            severity="warning",
            event_data={
                "event_id": str(event_id),
                "reason": cancel_data.cancellation_reason,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        return _build_event_response(event)
    except ValueError as e:
        # Mapped on the raw error like every route, so the next refusal added
        # here cannot be capped by the sanitizer; this one is short fixed text.
        raise attendance_lock_http_error(e) or HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post("/{event_id}/postpone", response_model=EventResponse)
async def postpone_event(
    event_id: UUID,
    postpone_data: EventPostpone,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Postpone an event to a new time

    Moves the event, clears its check-ins and attendance corrections (and the
    admin hours and training credit they produced), keeps its RSVPs, records
    when and from what start it was postponed, and tells every member who
    has not declined (Going, Maybe or waitlisted). Refused on a cancelled or finalized event, for a new
    start in the past, and while attendance requests are pending. Sending the
    same postponement twice changes nothing the second time.

    **Authentication required**
    **Allowed: events.manage, or training.manage on a Training event**
    """
    access = await _authorize_event_admin(
        db, event_id, current_user, EVENT_MANAGER_PERMISSION
    )
    service = EventService(db)
    service.may_move_requests = access != ACCESS_TRAINING_MANAGER
    service.may_change_audience = access != ACCESS_TRAINING_MANAGER
    try:
        event = await service.postpone_event(
            event_id=event_id,
            organization_id=current_user.organization_id,
            new_start=postpone_data.new_start_datetime,
            new_end=postpone_data.new_end_datetime,
            reason=postpone_data.reason,
            send_notifications=postpone_data.send_notifications,
            postponed_by=current_user.id,
        )
    except PermissionError as e:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=safe_error_detail(e)
        )
    except ValueError as e:
        raise attendance_lock_http_error(e) or HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not event:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )

    await log_audit_event(
        db=db,
        event_type="event.postponed",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "postponed_from_start": (
                event.postponed_from_start.isoformat()
                if event.postponed_from_start
                else None
            ),
            "new_start": event.start_datetime.isoformat(),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return _build_event_response(event)


@router.post("/{event_id}/transfer", response_model=EventTransferResponse)
async def transfer_event(
    event_id: UUID,
    transfer: EventTransferRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Hand an event to a new organizer and alternate.

    With ``scope`` "future" on a recurring event, every upcoming occurrence and
    the series itself move too; past occurrences keep their organizer. Open
    attendance requests on the moved events are re-addressed, and the members
    given or relieved of a role are told.

    **Authentication required**
    **Allowed: the event's organizer, its alternate, or events.manage** — the
    per-event part is checked in the service, against an org-scoped read.
    """
    # Read before the transfer: its notices can roll the session back, which
    # expires current_user, and the audit row below needs these.
    actor_id = str(current_user.id)
    actor_username = current_user.username
    service = EventOrganizerService(db)
    try:
        result = await service.transfer(
            event_id=str(event_id),
            actor=current_user,
            organizer_id=str(transfer.organizer_id),
            alternate_id=(
                str(transfer.alternate_organizer_id)
                if transfer.alternate_organizer_id
                else None
            ),
            scope=transfer.scope,
        )
    except LookupError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    except PermissionError as e:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=safe_error_detail(e)
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await log_audit_event(
        db=db,
        event_type="event.transferred",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "scope": transfer.scope,
            "updated_count": result.updated_count,
            "event_ids": result.affected_event_ids,
            "previous_organizer_id": result.previous_organizer_id,
            "previous_alternate_organizer_id": result.previous_alternate_id,
            "organizer_id": str(transfer.organizer_id),
            "alternate_organizer_id": (
                str(transfer.alternate_organizer_id)
                if transfer.alternate_organizer_id
                else None
            ),
        },
        user_id=actor_id,
        username=actor_username,
    )

    return EventTransferResponse(
        updated_count=result.updated_count,
        organizer_id=transfer.organizer_id,
        alternate_organizer_id=transfer.alternate_organizer_id,
    )


@router.post("/{event_id}/cancel-series", response_model=CancelSeriesResponse)
async def cancel_event_series(
    event_id: UUID,
    cancel_data: EventCancel,
    cancel_future_only: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Cancel all events in a recurring series.

    Cancels the parent event and all child occurrences.
    If cancel_future_only is True, only cancels future occurrences.

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)

    try:
        cancelled_count = await service.cancel_series(
            parent_event_id=event_id,
            organization_id=current_user.organization_id,
            reason=cancel_data.cancellation_reason,
            cancel_future_only=cancel_future_only,
            send_notifications=cancel_data.send_notifications,
            actor_id=current_user.id,
        )

        if cancelled_count == 0:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No events found in this series",
            )

        await log_audit_event(
            db=db,
            event_type="event.series_cancelled",
            event_category="events",
            severity="warning",
            event_data={
                "parent_event_id": str(event_id),
                "cancelled_count": cancelled_count,
                "reason": cancel_data.cancellation_reason,
                "future_only": cancel_future_only,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        return CancelSeriesResponse(
            message=f"Successfully cancelled {counted(cancelled_count, 'event')} in the series",
            cancelled_count=cancelled_count,
        )
    except ValueError as e:
        raise attendance_lock_http_error(e) or HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# RSVP Endpoints
# ============================================


def _saved_needs(member: User) -> dict[str, str]:
    """The member's saved dietary and accessibility answers, for a new reply.

    The reply form starts with them everywhere but a shared station, whose
    screen does not show them: without this the event's hosts would not hear of
    an allergy the member had already saved.
    """
    saved = {
        "dietary_restrictions": member.event_dietary_restrictions,
        "accessibility_needs": member.event_accessibility_needs,
    }
    return {field: value for field, value in saved.items() if value}


@router.post("/{event_id}/rsvp", response_model=RSVPResponse)
async def create_or_update_rsvp(
    event_id: UUID,
    rsvp_data: RSVPCreate,
    override: bool = Query(
        False, description="Proceed despite a training-pipeline phase warning"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Create or update an RSVP for an event

    **Authentication required**
    """
    service = EventService(db)
    rsvp, error = await service.create_or_update_rsvp(
        event_id=event_id,
        user_id=current_user.id,
        rsvp_data=rsvp_data,
        organization_id=current_user.organization_id,
        override=override,
        saved_needs=_saved_needs(current_user) if at_station else None,
    )

    if error:
        if error.startswith(PHASE_GATE_PREFIX):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "warning_type": "phase_gate",
                    "message": error[len(PHASE_GATE_PREFIX) :],
                },
            )
        raise _event_error(error)

    return _build_rsvp_response(rsvp, user=current_user, at_station=at_station)


@router.post("/{event_id}/rsvp-series", response_model=RSVPToSeriesResponse)
async def rsvp_to_series(
    event_id: UUID,
    rsvp_data: RSVPCreate,
    override: bool = Query(
        False,
        description="Proceed despite training-pipeline phase warnings on sessions",
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    RSVP to all future events in a recurring series

    A "going" response to a series containing training sessions ahead of the
    member's pipeline phase returns 409 with ``warning_type: "phase_gate"``
    and an ``occurrences`` list naming every such session; nothing is written
    until the request is repeated with ``override=true``.

    **Authentication required**
    """
    service = EventService(db)

    # Resolve the parent event id — if this is a child, use its parent.
    # Scope the fetch to the caller's org so a foreign/unknown id is a clean
    # 404 rather than an existence oracle.
    event_result = await db.execute(
        select(Event).where(
            Event.id == str(event_id),
            Event.organization_id == str(current_user.organization_id),
        )
    )
    event = event_result.scalar_one_or_none()
    if not event:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )

    parent_id = event.recurrence_parent_id or event.id

    try:
        rsvp_count = await service.rsvp_to_series(
            parent_event_id=parent_id,
            user_id=current_user.id,
            organization_id=current_user.organization_id,
            rsvp_data=rsvp_data,
            override=override,
            saved_needs=_saved_needs(current_user) if at_station else None,
        )
    except SeriesPhaseGateWarning as warning:
        count = len(warning.occurrences)
        noun = "session is" if count == 1 else "sessions are"
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "warning_type": "phase_gate",
                "message": (
                    f"{count} {noun} in this series ahead of your current "
                    "training phase."
                ),
                "occurrences": warning.occurrences,
            },
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )

    return RSVPToSeriesResponse(
        message=f"RSVP applied to {rsvp_count} events in the series",
        rsvp_count=rsvp_count,
        skipped_count=service.last_series_skipped,
    )


@router.get("/{event_id}/rsvps", response_model=list[RSVPResponse])
async def list_event_rsvps(
    event_id: UUID,
    status_filter: str | None = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    List all RSVPs for an event

    **Authentication required**
    **Allowed: events.manage; training.manage on a Training event; or the
    event's organizer or alternate** (see ``_authorize_attendance_manager``)
    """
    access = await _authorize_attendance_manager(db, event_id, current_user)
    service = EventService(db)
    rsvps = await service.list_event_rsvps(
        event_id=event_id,
        organization_id=current_user.organization_id,
        status_filter=status_filter,
        skip=skip,
        limit=limit,
    )

    responses = [
        _build_rsvp_response(
            rsvp, user=rsvp.user, event=rsvp.event, at_station=at_station
        )
        for rsvp in rsvps
    ]
    imported = await imported_record_ids(
        db,
        str(current_user.organization_id),
        ImportedRecordKind.EVENT_RSVP,
        [str(r.id) for r in rsvps],
    )
    excuse_statuses = await excuse_request_statuses(
        db, str(current_user.organization_id), str(event_id)
    )
    for response, rsvp in zip(responses, rsvps):
        response.source = kind_for(str(rsvp.id) in imported)
        response.source_label = label_for(str(rsvp.id) in imported)
        response.excuse_request_status = excuse_statuses.get(str(rsvp.user_id))
    if access != ACCESS_EVENTS_MANAGER:
        # An organizer can be any member, so off the events.manage path the
        # roster's email column answers to the same contact policy as
        # eligible-members and the directory.
        policy = await load_contact_policy(
            db,
            current_user.organization_id,
            is_manager=user_has_permission(current_user, "members.manage"),
        )
        for response, rsvp in zip(responses, rsvps):
            response.user_email = policy.email_for(rsvp.user) if rsvp.user else None
    if at_station:
        for response in responses:
            response.user_email = None
    return responses


@router.post("/{event_id}/rsvps/export-record", status_code=status.HTTP_204_NO_CONTENT)
async def record_attendance_export(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Record that the caller exported an event's attendance roster

    The file is built in the browser from the roster already served, so this
    is the only trace that it left the app. The page asks for it before making
    the file and makes none if the record cannot be written (owner decision
    2026-12-05). Whether the file carried members' dietary or accessibility
    answers is counted here, not taken from the caller.

    **Authentication required**
    **Allowed: events.manage; training.manage on a Training event; or the
    event's organizer or alternate** (see ``_authorize_attendance_manager``)
    """
    await _authorize_attendance_manager(db, event_id, current_user)
    org_id = str(current_user.organization_id)
    event = (
        await db.execute(
            select(Event.id).where(
                Event.id == str(event_id), Event.organization_id == org_id
            )
        )
    ).scalar_one_or_none()
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    # Counted here rather than in SQL: the two answers are ciphertext at rest
    # (EV-32), so the database cannot tell a blank one from a real one.
    answers = (
        await db.execute(
            select(
                EventRSVP.status,
                EventRSVP.dietary_restrictions,
                EventRSVP.accessibility_needs,
            ).where(
                EventRSVP.event_id == str(event_id),
                EventRSVP.organization_id == org_id,
            )
        )
    ).all()
    rows = len(answers)
    # As the page writes the file (EV2-60): a declined member's old answer is
    # left out of it, and a blank answer is no answer.
    with_needs = sum(
        1
        for rsvp_status, dietary, accessibility in answers
        if rsvp_status != RSVPStatus.NOT_GOING
        and ((dietary or "").strip() or (accessibility or "").strip())
    )
    entry = await log_audit_event(
        db=db,
        event_type="event_attendance_exported",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "rsvps": int(rows),
            "rsvps_with_needs": int(with_needs),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    # log_audit_event swallows a failed insert and returns None so that an
    # ordinary request is not broken by its own logging. Here the entry is the
    # whole point: the page makes the file only on a 2xx.
    if entry is None:
        await db.rollback()
        logger.error(
            "Attendance export of event {} not recorded: the audit entry could "
            "not be written",
            event_id,
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The export could not be recorded. Please try again.",
        )
    await db.commit()


@router.get("/{event_id}/attendees", response_model=list[EventAttendeeResponse])
async def list_event_attendees(
    event_id: UUID,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.view", "events.manage")),
):
    """
    List the members who are going to an event.

    The member-facing counterpart to ``GET /{event_id}/rsvps``: a going-only
    list of names, with none of the contact details, accommodation notes, guest
    counts or check-in times that endpoint returns. Whether an ordinary member
    may call it is decided per event, falling back to the organization's
    ``events.defaults.attendee_visibility`` setting.

    Note there is deliberately no ``status_filter`` parameter. Adding one is how
    ``waitlisted`` and ``not_going`` would eventually become member-visible;
    this endpoint returns exactly one status, always.

    **Authentication required**
    **Requires permission: events.view or events.manage**
    """
    service = EventService(db)
    event, rsvps = await service.list_event_attendees_for_member(
        event_id=event_id,
        organization_id=current_user.organization_id,
        skip=skip,
        limit=limit,
    )

    # Org-scoped miss. 404 rather than 403 so a foreign event id cannot be used
    # to probe which ids exist in another organization (Pitfall #14a/#14b — the
    # permission dependency above asserts nothing about *this* event).
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")

    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    organization = org_result.scalar_one_or_none()
    if not _may_view_attendees(
        event, organization.settings if organization else None, current_user
    ):
        raise HTTPException(
            status_code=403,
            detail="The attendee list for this event is not shared with members",
        )

    return [
        EventAttendeeResponse(
            user_id=rsvp.user_id,
            user_name=_display_name(rsvp.user),
            status=(
                rsvp.status.value if hasattr(rsvp.status, "value") else rsvp.status
            ),
        )
        for rsvp in rsvps
    ]


@router.get("/{event_id}/rsvp-history", response_model=list[RSVPHistoryResponse])
async def get_rsvp_history(
    event_id: UUID,
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get RSVP change history for an event.

    **Allowed: events.manage; training.manage on a Training event; or the
    event's organizer or alternate** (see ``_authorize_attendance_manager``)
    """
    await _authorize_attendance_manager(db, event_id, current_user)
    service = EventService(db)

    try:
        history = await service.get_rsvp_history(
            event_id=event_id,
            organization_id=current_user.organization_id,
            limit=limit,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )

    return history


@router.get(
    "/{event_id}/eligible-members",
    response_model=list[EligibleMemberResponse],
)
async def get_eligible_members(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Get all active organization members eligible for check-in at an event.

    **Authentication required**
    **Allowed: events.manage; training.manage on a Training event; or the
    event's organizer or alternate** (see ``_authorize_attendance_manager``)
    """
    await _authorize_attendance_manager(db, event_id, current_user)
    # Verify event belongs to organization
    event_result = await db.execute(
        select(Event)
        .where(Event.id == str(event_id))
        .where(Event.organization_id == str(current_user.organization_id))
    )
    event = event_result.scalar_one_or_none()

    if not event:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Event not found",
        )

    # Every member who may attend: current members, and suspended members
    # where the department allows them at events.
    attend_policy = await load_suspension_policy(db, current_user.organization_id)
    members_result = await db.execute(
        select(User)
        .where(User.organization_id == str(current_user.organization_id))
        .where(User.status.in_(attend_policy.event_statuses()))
        .where(User.deleted_at.is_(None))
        .order_by(User.last_name, User.first_name)
    )
    members = members_result.scalars().all()

    # events.manage reaches several operational positions, so this is a
    # member-facing list: the email answers to the department's ceiling and
    # the member's own profile-visibility choice, with members-managers
    # exempt from the choice — the same policy as the directory.
    policy = await load_contact_policy(
        db,
        current_user.organization_id,
        is_manager=user_has_permission(current_user, "members.manage"),
    )

    return [
        {
            "id": member.id,
            "first_name": member.first_name,
            "last_name": member.last_name,
            "preferred_name": member.preferred_name,
            "membership_number": member.membership_number,
            "email": None if at_station else policy.email_for(member),
        }
        for member in members
    ]


@router.post("/{event_id}/check-in", response_model=RSVPResponse)
async def check_in_attendee(
    event_id: UUID,
    check_in_data: CheckInRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Check in an attendee at the event

    **Authentication required**
    **Allowed: events.manage; training.manage on a Training event; or the
    event's organizer or alternate** (see ``_authorize_attendance_manager``)
    """
    access = await _authorize_attendance_manager(db, event_id, current_user)
    _refuse_own_attendance(access, current_user, check_in_data.user_id)
    service = EventService(db)
    rsvp, error = await service.check_in_attendee(
        event_id=event_id,
        user_id=check_in_data.user_id,
        organization_id=current_user.organization_id,
        manager_id=current_user.id,
    )

    if error or rsvp is None:
        raise _event_error(error or "An unexpected error occurred")

    # Get user details
    user_result = await db.execute(select(User).where(User.id == rsvp.user_id))
    user = user_result.scalar_one_or_none()

    await log_audit_event(
        db=db,
        event_type="event_checkin",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "checked_in_user_id": str(check_in_data.user_id),
            "acting_as": access,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return _build_rsvp_response(rsvp, user=user, at_station=at_station)


@router.post("/{event_id}/add-attendee", response_model=RSVPResponse)
async def manager_add_attendee(
    event_id: UUID,
    attendee_data: ManagerAddAttendee,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Add an attendee to an event (manager action)

    Allows managers to add someone to an event and optionally mark them checked in.
    Useful for members who had trouble logging in or scanning the QR code.

    **Authentication required**
    **Allowed: events.manage; training.manage on a Training event; or the
    event's organizer or alternate** (see ``_authorize_attendance_manager``)
    """
    access = await _authorize_attendance_manager(db, event_id, current_user)
    _refuse_own_attendance(access, current_user, attendee_data.user_id)
    service = EventService(db)
    rsvp, error = await service.manager_add_attendee(
        event_id=event_id,
        user_id=attendee_data.user_id,
        organization_id=current_user.organization_id,
        manager_id=current_user.id,
        status=attendee_data.status,
        checked_in=attendee_data.checked_in,
        notes=attendee_data.notes,
    )

    if error or rsvp is None:
        raise _event_error(error or "An unexpected error occurred")

    # Get user details
    user_result = await db.execute(select(User).where(User.id == rsvp.user_id))
    user = user_result.scalar_one_or_none()

    was_update = getattr(rsvp, "was_update", False)
    await log_audit_event(
        db=db,
        event_type=(
            "event_attendee_overwritten" if was_update else "event_attendee_added"
        ),
        event_category="events",
        severity="warning" if was_update else "info",
        event_data={
            "event_id": str(event_id),
            "added_user_id": str(attendee_data.user_id),
            "checked_in": attendee_data.checked_in,
            "overwrote_existing_rsvp": was_update,
            "acting_as": access,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return _build_rsvp_response(rsvp, user=user, at_station=at_station)


@router.post("/{event_id}/bulk-add-attendees", response_model=BulkAddAttendeesResponse)
async def bulk_add_attendees(
    event_id: UUID,
    data: BulkAddAttendees,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Bulk-add multiple attendees to an event (manager action)

    Adds RSVPs for each user_id with the given status. A member who already
    has an RSVP, whatever the answer, is left as they are and counted in
    `skipped_count`.

    **Authentication required**
    **Allowed: events.manage; training.manage on a Training event; or the
    event's organizer or alternate** (see ``_authorize_attendance_manager``)
    """
    access = await _authorize_attendance_manager(db, event_id, current_user)
    if len(data.user_ids) > BULK_ADD_MAX_SIZE:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot add more than {BULK_ADD_MAX_SIZE} attendees at once",
        )

    await _assert_attendance_open(
        db, event_id, current_user.organization_id, "adding attendees"
    )

    service = EventService(db)
    created_count = 0
    skipped_count = 0
    errors = []

    # Pre-fetch all users in a single query to avoid N+1
    user_results = await db.execute(
        select(User)
        .where(User.id.in_([str(uid) for uid in data.user_ids]))
        .where(User.organization_id == str(current_user.organization_id))
    )
    valid_users = {u.id for u in user_results.scalars().all()}

    for user_id in data.user_ids:
        if str(user_id) not in valid_users:
            errors.append(
                {"user_id": str(user_id), "error": "User not found in organization"}
            )
            continue
        if access == ACCESS_ORGANIZER and str(user_id) == str(current_user.id):
            # The single-member routes refuse this outright (see
            # _refuse_own_attendance); a bulk add reports it per row instead,
            # so "add all eligible" still adds everybody else.
            errors.append(
                {
                    "user_id": str(user_id),
                    "error": "You cannot add yourself to an event you organize",
                }
            )
            continue

        _rsvp, error = await service.manager_add_attendee(
            event_id=event_id,
            user_id=user_id,
            organization_id=current_user.organization_id,
            manager_id=current_user.id,
            status=data.status,
            checked_in=False,
            notes=None,
            skip_existing=True,
        )
        if error == ALREADY_ANSWERED:
            skipped_count += 1
        elif error:
            # A finalize can land between the up-front lock check and this
            # row; the row reports the sentence, never the internal marker.
            errors.append(
                {
                    "user_id": str(user_id),
                    "error": attendance_lock_reason(error) or error,
                }
            )
        else:
            created_count += 1

    await log_audit_event(
        db=db,
        event_type="event_bulk_attendees_added",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "user_count": len(data.user_ids),
            "created_count": created_count,
            "skipped_count": skipped_count,
            "acting_as": access,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return BulkAddAttendeesResponse(
        created_count=created_count,
        skipped_count=skipped_count,
        errors=errors,
    )


@router.patch("/{event_id}/rsvps/{user_id}/override", response_model=RSVPResponse)
async def override_rsvp_attendance(
    event_id: UUID,
    user_id: UUID,
    override_data: RSVPOverride,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Override attendance details for an RSVP (manager action)

    Allows managers to correct check-in/check-out times and credit hours
    for attendees who had issues with the automated system. With
    ``add_member``, a member who never answered is added in the same write.

    **Authentication required**
    **Allowed: events.manage; training.manage on a Training event; or the
    event's organizer or alternate** (see ``_authorize_attendance_manager``)
    """
    access = await _authorize_attendance_manager(
        db, event_id, current_user, corrects_times=True
    )
    _refuse_own_attendance(access, current_user, user_id)
    await _refuse_training_credit_at_station(db, event_id, current_user, at_station)
    service = EventService(db)
    rsvp, error = await service.override_rsvp_attendance(
        event_id=event_id,
        user_id=user_id,
        organization_id=current_user.organization_id,
        manager_id=current_user.id,
        override_data=override_data,
    )

    if error or rsvp is None:
        raise _event_error(error or "An unexpected error occurred")

    # Get user details
    user_result = await db.execute(select(User).where(User.id == rsvp.user_id))
    user = user_result.scalar_one_or_none()

    await log_audit_event(
        db=db,
        event_type="event_attendance_override",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "overridden_user_id": str(user_id),
            "override_fields": list(
                override_data.model_dump(exclude_unset=True).keys()
            ),
            "added_member": getattr(rsvp, "was_added", False),
            "acting_as": access,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return _build_rsvp_response(rsvp, user=user, at_station=at_station)


@router.delete("/{event_id}/rsvps/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_attendee(
    event_id: UUID,
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Remove an attendee's RSVP from an event (manager action)

    Permanently deletes the RSVP record for the given user on this event.

    **Authentication required**
    **Allowed: events.manage; training.manage on a Training event; or the
    event's organizer or alternate** (see ``_authorize_attendance_manager``)
    """
    access = await _authorize_attendance_manager(db, event_id, current_user)
    _refuse_own_attendance(access, current_user, user_id)
    service = EventService(db)
    error = await service.remove_attendee(
        event_id=event_id,
        user_id=user_id,
        organization_id=current_user.organization_id,
    )

    if error:
        raise _event_error(error)

    await log_audit_event(
        db=db,
        event_type="event_attendee_removed",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "removed_user_id": str(user_id),
            "acting_as": access,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.post("/{event_id}/promote-waitlist", response_model=RSVPResponse)
async def promote_from_waitlist(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
    at_station: AtStation = False,
):
    """
    Promote the next waitlisted user to 'going' status (manager action)

    Finds the earliest waitlisted RSVP (by responded_at) that can be seated and
    promotes it. Refused on a draft: the member would be told about an event
    they cannot open. A party with guests is passed over while the event does
    not allow guests.

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)
    is_draft = await db.scalar(
        select(Event.is_draft).where(
            Event.id == str(event_id),
            Event.organization_id == str(current_user.organization_id),
        )
    )
    if is_draft:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Publish the event before promoting anyone from its waitlist.",
        )
    rsvp = await service.promote_from_waitlist(
        event_id=event_id,
        organization_id=current_user.organization_id,
    )

    if not rsvp:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No waitlisted users found for this event",
        )

    # Get user info for response
    user_result = await db.execute(select(User).where(User.id == rsvp.user_id))
    user = user_result.scalar_one_or_none()

    await log_audit_event(
        db=db,
        event_type="event_waitlist_promoted",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "promoted_user_id": str(rsvp.user_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return _build_rsvp_response(rsvp, user=user, at_station=at_station)


@router.get("/{event_id}/stats", response_model=EventStats)
async def get_event_stats(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get statistics for an event

    **Authentication required**
    **Allowed: events.manage; training.manage on a Training event; or the
    event's organizer or alternate** (see ``_authorize_attendance_manager``)
    """
    await _authorize_attendance_manager(db, event_id, current_user)
    service = EventService(db)
    stats = await service.get_event_stats(
        event_id=event_id,
        organization_id=current_user.organization_id,
    )

    if not stats:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )

    return stats


@router.post("/{event_id}/record-times", response_model=EventResponse)
async def record_actual_times(
    event_id: UUID,
    times_data: RecordActualTimes,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Record actual start and end times for an event

    This allows the secretary to record when the event actually started and ended,
    so attendance duration can be accurately calculated for all checked-in members.

    **Authentication required**
    **Allowed: events.manage, or training.manage on a Training event**
    """
    await _authorize_event_admin(db, event_id, current_user, EVENT_MANAGER_PERMISSION)
    await _refuse_training_credit_at_station(db, event_id, current_user, at_station)
    service = EventService(db)
    event, error = await service.record_actual_times(
        event_id=event_id,
        organization_id=current_user.organization_id,
        actual_start_time=times_data.actual_start_time,
        actual_end_time=times_data.actual_end_time,
        finalized_by=current_user.id,
        # Only an end time finalizes, and only a finalize feeds the training
        # pipeline that needs to know.
        can_manage_training=(
            times_data.actual_end_time is not None
            and user_has_permission(current_user, "training.manage")
        ),
    )

    if error or event is None:
        raise _event_error(error or "An unexpected error occurred")

    return _build_event_response(event)


async def guest_headcount_offered(
    db: AsyncSession, event: Event, current_user: User
) -> bool:
    """Whether the event page offers this caller a guest headcount.

    The same refusals set_guest_headcount applies — events.manage, an outreach
    event, started, not cancelled — decided here so the page offers the
    control exactly when a save would be accepted (CLAUDE.md #29).
    """
    return (
        user_has_permission(current_user, EVENT_MANAGER_PERMISSION)
        and not event.is_cancelled
        and as_utc(event.start_datetime) <= datetime.now(dt_timezone.utc)
        and await is_outreach_event(db, current_user.organization_id, event.id)
    )


async def crr_recording_offered(
    db: AsyncSession, event: Event, current_user: User
) -> bool:
    """Whether the event page offers this caller CRR activity recording.

    The same refusals POST /crr/activities applies to an event — crr.record or
    events.manage, and an outreach event by is_outreach_event, which already
    excludes a cancelled one — decided here so the page offers the card
    exactly when a save would be accepted (CLAUDE.md #29).
    """
    return (
        user_has_permission(current_user, "crr.record")
        or user_has_permission(current_user, EVENT_MANAGER_PERMISSION)
    ) and await is_outreach_event(db, current_user.organization_id, event.id)


@router.put("/{event_id}/guest-headcount", response_model=EventResponse)
async def set_guest_headcount(
    event_id: UUID,
    body: GuestHeadcountUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Record how many guests were counted at an outreach event, or clear it.

    For an assembly or a block party nobody signs in at: the Community
    Engagement report reads the count as the event's actual audience. Not
    locked by finalized attendance, which governs members' credited time and
    not a count of the public.

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = CommunityEngagementService(db)
    try:
        event = await service.set_guest_headcount(
            str(current_user.organization_id), str(event_id), body.guest_headcount
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    await log_audit_event(
        db=db,
        event_type="event_guest_headcount_recorded",
        event_category="events",
        severity="info",
        event_data={"event_id": str(event_id), "guest_headcount": body.guest_headcount},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    # The commit expired the row, and the builder is synchronous: read it back
    # with what it touches loaded, or it lazy-loads outside the event loop.
    event = await service.load_event(str(current_user.organization_id), str(event_id))
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    return _build_event_response(
        event,
        can_record_guest_headcount=True,
        can_edit_event=True,
    )


@router.put("/{event_id}/outreach-closeout", response_model=EventResponse)
async def set_outreach_closeout(
    event_id: UUID,
    body: OutreachCloseoutUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Record what happened at an outreach event: how it went, which apparatus
    attended, what was handed out and whether photos were taken with consent.

    Owner decision, 2026-11-20. Replaces what was recorded. Refused for an
    event that is not outreach, a cancelled one, or one that has not started.

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = CommunityEngagementService(db)
    try:
        event = await service.set_outreach_closeout(
            str(current_user.organization_id),
            str(event_id),
            body.outcome_note,
            body.apparatus_ids,
            [m.model_dump() for m in body.materials],
            body.photos,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    await log_audit_event(
        db=db,
        event_type="event_outreach_closeout_recorded",
        event_category="events",
        severity="info",
        # Ids and counts only: the outcome note is free text.
        event_data={
            "event_id": str(event_id),
            "apparatus": len(event.outreach_apparatus_ids or []),
            "materials": len(event.outreach_materials or []),
            "photos": event.outreach_photos,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    event = await service.load_event(str(current_user.organization_id), str(event_id))
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    return _build_event_response(
        event,
        can_record_guest_headcount=True,
        can_edit_event=True,
    )


async def _staffed_event(db: AsyncSession, current_user: User, event_id: UUID):
    """The event and its organization, org-scoped (pitfall #14a), or a 404."""
    event = await db.scalar(
        select(Event).where(
            Event.id == str(event_id),
            Event.organization_id == str(current_user.organization_id),
        )
    )
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    org = await db.scalar(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    return event, org


@router.get("/{event_id}/staffing", response_model=EventStaffingResponse)
async def get_event_staffing_sheet(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    The volunteer signup sheet that staffs this event, and who has signed up.

    The sheet is the request's when the event was scheduled from a public
    request (``request_id`` names it), otherwise the event's own.

    **Authentication required**
    **Requires permission: events.manage**
    """
    event, org = await _staffed_event(db, current_user, event_id)
    return await get_event_staffing(db, event, org)


@router.get("/{event_id}/staffing/seats", response_model=EventVolunteerSeatBoard)
async def get_event_volunteer_seats(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    # events.view, which every member holds (_LINE_MEMBER_PERMISSIONS): the
    # board names members, so it is not left to sign-in alone.
    current_user: User = Depends(require_permission("events.view")),
):
    """
    The event's volunteer signup sheet seat by seat, for signing up from the
    event page: each seat's role and who holds it, or that it is open.

    Any member holding ``events.view`` (every member does) who may view the
    event, as on the shift's crew board in Scheduling, which shows the same
    names. A draft answers 404 to a caller who may not see it
    (``can_see_draft``), as the event itself does; so does an event with no live
    sheet, or a cancelled one. Signing up goes through the scheduling signup
    endpoint. Under ``/staffing`` so the client never caches it: it names
    members, and a cached copy would hide a signup.

    **Authentication required**
    **Requires permission: events.view**
    """
    event, org = await _staffed_event(db, current_user, event_id)
    if event.is_draft and not can_see_draft(event, current_user):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    if event.is_cancelled:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="No volunteer signup sheet"
        )
    state = await get_event_staffing(db, event, org)
    if not state["shift_id"]:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="No volunteer signup sheet"
        )
    waitlist = await waitlist_board(
        db,
        str(state["shift_id"]),
        str(current_user.organization_id),
        org,
        str(current_user.id),
    )
    from app.services.scheduling_service import SchedulingService, SignupActor

    service = SchedulingService(db)
    shift = await service.get_shift_by_id(
        state["shift_id"], current_user.organization_id
    )
    waitable = await waitable_roles(service, shift, state, waitlist)
    board = seat_board(state, str(current_user.id), waitlist, waitable)
    board["signup_closed_reason"] = (
        await service.signup_closed_reason(
            shift, str(current_user.organization_id), SignupActor.MEMBER
        )
        if shift is not None
        else None
    )
    return board


@router.post(
    "/{event_id}/staffing",
    response_model=EventStaffingResponse,
    status_code=status.HTTP_201_CREATED,
)
async def open_event_staffing_sheet(
    event_id: UUID,
    data: EventRequestStaffingCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Open a volunteer signup sheet on an outreach event created directly.

    Owner decision, 2026-11-20: the same role-based sheet a request opens, for
    an outreach event with no request behind it. Members claim a role from
    Scheduling → Open Shifts. Refused for an event that came from a request
    (its sheet is opened from the request), a cancelled event, an event that is
    not an outreach event, and an event that already has one. On a draft the
    roles are saved as `planned_roles` and the sheet opens when the event is
    published, so members see nothing before then.

    **Authentication required**
    **Requires permission: events.manage**
    """
    event, org = await _staffed_event(db, current_user, event_id)
    error = await open_event_staffing(
        db,
        event,
        org,
        [role.model_dump() for role in data.roles],
        str(current_user.id),
        notes=data.notes,
    )
    if error:
        await db.rollback()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)
    roles = event.staffing_roles
    await log_audit_event(
        db=db,
        event_type="event_staffing_opened",
        event_category="events",
        severity="info",
        event_data={"event_id": str(event_id), "staffing_roles": roles},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    event, org = await _staffed_event(db, current_user, event_id)
    return await get_event_staffing(db, event, org)


@router.patch("/{event_id}/staffing", response_model=EventStaffingResponse)
async def change_event_required_seats(
    event_id: UUID,
    data: StaffingRequiredUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Change how many people an event's open signup sheet requires in each role.

    Owner request, 2027-01-02. Seats and the members holding them are left
    alone; only the number that must be filled for the event to count as
    staffed changes, and 0 makes a role optional. Refused when no sheet is
    open and for an event that came from a request (change it there).

    **Authentication required**
    **Requires permission: events.manage**
    """
    event, org = await _staffed_event(db, current_user, event_id)
    try:
        roles = await set_event_required_seats(
            db, event, org, {role.role: role.required for role in data.roles}
        )
    except ValueError as e:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    await log_audit_event(
        db=db,
        event_type="event_staffing_required_changed",
        event_category="events",
        severity="info",
        event_data={"event_id": str(event_id), "staffing_roles": roles},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    event, org = await _staffed_event(db, current_user, event_id)
    return await get_event_staffing(db, event, org)


@router.post(
    "/{event_id}/volunteer-call", response_model=EventRequestVolunteerCallResult
)
async def send_event_staffing_volunteer_call(
    event_id: UUID,
    data: EventRequestVolunteerCall,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Email the membership asking who can help with this event's own signup sheet.

    The same call a request's sheet sends, worded from the event. Email only —
    a call for help is not one of the alerts in ``SmsAlert``. Members who have
    turned off email notifications are skipped and counted in the response.
    Refused for an event that came from a request (call from the request), a
    cancelled or past event, and an event with no sheet open.

    **Authentication required**
    **Requires permission: events.manage**
    """
    event, org = await _staffed_event(db, current_user, event_id)
    audience = data.to_filter()
    try:
        result = await send_event_volunteer_call(
            db, event, org, message=data.message, audience=audience
        )
    except ValueError as e:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except Exception as e:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )
    await log_audit_event(
        db=db,
        event_type="event_volunteer_call_sent",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "recipients": result["recipients"],
            "skipped_opted_out": result["skipped_opted_out"],
            **audience.as_record(),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    return EventRequestVolunteerCallResult(**result)


@router.post(
    "/{event_id}/finalize-attendance", response_model=FinalizeAttendanceResponse
)
async def finalize_attendance(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Finalize attendance duration for all checked-in members who didn't check out.

    When require_checkout is false (the default), members check in but never
    check out, leaving attendance_duration_minutes as NULL. This endpoint
    calculates duration using the event's actual_end_time (or end_datetime)
    minus each member's check-in time.

    On a Training event it also credits every checked-in member's training
    record — completed, or waiting for a training officer's approval when the
    event's training session requires it — and reports what it credited.

    **Authentication required**
    **Allowed: events.manage, or training.manage on a Training event**
    """
    await _authorize_event_admin(db, event_id, current_user, EVENT_MANAGER_PERMISSION)
    await _refuse_training_credit_at_station(db, event_id, current_user, at_station)
    service = EventService(db)
    outcome = await service.finalize_event_attendance_detailed(
        event_id=event_id,
        organization_id=current_user.organization_id,
        finalized_by=current_user.id,
        can_manage_training=user_has_permission(current_user, "training.manage"),
    )

    if outcome.error:
        raise _event_error(outcome.error)

    # finalize_event_attendance archives the related validation prompt itself,
    # so every finalize path (end_event, auto-finalize, this endpoint) clears it.

    return FinalizeAttendanceResponse(
        updated_count=outcome.updated_count, **_training_credit_fields(outcome)
    )


@router.post("/{event_id}/reopen-attendance", response_model=EventResponse)
async def reopen_attendance(
    event_id: UUID,
    body: ReopenAttendanceRequest = ReopenAttendanceRequest(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Reopen a finalized event so attendance can be corrected, then re-finalized.

    Finalizing closes an event: adding an overlooked member, correcting a
    credited time or ending it again are all refused afterwards. This is the
    way back, and it is deliberately behind its own permission rather than
    events.manage — the organizer who closed the event should not be able to
    quietly reopen it and change the numbers that already reached the hours
    ledger, training records and compliance totals.

    A training manager may also reopen a Training event — including one they
    finalized themselves. That is the department's decision (2026-10-27): on a
    Training event the numbers are training credit, which the training officer
    already answers for, and the audit row records who reopened it and how.

    **Authentication required**
    **Allowed: events.reopen_attendance, or training.manage on a Training
    event**
    """
    access = await _authorize_event_admin(
        db, event_id, current_user, "events.reopen_attendance"
    )
    await _refuse_training_credit_at_station(db, event_id, current_user, at_station)
    service = EventService(db)
    event, error = await service.reopen_event_attendance(
        event_id=event_id,
        organization_id=current_user.organization_id,
    )

    if error or event is None:
        if error == "Event not found":
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=error or "An unexpected error occurred",
            )
        raise _event_error(error or "An unexpected error occurred")

    await log_audit_event(
        db=db,
        event_type="event_attendance_reopened",
        event_category="events",
        severity="warning",
        event_data={
            "event_id": str(event_id),
            "title": await audit_title(db, event),
            "reason": (body.reason or "").strip() or None,
            "acting_as": access,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    # Reopening has its own permission, so the caller may not be able to edit
    # the event, and only an editor is given where its files are stored.
    response = _build_event_response(event)
    response.attachments = _attachments_for(event, current_user)
    return response


@router.post("/{event_id}/end-event", response_model=EndEventResponse)
async def end_event(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    End an in-progress event early.

    Records the actual end time as now, bulk-checks-out all checked-in
    members, and finalizes attendance durations.

    **Authentication required**
    **Allowed: events.manage, or training.manage on a Training event**
    """
    await _authorize_event_admin(db, event_id, current_user, EVENT_MANAGER_PERMISSION)
    await _refuse_training_credit_at_station(db, event_id, current_user, at_station)
    service = EventService(db)
    event, checked_out_count, error = await service.end_event(
        event_id=event_id,
        organization_id=current_user.organization_id,
        ended_by=current_user.id,
        can_manage_training=user_has_permission(current_user, "training.manage"),
    )

    if error:
        raise _event_error(error)

    await log_audit_event(
        db=db,
        event_type="event_ended",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "checked_out_count": checked_out_count,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return EndEventResponse(
        checked_out_count=checked_out_count,
        actual_end_time=(
            event.actual_end_time.isoformat()
            if event and event.actual_end_time
            else None
        ),
        **_training_credit_fields(service.last_finalize_outcome),
    )


# ============================================
# QR Code Self Check-In Endpoints
# ============================================


@router.get("/{event_id}/qr-check-in-data", response_model=QRCheckInData)
async def get_qr_check_in_data(
    event_id: UUID,
    request: Request,
    scan: bool = Query(
        False,
        description="Set by the self-check-in page on its first load, so the "
        "member's scan is recorded for QR analytics (once per member per event)",
    ),
    code: Optional[str] = Query(
        None,
        max_length=event_check_in_code.MAX_CODE_LENGTH,
        description="The code from a scanned QR code or NFC tag. A good one is "
        "answered with a `check_in_pass`",
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Get QR code check-in data for an event

    Returns the check-in URL and validates that the event is within the valid time window
    (1 hour before start until actual_end_time or scheduled end_datetime).

    This endpoint is accessible to all authenticated members. `check_in_code`
    is filled in only for those who may run the event's attendance, and
    `nfc_tag_key` only for holders of events.manage: a member who could read
    either could check in without being there (EV2-10). The tag key does not
    expire, so a shared station is never given it.

    **Authentication required**
    """
    service = EventService(db)
    data, error = await service.get_qr_check_in_data(
        event_id=event_id,
        organization_id=current_user.organization_id,
        user_id=current_user.id,
    )

    if error or data is None:
        raise _event_error(error or "An unexpected error occurred")

    organization_id, user_id = str(current_user.organization_id), str(current_user.id)
    event = await _event_for_guest_link(db, event_id, organization_id)
    access = attendance_access(event, current_user)
    if access is not None:
        data["check_in_code"] = event_check_in_code.display_code(
            organization_id, str(event.id)
        )
    if access == ACCESS_EVENTS_MANAGER and not at_station:
        data["nfc_tag_key"] = event_check_in_code.event_tag_key(
            organization_id, str(event.id)
        )
    if code and event_check_in_code.admits(code, event):
        data["check_in_pass"] = event_check_in_code.issue_pass(str(event.id), user_id)

    # RPT2-3: only the self-check-in page asks, and only a good code is a scan:
    # the page also opens from the app's own Check In buttons.
    if (
        scan
        and data.get("check_in_pass")
        and await record_qr_scan(
            db,
            str(current_user.organization_id),
            str(event_id),
            str(current_user.id),
            device_type_from_user_agent(request.headers.get("user-agent")),
        )
    ):
        await db.commit()

    return QRCheckInData(**data)


async def _event_for_guest_link(
    db: AsyncSession, event_id: UUID, organization_id: str
) -> Event:
    event = (
        await db.execute(
            select(Event).where(
                Event.id == str(event_id),
                Event.organization_id == organization_id,
            )
        )
    ).scalar_one_or_none()
    if event is None:
        raise HTTPException(status_code=404, detail="Event not found")
    return event


def _guest_link_response(event: Event) -> GuestCheckInLinkResponse:
    is_open, closed_reason = GuestCheckInService.guest_sign_in_state(
        event, datetime.now(dt_timezone.utc)
    )
    opens_at, closes_at = GuestCheckInService.guest_check_in_window(event)
    return GuestCheckInLinkResponse(
        event_id=str(event.id),
        allow_guest_check_in=bool(event.allow_guest_check_in),
        guest_token=event.guest_check_in_token,
        is_open=is_open,
        closed_reason=closed_reason,
        check_in_opens_at=opens_at.isoformat(),
        check_in_closes_at=closes_at.isoformat(),
    )


@router.get("/{event_id}/guest-check-in-link", response_model=GuestCheckInLinkResponse)
async def get_guest_check_in_link(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Get the event's own guest QR code, if one has been issued.

    Gated on events.manage rather than open to every member like the member
    QR code: the token is a credential for an unauthenticated write, and the
    member QR page is reachable by anyone signed in.
    """
    event = await _event_for_guest_link(db, event_id, current_user.organization_id)
    return _guest_link_response(event)


@router.post("/{event_id}/guest-check-in-link", response_model=GuestCheckInLinkResponse)
async def issue_guest_check_in_link(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Issue the event's guest QR code, or return the one it already has.

    Idempotent, so a code already printed keeps working. Refused with a 400
    while guest check-in is off for the event.
    """
    try:
        event, changed = await GuestCheckInService(db).issue_link_token(
            str(event_id), current_user.organization_id
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc))
    if event is None:
        raise HTTPException(status_code=404, detail="Event not found")

    if changed:
        await log_audit_event(
            db=db,
            event_type="event_guest_link_issued",
            event_category="events",
            severity="info",
            event_data={"event_id": str(event.id)},
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=current_user.organization_id,
        )
    return _guest_link_response(event)


@router.post(
    "/{event_id}/guest-check-in-link/rotate",
    response_model=GuestCheckInLinkResponse,
)
async def rotate_guest_check_in_link(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Replace the event's guest QR code; the previous one stops working at once.

    The way to revoke a code that was printed on a flyer or shared too widely.
    Allowed while guest check-in is off, since revoking is always safe.
    """
    try:
        event, _changed = await GuestCheckInService(db).issue_link_token(
            str(event_id), current_user.organization_id, rotate=True
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc))
    if event is None:
        raise HTTPException(status_code=404, detail="Event not found")

    await log_audit_event(
        db=db,
        event_type="event_guest_link_rotated",
        event_category="events",
        severity="warning",
        event_data={"event_id": str(event.id)},
        user_id=str(current_user.id),
        username=current_user.username,
        organization_id=current_user.organization_id,
    )
    return _guest_link_response(event)


@router.post("/{event_id}/self-check-in", response_model=RSVPResponse)
async def self_check_in(
    event_id: UUID,
    request: Request,
    check_in_data: SelfCheckInRequest | None = None,
    override: bool = Query(
        False, description="Proceed despite a training-pipeline phase warning"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Allow a user to check themselves in or out of an event via QR code

    This endpoint validates the time window and checks in/out the authenticated user.
    If the user doesn't have an RSVP, one will be created automatically on check-in.

    Checking in needs the `check_in_pass` a scan of the event's code gave this
    member; without a current one the answer is 403 (EV2-10).

    Set `is_checkout: true` in the request body to check out.

    **Authentication required**
    """
    service = EventService(db)
    is_checkout = check_in_data.is_checkout if check_in_data else False

    # Here and not in the service: a member ID card tapped at a reader checks
    # in through the same service method, and the card is its own proof.
    if not is_checkout and not event_check_in_code.pass_is_valid(
        check_in_data.check_in_pass if check_in_data else None,
        str(event_id),
        str(current_user.id),
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=event_check_in_code.SCAN_REQUIRED,
        )

    rsvp, error, notice = await service.self_check_in(
        event_id=event_id,
        user_id=current_user.id,
        organization_id=current_user.organization_id,
        is_checkout=is_checkout,
        override=override,
    )

    # RPT2-3: record the outcome for QR analytics. Committed here, before a
    # refusal raises below: the request's session rolls back on an error, and
    # a failure that is never stored is the one the dashboard exists to show.
    # A check-out, a repeat scan and the overridable phase-gate warning are not
    # check-in outcomes.
    if (
        not is_checkout
        and error != "ALREADY_CHECKED_IN"
        and not (error and error.startswith(PHASE_GATE_PREFIX))
    ):
        record_check_in_outcome(
            db,
            str(current_user.organization_id),
            str(event_id),
            str(current_user.id),
            device_type_from_user_agent(request.headers.get("user-agent")),
            error,
        )
        await db.commit()

    if error:
        # Soft pipeline phase gate — 409 the client can override (proceed anyway)
        if error.startswith(PHASE_GATE_PREFIX):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "warning_type": "phase_gate",
                    "message": error[len(PHASE_GATE_PREFIX) :],
                },
            )
        # Special case: already checked in - return success with message
        if error == "ALREADY_CHECKED_IN":
            response = _build_rsvp_response(
                rsvp, user=current_user, at_station=at_station
            )
            from fastapi.responses import JSONResponse

            return JSONResponse(
                status_code=status.HTTP_200_OK,
                content=response.model_dump(mode="json"),
                headers={"X-Already-Checked-In": "true"},
            )

        raise _event_error(error)

    await log_audit_event(
        db=db,
        event_type="event_checkout" if is_checkout else "event_checkin",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "action": "self_checkout" if is_checkout else "self_checkin",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    response = _build_rsvp_response(rsvp, user=current_user, at_station=at_station)
    if notice:
        # Early check-in succeeded; return the response with a non-blocking
        # notice telling the member when the official window opens.
        from fastapi.responses import JSONResponse

        content = response.model_dump(mode="json")
        content["notice"] = notice
        return JSONResponse(status_code=status.HTTP_200_OK, content=content)

    return response


@router.get("/{event_id}/check-in-monitoring", response_model=CheckInMonitoringStats)
async def get_check_in_monitoring(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
    at_station: AtStation = False,
):
    """
    Get real-time check-in monitoring statistics for an event.

    Provides event managers with real-time visibility into check-in activity.

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)

    stats, error = await service.get_check_in_monitoring_stats(
        event_id=event_id, organization_id=current_user.organization_id
    )

    if error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)

    if at_station and stats is not None:
        for entry in [*stats["recent_check_ins"], *stats["early_check_ins"]]:
            entry["user_email"] = ""

    return stats


# ============================================
# Event Template Endpoints
# ============================================


@router.get("/templates/starters", response_model=list[EventTemplateStarter])
async def list_event_template_starters(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    The ready-made outreach templates a department can add to its own.

    Each names the roles its signup sheet would ask for, less any the
    department has removed from its outreach roles, and whether an active
    template of that name already exists.

    **Authentication required**
    **Requires permission: events.manage**
    """
    org = await db.scalar(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    templates = await EventService(db).list_templates(
        current_user.organization_id, limit=500
    )
    return list_starters(org, [template.name for template in templates])


@router.post(
    "/templates/starters/{starter_key}",
    response_model=EventTemplateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_event_template_starter(
    starter_key: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Add a starter template to the department's own templates.

    The copy is an ordinary template from then on: editable, and removable.

    **Authentication required**
    **Requires permission: events.manage**
    """
    starter = get_starter(starter_key)
    if starter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Starter template not found"
        )
    org = await db.scalar(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    # The gallery offers Add only while no active template has the starter's
    # name; the same rule is kept here, because the page can be showing an
    # Add button from before a template of that name was made or reactivated.
    active = await EventService(db).list_templates(
        current_user.organization_id, limit=500
    )
    taken = starter["name"].casefold() in {
        template.name.strip().casefold() for template in active
    }
    if taken:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"{starter['name']} is already in your templates.",
        )
    try:
        template = await EventService(db).create_template(
            template_data=starter_template_data(org, starter),
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    return EventTemplateResponse.model_validate(template)


@router.post(
    "/templates",
    response_model=EventTemplateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_event_template(
    template_data: EventTemplateCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Create an event template

    Templates allow departments to save reusable event configurations.

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)
    data = template_data.model_dump(exclude_unset=True)
    try:
        template = await service.create_template(
            template_data=data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    return EventTemplateResponse.model_validate(template)


@router.get("/templates/{template_id}", response_model=EventTemplateResponse)
async def get_event_template(
    template_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Get a specific event template

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)
    template = await service.get_template(
        template_id=template_id,
        organization_id=current_user.organization_id,
    )
    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Template not found"
        )
    return EventTemplateResponse.model_validate(template)


@router.patch("/templates/{template_id}", response_model=EventTemplateResponse)
async def update_event_template(
    template_id: UUID,
    update_data: EventTemplateUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Update an event template

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)
    data = update_data.model_dump(exclude_unset=True)
    try:
        template = await service.update_template(
            template_id=template_id,
            organization_id=current_user.organization_id,
            update_data=data,
            updated_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Template not found"
        )
    return EventTemplateResponse.model_validate(template)


@router.delete("/templates/{template_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_event_template(
    template_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Deactivate an event template

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)
    success = await service.delete_template(
        template_id=template_id,
        organization_id=current_user.organization_id,
    )
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Template not found"
        )


# ============================================
# Recurring Event Endpoints
# ============================================


@router.post(
    "/recurring",
    response_model=list[EventResponse],
    status_code=status.HTTP_201_CREATED,
)
async def create_recurring_event(
    recurring_data: RecurringEventCreate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Create a recurring event series

    Generates individual event instances based on the recurrence pattern.
    Each instance can be independently managed (edited, cancelled, etc.).

    **Authentication required**
    **Requires permission: events.manage**
    """
    service = EventService(db)
    data = recurring_data.model_dump(exclude_unset=True)

    events, error = await service.create_recurring_event(
        event_data=data,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
    )

    if error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)

    if recurring_data.training_details is not None:
        await _audit_training_details_created(
            db, current_user, events, recurring_data.training_details
        )

    # Once per series, not per occurrence: a year of weekly drills would
    # otherwise post fifty-two messages to the department's channels.
    if events:
        await _announce_new_event(
            db,
            background_tasks,
            current_user.organization_id,
            min(events, key=lambda e: e.start_datetime),
        )

    return [_build_event_response(event) for event in events]


# ============================================
# Event Attachment Endpoints
# ============================================

# Readahead materials and other files attached to an event. The uploader's
# extension is kept when it agrees with the detected content (a CSV stays
# .csv though libmagic reports text/plain), so the allowlist is per extension
# as well as per detected type.
EVENT_ATTACHMENT_RULES = FileRules(
    allowed_types={
        "application/pdf": ".pdf",
        "application/msword": ".doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": (
            ".docx"
        ),
        "application/vnd.ms-excel": ".xls",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
        "application/vnd.ms-powerpoint": ".ppt",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation": (
            ".pptx"
        ),
        "text/plain": ".txt",
        "text/csv": ".csv",
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/gif": ".gif",
        "image/heic": ".heic",
        "image/heif": ".heif",
    },
    max_bytes=25 * 1024 * 1024,
    description="PDF, Office documents, text, CSV, or images",
    keep_consistent_extension=True,
    allowed_extensions=frozenset(
        {
            ".pdf",
            ".doc",
            ".docx",
            ".xls",
            ".xlsx",
            ".ppt",
            ".pptx",
            ".txt",
            ".csv",
            ".jpg",
            ".jpeg",
            ".png",
            ".gif",
            ".heic",
            ".heif",
        }
    ),
)
ALLOWED_ATTACHMENT_MIME_TYPES = frozenset(EVENT_ATTACHMENT_RULES.allowed_types)


@router.post("/{event_id}/attachments", response_model=AttachmentUploadResponse)
async def upload_event_attachment(
    event_id: UUID,
    file: UploadFile = File(...),
    description: str = Form(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Upload an attachment to an event (e.g., readahead materials)

    **Authentication required**
    **Requires permission: events.manage**
    """
    # Verify event exists
    result = await db.execute(
        select(Event)
        .where(Event.id == str(event_id))
        .where(Event.organization_id == str(current_user.organization_id))
    )
    event = result.scalar_one_or_none()

    if not event:
        raise HTTPException(status_code=404, detail="Event not found")

    stored = await FileStorageService(db).store_upload(
        file,
        organization_id=current_user.organization_id,
        area=StorageArea.EVENT_ATTACHMENTS,
        rules=EVENT_ATTACHMENT_RULES,
        user=current_user,
        record_id=event_id,
        upload_kind="event_attachment",
        drop_photo_metadata=True,
    )

    # Re-read under a row lock before rewriting the list (pitfall #27): two
    # uploads at once otherwise each wrote back their own copy, and the later
    # commit left the other's file stored but never listed. Taken after the
    # file is stored, so the scan and write do not hold the lock.
    event = (
        await db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(current_user.organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if event is None:
        # Deleted while the file was being stored: nothing will list it.
        await file_storage.delete_quietly(stored.path)
        raise HTTPException(status_code=404, detail="Event not found")

    # Update event attachments list (deep copy to ensure SQLAlchemy detects the change)
    attachments = copy.deepcopy(event.attachments or [])
    attachments.append(
        {
            "id": uuid_lib.uuid4().hex,
            "file_name": stored.original_name,
            "file_path": stored.path,
            "file_size": stored.size,
            # The detected type, never the browser's claim: this is served
            # back as the download's Content-Type.
            "file_type": stored.mime_type,
            "description": description,
            "uploaded_by": str(current_user.id),
            "uploaded_at": datetime.now(dt_timezone.utc).isoformat(),
        }
    )
    event.attachments = attachments
    event.updated_at = datetime.now(dt_timezone.utc)

    await db.commit()

    return AttachmentUploadResponse(
        message="Attachment uploaded successfully",
        attachment=attachments[-1],
        total_attachments=len(attachments),
    )


async def _load_event_for_attachment_read(
    db: AsyncSession, event_id: UUID, current_user: User
) -> Event:
    """Fetch an event whose attachments the caller may read.

    Attachment reads need ``events.view`` (or ``events.manage``) — being
    signed in is not enough. A draft is unpublished, so its attachments are
    for organizers only; a member who guessed the id gets the same 404 as for
    an event that does not exist rather than a 403 confirming it does.
    """
    result = await db.execute(
        select(Event)
        .where(Event.id == str(event_id))
        .where(Event.organization_id == str(current_user.organization_id))
    )
    event: Optional[Event] = result.scalar_one_or_none()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    if event.is_draft and not can_see_draft(event, current_user):
        raise HTTPException(status_code=404, detail="Event not found")
    return event


@router.get("/{event_id}/attachments")
async def list_event_attachments(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.view", "events.manage")),
):
    """
    List all attachments for an event

    ``file_path`` is included only for whoever may edit the event.

    **Requires permission: events.view or events.manage**
    """
    event = await _load_event_for_attachment_read(db, event_id, current_user)
    return _attachments_for(event, current_user) or []


@router.get("/{event_id}/attachments/{attachment_id}/download")
async def download_event_attachment(
    event_id: UUID,
    attachment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.view", "events.manage")),
):
    """
    Download a specific event attachment

    **Requires permission: events.view or events.manage**
    """
    event = await _load_event_for_attachment_read(db, event_id, current_user)

    attachments = event.attachments or []
    attachment = next((a for a in attachments if a.get("id") == attachment_id), None)

    if not attachment:
        raise HTTPException(status_code=404, detail="Attachment not found")

    file_path = attachment["file_path"]

    # SEC (EV-17): confine the resolved path to *this org's own* attachment
    # storage, not a shared root. Every org's uploads live under one root, so
    # a root-level check still serves a tampered or
    # injected file_path that points at another organization's subdirectory —
    # and the generic event create/update payloads can carry attachment
    # dictionaries. Same fix, and same reasoning, as DOC-24 in documents.py.
    resolved_path = file_storage.resolve(
        file_path, current_user.organization_id, StorageArea.EVENT_ATTACHMENTS
    )
    if resolved_path is None:
        logger.warning(
            f"Blocked out-of-org event attachment read for event {event_id}: "
            f"{file_path} is outside the upload subtree of org "
            f"{current_user.organization_id}"
        )
        raise HTTPException(status_code=403, detail="Access denied")

    if not await file_storage.exists(resolved_path):
        raise HTTPException(status_code=404, detail="Attachment file not found on disk")

    # The attachments column is also writable through the generic event
    # create/update payloads, so a stored file_type is only trusted when it is
    # a type this endpoint would have accepted on upload. Anything else is
    # served as an opaque download.
    stored_type = attachment.get("file_type")
    media_type = (
        stored_type
        if stored_type in ALLOWED_ATTACHMENT_MIME_TYPES
        else "application/octet-stream"
    )
    extension = download_names.stored_extension(resolved_path)
    tz = await resolve_scheduling_timezone(db, current_user.organization_id)
    return await file_storage.file_response(
        resolved_path,
        filename=download_names.descriptive_filename(
            download_names.local_day(event.start_datetime, tz),
            event.title,
            download_names.original_stem(attachment.get("file_name")),
            extension=extension,
            fallback="event-attachment",
        ),
        media_type=media_type,
    )


@router.delete(
    "/{event_id}/attachments/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_event_attachment(
    event_id: UUID,
    attachment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Delete an event attachment

    **Authentication required**
    **Requires permission: events.manage**
    """
    # Locked: the list is rewritten whole, and two deletes at once brought a
    # removed entry back after its file was gone (pitfall #27).
    result = await db.execute(
        select(Event)
        .where(Event.id == str(event_id))
        .where(Event.organization_id == str(current_user.organization_id))
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    event = result.scalar_one_or_none()

    if not event:
        raise HTTPException(status_code=404, detail="Event not found")

    attachments = event.attachments or []
    attachment = next((a for a in attachments if a.get("id") == attachment_id), None)

    if not attachment:
        raise HTTPException(status_code=404, detail="Attachment not found")

    # Remove the file from disk — but only when no other event still
    # references it. Recurring-occurrence generation and event duplication
    # copy attachment metadata (same file_path) across events, so an
    # unconditional remove would break downloads for the parent and every
    # sibling occurrence. Scoped to this org: duplication/generation never
    # crosses organizations, and without this filter an unrelated event in a
    # different org that merely names this exact stored path (EV-30) could
    # keep the file on disk forever for this org too.
    file_path = attachment["file_path"]
    others = await db.execute(
        select(func.count())
        .select_from(Event)
        .where(
            Event.id != str(event_id),
            Event.organization_id == str(current_user.organization_id),
            cast(Event.attachments, String).contains(file_path, autoescape=True),
        )
    )
    still_in_this_event = any(
        a.get("file_path") == file_path
        for a in attachments
        if a.get("id") != attachment_id
    )
    confined: Optional[str] = None
    if not still_in_this_event and (others.scalar() or 0) == 0:
        # Same org-scoped containment guard as the download endpoint: never
        # remove a file outside *this org's* upload subtree, even if the stored
        # path was tampered with — a root-level check would let an injected
        # path delete another tenant's file. The metadata row is removed
        # regardless.
        confined = file_storage.resolve(
            file_path, current_user.organization_id, StorageArea.EVENT_ATTACHMENTS
        )

    event.attachments = [a for a in attachments if a.get("id") != attachment_id]
    event.updated_at = datetime.now(dt_timezone.utc)

    await db.commit()

    # The file goes only once the entry's removal has committed: removed
    # first, a failed commit left the event listing a file that was gone.
    # A crash or failed removal here leaves an orphaned file instead, which
    # no row names; that is accepted for a single attachment, as
    # member_files.remove_unreferenced_files records.
    if confined:
        try:
            removed = await file_storage.delete(confined)
        except Exception:
            logger.exception(
                "Could not remove the file of attachment {} of event {}",
                attachment_id,
                event_id,
            )
        else:
            if not removed:
                logger.warning(
                    "Could not remove the file of attachment {} of event {}",
                    attachment_id,
                    event_id,
                )


# ============================================================================
# Event Folder Endpoint (Document Management Integration)
# ============================================================================


@router.get("/{event_id}/folder", response_model=DocumentFolderResponse)
async def get_event_folder(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.view")),
):
    """
    Get (or auto-create) the document folder for an event.

    Returns the folder under 'Event Attachments' where documents
    for this event can be stored.

    **Permissions required:** events.view
    """
    service = EventService(db)
    event, _ = await service.get_event(event_id, current_user.organization_id)
    # A draft's folder is named after its unannounced title; a caller who
    # may not see the draft gets the same 404 the event itself answers (ADV-5).
    if not event or (event.is_draft and not can_see_draft(event, current_user)):
        raise HTTPException(status_code=404, detail="Event not found")

    docs_service = DocumentsService(db)
    folder = await docs_service.ensure_event_folder(
        organization_id=current_user.organization_id,
        event_id=str(event_id),
        event_title=event.title,
    )
    await db.commit()

    from sqlalchemy import func as sa_func

    from app.models.document import Document, DocumentStatus

    count_result = await db.execute(
        select(sa_func.count(Document.id))
        .where(Document.folder_id == folder.id)
        .where(Document.status == DocumentStatus.ACTIVE)
    )
    document_count = count_result.scalar() or 0

    return {
        **{c.key: getattr(folder, c.key) for c in folder.__table__.columns},
        "document_count": document_count,
    }


# ============================================
# External Attendees (for public outreach events)
# ============================================


_GuestName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
]


class _GuestDetails(BaseModel):
    """The limits of the columns these land in; a longer value was a 500."""

    email: str | None = Field(default=None, max_length=255)
    phone: str | None = Field(default=None, max_length=50)
    organization_name: str | None = Field(default=None, max_length=255)
    notes: str | None = Field(default=None, max_length=5000)


class ExternalAttendeeCreate(_GuestDetails):
    name: _GuestName


class ExternalAttendeeResponse(BaseModel):
    id: str
    event_id: str
    name: str
    email: str | None = None
    phone: str | None = None
    organization_name: str | None = None
    checked_in: bool = False
    checked_in_at: str | None = None
    source: str | None = None
    notes: str | None = None
    prospect_id: str | None = None
    created_at: str


def _external_attendee_response(
    attendee: EventExternalAttendee, *, at_station: bool
) -> ExternalAttendeeResponse:
    """A guest as the API returns them.

    A shared station shows who came, without how to reach them or what an
    officer wrote about them: anybody in the room can read its screen.
    """
    return ExternalAttendeeResponse(
        id=attendee.id,
        event_id=attendee.event_id,
        name=attendee.name,
        email=None if at_station else attendee.email,
        phone=None if at_station else attendee.phone,
        organization_name=attendee.organization_name,
        checked_in=attendee.checked_in,
        checked_in_at=(
            attendee.checked_in_at.isoformat() if attendee.checked_in_at else None
        ),
        source=attendee.source,
        notes=None if at_station else attendee.notes,
        prospect_id=attendee.prospect_id,
        created_at=attendee.created_at.isoformat() if attendee.created_at else "",
    )


@router.get(
    "/{event_id}/external-attendees", response_model=list[ExternalAttendeeResponse]
)
async def list_external_attendees(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
    at_station: AtStation = False,
):
    """List all external (non-member) attendees for an event."""
    result = await db.execute(
        select(EventExternalAttendee)
        .where(
            EventExternalAttendee.event_id == str(event_id),
            EventExternalAttendee.organization_id == current_user.organization_id,
        )
        .order_by(EventExternalAttendee.name)
    )
    attendees = result.scalars().all()
    return [
        _external_attendee_response(attendee, at_station=at_station)
        for attendee in attendees
    ]


@router.post(
    "/{event_id}/external-attendees",
    response_model=ExternalAttendeeResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_external_attendee(
    event_id: UUID,
    data: ExternalAttendeeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
    at_station: AtStation = False,
):
    """Add an external (non-member) attendee to an event."""
    # Verify event exists
    event = await db.execute(
        select(Event).where(
            Event.id == str(event_id),
            Event.organization_id == current_user.organization_id,
        )
    )
    if not event.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Event not found")

    await _assert_attendance_open(
        db, event_id, current_user.organization_id, "adding an external attendee"
    )

    attendee = EventExternalAttendee(
        id=generate_uuid(),
        organization_id=current_user.organization_id,
        event_id=str(event_id),
        name=data.name,
        email=data.email,
        phone=data.phone,
        organization_name=data.organization_name,
        notes=data.notes,
        created_by=current_user.id,
    )
    db.add(attendee)
    await db.commit()
    await db.refresh(attendee)

    return _external_attendee_response(attendee, at_station=at_station)


class ExternalAttendeeUpdate(_GuestDetails):
    name: _GuestName | None = None


@router.patch(
    "/{event_id}/external-attendees/{attendee_id}",
    response_model=ExternalAttendeeResponse,
)
async def update_external_attendee(
    event_id: UUID,
    attendee_id: UUID,
    data: ExternalAttendeeUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
    at_station: AtStation = False,
):
    """Update an external attendee's information."""
    await _assert_attendance_open(
        db, event_id, current_user.organization_id, "editing an external attendee"
    )

    result = await db.execute(
        select(EventExternalAttendee).where(
            EventExternalAttendee.id == str(attendee_id),
            EventExternalAttendee.event_id == str(event_id),
            EventExternalAttendee.organization_id == current_user.organization_id,
        )
    )
    attendee = result.scalar_one_or_none()
    if not attendee:
        raise HTTPException(status_code=404, detail="External attendee not found")

    ALLOWED_ATTENDEE_FIELDS = {"name", "email", "phone", "organization_name", "notes"}
    update_data = data.model_dump(exclude_unset=True)
    try:
        apply_updates(
            attendee,
            {k: v for k, v in update_data.items() if k in ALLOWED_ATTENDEE_FIELDS},
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))

    await db.commit()
    await db.refresh(attendee)

    return _external_attendee_response(attendee, at_station=at_station)


@router.patch(
    "/{event_id}/external-attendees/{attendee_id}/check-in",
    response_model=ExternalAttendeeCheckInResponse,
)
async def check_in_external_attendee(
    event_id: UUID,
    attendee_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """Check in an external attendee at an event."""
    await _assert_attendance_open(
        db,
        event_id,
        current_user.organization_id,
        "checking in an external attendee",
    )

    result = await db.execute(
        select(EventExternalAttendee).where(
            EventExternalAttendee.id == str(attendee_id),
            EventExternalAttendee.event_id == str(event_id),
            EventExternalAttendee.organization_id == current_user.organization_id,
        )
    )
    attendee = result.scalar_one_or_none()
    if not attendee:
        raise HTTPException(status_code=404, detail="External attendee not found")

    attendee.checked_in = True
    # A second tap keeps the time they arrived.
    attendee.checked_in_at = attendee.checked_in_at or datetime.now(dt_timezone.utc)

    # Resolved in the caller's organization rather than trusted from the path
    # id. Both the link and the pipeline hook below need it.
    event_result = await db.execute(
        select(Event).where(
            Event.id == str(event_id),
            Event.organization_id == current_user.organization_id,
        )
    )
    event = event_result.scalar_one_or_none()

    # A staff-entered attendee is never given a prospect_id when it is created,
    # so without this the pipeline branch below could only ever fire for kiosk
    # guests — and the kiosk already runs the hook itself. Resolving it here
    # rather than at creation also covers rows staff entered earlier.
    if not attendee.prospect_id and attendee.email:
        prospect = await MembershipPipelineService(db).find_active_prospect_by_email(
            current_user.organization_id, attendee.email
        )
        if prospect is not None:
            attendee.prospect_id = prospect.id

    await db.commit()
    # Read before anything below can roll back, which expires the instance.
    attendee_id_str = str(attendee.id)
    existing_prospect_id = attendee.prospect_id

    # At an event that adds its guests to the pipeline, the kiosk signs in only
    # applicants it already knows and sends everyone else to staff — so a
    # walk-in staff sign in here is where their application is opened. Done
    # after the attendance commit: a pipeline failure must not cost the guest
    # their sign-in. It opens and links the prospect itself, so the link step
    # below is skipped for it.
    opened_prospect_id = None
    if not existing_prospect_id and event is not None:
        opened_prospect_id, failed = await GuestCheckInService(
            db
        ).open_prospect_for_staff_entry(event, current_user.organization_id, attendee)
        if failed:
            await db.rollback()
        elif opened_prospect_id is not None:
            attendee.prospect_id = opened_prospect_id
            await db.commit()

    # Committed first, and everything below is best-effort against it. The
    # sign-in is what the member came to do; neither the link nor the pipeline
    # may cost them it.
    linked_prospect_id = opened_prospect_id
    if existing_prospect_id and event is not None:
        linked_prospect_id = str(existing_prospect_id)
        # Written for an attendee that already carried a prospect_id too, not
        # only one matched just now: rows checked in before this linking existed
        # are exactly the inconsistent state it repairs, and a guard on the
        # match would skip them on every later re-check-in, leaving the
        # linked-events view permanently short of a meeting the pipeline had
        # already advanced on.
        try:
            await GuestCheckInService(db).link_prospect_to_event(
                str(existing_prospect_id),
                event,
                # Not the kiosk's wording: a coordinator reading this history
                # would otherwise be told a guest scanned the room code when a
                # staff member entered them by hand.
                note=f"Checked in at {event.title} by staff",
            )
            await db.commit()
        except Exception as exc:
            # A select-then-insert against a unique (prospect, event) index, so
            # two staff checking guests in at once can both find no row and one
            # insert then conflicts. The attendance is already durable above;
            # this must not turn it into a 500.
            await db.rollback()
            logger.error(
                "Could not link prospect {} to event {}: {}",
                existing_prospect_id,
                event_id,
                exc,
            )

        # No pipeline advance here. Checking a guest in records that they were
        # at the door, which is not the same as the department's final word on
        # who attended — the advance runs when this event's attendance is
        # finalized, for every checked-in applicant at once.
    return ExternalAttendeeCheckInResponse(
        status="checked_in",
        attendee_id=attendee_id_str,
        prospect_id=linked_prospect_id,
    )


@router.delete(
    "/{event_id}/external-attendees/{attendee_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def remove_external_attendee(
    event_id: UUID,
    attendee_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """Remove an external attendee from an event."""
    await _assert_attendance_open(
        db, event_id, current_user.organization_id, "removing an external attendee"
    )

    result = await db.execute(
        select(EventExternalAttendee).where(
            EventExternalAttendee.id == str(attendee_id),
            EventExternalAttendee.event_id == str(event_id),
            EventExternalAttendee.organization_id == current_user.organization_id,
        )
    )
    attendee = result.scalar_one_or_none()
    if not attendee:
        raise HTTPException(status_code=404, detail="External attendee not found")

    await db.delete(attendee)
    await db.commit()


# ─── Reminders ──────────────────────────────────────────────


class SendRemindersRequest(BaseModel):
    """Request body for sending event reminders."""

    reminder_type: str  # "non_respondents" or "all"


@router.post("/{event_id}/send-reminders", response_model=SendRemindersResponse)
async def send_event_reminders(
    event_id: UUID,
    body: SendRemindersRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Send reminders for an event.

    - **non_respondents**: only members who have not RSVP'd
    - **all**: every active member who has not answered Not Going
    """
    if body.reminder_type not in ("non_respondents", "all"):
        raise HTTPException(
            status_code=400,
            detail="reminder_type must be 'non_respondents' or 'all'",
        )

    service = EventService(db)
    try:
        due_ids, error = await service.send_event_reminders(
            event_id=event_id,
            organization_id=current_user.organization_id,
            reminder_type=body.reminder_type,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))

    if error:
        raise HTTPException(status_code=400, detail=error)

    if not due_ids:
        raise HTTPException(
            status_code=400,
            detail=(
                "There is nobody to remind: every member has already responded."
                if body.reminder_type == "non_respondents"
                else "There is nobody to remind."
            ),
        )

    # send_event_reminders only works out who is due one. The notice and the
    # email go through the organizer-notification path, to exactly those
    # members: its own audience "all" is every member, and would remind the
    # members on leave this list leaves out (event_leave, 2026-12-01).
    try:
        delivered, _summary = await service.send_event_notification(
            event_id=event_id,
            organization_id=current_user.organization_id,
            notification_type="reminder",
            target=(
                "not_responded" if body.reminder_type == "non_respondents" else "all"
            ),
            recipients=due_ids,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))

    await log_audit_event(
        db=db,
        event_type="event.send_reminders",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "reminder_type": body.reminder_type,
            "sent_count": delivered,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    logger.info(
        "User {} sent {} reminders ({}) for event {}",
        current_user.id,
        delivered,
        body.reminder_type,
        event_id,
    )

    return SendRemindersResponse(
        message="Reminders sent successfully", sent_count=delivered
    )


# ============================================
# Event Notifications
# ============================================


@router.post(
    "/{event_id}/notify",
    response_model=EventNotificationResponse,
)
async def send_event_notification(
    event_id: UUID,
    body: EventNotificationRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Send a notification about an event.

    Supports multiple notification types (announcement, reminder,
    follow_up, missed_event, check_in_confirmation) and target
    audiences (all, going, not_responded, checked_in, not_checked_in).
    """
    service = EventService(db)
    try:
        recipients_count, summary = await service.send_event_notification(
            event_id=event_id,
            organization_id=current_user.organization_id,
            notification_type=body.notification_type.value,
            target=body.target.value,
            message=body.message,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))

    await log_audit_event(
        db=db,
        event_type="event.send_notification",
        event_category="events",
        severity="info",
        event_data={
            "event_id": str(event_id),
            "notification_type": body.notification_type.value,
            "target": body.target.value,
            "recipients_count": recipients_count,
            "has_custom_message": body.message is not None,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    logger.info(
        "User {} sent {} notification (target={}) for event {}: {} recipients",
        current_user.id,
        body.notification_type.value,
        body.target.value,
        event_id,
        recipients_count,
    )

    return EventNotificationResponse(
        message=summary,
        recipients_count=recipients_count,
    )


# ============================================
# CSV Import
# ============================================


class CSVImportRowError(BaseModel):
    row: int
    error: str


class CSVImportResponse(BaseModel):
    imported_count: int
    errors: list[CSVImportRowError]


@router.post(
    "/import-csv",
    response_model=CSVImportResponse,
    status_code=status.HTTP_200_OK,
)
async def import_events_csv(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Import events from a CSV file.

    Expected columns: title, event_type, start_datetime, end_datetime,
    location, description, is_mandatory.
    """
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise CodedHTTPException(
            status_code=400,
            detail="File must be a CSV (.csv) file",
            error_code=ErrorCode.UPLD_TYPE_NOT_ALLOWED,
        )

    contents = await file.read()
    if len(contents) > 5 * 1024 * 1024:  # 5 MB limit
        raise CodedHTTPException(
            status_code=400,
            detail="File size must be under 5 MB",
            error_code=ErrorCode.UPLD_TOO_LARGE,
        )

    # Parsed in memory and never stored, but a file entering the platform all
    # the same: scanned before it is read.
    await reject_if_malicious(
        db, contents, upload_kind="event_import", detected_mime=None, user=current_user
    )
    try:
        rows = EventService.parse_csv_file(contents)
    except Exception as e:
        raise HTTPException(
            status_code=400,
            detail=f"Failed to parse CSV: {safe_error_detail(e)}",
        )

    if not rows:
        raise HTTPException(
            status_code=400,
            detail="CSV file is empty or contains only headers",
        )

    service = EventService(db)
    try:
        imported_count, errors = await service.import_events_from_csv(
            rows=rows,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except Exception as e:
        logger.error(f"CSV import failed: {e}")
        raise HTTPException(
            status_code=500,
            detail=safe_error_detail(e),
        )

    await log_audit_event(
        db=db,
        event_type="events.import_csv",
        event_category="events",
        severity="info",
        event_data={
            "imported_count": imported_count,
            "error_count": len(errors),
            "filename": file.filename,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    return CSVImportResponse(
        imported_count=imported_count,
        errors=[CSVImportRowError(row=e["row"], error=e["error"]) for e in errors],
    )
