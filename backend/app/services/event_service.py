"""
Event Service

Business logic for event management.
"""

import calendar
import copy
import csv
import html as _html
import io
from dataclasses import dataclass
from dataclasses import field as dataclass_field
from datetime import date, datetime, timedelta
from datetime import timezone as dt_timezone
from enum import Enum
from typing import (
    TYPE_CHECKING,
    Any,
    Collection,
    Dict,
    Iterable,
    List,
    Optional,
    Sequence,
    Set,
    Tuple,
    Union,
)
from uuid import UUID
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import and_, case, exists, func, or_, select, true, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload
from sqlalchemy.orm.attributes import set_committed_value

from app.core.config import settings
from app.core.event_audience import (
    INCLUDE_RESTRICTED,
    POSITIONS_GAINED,
    POSITIONS_LOST,
    SEATS_FREED_BEFORE,
    SEATS_RETURNING_BEFORE,
    answers_reached,
    audience_clause,
    conflict_titles,
    limited_viewer_id,
    rsvp_holds_seat,
)
from app.models.admin_hours import EVENT_TYPES_WITHOUT_ADMIN_HOURS, AdminHoursCategory
from app.models.apparatus import Apparatus
from app.models.apparatus_event import EventApparatusSeat, EventApparatusUnit
from app.models.attendance_waiver import (
    AttendanceWaiverRequest,
    AttendanceWaiverStatus,
)
from app.models.event import (
    EVENT_LIFECYCLE_CUSTOM_FIELD_KEYS,
    TIMED_REMINDER_MARKERS,
    AttendanceMode,
    AttendancePetitionStatus,
    AttendeeVisibility,
    AudienceEntryKind,
    CheckInWindowType,
    Event,
    EventAttendancePetition,
    EventAudienceEntry,
    EventExternalAttendee,
    EventRSVP,
    EventTemplate,
    EventType,
    RecurrencePattern,
    RSVPHistory,
    RSVPStatus,
    default_reminder_target,
)
from app.models.location import Location
from app.models.notification import NotificationCategory, NotificationChannel
from app.models.training import (
    ProgramPhase,
    TrainingCategory,
    TrainingCourse,
    TrainingProgram,
    TrainingRecord,
    TrainingRequirement,
    TrainingSession,
    TrainingSessionRequirement,
    TrainingStatus,
    TrainingWaiver,
)
from app.models.user import MemberLeaveOfAbsence, Organization, Position, User
from app.schemas.event import (
    MAX_RECURRING_OCCURRENCES,
    EventCreate,
    EventStats,
    EventTemplateTrainingDetails,
    EventUpdate,
    RSVPCreate,
    RSVPOverride,
    check_event_length,
)
from app.schemas.training_session import (
    TrainingSessionAttach,
    TrainingSessionDetailsUpdate,
)
from app.services import event_attendance_rate as attendance_rule
from app.services.admin_hours_service import AdminHoursService
from app.services.attendance_correction import (
    CORRECTION_CONFIRM_PREFIX,
    correction_warning,
)
from app.services.clearance_policy import ClearanceActivity
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
    recipients_for,
)
from app.services.event_audience_service import (
    AUDIENCE_REQUEST_FIELDS,
    EventAudienceService,
    link_for_mode,
    pop_audience,
    refuse_planned_signups,
    settle_attendance_mode,
)
from app.services.event_leave import as_leave_event, on_leave_by_event
from app.services.location_service import LocationService
from app.services.module_documents import rename_record_folder
from app.services.notifications_service import NotificationsService
from app.services.public_events import PUBLIC_OUTREACH_TITLE, private_outreach_event
from app.services.staffing_clearance_service import StaffingClearanceService
from app.services.suspension_policy import (
    SUSPENDED_FROM_EVENTS,
    load_suspension_policy,
    may_attend_events,
)
from app.utils.counted import counted
from app.utils.csv_reading import surplus_values_problem
from app.utils.event_attachments import validate_attachments_for_org
from app.utils.event_queries import published_event_clause
from app.utils.hours import split_minutes_by_percentage, sum_minutes_to_quarter
from app.utils.membership import member_holds_tier
from app.utils.model_updates import apply_updates, reject_null_for_required
from app.utils.org_locks import SIGNUP_MATCHING, lock_organization_scope
from app.utils.org_scoping import is_in_org
from app.utils.org_timezone import (
    format_in_org_timezone,
    local_and_utc_dates,
    local_date,
    local_range_utc,
    resolve_reporting_timezone,
    resolve_scheduling_timezone,
    to_local,
)
from app.utils.volunteer_setup import credit_start, credited_from, setup_minutes

if TYPE_CHECKING:
    # Typing only: training_session_service imports this module.
    from app.services.training_session_service import SessionDetailsPlan

DEFAULT_ALLOWED_RSVP_STATUSES = ["going", "not_going"]
# The words the RSVP form uses for each answer (getRSVPStatusLabel).
RSVP_ANSWER_LABELS = {"going": "Going", "not_going": "Not Going", "maybe": "Maybe"}
REMINDER_AFTER_END = "This event has already ended, so it has nothing to remind about."

# Which member email switch governs each kind of notice an organizer sends
# from an event's Notify action. An announcement is a department message, so
# it is always sent. Reminders, check-in confirmations and missed-event
# notices go under Event reminders, which already covers the answer to an
# attendance request: all three are about the member's own attendance, not
# news about the event. A follow-up is the organizer telling attendees
# something new about the event, the same kind of news as a change to it.
NOTIFICATION_EMAIL_KINDS: Dict[str, EmailKind] = {
    "announcement": EmailKind.DEPARTMENT_MESSAGES,
    "reminder": EmailKind.EVENT_REMINDERS,
    "check_in_confirmation": EmailKind.EVENT_REMINDERS,
    "missed_event": EmailKind.EVENT_REMINDERS,
    "follow_up": EmailKind.EVENT_CHANGES,
}


# The columns that describe a recurring series as a whole. create_recurring_event
# writes them only on the series parent (children carry recurrence_pattern and
# nothing else), and run_rolling_recurrence_extend and the series-end reminder
# read them only from the parent — so when the parent row goes, they have to
# move to whichever occurrence takes its place or the series loses them.
SERIES_PARENT_FIELDS = (
    "recurrence_pattern",
    "recurrence_end_date",
    "rolling_recurrence",
    "recurrence_custom_days",
    "recurrence_weekday",
    "recurrence_week_ordinal",
    "recurrence_month",
    "recurrence_exceptions",
)


def _utc_instant(value: datetime) -> datetime:
    """Read a stored time as aware UTC, for ordering and comparing occurrences.

    The non-optional twin of ``EventService._as_utc``: start_datetime is NOT
    NULL, and a sort key typed Optional would not order.
    """
    if value.tzinfo is None:
        return value.replace(tzinfo=dt_timezone.utc)
    return value.astimezone(dt_timezone.utc)


def _wall_time(value: datetime, tz: ZoneInfo) -> datetime:
    """A stored time as naive wall-clock time in ``tz``, for calendar arithmetic."""
    return to_local(value, tz).replace(tzinfo=None)


def _stored_time(wall: datetime, tz: ZoneInfo) -> datetime:
    """A naive wall-clock time in ``tz`` back as the UTC instant to store."""
    return wall.replace(tzinfo=tz).astimezone(dt_timezone.utc)


def rsvp_deadline_lead(
    deadline: datetime, start_wall: datetime, tz: ZoneInfo
) -> timedelta:
    """How far an RSVP deadline sits before a start given as wall time in ``tz``.

    Measured in the department's wall-clock time, so a deadline "two days
    before at 7pm" stays at 7pm on an occurrence across a daylight-saving
    change. Negative when the deadline is after the start.
    """
    return _wall_time(deadline, tz) - start_wall


def rsvp_deadline_at(
    occurrence_start: datetime, lead: timedelta, tz: ZoneInfo
) -> datetime:
    """An occurrence's own RSVP deadline: ``lead`` (from
    :func:`rsvp_deadline_lead`) applied to its start.

    The one rule for every occurrence of a series: creating it, extending a
    rolling one, and editing "this and all future". A series given one
    absolute deadline closed RSVPs for every later occurrence on the first
    one's date. The result is naive UTC when the start is, matching how
    ``_generate_recurrence_dates`` hands occurrences back.

    The deadline never crosses the start. A wall-clock time in the hour the
    clock skips going forward, or in the hour it repeats going back, is read
    with the offset from before the change, which put a deadline "half an hour
    before a 3am start" half an hour after it. Such a deadline is the start.
    """
    start = _utc_instant(occurrence_start)
    deadline = _stored_time(_wall_time(occurrence_start, tz) + lead, tz)
    crossed_the_start = (lead <= timedelta(0) and deadline > start) or (
        lead >= timedelta(0) and deadline < start
    )
    if crossed_the_start:
        deadline = start
    return (
        deadline.replace(tzinfo=None) if occurrence_start.tzinfo is None else deadline
    )


def refuse_late_rsvp_deadline(
    deadline: Optional[datetime], start: Optional[datetime]
) -> None:
    """Refuse an RSVP deadline that is not before its event's start, as the
    edit form does (owner decision 2026-12-16, EV2-99)."""
    if deadline is None or start is None:
        return
    if _utc_instant(deadline) >= _utc_instant(start):
        raise ValueError("RSVP deadline must be before event start")


BULK_ADD_MAX_SIZE = 200

# How long after an event ends its RSVPs keep the dietary and accessibility
# answers members gave (owner decision 2026-12-07). The Event Needs page tells
# members this number from RSVP_NEEDS_RETENTION_DAYS in the frontend's
# constants/config.ts; tests/test_rsvp_needs_followup.py holds the two equal.
RSVP_NEEDS_RETENTION_DAYS = 30

# Ceiling on how many waitlisted parties one seat release may promote. Freeing
# N seats can legitimately admit N members, so this is generous rather than
# tight — it exists only so a regression in promote_from_waitlist's "no longer
# fits" condition cannot turn one RSVP into an unbounded loop.
MAX_WAITLIST_PROMOTIONS_PER_RELEASE = 50

# What a volunteer is told when the outreach event their signup sheet covered
# goes away — one event or a whole series, the same words.
CANCELLED_SHEET_REASON = "The outreach event this covered was cancelled."
DELETED_SHEET_REASON = "The outreach event this covered was deleted."

OUTSIDE_AUDIENCE_RSVP = (
    "Only the members this private meeting is for can answer its RSVP. "
    "Add yourself to its audience first."
)
AUDIENCE_CHANGE_REFUSAL = (
    "Only an events manager can change who a private meeting is for."
)


# A waitlisted member is waiting to hear whether a seat opens, so an event
# called off or moved is news to them as much as to a member who is Going.
TOLD_OF_A_CHANGE = (RSVPStatus.GOING, RSVPStatus.MAYBE, RSVPStatus.WAITLISTED)


def members_to_tell_of_a_change(rsvps: Iterable[Any]) -> List[str]:
    """The members a cancellation or postponement notice goes to: everyone
    who has not declined."""
    return [str(rsvp.user_id) for rsvp in rsvps if rsvp.status in TOLD_OF_A_CHANGE]


# The fields whose change members who answered are told of, each with the
# word the notice uses, in the order an event is read. A location is either
# typed or picked from the department's locations; the edit form's picker
# writes location_id, so a move to another station is a change of location
# exactly as a retyped address is.
CHANGES_MEMBERS_ARE_TOLD_OF = {
    "title": "title",
    "start_datetime": "start time",
    "end_datetime": "end time",
    "location": "location",
    "location_id": "location",
}


def describe_changes(old_values: Dict[str, Any], event: Event) -> str:
    """Which of the fields an edit sent now differ, as the notice names them.

    The edit form sends every field on every save, so a field's presence in
    the request says nothing; its value is compared.
    """
    changed: List[str] = []
    for field, word in CHANGES_MEMBERS_ARE_TOLD_OF.items():
        if field not in old_values:
            continue
        if str(old_values[field]) != str(getattr(event, field, None)):
            if word not in changed:
                changed.append(word)
    return ", ".join(changed)


# How many dates a series notice spells out before it says how many are left.
SERIES_NOTICE_DATES = 8


def rsvp_deadline_after_move(
    deadline: Optional[datetime],
    old_start: datetime,
    new_start: datetime,
    tz: ZoneInfo,
) -> Optional[datetime]:
    """Where an RSVP deadline belongs once its event moves to ``new_start``.

    The deadline keeps its wall-clock lead before the start, the rule a series
    follows for each occurrence. Left on its old date, a postponed event's
    RSVPs stayed closed for the whole time it had been moved by.
    """
    if deadline is None:
        return None
    lead = rsvp_deadline_lead(deadline, _wall_time(old_start, tz), tz)
    return rsvp_deadline_at(new_start, lead, tz)


async def crew_seat_label(
    db: AsyncSession,
    event_id: UUID | str,
    user_id: UUID | str,
    organization_id: UUID | str,
) -> Optional[str]:
    """A member's seat on an apparatus night, as "Officer on E-1", or None."""
    row = (
        await db.execute(
            select(EventApparatusSeat.name, Apparatus.unit_number)
            .join(
                EventApparatusUnit, EventApparatusUnit.id == EventApparatusSeat.unit_id
            )
            .join(Apparatus, Apparatus.id == EventApparatusUnit.apparatus_id)
            .where(
                EventApparatusSeat.event_id == str(event_id),
                EventApparatusSeat.user_id == str(user_id),
                EventApparatusSeat.organization_id == str(organization_id),
            )
        )
    ).first()
    return f"{row.name} on {row.unit_number}" if row else None


def rsvp_seats(rsvp: Any) -> int:
    """Attendee seats a going RSVP takes against ``max_attendees``.

    One for the member and one per guest — except a volunteer, who is crew
    rather than audience (owner decision, 2026-11-21) and takes no seat of
    their own; their guests still do. A member checked in after the event
    filled up is there without a seat (EV2-83). ``rsvp_seats_sql`` is the same
    rule for a query, and every seat count — the RSVP path, waitlist promotion, the
    list card, the detail page and the stats — goes through one or the other
    (pitfall #29).
    """
    if getattr(rsvp, "present_without_seat", False) is True:
        return 0
    member = 0 if getattr(rsvp, "is_volunteer", False) else 1
    return member + (rsvp.guest_count or 0)


def rsvp_seats_sql() -> Any:
    """``rsvp_seats`` as a column expression, for a SUM over going RSVPs."""
    return case(
        (EventRSVP.present_without_seat.is_(True), 0),
        (EventRSVP.is_volunteer.is_(True), EventRSVP.guest_count),
        else_=EventRSVP.guest_count + 1,
    )


async def _seats_free(db: AsyncSession, event: Any, besides: str) -> int:
    """Seats left at an event with a limit, not counting ``besides``'s own. The
    caller holds the event's row lock."""
    # A locking read, as every count that decides a seat (pitfall #27), and
    # without a flush first, which would count this member's own row.
    with db.no_autoflush:
        occupied = await db.scalar(
            select(func.coalesce(func.sum(rsvp_seats_sql()), 0))
            .where(EventRSVP.event_id == str(event.id))
            .where(EventRSVP.status == RSVPStatus.GOING)
            .where(EventRSVP.user_id != besides)
            .where(rsvp_holds_seat(locking=True))
            .with_for_update()
        )
    return int(event.max_attendees) - int(occupied or 0)


async def answer_for_a_new_place(
    db: AsyncSession, event: Any, user_id: str
) -> RSVPStatus:
    """What to answer for a member an officer puts on an event's list: Going,
    or the waitlist when it is full. The caller holds the event's row lock and
    has saved any seat given up for them."""
    if event.max_attendees and await _seats_free(db, event, user_id) < 1:
        return RSVPStatus.WAITLISTED
    return RSVPStatus.GOING


async def mark_present(
    db: AsyncSession,
    event: Any,
    rsvp: EventRSVP,
    earlier: Optional[RSVPStatus],
) -> None:
    """A member who is checked in is Going, whatever they answered before.

    Finalize credits every checked-in row. The event's checked-in count reads
    Going rows only, and the attendance rate divides every check-in by the
    Going answers, so a Maybe or a waitlisted member who came was left out of
    the first and pushed the second past 100%. The signup-sheet mirror sets
    the same answer for its crew.

    ``earlier`` is what they had answered, or None for no answer at all. It is
    kept so a postponement can restore it (owner decision 2026-12-16, EV2-83).
    Somebody who held no seat takes one only if there is room: at a full event
    they are recorded as present without a seat, and guests that do not fit
    are dropped. The caller holds the event's row lock.
    """
    rsvp.status = RSVPStatus.GOING
    if earlier == RSVPStatus.GOING or getattr(rsvp, "is_volunteer", False):
        return
    if earlier is not None:
        rsvp.answer_before_check_in = RSVPStatus(earlier).value
        rsvp.guests_before_check_in = rsvp.guest_count or 0
    if not event.max_attendees:
        return
    room = await _seats_free(db, event, str(rsvp.user_id))
    if room < 1 + (rsvp.guest_count or 0):
        rsvp.guest_count = 0
    rsvp.present_without_seat = room < 1


def restore_earlier_answer(rsvp: EventRSVP) -> bool:
    """Undo what ``mark_present`` did to an answer, for a postponement.

    A member who had not answered stays Going, as the only answer there is;
    if they came to a full event they wait for a seat at the new date like
    anybody else. A volunteer's row says they hold a role on the signup sheet,
    which a postponement keeps. Returns whether the answer changed.
    """
    before = rsvp.answer_before_check_in
    guests = rsvp.guests_before_check_in
    seatless = rsvp.present_without_seat
    rsvp.answer_before_check_in = None
    rsvp.guests_before_check_in = None
    rsvp.present_without_seat = False
    if rsvp.is_volunteer:
        return False
    if before is not None:
        rsvp.status = RSVPStatus(before)
        rsvp.guest_count = guests or 0
        return True
    if seatless:
        rsvp.status = RSVPStatus.WAITLISTED
        return True
    return False


def promotable_party_sql(event: Event) -> Any:
    """The waitlisted responses that could ever be given seats, as a filter.

    A party bigger than the whole event never fits. One with guests waits
    while the event takes no guests (EV2-80): admitting it seated people a new
    response would be refused for, and dropping the guests would answer for
    the member. It keeps its place, and moves once the member changes the
    response or guests are allowed again. ``promotable_party`` is the same
    rule for a loaded row.
    """
    clauses = []
    if event.max_attendees:
        clauses.append(1 + EventRSVP.guest_count <= event.max_attendees)
    if not event.allow_guests:
        clauses.append(EventRSVP.guest_count == 0)
    return and_(true(), *clauses)


def promotable_party(event: Any, rsvp: Any) -> bool:
    """``promotable_party_sql`` for one loaded response."""
    guests = rsvp.guest_count or 0
    if guests and not event.allow_guests:
        return False
    return not event.max_attendees or 1 + guests <= event.max_attendees


def resolve_attendee_visibility(
    event: Any, org_settings: Optional[Dict[str, Any]]
) -> AttendeeVisibility:
    """Decide who may see ``event``'s attendee list.

    The per-event column wins when set; NULL hands the decision to the
    organization's ``events.defaults.attendee_visibility`` setting; an
    organization that never configured one falls back to MANAGERS, which is the
    behavior every installation had before member-visible rosters existed.

    An unrecognized stored value resolves to MANAGERS rather than raising:
    ``settings`` is unvalidated JSON, and a typo an administrator saved through
    some other path must not be able to publish a roster that was meant to stay
    restricted. Failing closed is the only safe direction for a visibility
    gate.
    """
    candidates = (
        getattr(event, "attendee_visibility", None),
        ((org_settings or {}).get("events") or {})
        .get("defaults", {})
        .get("attendee_visibility"),
    )
    for candidate in candidates:
        if not candidate:
            continue
        try:
            return AttendeeVisibility(str(candidate).lower())
        except ValueError:
            logger.warning(
                "Unrecognized attendee_visibility {!r}; failing closed to "
                "managers-only",
                candidate,
            )
            return AttendeeVisibility.MANAGERS
    return AttendeeVisibility.MANAGERS


# Sentinel error prefix for the soft training-pipeline phase gate: a
# program-linked session is ahead of the member's current phase. The endpoint
# turns this into a 409 the client can override (proceed anyway).
PHASE_GATE_PREFIX = "PHASE_GATE::"


class EventNotFoundError(LookupError):
    """The event id names no event in the caller's organization (a 404)."""


class SeriesPhaseGateWarning(Exception):
    """A series RSVP includes sessions ahead of the member's training phase.

    EV-23 (owner decision): the series path warns like the single-event path
    does, listing *every* ahead-of-phase occurrence so the member sees which
    sessions they are confirming. ``occurrences`` is a list of
    ``{"event_id", "title", "start_datetime", "message"}`` with the start as a
    UTC ISO-8601 string. Nothing has been written when this is raised; the
    endpoint turns it into a 409 the client confirms and retries with
    ``override``.
    """

    def __init__(self, occurrences: List[Dict[str, Any]]):
        super().__init__(
            f"{counted(len(occurrences), 'series session')} ahead of phase"
        )
        self.occurrences = occurrences


# Sentinel error prefix for the attendance lock. Finalizing an event closes its
# attendance: the durations it wrote feed admin hours, training records and
# compliance totals, so every write that could change those numbers is refused
# until a department leader reopens the event. The endpoint layer turns this
# into a 409 (conflicting state) rather than the 400 it gives a bad request —
# nothing about the caller's payload is wrong, the event is closed.
# The start every "check-in window closed" refusal shares, so a caller can
# tell that refusal apart without matching the whole sentence.
CHECK_IN_CLOSED_PREFIX = "Check-in has closed for this event."

# How far ahead a rolling series looks for its first date. A yearly pattern
# can skip years: a month has a 5th Monday at most six years apart, twelve
# across a century that is not a leap year.
ROLLING_FIRST_DATE_SEARCH = timedelta(days=366 * 12)

CHECK_OUT_CLOSED = (
    "This event has ended, so there is no need to check out. Your attendance "
    "counts to the end of the event."
)

# manager_add_attendee's answer for a member skip_existing left alone.
ALREADY_ANSWERED = "This member has already responded."
DEFAULT_WINDOW_CHECK_IN_MINUTES_AFTER = 15

ATTENDANCE_LOCKED_PREFIX = "ATTENDANCE_LOCKED::"

# Fields on an update payload that change what attendance means. Editing the
# title or the description of a closed event is harmless housekeeping and stays
# allowed; moving its clock is not, because finalize derived every credited
# duration from end_datetime/actual_end_time and those minutes are already in
# the hours ledger.
ATTENDANCE_SENSITIVE_UPDATE_FIELDS = frozenset(
    {
        "start_datetime",
        "end_datetime",
        "actual_start_time",
        "actual_end_time",
        "require_checkout",
        "check_in_window_type",
        "check_in_minutes_before",
        "check_in_minutes_after",
        "event_type",
        "custom_category",
        # A signup-sheet volunteer is credited from the arrival time this sets
        # (volunteer_setup.credited_from), so changing it on a closed event
        # would move credit the ledger already holds.
        "volunteer_setup_minutes",
    }
)


def _comparable_attendance_value(value: Any) -> Any:
    """A form of ``value`` that compares equal across storage and payload.

    The edit form re-sends every field it shows, so the payload and the stored
    row say the same thing in different shapes: MySQL DATETIME reads back
    naive and to the second while the payload is offset-aware, and an enum
    column reads back as the member while the payload may carry its string.
    """
    if isinstance(value, datetime):
        aware = value if value.tzinfo else value.replace(tzinfo=dt_timezone.utc)
        return aware.astimezone(dt_timezone.utc).replace(microsecond=0)
    if isinstance(value, Enum):
        return value.value
    return value


def _effective_attendance_values(values: Dict[str, Any]) -> Dict[str, Any]:
    """The attendance-sensitive fields as the check-in rules actually read them.

    A NULL check-in column means its default (``_get_check_in_window``), and
    the edit form fills a NULL with that default before re-sending it, so the
    two must compare equal or every older event would read as changed.
    """
    window = _comparable_attendance_value(values.get("check_in_window_type"))
    window = window or CheckInWindowType.FLEXIBLE.value
    effective = {
        field: _comparable_attendance_value(values.get(field))
        for field in ATTENDANCE_SENSITIVE_UPDATE_FIELDS
    }
    effective["check_in_window_type"] = window
    if effective["check_in_minutes_before"] is None:
        effective["check_in_minutes_before"] = (
            15 if window == CheckInWindowType.WINDOW.value else 60
        )
    if effective["check_in_minutes_after"] is None:
        effective["check_in_minutes_after"] = DEFAULT_WINDOW_CHECK_IN_MINUTES_AFTER
    effective["require_checkout"] = bool(effective["require_checkout"])
    # NULL and 0 both mean no setup time, and the form sends either.
    effective["volunteer_setup_minutes"] = setup_minutes(
        effective["volunteer_setup_minutes"]
    )
    return effective


def changed_attendance_fields(event: Event, update_data: Dict[str, Any]) -> Set[str]:
    """The attendance-sensitive fields ``update_data`` would actually change.

    Decided by value, not by presence: the edit form always sends the schedule
    and check-in fields, so a presence test refused a title fix on a finalized
    event. A field re-sent unchanged leaves the credited durations exactly as
    they were, which is all the lock protects.
    """
    sent = ATTENDANCE_SENSITIVE_UPDATE_FIELDS & set(update_data)
    if not sent:
        return set()
    before = {
        field: getattr(event, field, None)
        for field in ATTENDANCE_SENSITIVE_UPDATE_FIELDS
    }
    after = {**before, **{field: update_data[field] for field in sent}}
    old = _effective_attendance_values(before)
    new = _effective_attendance_values(after)
    return {field for field in sent if old[field] != new[field]}


def attendance_is_finalized(event: Event) -> bool:
    """Whether this event's attendance is closed.

    ``attendance_finalized_at`` is the authority. The legacy
    ``custom_fields["attendance_finalized"]`` marker is still consulted as a
    fallback so a row the backfill could not reach (a JSON payload the
    migration's dialect guard skipped) is not silently unlocked.
    """
    if getattr(event, "attendance_finalized_at", None) is not None:
        return True
    custom = getattr(event, "custom_fields", None) or {}
    return bool(custom.get("attendance_finalized"))


def attendance_is_settled(event: Event, now: datetime) -> bool:
    """Whether this event's attendance record can be relied on as final.

    Finalizing is the department saying the roster is right: it locks the
    attendance-affecting writes, derives the durations and lands the hours. A
    bare check-in says nothing of the sort — a guest can be signed in at the
    door and struck off ten minutes later, and until the organizer closes the
    event out, who was actually there is still being decided.

    The prospective-member meeting gate reads this rather than the check-in
    alone, so an applicant advances off the record the department stood behind.

    **The grace window is the load-bearing half.** Finalizing is not automatic:
    it happens when somebody runs End Event, records an actual end time, or
    calls the finalize endpoint, and the nightly post-event task only *prompts*
    the organizer to do it. An event nobody ever closes out is therefore
    routine, not exceptional — and gating solely on the flag would strand every
    applicant who attended one, with no way forward but un-ticking Required and
    skipping the stage. After ``PIPELINE_ATTENDANCE_SETTLE_DAYS`` past the
    event's end, the record is taken as settled by default: nobody is coming
    back to correct it.

    ``actual_end_time`` wins over ``end_datetime`` so an event that ran long
    starts its grace from when it really ended, matching what finalize itself
    credits from.
    """
    if attendance_is_finalized(event):
        return True

    effective_end: Optional[datetime] = event.actual_end_time or event.end_datetime
    if effective_end is None:
        return False
    if effective_end.tzinfo is None:
        effective_end = effective_end.replace(tzinfo=dt_timezone.utc)

    return now >= effective_end + timedelta(
        days=max(0, settings.PIPELINE_ATTENDANCE_SETTLE_DAYS)
    )


def _stranded_check_ins_error(stranded: int, occurrences: int = 0) -> str:
    """The refusal for a schedule change that would strand check-ins.

    ``occurrences`` is given by the series door, which checks every open
    occurrence a "this and all future events" save moves.
    """
    members = "member is" if stranded == 1 else "members are"
    where = ""
    if occurrences:
        where = (
            " in 1 occurrence" if occurrences == 1 else f" in {occurrences} occurrences"
        )
    return (
        f"{stranded} {members} already checked in{where} at a time outside "
        "the new schedule, and would be credited for the new date. "
        "Postpone the event instead, which starts its attendance "
        "afresh, or remove or correct those check-ins first."
    )


def attendance_locked_error(action: str) -> str:
    """Build the sentinel-prefixed refusal for a write blocked by the lock.

    The sentence reaches the client verbatim — ``attendance_lock_reason``
    strips the prefix and nothing else, and the refusal bypasses
    ``safe_error_detail``'s length cap so that a refusal naming many fields
    is not replaced by a generic error. So ``action`` must be built only from
    fixed text, field names and counts, never from anything a caller sent.
    """
    return (
        ATTENDANCE_LOCKED_PREFIX
        + f"Attendance for this event has been finalized, so {action} is no "
        "longer available. A department leader can reopen attendance to make "
        "corrections."
    )


def attendance_lock_reason(error: Union[str, BaseException]) -> Optional[str]:
    """The sentence a member should read for a lock refusal, else None.

    The inverse of ``attendance_locked_error``: the prefix is an internal
    marker that tells the endpoint layer to answer 409, and it must never
    reach a client. Accepts the raw string a service returned or the
    exception it raised.
    """
    message = str(error)
    if not message.startswith(ATTENDANCE_LOCKED_PREFIX):
        return None
    return message[len(ATTENDANCE_LOCKED_PREFIX) :]


@dataclass
class FinalizeOutcome:
    """What finalizing an event's attendance did, for the officer who asked.

    ``updated_count`` keeps its long-standing meaning — rows whose duration
    finalize derived — so existing callers read it unchanged. The training
    fields report the credit a Training event wrote: records completed, an
    approval left for training officers, and the attendees who got nothing
    because there was no time to credit them with.
    """

    updated_count: int = 0
    training_credit: bool = False
    training_records_completed: int = 0
    training_approval_pending: bool = False
    training_attendees_pending: int = 0
    training_attendees_uncredited: int = 0
    training_uncredited_names: List[str] = dataclass_field(default_factory=list)
    training_approval_id: Optional[str] = None
    admin_hours_entries_removed: int = 0
    error: Optional[str] = None


def _training_details_from(
    update_data: Dict[str, Any],
) -> Optional[TrainingSessionDetailsUpdate]:
    """Take an edit's training details out of its dumped payload.

    Not an event column, so it must not reach the setattr loop. Rebuilt from
    the dump, which holds only the keys the client sent, so the rebuilt
    model's own exclude_unset still tells a key left out from a null.
    """
    raw = update_data.pop("training_details", None)
    if raw is None:
        return None
    return TrainingSessionDetailsUpdate.model_validate(raw)


AUDIENCE_FIELDS = set(AUDIENCE_REQUEST_FIELDS)
# The fields whose change can leave a virtual event holding a room, or an
# in-person one holding a link.
MODE_FIELDS = {"attendance_mode", "virtual_meeting_url", "location_id", "location"}


class EventService:
    """Service for event management"""

    def __init__(self, db: AsyncSession):
        self.db = db
        # The outcome of the most recent finalize this service ran, for a
        # caller that reached it through end_event or record_actual_times,
        # whose return shapes predate the training report.
        self.last_finalize_outcome: Optional[FinalizeOutcome] = None
        # Occurrences the last rsvp_to_series could not answer.
        self.last_series_skipped = 0
        # Whether this caller may reschedule the public request an event came
        # from. The endpoints clear it for an editor admitted without
        # events.manage; see RequestMoveNotAllowedError.
        self.may_move_requests = True
        # Whether this caller may change who a restricted event is for. The
        # endpoints clear it for an editor admitted without events.manage: a
        # training manager in a meeting's audience must not be able to open
        # it, and the minutes and files that follow it, to every member.
        self.may_change_audience = True
        # What the most recent edit's training details changed, session by
        # session, for the audit entry: the form restates every field on each
        # save, so what was sent says nothing about what changed.
        self.last_training_plans: List["SessionDetailsPlan"] = []
        # What each date said before the last series edit, for the one notice
        # its members get (tell_of_series_change).
        self.series_before: Dict[str, Dict[str, Any]] = {}
        # Pipeline reversals owed by writes made with ``defer_commit=True``;
        # the caller commits its whole batch once and then runs
        # ``complete_deferred_writes``.
        self._deferred_reversals: List[Tuple[Any, Tuple[str, Optional[str]]]] = []
        # Waiver-request emails owed by a move made with ``defer_commit=True``,
        # sent by ``complete_deferred_writes`` once the batch has committed.
        self._deferred_waiver_notices: List[Any] = []
        # Signup sheets owned by events cancelled with ``defer_commit=True``,
        # stood down by ``complete_deferred_writes`` once the batch commits
        # (``cancel_shift`` commits on its own, so it cannot run inside it).
        self._deferred_sheet_stand_downs: List[Tuple[str, str]] = []
        # Events whose capacity a ``defer_commit=True`` update raised or
        # removed; their waitlists are admitted once the batch has committed.
        self._deferred_capacity_openings: List[str] = []
        # Who the last ``cancel_event`` on this instance sent its notice to.
        # A request's signup sheet is cancelled by the request, not by the
        # event, and reads this to leave those members out of its own notice.
        self.cancellation_told: List[str] = []

    async def _organizer_columns(
        self,
        organizer_id: Optional[Any],
        alternate_id: Optional[Any],
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Dict[str, Optional[str]]:
        """The organizer pair to store on a new event: the creator when none
        was chosen, and both checked to be active members of the org (XC-1)."""
        # Local import: event_organizer_service is imported by the petition
        # service, which imports this module.
        from app.services.event_organizer_service import EventOrganizerService

        # Only the ids the client chose are checked: the creator is the
        # authenticated caller, already known to be in this org, and refusing
        # their own event over their membership status would be a regression.
        organizer, alternate = await EventOrganizerService(self.db).validate_pair(
            str(organization_id),
            str(organizer_id) if organizer_id else None,
            str(alternate_id) if alternate_id else None,
            default_organizer_id=str(created_by),
        )
        return {"organizer_id": organizer, "alternate_organizer_id": alternate}

    async def create_event(
        self,
        event_data: EventCreate,
        organization_id: UUID | str,
        created_by: UUID | str,
        *,
        defer_commit: bool = False,
    ) -> Event:
        """Create a new event.

        ``defer_commit`` flushes instead of committing, for a caller that
        writes more in the same transaction and commits once: scheduling a
        public request creates the event, links it, and copies an apparatus
        crew onto it, and a commit here would save the first part alone if a
        later step failed.
        """
        # Validate dates
        if event_data.end_datetime <= event_data.start_datetime:
            raise ValueError("End date must be after start date")

        if event_data.requires_rsvp and event_data.rsvp_deadline:
            if event_data.rsvp_deadline >= event_data.start_datetime:
                raise ValueError("RSVP deadline must be before event start")

        # EV-17 / XC-1: `attachments` is a free-form JSON column that this
        # generic payload can write, and its `file_path` is the exact string
        # the download endpoint later serves. An unvalidated one lets a caller
        # graft another organization's uploaded file onto an event in their
        # own org and read it there.
        validate_attachments_for_org(event_data.attachments, organization_id)

        settle_attendance_mode(
            event_data.attendance_mode, event_data.location_id, event_data.location
        )
        refuse_planned_signups(event_data.is_restricted, event_data.staffing_roles)
        audience_service = EventAudienceService(self.db)
        audience = pop_audience(event_data.model_dump(include=AUDIENCE_FIELDS))
        await audience_service.validate(audience, organization_id)

        # Check for location double-booking
        if event_data.location_id:
            location_service = LocationService(self.db)
            # Validate the client-supplied location belongs to the caller's org
            # first: without this, a foreign location_id is stored (leaking that
            # org's location via the eager-loaded relationship) and the
            # double-booking guard — scoped to this org — never sees the other
            # org's real bookings for that room.
            if not await location_service.get_location(
                event_data.location_id, str(organization_id)
            ):
                raise ValueError("Location not found")
            overlapping = await location_service.check_overlapping_events(
                location_id=event_data.location_id,
                organization_id=str(organization_id),
                start_datetime=event_data.start_datetime,
                end_datetime=event_data.end_datetime,
            )
            if overlapping:
                titles = conflict_titles(overlapping)
                raise ValueError(
                    f"Location is already booked during this time. "
                    f"Conflicting event(s): {titles}"
                )

        # Prepare event data. training_details is not an event column: it
        # becomes a training session attached below.
        event_dict = event_data.model_dump(
            exclude={"training_details", *AUDIENCE_FIELDS}
        )
        event_dict["virtual_meeting_url"] = link_for_mode(
            event_dict.get("attendance_mode"), event_dict.get("virtual_meeting_url")
        )
        training_details = event_data.training_details
        training = None
        course = None
        if training_details is not None:
            if event_dict.get("event_type") != EventType.TRAINING.value:
                raise ValueError(
                    "Training details can only be added to a Training event"
                )
            # Local import: training_session_service imports this module.
            from app.services.training_session_service import TrainingSessionService

            training = TrainingSessionService(self.db)
            course, error = await training.resolve_attach_details(
                training_details, organization_id
            )
            if error:
                raise ValueError(error)

        # Set default allowed_rsvp_statuses if not provided and RSVP is required
        if event_data.requires_rsvp and not event_dict.get("allowed_rsvp_statuses"):
            event_dict["allowed_rsvp_statuses"] = DEFAULT_ALLOWED_RSVP_STATUSES

        # The roles of the signup sheet this event opens. Settled here, before
        # the row exists, so a role the department does not have refuses the
        # create instead of leaving an event whose sheet can never open. The
        # sheet itself is opened by the caller (open_planned_staffing), at
        # once for a published event and at publish for a draft.
        event_dict["staffing_roles"] = await self._settle_planned_staffing(
            event_dict.pop("staffing_roles", None),
            event_dict.get("event_type"),
            organization_id,
        )

        event_dict.update(
            await self._organizer_columns(
                event_dict.pop("organizer_id", None),
                event_dict.pop("alternate_organizer_id", None),
                organization_id,
                created_by,
            )
        )

        # Create event
        event = Event(
            organization_id=organization_id, created_by=created_by, **event_dict
        )

        self.db.add(event)
        if audience:
            await self.db.flush()
            await audience_service.replace(
                [event], audience, organization_id, created_by
            )
        if training is not None and training_details is not None:
            # One commit for all of it, so an event is never left behind
            # without the details the officer picked for it.
            await training.add_sessions_for_events(
                [event], training_details, course, organization_id, created_by
            )
        if defer_commit:
            await self.db.flush()
        else:
            await self.db.commit()
        await self.db.refresh(event)
        await self.db.refresh(event, ["audience_entries"])

        # Eagerly load location relationship for the response
        if event.location_id:
            result = await self.db.execute(
                select(Event)
                .where(Event.id == event.id)
                .options(selectinload(Event.location_obj))
            )
            event = result.scalar_one()

        return event

    async def _settle_planned_staffing(
        self,
        roles: Any,
        event_type: Any,
        organization_id: UUID | str,
    ) -> Optional[List[Dict[str, Any]]]:
        """Settle signup-sheet roles named on a new event or a template.

        Returns the canonical list (pitfall #20), or ``None`` when no roles
        were named. Raises ``ValueError`` for a type that cannot open a sheet,
        a role the department has not configured, or more seats than a sheet
        holds: the rules ``open_event_staffing`` applies when the sheet opens.
        """
        if not roles:
            return None
        # Local imports: both modules import this one.
        from app.services.dashboard_widget_service import (
            SHEET_TYPES_REFUSAL,
            STAFFABLE_EVENT_TYPES,
        )
        from app.services.event_request_service import validate_staffing_roles

        if isinstance(event_type, Enum):
            event_type = event_type.value
        if event_type not in STAFFABLE_EVENT_TYPES:
            raise ValueError(SHEET_TYPES_REFUSAL)
        org = await self.db.scalar(
            select(Organization).where(Organization.id == str(organization_id))
        )
        return validate_staffing_roles(org, roles)

    async def get_event(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        user_id: UUID | str | None = None,
        load_rsvps: bool = True,
    ) -> Tuple[Optional[Event], Optional[EventRSVP]]:
        """
        Get an event by ID

        Returns: (Event, user's RSVP if exists). ``load_rsvps=False`` leaves
        the RSVP collection unloaded for a caller that only reads the event
        row, so a well-attended event does not cost its whole roster.
        """
        options = [
            selectinload(Event.location_obj),
            selectinload(Event.audience_entries),
        ]
        if load_rsvps:
            options.append(selectinload(Event.rsvps))
        result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .options(*options)
        )
        event = result.scalar_one_or_none()

        if not event:
            return None, None

        # Get user's RSVP if user_id provided
        user_rsvp = None
        if user_id:
            rsvp_result = await self.db.execute(
                select(EventRSVP)
                .where(EventRSVP.event_id == str(event_id))
                .where(EventRSVP.user_id == str(user_id))
            )
            user_rsvp = rsvp_result.scalar_one_or_none()

        return event, user_rsvp

    #: The widest window one busy-block read covers: a calendar month's grid
    #: is six weeks, and a quarter leaves room for a longer view.
    BUSY_BLOCK_MAX_DAYS = 93
    BUSY_BLOCK_LIMIT = 500

    async def list_busy_blocks(
        self, organization_id: UUID | str, start: datetime, end: datetime
    ) -> List[Dict[str, Any]]:
        """The rooms restricted meetings hold that the viewer may not see.

        An outsider sees only that the room is taken (owner decision,
        2026-12-19): start, end and room, never a title, organizer or id. Only
        a booked room counts: a virtual meeting books none, and a typed-in
        place reserves nothing anyone could clash with, so both show nothing.
        A viewer who sees every event (an event manager) has no blocks; the
        meetings are on their calendar already.
        """
        if end <= start:
            raise ValueError("The end must be after the start.")
        if end - start > timedelta(days=self.BUSY_BLOCK_MAX_DAYS):
            raise ValueError(
                f"Ask for at most {self.BUSY_BLOCK_MAX_DAYS} days of busy blocks."
            )
        viewer_id = limited_viewer_id()
        if viewer_id is None:
            return []
        org = str(organization_id)
        visible = aliased(Event)
        result = await self.db.execute(
            select(Event.start_datetime, Event.end_datetime, Location.name)
            .join(Location, Location.id == Event.location_id)
            .where(
                Event.organization_id == org,
                Location.organization_id == org,
                Event.is_restricted.is_(True),
                Event.is_cancelled.is_(False),
                or_(Event.is_draft.is_(False), Event.is_draft.is_(None)),
                Event.attendance_mode != AttendanceMode.VIRTUAL.value,
                Event.start_datetime < end,
                Event.end_datetime > start,
                # The ones the viewer would not get in their own list. As a
                # NOT EXISTS rather than a negated clause: an empty alternate
                # organizer makes the clause NULL, and NOT NULL keeps no row.
                ~exists().where(
                    visible.id == Event.id, audience_clause(visible, viewer_id)
                ),
            )
            .order_by(Event.start_datetime)
            .limit(self.BUSY_BLOCK_LIMIT)
            # Read past the audience rule on purpose, for the room's time
            # and name alone; nothing else of the event is selected.
            .execution_options(**{INCLUDE_RESTRICTED: True})
        )
        return [
            {"start_datetime": s, "end_datetime": e, "location_name": name}
            for s, e, name in result.all()
        ]

    async def list_events(
        self,
        organization_id: UUID | str,
        user_id: UUID | str | None = None,
        event_type: Optional[str] = None,
        custom_category: Optional[str] = None,
        exclude_event_types: Optional[List[str]] = None,
        start_after: Optional[datetime] = None,
        start_before: Optional[datetime] = None,
        end_after: Optional[datetime] = None,
        end_before: Optional[datetime] = None,
        include_cancelled: bool = False,
        include_drafts: bool = False,
        mandatory_only: bool = False,
        recurrence_series_id: UUID | str | None = None,
        skip: int = 0,
        limit: int = 100,
        include_draft_types: Optional[Collection[EventType]] = None,
        newest_first: bool = False,
    ) -> List[Dict[str, Any]]:
        """List events with filtering, soonest first.

        ``newest_first`` is the Past view's order: a page of a long history
        starts at the events just gone, not the department's oldest.

        ``include_drafts`` lists every draft; without it,
        ``include_draft_types`` lists the drafts of those types only.

        Returns dicts with event fields plus pre-computed rsvp_count,
        going_count, user_rsvp_status and user_attended — avoiding N+1
        queries.
        """
        query = select(Event).where(Event.organization_id == str(organization_id))

        if not include_drafts:
            published = or_(Event.is_draft.is_(False), Event.is_draft.is_(None))
            if include_draft_types:
                # Drafts of these types only: a training manager's view.
                published = or_(
                    published,
                    and_(
                        Event.is_draft.is_(True),
                        Event.event_type.in_(list(include_draft_types)),
                    ),
                )
            query = query.where(published)

        if event_type:
            query = query.where(Event.event_type == event_type)

        if custom_category:
            query = query.where(Event.custom_category == custom_category)

        if exclude_event_types:
            query = query.where(Event.event_type.notin_(exclude_event_types))

        if not include_cancelled:
            query = query.where(Event.is_cancelled.is_(False))

        if mandatory_only:
            query = query.where(Event.is_mandatory.is_(True))

        if recurrence_series_id:
            # A series is its first event and the occurrences that name it.
            query = query.where(
                or_(
                    Event.id == str(recurrence_series_id),
                    Event.recurrence_parent_id == str(recurrence_series_id),
                )
            )

        if start_after:
            query = query.where(Event.start_datetime >= start_after)

        if start_before:
            query = query.where(Event.start_datetime <= start_before)

        if end_after:
            query = query.where(Event.end_datetime >= end_after)

        if end_before:
            query = query.where(Event.end_datetime <= end_before)

        # The id breaks ties between simultaneous events, so an offset page
        # never repeats or skips one.
        order = (
            (Event.start_datetime.desc(), Event.id.desc())
            if newest_first
            else (Event.start_datetime, Event.id)
        )
        page = (
            query.with_only_columns(Event.id, Event.max_attendees, Event.allow_guests)
            .order_by(*order)
            .offset(skip)
            .limit(limit)
            .cte("event_page")
        )

        going = EventRSVP.status == RSVPStatus.GOING
        # promotable_party_sql's rule, over the page's columns: a missing or
        # zero cap is unlimited, and guests wait while none are allowed.
        waitlisted = and_(
            EventRSVP.status == RSVPStatus.WAITLISTED,
            or_(
                func.coalesce(page.c.max_attendees, 0) == 0,
                1 + EventRSVP.guest_count <= page.c.max_attendees,
            ),
            or_(page.c.allow_guests.is_(True), EventRSVP.guest_count == 0),
        )
        totals = (
            select(
                EventRSVP.event_id,
                func.count().label("rsvp_count"),
                func.sum(case((going, 1), else_=0)).label("going_count"),
                func.sum(case((waitlisted, 1), else_=0)).label("waitlist_count"),
                func.sum(
                    case((and_(going, rsvp_holds_seat()), rsvp_seats_sql()), else_=0)
                ).label("occupied_seats"),
            )
            .select_from(page)
            .join(
                EventRSVP,
                and_(
                    EventRSVP.event_id == page.c.id,
                    EventRSVP.organization_id == str(organization_id),
                ),
            )
            .group_by(EventRSVP.event_id)
            .subquery()
        )
        listing_query = (
            select(
                Event,
                totals.c.rsvp_count,
                totals.c.going_count,
                totals.c.waitlist_count,
                totals.c.occupied_seats,
            )
            .join(page, Event.id == page.c.id)
            .outerjoin(totals, totals.c.event_id == Event.id)
            .options(selectinload(Event.location_obj))
            .order_by(*order)
        )

        if user_id:
            caller_rsvp = aliased(EventRSVP)
            listing_query = listing_query.outerjoin(
                caller_rsvp,
                and_(
                    caller_rsvp.event_id == Event.id,
                    caller_rsvp.organization_id == str(organization_id),
                    caller_rsvp.user_id == str(user_id),
                ),
            ).add_columns(
                caller_rsvp.status.label("user_rsvp_status"),
                or_(
                    caller_rsvp.checked_in.is_(True),
                    caller_rsvp.override_check_in_at.isnot(None),
                ).label("user_attended"),
            )

        rows = (await self.db.execute(listing_query)).all()
        items: List[Dict[str, Any]] = []
        for row in rows:
            status = row.user_rsvp_status if user_id else None
            items.append(
                {
                    "event": row[0],
                    "rsvp_count": int(row.rsvp_count or 0),
                    "going_count": int(row.going_count or 0),
                    "waitlist_count": int(row.waitlist_count or 0),
                    "occupied_seats": int(row.occupied_seats or 0),
                    "user_rsvp_status": status.value if status is not None else None,
                    "user_attended": bool(user_id and row.user_attended),
                }
            )

        await self._annotate_list_items(items, organization_id, user_id)

        return items

    async def list_missed_mandatory_events(
        self,
        organization_id: UUID | str,
        user_id: UUID | str,
        since: datetime,
        until: Optional[datetime] = None,
    ) -> List[Dict[str, Any]]:
        """Recent mandatory events this member was expected at and did not attend.

        "Expected at" is the load-bearing part. A plain mandatory-and-no-check-in
        query tells a member they missed drills held before they were hired,
        drills held while they were on an approved leave, and drills that were
        never mandatory for their membership type in the first place. The events
        list puts each of these in a band headed "clears itself as you respond" —
        and none of them can be cleared by responding, because the member did
        nothing wrong. So they are excluded here rather than filtered in the UI:
        a client that forgets the filter would accuse people.
        """
        until = until or datetime.now(dt_timezone.utc)

        items = await self.list_events(
            organization_id=organization_id,
            user_id=user_id,
            start_after=since,
            end_before=until,
            mandatory_only=True,
            limit=500,
        )
        candidates = [item for item in items if not item["user_attended"]]
        candidates = await self._in_audience(candidates, user_id)
        if not candidates:
            return []

        # Org-scoped even though user_id is the caller's own id, so the rule
        # holds by inspection rather than by tracing where the id came from
        # (pitfall #14a).
        user_result = await self.db.execute(
            select(User).where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
            )
        )
        user = user_result.scalar_one_or_none()
        if user is None:
            return []

        leaves = await self._active_leave_periods(organization_id, user_id)
        tz = await resolve_scheduling_timezone(self.db, organization_id)

        expected = [
            item
            for item in candidates
            if self._was_expected_at(item["event"], user, leaves, tz)
        ]
        # An approved request to be excused from the session takes it off the
        # list for the same reason a waiver does: the member was excused.
        excused = await self._excused_event_ids(
            organization_id, user_id, [str(item["event"].id) for item in expected]
        )
        expected = [item for item in expected if str(item["event"].id) not in excused]
        waivers = await self._active_training_waivers(organization_id, user_id)
        if not expected or not waivers:
            return expected
        counts_toward = await self._event_requirement_ids(
            organization_id, [str(item["event"].id) for item in expected]
        )
        return [
            item
            for item in expected
            if not self._excused_by_training_waiver(
                local_date(item["event"].start_datetime, tz),
                counts_toward.get(str(item["event"].id), set()),
                waivers,
            )
        ]

    async def _in_audience(
        self, items: List[Dict[str, Any]], user_id: UUID | str
    ) -> List[Dict[str, Any]]:
        """The items whose event expects ``user_id``: every unrestricted one,
        and a restricted one only when they are in its audience.

        A restricted mandatory meeting counts only against its audience (owner
        decision, 2026-12-19). An events manager outside it can open it, so
        the list read for them carries it, but they were never asked to come.
        """
        restricted = [
            str(item["event"].id) for item in items if item["event"].is_restricted
        ]
        if not restricted:
            return items
        invited = set(
            (
                await self.db.execute(
                    select(Event.id)
                    .where(
                        Event.id.in_(restricted),
                        audience_clause(Event, str(user_id)),
                    )
                    .execution_options(**{INCLUDE_RESTRICTED: True})
                )
            )
            .scalars()
            .all()
        )
        return [
            item
            for item in items
            if not item["event"].is_restricted or str(item["event"].id) in invited
        ]

    async def _excused_event_ids(
        self,
        organization_id: UUID | str,
        user_id: UUID | str,
        event_ids: List[str],
    ) -> Set[str]:
        """The events among ``event_ids`` an approved waiver request excuses.

        Approved includes a denial the Chief overrode. The grading rule is the
        same: the excusal names the event (training_compliance._waiver_excuses).
        Either kind of request counts. A member excused from a mandatory
        business meeting can no more clear it by responding than one excused
        from a drill, and the request names its event whichever it is.
        """
        if not event_ids:
            return set()
        result = await self.db.execute(
            select(AttendanceWaiverRequest.event_id).where(
                AttendanceWaiverRequest.organization_id == str(organization_id),
                AttendanceWaiverRequest.user_id == str(user_id),
                AttendanceWaiverRequest.status == AttendanceWaiverStatus.APPROVED,
                AttendanceWaiverRequest.event_id.in_(event_ids),
            )
        )
        return {str(event_id) for (event_id,) in result.all()}

    async def _active_training_waivers(
        self, organization_id: UUID | str, user_id: UUID | str
    ) -> List[Tuple[date, Optional[date], Set[str]]]:
        """The member's active training waivers: start, end (None when
        permanent) and the requirement ids named (empty for a blanket one)."""
        result = await self.db.execute(
            select(
                TrainingWaiver.start_date,
                TrainingWaiver.end_date,
                TrainingWaiver.requirement_ids,
            ).where(
                TrainingWaiver.organization_id == str(organization_id),
                TrainingWaiver.user_id == str(user_id),
                TrainingWaiver.active.is_(True),
            )
        )
        return [
            (start, end, {str(r) for r in (ids or [])})
            for start, end, ids in result.all()
            if start is not None
        ]

    async def _event_requirement_ids(
        self, organization_id: UUID | str, event_ids: List[str]
    ) -> Dict[str, Set[str]]:
        """For each event, the requirements its training session counts
        toward: the session's own requirement and its attendance links."""
        sessions = (
            await self.db.execute(
                select(
                    TrainingSession.id,
                    TrainingSession.event_id,
                    TrainingSession.requirement_id,
                ).where(
                    TrainingSession.organization_id == str(organization_id),
                    TrainingSession.event_id.in_(event_ids),
                )
            )
        ).all()
        by_event: Dict[str, Set[str]] = {}
        event_of_session: Dict[str, str] = {}
        for session_id, event_id, requirement_id in sessions:
            event_of_session[str(session_id)] = str(event_id)
            linked = by_event.setdefault(str(event_id), set())
            if requirement_id:
                linked.add(str(requirement_id))
        if event_of_session:
            links = await self.db.execute(
                select(
                    TrainingSessionRequirement.session_id,
                    TrainingSessionRequirement.requirement_id,
                ).where(
                    TrainingSessionRequirement.organization_id == str(organization_id),
                    TrainingSessionRequirement.session_id.in_(list(event_of_session)),
                )
            )
            for session_id, requirement_id in links.all():
                by_event[event_of_session[str(session_id)]].add(str(requirement_id))
        return by_event

    @staticmethod
    def _excused_by_training_waiver(
        event_date: date,
        counts_toward: Set[str],
        waivers: List[Tuple[date, Optional[date], Set[str]]],
    ) -> bool:
        """Whether a training waiver excuses the member from this event.

        Workflow review W80-10 (owner decision 2026-11-08): the officer who
        excuses a member from a drill with a training waiver should not leave
        that drill under "missed", where responding cannot clear it. A waiver
        excuses the event when its dates cover the event's day and it is
        blanket, or names a requirement the event's session counts toward. A
        waiver naming other requirements does not: it excused those, not this.
        """
        for start, end, named in waivers:
            if event_date < start or (end is not None and event_date > end):
                continue
            if not named or named & counts_toward:
                return True
        return False

    async def _active_leave_periods(
        self, organization_id: UUID | str, user_id: UUID | str
    ) -> List[Tuple[date, Optional[date]]]:
        """Approved, still-active leave periods for one member.

        An open-ended leave (``end_date`` NULL) is permanent, so it is returned
        with ``None`` and treated as covering everything from its start.
        """
        result = await self.db.execute(
            select(
                MemberLeaveOfAbsence.start_date, MemberLeaveOfAbsence.end_date
            ).where(
                MemberLeaveOfAbsence.organization_id == str(organization_id),
                MemberLeaveOfAbsence.user_id == str(user_id),
                MemberLeaveOfAbsence.active.is_(True),
            )
        )
        return [(row[0], row[1]) for row in result.all() if row[0] is not None]

    @staticmethod
    def _was_expected_at(
        event: Event,
        user: User,
        leaves: List[Tuple[date, Optional[date]]],
        tz: ZoneInfo,
    ) -> bool:
        """Whether this member was actually required at this event.

        The event's day is the department's: hire dates and leave periods are
        calendar dates, and an evening drill's UTC date is already the next day.

        Not expected: an event with no start, one before the member's hire
        date, one on a day an active leave covers, and one mandatory only for
        tiers the member does not hold. Everyone else is expected. A missing
        hire date excludes nobody, and a member with no recorded membership
        status is read by ``member_holds_tier`` as a regular member, so an event
        mandatory for regular members expects them (owner decision 2026-11-01).
        """
        start = event.start_datetime
        if start is None:
            return False
        event_date = local_date(start, tz)

        # Hired after it happened — they could not have been there.
        if user.hire_date and event_date < user.hire_date:
            return False

        for leave_start, leave_end in leaves:
            if event_date >= leave_start and (
                leave_end is None or event_date <= leave_end
            ):
                return False

        # An event mandatory only for certain membership tiers is not mandatory
        # for anybody else. An empty or absent list means "everyone". The list
        # holds tier ids (the event form offers the department's ladder), and
        # the member's tier is their status: the legacy membership_type names
        # an administrative member "administrative" whatever tier they are on,
        # so an event for Life members never expected an administrative Life
        # member (owner decision 2026-11-01).
        required_types = event.mandatory_membership_types
        if isinstance(required_types, list) and required_types:
            if not member_holds_tier(user, required_types):
                return False

        return True

    async def _annotate_list_items(
        self,
        items: List[Dict[str, Any]],
        organization_id: UUID | str,
        user_id: UUID | str | None = None,
    ) -> None:
        """Attach the derived fields the member-facing list renders.

        The check-in window is computed, not stored, and the credited hours
        come from the org's event-hour mappings — both would otherwise be a
        query (or a duplicated rule) per card.
        """
        if not items:
            return

        admin_hours = AdminHoursService(self.db)
        mappings = await admin_hours.get_active_mappings_by_source(str(organization_id))
        # Per viewer: a crew's own category is credited only to its seats.
        crew_categories = await admin_hours.crew_hour_category_overrides(
            str(organization_id),
            [str(item["event"].id) for item in items],
            str(user_id) if user_id else None,
        )

        for item in items:
            event: Event = item["event"]
            check_in_opens_at, check_in_closes_at = self._get_check_in_window(event)
            item["check_in_opens_at"] = check_in_opens_at
            item["check_in_closes_at"] = check_in_closes_at

            credited_hours, hour_category_label = self._resolve_credited_hours(
                event, mappings, crew_categories.get(str(event.id))
            )
            item["credited_hours"] = credited_hours
            item["hour_category_label"] = hour_category_label

    async def resolve_credited_hours(
        self,
        event: Event,
        organization_id: UUID | str,
        user_id: UUID | str | None = None,
    ) -> Tuple[Optional[float], Optional[str]]:
        """One event's credited hours, for the detail screen.

        The list annotates many events against one load of the mappings; this
        is that same rule for a single event, so the card and the detail page
        cannot state different credits.
        """
        admin_hours = AdminHoursService(self.db)
        mappings = await admin_hours.get_active_mappings_by_source(str(organization_id))
        crew_category = (
            await admin_hours.crew_hour_category_overrides(
                str(organization_id),
                [str(event.id)],
                str(user_id) if user_id else None,
            )
        ).get(str(event.id))
        return self._resolve_credited_hours(event, mappings, crew_category)

    @staticmethod
    def _resolve_credited_hours(
        event: Event,
        mappings: Dict[Tuple[str, str], List[Tuple[int, str]]],
        crew_category: Optional[AdminHoursCategory] = None,
    ) -> Tuple[Optional[float], Optional[str]]:
        """Hours this event's scheduled duration would credit, and to what.

        Resolution order mirrors ``AdminHoursService.get_mappings_for_event``
        exactly — a mapped custom_category wins, then event_type — so the
        number on the card is the number
        ``credit_event_attendance`` will award. It is an estimate in one
        respect the card must not overstate: the real credit is the *attended*
        duration settled at check-out, not the scheduled one.
        """
        event_type = (
            event.event_type.value
            if hasattr(event.event_type, "value")
            else event.event_type
        )
        # Credited to training records, not admin hours: the card must not
        # promise a credit credit_event_attendance will not make.
        if event_type in EVENT_TYPES_WITHOUT_ADMIN_HOURS:
            return None, None
        matched: Optional[List[Tuple[int, str]]]
        if crew_category is not None:
            # An apparatus night credits its own category in place of the
            # event-type mapping — AdminHoursService.crew_hour_category_overrides.
            matched = [(100, crew_category.name)]
        else:
            matched = (
                mappings.get(("custom_category", event.custom_category))
                if event.custom_category
                else None
            ) or (mappings.get(("event_type", event_type)) if event_type else None)

        if not matched:
            return None, None
        if not event.start_datetime or not event.end_datetime:
            return None, None

        # Whole minutes straight from the seconds, as attendance measures
        # them: by way of float hours, 123 minutes came back as 122.
        duration_minutes = int(
            (event.end_datetime - event.start_datetime).total_seconds() // 60
        )
        if duration_minutes <= 0:
            return None, None

        # The figure credit_event_attendance would enter for someone there
        # start to finish: each mapping's whole minutes, shown to the quarter
        # hour like every other hours figure. Rounded to a tenth, a 52-minute
        # event promised 0.9 (printed as 1 hour) and credited 0.75.
        credited = sum_minutes_to_quarter(
            split_minutes_by_percentage(
                duration_minutes, [percentage for percentage, _ in matched]
            )
        )
        if credited <= 0:
            return None, None

        # A split (70% Training / 30% Professional Development) has no single
        # honest label, so the card shows the total without naming a category.
        label = matched[0][1] if len(matched) == 1 else None
        return credited, label

    async def update_event(
        self,
        event_id: UUID | str,
        organization_id: UUID | str,
        event_data: EventUpdate,
        updated_by: UUID | str | None = None,
        *,
        defer_commit: bool = False,
    ) -> Optional[Event]:
        """Update an event.

        ``defer_commit`` flushes instead of committing, for a caller that moves
        several events as one change (a cohort shift): a refusal partway down
        its list then rolls back the events before it too. That caller commits
        and then calls :meth:`complete_deferred_writes`.
        """
        # Before the event: settling an imported sign-up takes them this way
        # round, and changing credit here weighs those sign-ups again.
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        self.last_training_plans = []
        # The room booking lock comes before this event's row lock, on every
        # update: the overlap check below takes it whenever the event has a
        # room, and taking it there, after the event lock, would invert the
        # order other bookers use. Two edits of events in the same room would
        # then each hold an event and wait on the other (EV-26).
        await LocationService(self.db).lock_room_bookings(str(organization_id))
        result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .options(selectinload(Event.location_obj))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event: Optional[Event] = result.scalar_one_or_none()

        if not event:
            return None

        # Cannot update cancelled events
        if event.is_cancelled:
            raise ValueError("Cannot update cancelled event")

        # Update fields. training_details is not an event column: it is the
        # event's training session, applied once the event's own fields are.
        update_data = event_data.model_dump(exclude_unset=True)
        training_details = _training_details_from(update_data)

        # EV-17 / XC-1: same guard as create_event — a client-supplied
        # attachment file_path must name a file under this org's own upload
        # subtree before it is persisted. Checked against `update_data` so an
        # unset field stays untouched and an explicit `[]` still clears.
        if "attachments" in update_data:
            validate_attachments_for_org(update_data["attachments"], organization_id)

        # A closed event still accepts descriptive edits — fixing a typo in the
        # title of last month's drill is housekeeping. What it refuses is a
        # change to the clock or the check-in rules the credited durations were
        # derived from, which would leave the event disagreeing with the hours
        # already in the ledger. A change, not a mention: the edit form resends
        # every field it shows, so refusing a field for being present refused
        # every save of a finalized event, title fixes included.
        if attendance_is_finalized(event):
            changed = changed_attendance_fields(event, update_data)
            if changed:
                raise ValueError(
                    attendance_locked_error("changing " + ", ".join(sorted(changed)))
                )
            # The rest restate what is stored. Dropping them means a closed
            # event's locked columns are never written at all, not even with an
            # equal value in a different representation.
            for field in ATTENDANCE_SENSITIVE_UPDATE_FIELDS.intersection(update_data):
                del update_data[field]

        if "custom_fields" in update_data:
            update_data["custom_fields"] = self._with_own_lifecycle_markers(
                event, update_data["custom_fields"]
            )

        # Before the date arithmetic below: a null start or end would raise a
        # TypeError there, and a null title or flag an IntegrityError at flush.
        reject_null_for_required(event, update_data)
        audience = await self._settle_audience_update(
            [event], update_data, organization_id
        )

        # Validate dates if being updated
        start_dt = update_data.get("start_datetime", event.start_datetime)
        end_dt = update_data.get("end_datetime", event.end_datetime)

        if end_dt <= start_dt:
            raise ValueError("End date must be after start date")
        if "start_datetime" in update_data or "end_datetime" in update_data:
            check_event_length(start_dt, end_dt)

        if "rsvp_deadline" in update_data:
            # Only when this save moves one of the two: a deadline stored late
            # before this rule must not refuse a title fix.
            if (
                update_data["rsvp_deadline"] != event.rsvp_deadline
                or start_dt != event.start_datetime
            ):
                refuse_late_rsvp_deadline(update_data["rsvp_deadline"], start_dt)
        elif event.rsvp_deadline is not None and start_dt != event.start_datetime:
            # A caller that sends only a new start (an outreach request being
            # rescheduled, a class moved in its cohort) moves the deadline
            # with it, the way the edit form does (EV2-99).
            update_data["rsvp_deadline"] = rsvp_deadline_after_move(
                event.rsvp_deadline,
                event.start_datetime,
                start_dt,
                await resolve_scheduling_timezone(self.db, organization_id),
            )

        await self._refuse_orphaning_check_ins(event, update_data)

        # Check for location double-booking if location or times are changing
        check_location_id = update_data.get("location_id", event.location_id)
        if check_location_id:
            location_service = LocationService(self.db)
            # Validate a newly-set location belongs to the caller's org (the
            # existing location was validated at create time).
            if update_data.get(
                "location_id"
            ) and not await location_service.get_location(
                update_data["location_id"], str(organization_id)
            ):
                raise ValueError("Location not found")
            overlapping = await location_service.check_overlapping_events(
                location_id=check_location_id,
                organization_id=str(organization_id),
                start_datetime=start_dt,
                end_datetime=end_dt,
                exclude_event_id=event_id,
            )
            if overlapping:
                titles = conflict_titles(overlapping)
                raise ValueError(
                    f"Location is already booked during this time. "
                    f"Conflicting event(s): {titles}"
                )

        was_training = self.event_credits_training(event)
        old_title = event.title
        old_start = event.start_datetime
        old_end = event.end_datetime
        cap_sent = "max_attendees" in update_data
        old_cap = event.max_attendees if cap_sent else None
        guests_were_off = "allow_guests" in update_data and not event.allow_guests
        seats_before = (
            await self.seat_holders([event])
            if audience or "is_restricted" in update_data
            else None
        )
        for field, value in update_data.items():
            setattr(event, field, value)
        await rename_record_folder(
            self.db,
            str(organization_id),
            old_title,
            event.title,
            slug=f"event-{event.id}",
        )
        self._settle_meeting_link(event, update_data)
        await EventAudienceService(self.db).replace(
            [event], audience, organization_id, updated_by
        )
        self._forget_sent_reminders_if_moved(event, old_start)
        capacity_opened = (cap_sent and self._capacity_opened(old_cap, event)) or (
            guests_were_off and self._guests_allowed_again(event)
        )
        if seats_before is not None:
            freed = await self.settle_seats_after_audience_change([event], seats_before)
            capacity_opened = capacity_opened or bool(freed)

        training_follow_up = await self._follow_training_changes(
            event, was_training, old_title, organization_id
        )
        if training_details is not None:
            await self._apply_training_details(
                [event],
                training_details,
                organization_id,
                updated_by,
                previous_titles={str(event.id): old_title},
            )
        await self._follow_event_length(
            [(event, old_start, old_end)], training_details, organization_id
        )
        # After the refusals above, so a refused save writes nothing here.
        waiver_notices = await self._reconfirm_waiver_requests_if_moved(
            {str(event.id): old_start}, [event], organization_id, actor_id=updated_by
        )

        if updated_by:
            event.updated_by = str(updated_by)
        event.updated_at = datetime.now(dt_timezone.utc)
        await self._move_own_staffing(event, organization_id)

        if defer_commit:
            await self.db.flush()
            if training_follow_up:
                self._deferred_reversals.append(training_follow_up)
            self._deferred_waiver_notices.extend(waiver_notices)
            if capacity_opened:
                self._deferred_capacity_openings.append(str(event.id))
            return event

        await self.db.commit()
        await self.db.refresh(event)
        await self.db.refresh(event, ["audience_entries"])
        if training_follow_up:
            await self._reverse_pipeline_after_commit(
                [training_follow_up], organization_id
            )
        await self._send_waiver_notices(waiver_notices, organization_id)
        await self._retry_moved_sheet_waitlists()
        # After the commit: each promotion locks the event row and commits on
        # its own, as it does when a member releases a seat.
        if capacity_opened:
            await self.admit_from_waitlist(event.id, organization_id)
            # Each promotion re-reads this row with populate_existing and no
            # relationships, which unloads location_obj and the audience on
            # the object the endpoint serializes; an async session cannot
            # lazy-load them there. The editor was authorized to edit this
            # event before the save, so the re-read does not apply the
            # audience they may have just left.
            reread = await self.db.execute(
                select(Event)
                .where(Event.id == str(event_id))
                .where(Event.organization_id == str(organization_id))
                .options(
                    selectinload(Event.location_obj),
                    selectinload(Event.audience_entries),
                )
                .execution_options(populate_existing=True, **{INCLUDE_RESTRICTED: True})
            )
            event = reread.scalar_one()

        return event

    async def _settle_audience_update(
        self,
        events: Sequence[Event],
        update_data: Dict[str, Any],
        organization_id: UUID | str,
    ) -> Dict[Any, List[str]]:
        """Take the audience lists out of ``update_data``, validate them, and
        refuse the save if it would leave any of ``events`` virtual with a room.

        Each event is judged on its own room and mode: the occurrences of a
        series can have been edited one by one, so the anchor's are not theirs.
        """
        audience = pop_audience(update_data)
        if not self.may_change_audience:
            await self._refuse_audience_change(events, update_data, audience)
        await EventAudienceService(self.db).validate(audience, organization_id)
        if "attendance_mode" in update_data and update_data["attendance_mode"] is None:
            raise ValueError("attendance_mode cannot be cleared")
        if (
            "minutes_publish_target" in update_data
            and update_data["minutes_publish_target"] is None
        ):
            raise ValueError("minutes_publish_target cannot be cleared")
        restricting = (
            [
                event
                for event in events
                if update_data.get("is_restricted", event.is_restricted)
            ]
            if {"is_restricted", "staffing_roles"} & update_data.keys()
            else []
        )
        for event in restricting:
            refuse_planned_signups(
                True, update_data.get("staffing_roles", event.staffing_roles)
            )
        newly_restricted = [e for e in restricting if not e.is_restricted]
        await EventAudienceService(self.db).refuse_open_signups(newly_restricted)
        await EventAudienceService(self.db).refuse_applicant_links(newly_restricted)
        if MODE_FIELDS & update_data.keys():
            for event in events:
                settle_attendance_mode(
                    update_data.get("attendance_mode", event.attendance_mode),
                    update_data.get("location_id", event.location_id),
                    update_data.get("location", event.location),
                )
        return audience

    async def _refuse_audience_change(
        self,
        events: Sequence[Event],
        update_data: Dict[str, Any],
        audience: Dict[Any, List[str]],
    ) -> None:
        """Refuse an edit that would change any of ``events``' restriction or
        audience. A change, not a mention: the edit form resends every field,
        so a list equal to the one stored is not a change."""
        if "is_restricted" in update_data and any(
            bool(update_data["is_restricted"]) != bool(e.is_restricted) for e in events
        ):
            raise ValueError(AUDIENCE_CHANGE_REFUSAL)
        # Where the minutes publish decides who outside the audience reads
        # them, so it is the audience's to change too.
        if "minutes_publish_target" in update_data and any(
            update_data["minutes_publish_target"] != e.minutes_publish_target
            for e in events
        ):
            raise ValueError(AUDIENCE_CHANGE_REFUSAL)
        if not audience:
            return
        # A locking read, under the events' row locks: an events manager's
        # change committed since this transaction's first read is missing
        # from its snapshot, and a restatement of the old lists would pass
        # and put them back (pitfall #27).
        rows = (
            await self.db.execute(
                select(
                    EventAudienceEntry.event_id,
                    EventAudienceEntry.kind,
                    EventAudienceEntry.position_id,
                    EventAudienceEntry.user_id,
                )
                .where(EventAudienceEntry.event_id.in_([str(e.id) for e in events]))
                .with_for_update(read=True)
            )
        ).all()
        stored: Dict[Tuple[str, str], Set[str]] = {}
        for event_id, kind, position_id, user_id in rows:
            stored.setdefault((str(event_id), str(kind)), set()).add(
                str(position_id or user_id)
            )
        for event in events:
            for kind, ids in audience.items():
                key = (str(event.id), getattr(kind, "value", str(kind)))
                if set(ids) != stored.get(key, set()):
                    raise ValueError(AUDIENCE_CHANGE_REFUSAL)

    @staticmethod
    def _settle_meeting_link(event: Event, update_data: Dict[str, Any]) -> None:
        """After an edit is applied: an event left in person keeps no link."""
        if MODE_FIELDS & update_data.keys():
            event.virtual_meeting_url = link_for_mode(
                event.attendance_mode, event.virtual_meeting_url
            )

    async def _apply_training_details(
        self,
        events: List[Event],
        details: TrainingSessionDetailsUpdate,
        organization_id: UUID | str,
        updated_by: UUID | str | None,
        previous_titles: Optional[Dict[str, str]] = None,
    ) -> None:
        """Apply an edit's training details to each event's session.

        Called after the events' own fields are written (and a renamed
        event's session has followed its title), so the details are judged
        against the event the save leaves. Refuses the whole edit, before
        anything is written, when it would change a finalized event's
        session beyond its attendance links, and names how many of the
        finalized events it would change.
        """
        # Local import: training_session_service imports this module.
        from app.services.training_session_service import TrainingSessionService

        # A series edit leaves an occurrence re-typed away from Training alone.
        training_events = [e for e in events if e.event_type == EventType.TRAINING]
        if not training_events:
            raise ValueError("Training details can only be added to a Training event")
        training = TrainingSessionService(self.db)
        plans = await training.plan_session_details(
            training_events, details, organization_id, previous_titles
        )
        locked = [plan for plan in plans if plan.locked_fields]
        if locked:
            # Session column names: a fixed set, and the refusal is sent
            # without safe_error_detail's length cap (attendance_locked_error).
            locked_labels = sorted(
                {f.replace("_", " ") for plan in locked for f in plan.locked_fields}
            )
            what = "changing " + ", ".join(locked_labels)
            if len(events) > 1:
                finalized = sum(
                    1 for e in training_events if attendance_is_finalized(e)
                )
                what += (
                    f" across this series ({len(locked)} of {finalized} "
                    + (
                        "finalized occurrence"
                        if finalized == 1
                        else "finalized occurrences"
                    )
                    + " would change)"
                )
            raise ValueError(attendance_locked_error(what))
        await training.apply_session_details(plans, organization_id, updated_by)
        self.last_training_plans = plans

    async def _follow_event_length(
        self,
        moved: List[Tuple[Event, Optional[datetime], Optional[datetime]]],
        training_details: Optional[TrainingSessionDetailsUpdate],
        organization_id: UUID | str,
    ) -> None:
        """Keep credit hours that follow each moved event's length on it.

        ``moved`` pairs each event with its times before the save. A save
        whose training details set the hours has already decided them.
        """
        if (
            training_details is not None
            and "credit_hours" in training_details.model_fields_set
        ):
            return
        from app.services.training_session_service import TrainingSessionService

        training = TrainingSessionService(self.db)
        for event, old_start, old_end in moved:
            if not self.event_credits_training(event):
                continue
            await training.follow_event_length(
                event, old_start, old_end, organization_id
            )

    async def _refuse_orphaning_check_ins(
        self, event: Event, update_data: Dict[str, Any]
    ) -> None:
        """Refuse a schedule change that would strand existing check-ins.

        See :meth:`_count_stranded_check_ins` for the rule; this is its
        single-event door, and ``update_future_events`` is its series one.
        """
        stranded = await self._count_stranded_check_ins(event, update_data)
        if stranded:
            raise ValueError(_stranded_check_ins_error(stranded))

    async def _count_stranded_check_ins(
        self, event: Event, update_data: Dict[str, Any]
    ) -> int:
        """Count the check-ins a schedule change would strand.

        A check-in is a timestamp, and crediting clamps an early one forward
        to the scheduled start (``_credited_check_in_time``). Moving an event
        a week out therefore turned a tap at the original drill into a full
        session's credit for the new date, for people who may never attend
        it (workflow review, training events). A correction that still
        contains every check-in — 10 AM fixed to 10:30 — goes through; a
        move that leaves any check-in outside the new check-in window is
        refused until those check-ins are dealt with (owner decision,
        2026-11-08).

        The window is the one check-in itself enforces, with the hour of
        early grace that flexible and window events allow, so a check-in the
        event would accept is never called stranded.
        """
        window_fields = {
            "start_datetime",
            "end_datetime",
            "check_in_window_type",
            "check_in_minutes_before",
            "check_in_minutes_after",
        }
        if not window_fields.intersection(update_data):
            return 0

        def proposed(name: str) -> Any:
            return update_data.get(name, getattr(event, name, None))

        current = self._get_check_in_window(event)
        # A transient Event, never added to the session: only the window
        # arithmetic reads it.
        moved = Event(
            check_in_window_type=proposed("check_in_window_type"),
            check_in_minutes_before=proposed("check_in_minutes_before"),
            check_in_minutes_after=proposed("check_in_minutes_after"),
            start_datetime=proposed("start_datetime"),
            end_datetime=proposed("end_datetime"),
            actual_start_time=event.actual_start_time,
            actual_end_time=event.actual_end_time,
        )
        opens, closes = self._get_check_in_window(moved)
        if (opens, closes) == current:
            return 0
        window_type = moved.check_in_window_type or CheckInWindowType.FLEXIBLE
        if window_type != CheckInWindowType.STRICT:
            opens -= timedelta(hours=1)

        rows = await self.db.execute(
            select(EventRSVP.checked_in_at).where(
                EventRSVP.event_id == str(event.id),
                EventRSVP.checked_in_at.is_not(None),
            )
        )
        stranded = 0
        for (checked_in_at,) in rows.all():
            at = self._as_utc(checked_in_at)
            if at is not None and not opens <= at <= closes:
                stranded += 1
        return stranded

    async def complete_deferred_writes(self, organization_id: UUID | str) -> None:
        """Run what ``defer_commit`` writes owe once their batch has committed.

        The pipeline reversals read committed state, so they cannot run inside
        the batch; and they must run, or a training class moved or cancelled
        as part of one keeps the credit it no longer earns.
        """
        pending, self._deferred_reversals = self._deferred_reversals, []
        await self._reverse_pipeline_after_commit(pending, organization_id)
        notices, self._deferred_waiver_notices = self._deferred_waiver_notices, []
        await self._send_waiver_notices(notices, organization_id)
        sheets, self._deferred_sheet_stand_downs = self._deferred_sheet_stand_downs, []
        for sheet_id, reason in sheets:
            await self._stand_down_own_staffing(sheet_id, organization_id, reason)
        await self._retry_moved_sheet_waitlists()
        opened, self._deferred_capacity_openings = self._deferred_capacity_openings, []
        for opened_event_id in opened:
            await self.admit_from_waitlist(opened_event_id, organization_id)

    async def publish_event(
        self, event_id: UUID, organization_id: UUID | str
    ) -> Optional[Event]:
        """Publish a draft event by setting is_draft to False"""
        result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .options(selectinload(Event.location_obj))
            # Two Publish taps would otherwise both find a draft and announce
            # the event twice.
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event: Optional[Event] = result.scalar_one_or_none()

        if not event:
            return None

        if not event.is_draft:
            raise ValueError("Event is already published")
        if event.is_cancelled:
            raise ValueError("This event is cancelled, so it cannot be published")

        event.is_draft = False
        await self.db.commit()
        await self.db.refresh(event)

        return event

    async def _refuse_series_room_clashes(
        self,
        occurrences: List[Event],
        update_data: Dict[str, Any],
        organization_id: UUID | str,
        move: Optional[Tuple[timedelta, timedelta, Any]],
    ) -> None:
        """Refuse a series edit that would put an occurrence on a booked room.

        update_event checks the one event it moves; a series edit moves every
        later occurrence by the anchor's shift, or into a new room, so each is
        checked at its own new time and room. The series' own occurrences are
        excluded: they are all moving, so their stored slots are about to be
        vacated. An occurrence whose room and times are both unchanged is not
        checked, so an edit is never refused over a clash it did not create.
        *move* is ``(shift, length, tz)`` when the times change.
        """
        location_service = LocationService(self.db)
        own_ids = [str(e.id) for e in occurrences]
        clashes: Dict[str, Event] = {}
        clashing_occurrences = 0
        for occurrence in occurrences:
            room = update_data.get("location_id", occurrence.location_id)
            if not room:
                continue
            start, end = occurrence.start_datetime, occurrence.end_datetime
            if move is not None:
                shift, length, tz = move
                start_wall = _wall_time(start, tz) + shift
                start = _stored_time(start_wall, tz)
                end = _stored_time(start_wall + length, tz)
            elif str(room) == str(occurrence.location_id):
                continue
            overlapping = await location_service.check_overlapping_events(
                location_id=room,
                organization_id=str(organization_id),
                start_datetime=start,
                end_datetime=end,
                exclude_event_ids=own_ids,
            )
            if overlapping:
                clashing_occurrences += 1
                for booking in overlapping:
                    clashes.setdefault(str(booking.id), booking)
        if clashes:
            titles = conflict_titles(clashes.values())
            more = len(clashes) - 3
            raise ValueError(
                "Location is already booked during this time for "
                f"{clashing_occurrences} of {len(occurrences)} occurrences in "
                f"this series. Conflicting event(s): {titles}"
                + (f" and {more} more" if more > 0 else "")
            )

    async def update_future_events(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        event_data: EventUpdate,
        updated_by: UUID | str | None = None,
        only_event_type: Optional[EventType] = None,
    ) -> int:
        """Update this event and all future events in the same recurring series.

        Raises ``EventNotFoundError`` when *event_id* names no event in the
        org.

        With *only_event_type*, refuse (``PermissionError``) when any occurrence
        the update would reach is of another type. A training manager may edit
        a Training series, and an occurrence an events manager re-typed is no
        longer theirs to change. Checked here, on the rows this method locks,
        so the check and the write select the same occurrences.

        Returns the count of updated events.
        """
        # Before the event: settling an imported sign-up takes them this way
        # round, and changing credit here weighs those sign-ups again.
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        self.last_training_plans = []
        # Fetch the anchor event
        result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
        )
        anchor = result.scalar_one_or_none()

        if not anchor:
            # Not a ValueError: the route answers 404, as update_event's
            # does, rather than a 400 for a refused change.
            raise EventNotFoundError("Event not found")

        if anchor.is_cancelled:
            raise ValueError("Cannot update cancelled event")

        # Determine the series parent id
        parent_id = anchor.recurrence_parent_id or anchor.id

        # An edit that can move occurrences checks each one's room below.
        # Room bookings are locked before the occurrence rows, the order
        # update_event uses (EV-26), so this edit and a single edit of an
        # event in the same room cannot each hold a lock the other waits on.
        update_data = event_data.model_dump(exclude_unset=True)
        may_book_room = bool(
            {"start_datetime", "end_datetime", "location_id"} & update_data.keys()
        )
        if may_book_room:
            await LocationService(self.db).lock_room_bookings(str(organization_id))

        # Query all events in the series with start_datetime >= anchor's start
        result = await self.db.execute(
            select(Event)
            .where(
                Event.organization_id == str(organization_id),
                Event.is_cancelled.is_(False),
                or_(
                    Event.id == str(parent_id),
                    Event.recurrence_parent_id == str(parent_id),
                ),
                Event.start_datetime >= anchor.start_datetime,
            )
            .with_for_update()
            # Every date the edit reaches, private ones included: the audience
            # rule would drop a date the editor cannot see, and the rest of the
            # series would move without it.
            .execution_options(populate_existing=True, **{INCLUDE_RESTRICTED: True})
        )
        future_events = result.scalars().all()
        viewer_id = limited_viewer_id()
        if viewer_id is not None:
            audience_service = EventAudienceService(self.db)
            for occurrence in future_events:
                # Decided on the dates as they stand under the lock: a date
                # made private since this transaction's first read is still
                # public in its snapshot, and a plain read would let the edit
                # reach it.
                members = await audience_service.member_ids(occurrence, locking=True)
                if members is not None and viewer_id not in members:
                    raise PermissionError(
                        "This series includes dates you cannot see, so it can "
                        "only be edited by an event manager."
                    )
        if only_event_type is not None and any(
            e.event_type != only_event_type for e in future_events
        ):
            raise PermissionError(
                "This series includes events that are not training events, "
                "so it can only be edited by an event manager."
            )

        training_details = _training_details_from(update_data)

        # The times are the anchor's, not the series'. Written verbatim, as the
        # other fields are, they stamped the anchor's date onto every later
        # occurrence: changing a description from the edit form, which always
        # sends the times, moved a weekly series onto one day (workflow
        # review W18-2). Each occurrence instead moves by the anchor's own
        # shift in the department's wall-clock time, takes its new length, and
        # keeps an RSVP deadline the same lead ahead of its own start.
        timing = {
            key: update_data.pop(key)
            for key in ("start_datetime", "end_datetime", "rsvp_deadline")
            if key in update_data
        }
        if ("start_datetime" in timing and timing["start_datetime"] is None) or (
            "end_datetime" in timing and timing["end_datetime"] is None
        ):
            raise ValueError("An event's start and end cannot be cleared")
        if future_events:
            reject_null_for_required(future_events[0], update_data)
        # A series edit names the audience of every date it reaches: positions,
        # and members added to or removed from the series from here on.
        audience = await self._settle_audience_update(
            future_events, update_data, organization_id
        )
        times_change = False
        shift = length = timedelta(0)
        deadline_lead: Optional[timedelta] = None
        if timing:
            # Resolved only when times were sent: a series edit that changes
            # no time needs no timezone and touches no occurrence's times.
            tz = await resolve_scheduling_timezone(self.db, organization_id)
            new_start = _wall_time(
                timing.get("start_datetime") or anchor.start_datetime, tz
            )
            new_end = _wall_time(timing.get("end_datetime") or anchor.end_datetime, tz)
            # Only a sent time is checked. Wall time drops the fold, so a stored
            # pair spanning the hour the clocks fall back reads as zero length,
            # and a finalized event's edit page sends no times at all — checking
            # the stored pair refused its title fix whenever an RSVP deadline,
            # the one timing field it does send, came along.
            if ("start_datetime" in timing or "end_datetime" in timing) and (
                new_end <= new_start
            ):
                raise ValueError("End date/time must be after start date/time")
            if "start_datetime" in timing or "end_datetime" in timing:
                check_event_length(new_start, new_end)
            shift = new_start - _wall_time(anchor.start_datetime, tz)
            length = new_end - new_start
            times_change = shift != timedelta(0) or length != (
                _wall_time(anchor.end_datetime, tz)
                - _wall_time(anchor.start_datetime, tz)
            )
            sent_deadline = timing.get("rsvp_deadline")
            if sent_deadline is not None and (
                shift != timedelta(0) or sent_deadline != anchor.rsvp_deadline
            ):
                refuse_late_rsvp_deadline(
                    sent_deadline, timing.get("start_datetime") or anchor.start_datetime
                )
            if timing.get("rsvp_deadline") is not None:
                deadline_lead = rsvp_deadline_lead(
                    timing["rsvp_deadline"], new_start, tz
                )

        # EV-17 / XC-1: this path writes the same client-supplied attachment
        # dictionaries as update_event, across every future occurrence.
        if "attachments" in update_data:
            validate_attachments_for_org(update_data["attachments"], organization_id)

        # A series-wide edit reaches finalized occurrences too. Descriptive
        # fields stay allowed here exactly as they do on the single-event path;
        # only the ones the credited durations were derived from are refused.
        # Each finalized occurrence is compared against its own values, so the
        # form's re-sent check-in settings do not refuse a description edit.
        # The times are already a computed change (times_change), since each
        # occurrence moves by the anchor's shift rather than taking its value.
        # The count is of finalized occurrences the save would change, out of
        # the finalized ones: an unchanged finalized occurrence is not refused,
        # so counting it among "have finalized attendance" misstated the batch.
        sensitive: Set[str] = set()
        locked = []
        finalized = 0
        for occurrence in future_events:
            if not attendance_is_finalized(occurrence):
                continue
            finalized += 1
            changes = changed_attendance_fields(occurrence, update_data)
            if times_change:
                changes |= {"start_datetime", "end_datetime"}
            if changes:
                sensitive |= changes
                locked.append(occurrence)
        if locked:
            raise ValueError(
                attendance_locked_error(
                    "changing "
                    + ", ".join(sorted(sensitive))
                    + f" across this series ({len(locked)} of {finalized} "
                    + (
                        "finalized occurrence"
                        if finalized == 1
                        else "finalized occurrences"
                    )
                    + " would change)"
                )
            )

        # The 2026-11-08 rule against stranding check-ins holds on this door
        # too: each open occurrence is checked against its own new times (it
        # moves by the anchor's shift) and any check-in settings sent, and the
        # whole save is refused before anything is written. A finalized
        # occurrence was refused above if its times change.
        stranded = 0
        stranded_occurrences = 0
        for occurrence in future_events:
            if attendance_is_finalized(occurrence):
                continue
            # Only settings that differ: the edit form re-sends them all.
            proposed = {
                key: value
                for key, value in update_data.items()
                if key.startswith("check_in_")
                and value != getattr(occurrence, key, None)
            }
            if times_change:
                start_wall = _wall_time(occurrence.start_datetime, tz) + shift
                proposed["start_datetime"] = _stored_time(start_wall, tz)
                proposed["end_datetime"] = _stored_time(start_wall + length, tz)
            if not proposed:
                continue
            count = await self._count_stranded_check_ins(occurrence, proposed)
            if count:
                stranded += count
                stranded_occurrences += 1
        if stranded:
            raise ValueError(
                _stranded_check_ins_error(stranded, occurrences=stranded_occurrences)
            )

        # XC-1 (BXC-1): update_event and create_event validate a newly-set
        # location_id in-org, but this series-wide bulk update did not — and the
        # location is eager-loaded and name-projected as location_name in the
        # response, so a foreign location_id would leak another org's location
        # name on every future event in the series. Validate once before the loop.
        if update_data.get("location_id") and not await LocationService(
            self.db
        ).get_location(update_data["location_id"], str(organization_id)):
            raise ValueError("Location not found")

        if may_book_room:
            await self._refuse_series_room_clashes(
                list(future_events),
                update_data,
                organization_id,
                (shift, length, tz) if times_change else None,
            )

        now = datetime.now(dt_timezone.utc)
        updated_count = 0

        seats_before = (
            await self.seat_holders(list(future_events))
            if audience or "is_restricted" in update_data
            else None
        )
        training_follow_ups = []
        capacity_opened: List[str] = []
        previous_titles: Dict[str, str] = {}
        previous_starts: Dict[str, Optional[datetime]] = {}
        previous_times: List[Tuple[Event, Optional[datetime], Optional[datetime]]] = []
        self.series_before = {
            str(event.id): {
                field: getattr(event, field, None)
                for field in CHANGES_MEMBERS_ARE_TOLD_OF
            }
            for event in future_events
        }
        for event in future_events:
            was_training = self.event_credits_training(event)
            old_title = event.title
            previous_titles[str(event.id)] = old_title
            old_start = event.start_datetime
            previous_starts[str(event.id)] = old_start
            previous_times.append((event, old_start, event.end_datetime))
            cap_sent = "max_attendees" in update_data
            old_cap = event.max_attendees if cap_sent else None
            guests_were_off = "allow_guests" in update_data and not event.allow_guests
            for field, value in update_data.items():
                if field == "custom_fields":
                    value = self._with_own_lifecycle_markers(event, value)
                setattr(event, field, value)
            await rename_record_folder(
                self.db,
                str(organization_id),
                old_title,
                event.title,
                slug=f"event-{event.id}",
            )
            self._settle_meeting_link(event, update_data)
            follow_up = await self._follow_training_changes(
                event, was_training, old_title, organization_id
            )
            if follow_up:
                training_follow_ups.append(follow_up)
            if times_change:
                start_wall = _wall_time(event.start_datetime, tz) + shift
                event.start_datetime = _stored_time(start_wall, tz)
                event.end_datetime = _stored_time(start_wall + length, tz)
            # Each occurrence's own signup sheet moves with it, as it does
            # when one event is edited; left behind, its volunteers stayed
            # booked for the old time. A new volunteer setup time moves the
            # sheet too, with the public start and end where they were.
            if times_change or "volunteer_setup_minutes" in update_data:
                await self._move_own_staffing(event, organization_id)
            # After the move: whether an occurrence has ended is judged at
            # the times this save leaves it with, not the ones it had.
            if (cap_sent and self._capacity_opened(old_cap, event)) or (
                guests_were_off and self._guests_allowed_again(event)
            ):
                capacity_opened.append(str(event.id))
            self._forget_sent_reminders_if_moved(event, old_start)
            if "rsvp_deadline" in timing:
                event.rsvp_deadline = (
                    None
                    if deadline_lead is None
                    else rsvp_deadline_at(event.start_datetime, deadline_lead, tz)
                )
            elif times_change and old_start is not None:
                event.rsvp_deadline = rsvp_deadline_after_move(
                    event.rsvp_deadline, old_start, event.start_datetime, tz
                )
            if updated_by:
                event.updated_by = str(updated_by)
            event.updated_at = now
            updated_count += 1

        # The training details reach every Training occurrence the event
        # fields did, judged after them so a renamed series is compared under
        # its new title. A finalized occurrence takes only attendance links;
        # any other change to one refuses the whole save, before the commit.
        if training_details is not None and future_events:
            await self._apply_training_details(
                list(future_events),
                training_details,
                organization_id,
                updated_by,
                previous_titles=previous_titles,
            )
        if times_change:
            await self._follow_event_length(
                previous_times, training_details, organization_id
            )
        await EventAudienceService(self.db).replace(
            list(future_events), audience, organization_id, updated_by
        )
        if seats_before is not None:
            for freed_id in await self.settle_seats_after_audience_change(
                list(future_events), seats_before
            ):
                if freed_id not in capacity_opened:
                    capacity_opened.append(freed_id)

        waiver_notices = await self._reconfirm_waiver_requests_if_moved(
            previous_starts, list(future_events), organization_id, actor_id=updated_by
        )

        if updated_count > 0:
            await self.db.commit()
            await self._reverse_pipeline_after_commit(
                training_follow_ups, organization_id
            )
            await self._send_waiver_notices(waiver_notices, organization_id)
            await self._retry_moved_sheet_waitlists()
            for opened_event_id in capacity_opened:
                await self.admit_from_waitlist(opened_event_id, organization_id)

        return updated_count

    async def cancel_event(
        self,
        event_id: UUID | str,
        organization_id: UUID | str,
        reason: str,
        send_notifications: bool = False,
        *,
        defer_commit: bool = False,
        actor_id: UUID | str | None = None,
    ) -> Optional[Event]:
        """Cancel an event and optionally notify RSVPs.

        ``defer_commit`` works as on :meth:`update_event`. It does not combine
        with ``send_notifications``: the notices describe a cancellation that
        has happened, which a deferred one has not yet.

        ``actor_id`` is the officer acting, named on the waiver requests the
        change closes (``_void_waiver_requests``); omitted on automated paths.
        """
        # Before the event: settling an imported sign-up takes them this way
        # round, and changing credit here weighs those sign-ups again.
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        if defer_commit and send_notifications:
            raise ValueError("A deferred cancellation cannot send notifications")
        self.cancellation_told = []
        result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .options(selectinload(Event.location_obj), selectinload(Event.rsvps))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event: Optional[Event] = result.scalar_one_or_none()

        if not event:
            return None

        if event.is_cancelled:
            raise ValueError("Event is already cancelled")

        # An event whose attendance is closed already happened and already
        # credited hours; marking it cancelled would contradict its own record.
        if attendance_is_finalized(event):
            raise ValueError(attendance_locked_error("cancelling the event"))

        # Same reasoning as delete_event: a reopened event that is cancelled
        # rather than re-finalized would leave its credited hours standing.
        pending_reversals = await self._revoke_event_attendance_credit(
            event_id, organization_id, event=event
        )
        waiver_notices = await self._void_waiver_requests(
            [event], organization_id, "cancelled", actor_id=actor_id
        )

        event.is_cancelled = True
        event.cancellation_reason = reason
        event.cancelled_at = datetime.now(dt_timezone.utc)
        event.updated_at = datetime.now(dt_timezone.utc)

        # Capture rsvps before commit expires the relationship
        rsvps_to_notify = list(event.rsvps)

        if defer_commit:
            await self.db.flush()
            self._deferred_reversals.extend(pending_reversals)
            self._deferred_waiver_notices.extend(waiver_notices)
            sheet_id = getattr(event, "staffing_shift_id", None)
            if sheet_id:
                self._deferred_sheet_stand_downs.append(
                    (sheet_id, CANCELLED_SHEET_REASON)
                )
            return event

        await self.db.commit()
        await self.db.refresh(event)
        await self._reverse_pipeline_after_commit(pending_reversals, organization_id)
        await self._send_waiver_notices(waiver_notices, organization_id)
        # Who the notices below tell. Worked out before the sheet is stood
        # down, so the sheet's own notice can leave exactly these members out
        # and tell the rest: with notices off, that is everyone on it.
        notify_ids = (
            members_to_tell_of_a_change(rsvps_to_notify) if send_notifications else []
        )
        self.cancellation_told = list(notify_ids)
        await self._stand_down_own_staffing(
            getattr(event, "staffing_shift_id", None),
            organization_id,
            CANCELLED_SHEET_REASON,
            told_by_event=notify_ids,
        )

        # Send cancellation notifications if requested
        if send_notifications and rsvps_to_notify:
            # Bell first, then email, each non-fatal: the event is already
            # cancelled and committed, and a failed notice must not turn that
            # into an error response.
            try:
                # Inside the guard: the lookup runs after the commit, and a
                # failure here must not report an error for a cancelled event.
                # The email below filters to current members on its own.
                bell_ids = await self.current_member_ids(
                    notify_ids, organization_id, event=event
                )
                notifications_service = NotificationsService(self.db)
                for uid in bell_ids:
                    await notifications_service.log_notification(
                        organization_id=organization_id,
                        log_data={
                            "channel": NotificationChannel.IN_APP,
                            "category": "event_cancellation",
                            "recipient_id": uid,
                            "subject": f"Event Cancelled: {event.title}",
                            "message": f'The event "{event.title}" has been cancelled. Reason: {reason}',
                            "action_url": f"/events/{event.id}",
                        },
                    )
            except Exception as e:
                logger.error(
                    "Failed to notify cancellation of event {}: {}", event.id, e
                )
            # Email is the channel of record (CLAUDE.md pitfall 18); the
            # member's "Event changes and cancellations" switch is its reader.
            try:
                await self._email_event_cancellation(
                    event, notify_ids, organization_id, reason
                )
            except Exception as e:
                logger.error(
                    "Failed to email cancellation of event {}: {}", event.id, e
                )

        return event

    async def postpone_event(
        self,
        event_id: UUID | str,
        organization_id: UUID | str,
        new_start: datetime,
        new_end: datetime,
        reason: str,
        send_notifications: bool = True,
        postponed_by: UUID | str | None = None,
    ) -> Optional[Event]:
        """Move an event to a new time and start its attendance afresh.

        The difference from an edit of the schedule (workflow review W80-11):
        an edit keeps the event's attendance, and is refused when that would
        leave check-ins outside the new times (``_refuse_orphaning_check_ins``).
        A postponement says the event did not happen at its old time, so it
        clears every check-in and correction — member and guest — removes the
        admin hours and training credit they produced, and resets the reminder
        markers so reminders go out again for the new time. RSVPs are kept:
        who meant to come is still the best guess at who will.

        ``postponed_from_start`` is written once, at the first postponement,
        so a drill moved twice still says where it was originally scheduled.

        Safe to run twice: a request naming the times the event already has,
        on an event already postponed, is the same postponement delivered again
        (a double tap, a retried request) and returns the event unchanged
        without a second round of notices (CLAUDE.md pitfall #36).
        """
        # Before the event: settling an imported sign-up takes them this way
        # round, and changing credit here weighs those sign-ups again.
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        now = datetime.now(dt_timezone.utc)
        new_start = self._as_utc(new_start) or new_start
        new_end = self._as_utc(new_end) or new_end
        if new_end <= new_start:
            raise ValueError("The new end must be after the new start")
        check_event_length(new_start, new_end)

        # Room bookings before the event row, the order update_event uses
        # (EV-26), so a postponement and an edit of an event in the same room
        # cannot each hold a lock the other waits on.
        await LocationService(self.db).lock_room_bookings(str(organization_id))
        result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .options(selectinload(Event.location_obj), selectinload(Event.rsvps))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event: Optional[Event] = result.scalar_one_or_none()
        if not event:
            return None

        if (
            event.postponed_at is not None
            and self._as_utc(event.start_datetime) == new_start
            and self._as_utc(event.end_datetime) == new_end
        ):
            return event

        if event.is_cancelled:
            raise ValueError("A cancelled event cannot be postponed")
        if attendance_is_finalized(event):
            raise ValueError(attendance_locked_error("postponing the event"))
        if new_start <= now:
            raise ValueError("A postponed event must start in the future")
        if (
            self._as_utc(event.start_datetime) == new_start
            and self._as_utc(event.end_datetime) == new_end
        ):
            raise ValueError("Choose a new time to postpone the event to")

        # A pending "I was there" request is about the old time; deciding it
        # after the move would credit attendance at a time the event no
        # longer has. The officer settles them first.
        pending = (
            await self.db.execute(
                select(func.count())
                .select_from(EventAttendancePetition)
                .where(
                    EventAttendancePetition.event_id == str(event.id),
                    EventAttendancePetition.status == AttendancePetitionStatus.PENDING,
                )
            )
        ).scalar_one()
        if pending:
            requests = "request is" if pending == 1 else "requests are"
            raise ValueError(
                f"{pending} attendance {requests} waiting on this event. "
                "Approve or decline them before postponing it."
            )

        if event.location_id:
            overlapping = await LocationService(self.db).check_overlapping_events(
                location_id=event.location_id,
                organization_id=str(organization_id),
                start_datetime=new_start,
                end_datetime=new_end,
                exclude_event_id=str(event.id),
            )
            if overlapping:
                titles = conflict_titles(overlapping)
                raise ValueError(
                    f"Location is already booked during the new time. "
                    f"Conflicting event(s): {titles}"
                )

        old_start = event.start_datetime
        pending_reversals = await self._revoke_event_attendance_credit(
            event.id, organization_id, event=event
        )

        for rsvp in event.rsvps:
            rsvp.checked_in = False
            rsvp.checked_in_at = None
            rsvp.checked_out_at = None
            rsvp.attendance_duration_minutes = None
            rsvp.early_check_in_minutes = None
            rsvp.override_check_in_at = None
            rsvp.override_check_out_at = None
            rsvp.override_duration_minutes = None
            rsvp.overridden_by = None
            rsvp.overridden_at = None
        # Told below whatever they go back to: they came on the first date.
        notify_ids = members_to_tell_of_a_change(event.rsvps)
        # A member the check-in made Going goes back to what they had said.
        restored = [restore_earlier_answer(rsvp) for rsvp in event.rsvps]
        guests = (
            (
                await self.db.execute(
                    select(EventExternalAttendee).where(
                        EventExternalAttendee.event_id == str(event.id),
                        EventExternalAttendee.organization_id == str(organization_id),
                    )
                )
            )
            .scalars()
            .all()
        )
        for guest in guests:
            guest.checked_in = False
            guest.checked_in_at = None

        old_end = event.end_datetime
        if event.rsvp_deadline is not None:
            tz = await resolve_scheduling_timezone(self.db, organization_id)
            event.rsvp_deadline = rsvp_deadline_after_move(
                event.rsvp_deadline, old_start, new_start, tz
            )
        event.start_datetime = new_start
        event.end_datetime = new_end
        event.actual_start_time = None
        event.actual_end_time = None
        await self._follow_event_length(
            [(event, old_start, old_end)], None, organization_id
        )
        if event.postponed_from_start is None:
            event.postponed_from_start = old_start
        event.postponed_at = now
        event.postponement_reason = reason
        # Deep copy before reassigning (CLAUDE.md pitfall #12). Only the
        # markers that describe the old time go: series_end_reminder_sent is
        # about the series, and attendance_finalized cannot be set here. A
        # headcount reminder was about the run that did not happen, and a
        # roles-still-open reminder counted down to the old date.
        custom = copy.deepcopy(event.custom_fields or {})
        for marker in (
            "reminders_sent",
            "validation_notification_sent",
            "guest_headcount_reminder_sent",
            "outreach_unfilled_roles_reminder_sent",
        ):
            custom.pop(marker, None)
        event.custom_fields = custom
        if postponed_by:
            event.updated_by = str(postponed_by)
        event.updated_at = now

        # A postponement is never a correction of a held session: it did not
        # happen, so its waiver approvals always reopen (owner decision
        # 2026-11-30).
        waiver_notices = await self._reconfirm_waiver_requests_if_moved(
            {str(event.id): old_start},
            [event],
            organization_id,
            postponed=True,
            actor_id=postponed_by,
        )

        await self._move_own_staffing(event, organization_id)

        await self.db.commit()
        await self.db.refresh(event)
        await self._reverse_pipeline_after_commit(pending_reversals, organization_id)
        await self._send_waiver_notices(waiver_notices, organization_id)
        await self._retry_moved_sheet_waitlists()
        if any(restored) and event.max_attendees:
            # Seats taken at the door are free again for the new date.
            await self.admit_from_waitlist(event.id, organization_id)
            await self.db.refresh(event)

        if send_notifications and notify_ids:
            await self._notify_postponement(
                event, notify_ids, organization_id, old_start, reason
            )
        return event

    async def _notify_postponement(
        self,
        event: Event,
        user_ids: List[str],
        organization_id: UUID | str,
        old_start: datetime,
        reason: str,
    ) -> None:
        """Bell, then email, each non-fatal: the postponement is committed,
        and a failed notice must not turn it into an error response."""
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        was = format_in_org_timezone(old_start, org)
        now_at = format_in_org_timezone(event.start_datetime, org)
        try:
            # Current members only; the email filters on its own.
            bell_ids = await self.current_member_ids(
                user_ids, organization_id, event=event
            )
            notifications_service = NotificationsService(self.db)
            for uid in bell_ids:
                await notifications_service.log_notification(
                    organization_id=organization_id,
                    log_data={
                        "channel": NotificationChannel.IN_APP,
                        "category": "event_update",
                        "recipient_id": uid,
                        "subject": f"Event Postponed: {event.title}",
                        "message": (
                            f'"{event.title}" has been postponed from {was} '
                            f"to {now_at}. Reason: {reason}"
                        ),
                        "action_url": f"/events/{event.id}",
                    },
                )
        except Exception as e:
            logger.error("Failed to notify postponement of event {}: {}", event.id, e)
        # Email is the channel of record (CLAUDE.md pitfall 18), gated by the
        # member's "Event changes and cancellations" switch like any change.
        try:
            await self.email_event_change(
                event,
                user_ids,
                organization_id,
                "postponed",
                postponed_from=old_start,
                postponement_reason=reason,
            )
        except Exception as e:
            logger.error("Failed to email postponement of event {}: {}", event.id, e)

    async def current_member_ids(
        self,
        user_ids: List[str],
        organization_id: UUID | str,
        *,
        event: Optional[Event] = None,
    ) -> List[str]:
        """The ids among *user_ids* that are current members of the department,
        in their original order and once each.

        An event's notice list is built from its RSVPs, and leaving never
        removes an RSVP, so a cancellation, postponement or change notice
        would otherwise ring the bell of a member who has left (pitfall #32).
        """
        ordered = list(dict.fromkeys(str(uid) for uid in user_ids))
        if not ordered:
            return []
        current = set(
            (
                await self.db.execute(
                    select(User.id)
                    .where(User.organization_id == str(organization_id))
                    .where(User.id.in_(ordered))
                    .where(User.deleted_at.is_(None))
                    .where(
                        User.status.in_(
                            (
                                await load_suspension_policy(self.db, organization_id)
                            ).event_statuses()
                        )
                    )
                )
            )
            .scalars()
            .all()
        )
        kept = [uid for uid in ordered if uid in current]
        if event is None:
            return kept
        # A member who answered and has since left the audience is not told.
        return await EventAudienceService(self.db).keep_audience(event, kept)

    async def _event_email_recipients(
        self,
        user_ids: List[str],
        organization_id: UUID | str,
        kind: EmailKind,
        *,
        event: Optional[Event] = None,
    ) -> Tuple[Optional[Organization], List[User]]:
        """The members among *user_ids* who are emailed a notice of *kind*.

        One query for the organization and one for the users however many
        ids there are, so a notice to every member costs the same two round
        trips as a notice to one. Users are loaded inside *organization_id*
        only; a member without an address is dropped.
        """
        ids = {str(uid) for uid in user_ids}
        if event is not None:
            # A restricted event's notice reaches its audience alone.
            ids = set(await EventAudienceService(self.db).keep_audience(event, ids))
        if not ids:
            return None, []
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        users = (
            (
                await self.db.execute(
                    select(User)
                    .where(User.organization_id == str(organization_id))
                    .where(User.id.in_(ids))
                    # Current members only (pitfall #32): leaving never removes
                    # an RSVP, so a retired member's id still arrives here.
                    .where(User.deleted_at.is_(None))
                    .where(
                        User.status.in_(
                            (
                                await load_suspension_policy(self.db, organization_id)
                            ).event_statuses()
                        )
                    )
                )
            )
            .scalars()
            .all()
        )
        with_address = [user for user in users if user.email]
        return org, recipients_for(with_address, kind, department_required_kinds(org))

    async def event_location_name(
        self, event: Event, organization_id: UUID | str
    ) -> Optional[str]:
        """The named room when the event has one, else its free-text location."""
        from app.models.location import Location

        location_name = event.location
        if event.location_id:
            location_name = (
                await self.db.execute(
                    select(Location.name)
                    .where(Location.id == str(event.location_id))
                    .where(Location.organization_id == str(organization_id))
                )
            ).scalar_one_or_none() or location_name
        return location_name

    async def _email_event_cancellation(
        self,
        event: Event,
        user_ids: List[str],
        organization_id: UUID | str,
        reason: str,
    ) -> int:
        """Email the members in *user_ids* that *event* is cancelled, through
        the Event Cancelled template. Returns how many emails were handed to
        the mailer. One member's failed send does not stop the rest."""
        from app.services.email_service import EmailService

        org, recipients = await self._event_email_recipients(
            user_ids, organization_id, EmailKind.EVENT_CHANGES, event=event
        )
        if not recipients:
            return 0
        mailer = EmailService(organization=org)
        sent = 0
        for user in recipients:
            try:
                if await mailer.send_event_cancellation_email(
                    to_email=user.email,
                    recipient_name=user.display_name or user.email,
                    event_title=event.title,
                    event_start=event.start_datetime,
                    reason=reason,
                    db=self.db,
                    organization_id=str(organization_id),
                ):
                    sent += 1
            except Exception as e:
                logger.error(
                    "Failed to email cancellation of event {} to user {}: {}",
                    event.id,
                    user.id,
                    e,
                )
        return sent

    async def tell_of_series_change(self, organization_id: UUID | str) -> int:
        """Tell members of the last series edit, once each (owner decision
        2026-12-16, EV2-94).

        A series edit moves every later date, so a notice per date would send
        one member a dozen. Each member who has not declined gets one bell and
        one email naming the dates they answered for. Drafts are left out, as
        a single edit leaves them out, and so are dates already over. Returns
        how many members were told.
        """
        before, self.series_before = self.series_before, {}
        if not before:
            return 0
        # Read again rather than carried over: the save's follow-up work may
        # have rolled back and expired the rows it held.
        events = [
            event
            for event in (
                await self.db.execute(
                    select(Event)
                    .where(Event.id.in_(before))
                    .where(Event.organization_id == str(organization_id))
                    .order_by(Event.start_datetime, Event.id)
                    .execution_options(
                        populate_existing=True, **{INCLUDE_RESTRICTED: True}
                    )
                )
            )
            .scalars()
            .all()
            if not event.is_draft
            and not event.is_cancelled
            and self._attendance_open(event)
        ]
        changed = {
            str(event.id): description
            for event in events
            if (description := describe_changes(before[str(event.id)], event))
        }
        if not changed:
            return 0

        answers: Dict[str, List[EventRSVP]] = {}
        for rsvp in (
            await self.db.execute(
                select(EventRSVP)
                .where(EventRSVP.event_id.in_(changed))
                .where(EventRSVP.organization_id == str(organization_id))
            )
        ).scalars():
            answers.setdefault(str(rsvp.event_id), []).append(rsvp)

        dates_of: Dict[str, List[Event]] = {}
        for event in events:
            told = members_to_tell_of_a_change(answers.get(str(event.id), []))
            # Per date: a private date tells only the members in its audience.
            for user_id in await self.current_member_ids(
                told, organization_id, event=event
            ):
                dates_of.setdefault(user_id, []).append(event)

        # Members with the same dates get the same words, in one send.
        groups: Dict[Tuple[str, ...], List[str]] = {}
        for user_id, dates in dates_of.items():
            groups.setdefault(tuple(str(e.id) for e in dates), []).append(user_id)
        by_id = {str(event.id): event for event in events}

        for event_ids, user_ids in groups.items():
            dates = [by_id[event_id] for event_id in event_ids]
            words = list(
                dict.fromkeys(
                    word
                    for event_id in event_ids
                    for word in changed[event_id].split(", ")
                )
            )
            await self._tell_group_of_series_change(
                dates, user_ids, organization_id, ", ".join(words)
            )
        return len(dates_of)

    async def _tell_group_of_series_change(
        self,
        dates: List[Event],
        user_ids: List[str],
        organization_id: UUID | str,
        changes_desc: str,
    ) -> None:
        """Send one group its bell and email. Neither failure stops the other,
        or the next group: the edit is already saved."""
        first = dates[0]
        if len(dates) == 1:
            covers = f'The event "{first.title}" has been updated ({changes_desc}).'
        else:
            covers = (
                f'The recurring event "{first.title}" has been updated '
                f"({changes_desc}) on {len(dates)} dates you answered for."
            )
        try:
            notifications = NotificationsService(self.db)
            for user_id in user_ids:
                await notifications.log_notification(
                    organization_id=organization_id,
                    log_data={
                        "channel": NotificationChannel.IN_APP,
                        "recipient_id": user_id,
                        "category": "event_update",
                        "subject": f"Event Updated: {first.title}",
                        "message": f"{covers} Please review the latest details.",
                        "action_url": f"/events/{first.id}",
                    },
                )
        except Exception as exc:
            logger.error("Failed to send series update notifications: {}", exc)
        try:
            await self.email_event_change(
                first,
                user_ids,
                organization_id,
                changes_desc,
                series_dates=dates if len(dates) > 1 else None,
            )
        except Exception as exc:
            logger.error("Failed to email series update notifications: {}", exc)

    @staticmethod
    def _event_when(event: Event, org: Any) -> str:
        """An event's start and end as a notice reads them."""
        when = format_in_org_timezone(event.start_datetime, org)
        if not event.end_datetime:
            return when
        day = "%Y-%m-%d"
        same_day = format_in_org_timezone(
            event.start_datetime, org, day
        ) == format_in_org_timezone(event.end_datetime, org, day)
        if same_day:
            return f"{when} to " + format_in_org_timezone(
                event.end_datetime, org, "%I:%M %p"
            )
        return f"{when} to " + format_in_org_timezone(event.end_datetime, org)

    async def email_event_change(
        self,
        event: Event,
        user_ids: List[str],
        organization_id: UUID | str,
        changes_desc: str,
        *,
        postponed_from: Optional[datetime] = None,
        postponement_reason: Optional[str] = None,
        series_dates: Optional[List[Event]] = None,
    ) -> int:
        """Email the members in *user_ids* that *event*'s title, time or
        location changed, showing the details as they now stand.

        With *postponed_from*, the notice says the event was postponed, from
        when and why, rather than asking the member to spot what changed.
        With *series_dates*, it covers those dates of a recurring event, and
        *event* is the first of them.

        There is no template for this notice: it is built inline through
        ``wrap_email_body``. Gated by the member's "Event changes and
        cancellations" email switch. Returns how many emails were accepted.
        """
        from app.services.email_service import EmailService, wrap_email_body

        org, recipients = await self._event_email_recipients(
            user_ids, organization_id, EmailKind.EVENT_CHANGES, event=event
        )
        if not recipients:
            return 0

        location_name = await self.event_location_name(event, organization_id)
        when = format_in_org_timezone(event.start_datetime, org)
        if event.end_datetime:
            day = "%Y-%m-%d"
            same_day = format_in_org_timezone(
                event.start_datetime, org, day
            ) == format_in_org_timezone(event.end_datetime, org, day)
            if same_day:
                when += " to " + format_in_org_timezone(
                    event.end_datetime, org, "%I:%M %p"
                )
            else:
                when += " to " + format_in_org_timezone(event.end_datetime, org)
        url = f"{settings.FRONTEND_URL}/events/{event.id}"
        if postponed_from is not None:
            intro = (
                f'The event "{event.title}" has been postponed. It was '
                f"scheduled for {format_in_org_timezone(postponed_from, org)}."
            )
        elif series_dates:
            intro = (
                f'The recurring event "{event.title}" has been updated '
                f"({changes_desc}) on {len(series_dates)} dates you answered "
                "for. Please review the latest details."
            )
        else:
            intro = (
                f'The event "{event.title}" has been updated ({changes_desc}). '
                f"Please review the latest details."
            )
        shown = (series_dates or [event])[:SERIES_NOTICE_DATES]
        facts = [("When", self._event_when(date, org)) for date in shown]
        left_out = len(series_dates or [event]) - len(shown)
        if left_out:
            facts.append(("And", f"{left_out} later date{'s' if left_out > 1 else ''}"))
        if postponement_reason:
            facts.append(("Reason", postponement_reason))
        same_place = (
            len({(d.location_id, d.location) for d in series_dates or [event]}) == 1
        )
        if location_name and same_place:
            facts.append(("Where", location_name))

        body_html = (
            f"<p>{_html.escape(intro)}</p>"
            + "".join(
                f"<p><strong>{label}:</strong> {_html.escape(value)}</p>"
                for label, value in facts
            )
            + '<p style="text-align: center;">'
            f'<a href="{_html.escape(url)}" class="button" role="link">'
            "View Event</a></p>"
        )
        text_body = "\n".join(
            [intro, ""]
            + [f"{label}: {value}" for label, value in facts]
            + ["", f"View Event: {url}"]
        )
        chip = "Postponed" if postponed_from is not None else "Updated"
        success, _ = await EmailService(organization=org).send_email(
            to_emails=[user.email for user in recipients],
            subject=f"Event {chip}: {event.title}",
            html_body=wrap_email_body(org, f"Event {chip}", body_html, chip=chip),
            text_body=text_body,
            db=self.db,
            template_type="event_update",
        )
        return success

    async def cancel_series(
        self,
        parent_event_id: UUID,
        organization_id: UUID | str,
        reason: str,
        cancel_future_only: bool = False,
        *,
        send_notifications: bool = False,
        actor_id: UUID | str | None = None,
    ) -> int:
        """Cancel all events in a recurring series.

        Returns the number of events cancelled.

        With ``send_notifications``, each member who answered an occurrence
        that has not ended gets one notice naming the dates they answered,
        rather than one notice per date.

        ``actor_id`` is the officer acting, named on the waiver requests the
        change closes (``_void_waiver_requests``); omitted on automated paths.
        """
        # Before the event: settling an imported sign-up takes them this way
        # round, and changing credit here weighs those sign-ups again.
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        # Build query for all events in the series (parent + children)
        conditions = [
            Event.organization_id == str(organization_id),
            Event.is_cancelled.is_(False),
        ]

        if cancel_future_only:
            conditions.append(Event.start_datetime >= datetime.now(dt_timezone.utc))

        conditions.append(
            or_(
                Event.id == str(parent_event_id),
                Event.recurrence_parent_id == str(parent_event_id),
            )
        )

        result = await self.db.execute(
            select(Event)
            .where(*conditions)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        events = result.scalars().all()

        # Same door as delete_event_series: cancelling a closed occurrence
        # would contradict the attendance it already credited.
        locked = [e for e in events if attendance_is_finalized(e)]
        if locked:
            raise ValueError(
                attendance_locked_error(
                    f"cancelling this series ({len(locked)} of {len(events)} "
                    "occurrences have finalized attendance)"
                )
            )

        pending_reversals = await self._revoke_series_attendance_credit(
            list(events), organization_id
        )
        waiver_notices = await self._void_waiver_requests(
            list(events), organization_id, "cancelled", actor_id=actor_id
        )

        # Read before the commit expires the occurrences.
        told = (
            await self._series_members_to_tell(events, organization_id)
            if send_notifications
            else {}
        )
        sheets = [
            (sheet_id, told.get(str(event.id), []))
            for event in events
            for sheet_id in self._own_sheet_ids([event])
        ]
        now = datetime.now(dt_timezone.utc)
        cancelled_count = 0
        for event in events:
            event.is_cancelled = True
            event.cancellation_reason = reason
            event.cancelled_at = now
            event.updated_at = now
            cancelled_count += 1

        if cancel_future_only and events:
            await self._end_series_at_kept(
                parent_event_id, organization_id, list(events)
            )

        if cancelled_count > 0:
            await self.db.commit()
            await self._reverse_pipeline_after_commit(
                pending_reversals, organization_id
            )
            await self._send_waiver_notices(waiver_notices, organization_id)
            for sheet_id, told_by_event in sheets:
                await self._stand_down_own_staffing(
                    sheet_id,
                    organization_id,
                    CANCELLED_SHEET_REASON,
                    told_by_event=told_by_event,
                )
            if told:
                await self._notify_series_cancellation(
                    list(told), told, organization_id, reason
                )

        return cancelled_count

    async def _series_members_to_tell(
        self, events: Sequence[Event], organization_id: UUID | str
    ) -> Dict[str, List[str]]:
        """Who is told of each occurrence's cancellation, by event id.

        The members one occurrence's own cancellation tells: current members
        who answered Going or Maybe or are waiting, inside its audience. An
        occurrence that has ended is left out, since nobody needs telling
        that a night they already attended is off.
        """
        upcoming = {str(e.id): e for e in events if not self._is_over(e)}
        if not upcoming:
            return {}
        rows = (
            await self.db.execute(
                select(EventRSVP.event_id, EventRSVP.user_id)
                .where(EventRSVP.organization_id == str(organization_id))
                .where(EventRSVP.event_id.in_(list(upcoming)))
                .where(EventRSVP.status.in_(TOLD_OF_A_CHANGE))
            )
        ).all()
        answered: Dict[str, List[str]] = {}
        for event_id, user_id in rows:
            answered.setdefault(str(event_id), []).append(str(user_id))
        told: Dict[str, List[str]] = {}
        for event_id, user_ids in answered.items():
            kept = await self.current_member_ids(
                user_ids, organization_id, event=upcoming[event_id]
            )
            if kept:
                told[event_id] = kept
        return told

    async def _notify_series_cancellation(
        self,
        event_ids: List[str],
        told: Dict[str, List[str]],
        organization_id: UUID | str,
        reason: str,
    ) -> None:
        """Bell, then email, one of each per member, each non-fatal: the
        series is cancelled and committed, and a failed notice must not turn
        that into an error response."""
        try:
            events = (
                (
                    await self.db.execute(
                        select(Event)
                        .where(Event.organization_id == str(organization_id))
                        .where(Event.id.in_(event_ids))
                        .order_by(Event.start_datetime, Event.id)
                    )
                )
                .scalars()
                .all()
            )
            org = await self.db.scalar(
                select(Organization).where(Organization.id == str(organization_id))
            )
            # Members who answered the same dates share one notice.
            dates_by_member: Dict[str, List[Event]] = {}
            for event in events:
                for user_id in told.get(str(event.id), []):
                    dates_by_member.setdefault(user_id, []).append(event)
            groups: Dict[Tuple[str, ...], List[str]] = {}
            for user_id, mine in dates_by_member.items():
                groups.setdefault(tuple(str(e.id) for e in mine), []).append(user_id)
            by_id = {str(e.id): e for e in events}
            notices = [
                (
                    user_ids,
                    ids[0],
                    by_id[ids[0]].title,
                    [format_in_org_timezone(by_id[i].start_datetime, org) for i in ids],
                )
                for ids, user_ids in groups.items()
            ]
        except Exception as e:
            logger.error("Failed to prepare series cancellation notices: {}", e)
            return

        for user_ids, first_id, title, dates in notices:
            noun = "Event" if len(dates) == 1 else "Events"
            subject = f"{noun} Cancelled: {title}"
            try:
                notifications_service = NotificationsService(self.db)
                for uid in user_ids:
                    await notifications_service.log_notification(
                        organization_id=organization_id,
                        log_data={
                            "channel": NotificationChannel.IN_APP,
                            "category": "event_cancellation",
                            "recipient_id": uid,
                            "subject": subject,
                            "message": (
                                f'"{title}" has been cancelled on '
                                f"{'; '.join(dates)}. Reason: {reason}"
                            ),
                            "action_url": f"/events/{first_id}",
                        },
                    )
            except Exception as e:
                logger.error(
                    "Failed to notify series cancellation from event {}: {}",
                    first_id,
                    e,
                )
            # Email is the channel of record (CLAUDE.md pitfall 18), gated by
            # the member's "Event changes and cancellations" switch.
            try:
                await self._email_series_cancellation(
                    user_ids, organization_id, subject, title, dates, reason, first_id
                )
            except Exception as e:
                logger.error(
                    "Failed to email series cancellation from event {}: {}",
                    first_id,
                    e,
                )

    async def _email_series_cancellation(
        self,
        user_ids: List[str],
        organization_id: UUID | str,
        subject: str,
        title: str,
        dates: List[str],
        reason: str,
        event_id: str,
    ) -> int:
        """Email one group of members the dates of theirs that are cancelled.

        Built inline, as ``email_event_change`` is: the Event Cancelled
        template has room for one date only. Returns how many were accepted.
        """
        from app.services.email_service import EmailService, wrap_email_body

        org, recipients = await self._event_email_recipients(
            user_ids, organization_id, EmailKind.EVENT_CHANGES
        )
        if not recipients:
            return 0
        url = f"{settings.FRONTEND_URL}/events/{event_id}"
        intro = f'"{title}" has been cancelled on:'
        items = "".join(f"<li>{_html.escape(date)}</li>" for date in dates)
        body_html = (
            f"<p>{_html.escape(intro)}</p><ul>{items}</ul>"
            f"<p><strong>Reason:</strong> {_html.escape(reason)}</p>"
            '<p style="text-align: center;">'
            f'<a href="{_html.escape(url)}" class="button" role="link">'
            "View Event</a></p>"
        )
        text_body = "\n".join(
            [intro, *(f"- {date}" for date in dates), ""]
            + [f"Reason: {reason}", "", f"View Event: {url}"]
        )
        success, _ = await EmailService(organization=org).send_email(
            to_emails=[user.email for user in recipients],
            subject=subject,
            html_body=wrap_email_body(
                org, subject.split(":")[0], body_html, chip="Cancelled"
            ),
            text_body=text_body,
            db=self.db,
            template_type="event_cancellation",
        )
        return success

    async def _end_series_at_kept(
        self,
        parent_event_id: UUID | str,
        organization_id: UUID | str,
        cancelling: List[Event],
    ) -> None:
        """End a series at its last kept occurrence when its future is cancelled.

        The same step delete_event_series takes for a "this and future"
        delete: the rolling-extension job continues a series from its latest
        live occurrence, so a parent left rolling would have the cancelled
        dates (and every date after them) back the next night. Only when the
        parent itself is kept — a cancelled parent drops out of the job's
        query on its own.
        """
        cancelling_ids = {str(e.id) for e in cancelling}
        if str(parent_event_id) in cancelling_ids:
            return
        result = await self.db.execute(
            select(Event).where(
                Event.organization_id == str(organization_id),
                or_(
                    Event.id == str(parent_event_id),
                    Event.recurrence_parent_id == str(parent_event_id),
                ),
            )
        )
        series = list(result.scalars().all())
        parent = next((e for e in series if str(e.id) == str(parent_event_id)), None)
        if parent is None or not parent.is_recurring:
            return
        kept = [
            e for e in series if str(e.id) not in cancelling_ids and not e.is_cancelled
        ] or [parent]
        parent.recurrence_end_date = max(
            (e.start_datetime for e in kept), key=_utc_instant
        )
        parent.rolling_recurrence = False

    async def duplicate_event(
        self, event_id: UUID, organization_id: UUID | str, created_by: UUID | str
    ) -> Optional[Event]:
        """
        Duplicate an event, copying all configuration but not RSVPs or attendance data.

        Resets RSVP/attendance/cancellation state.
        """
        # Get the source event
        result = await self.db.execute(
            select(Event, private_outreach_event().label("private_outreach"))
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .options(selectinload(Event.location_obj))
        )
        source = result.one_or_none()
        if source is None:
            return None
        source_event, private_outreach = source

        # custom_fields mixes organizer configuration with lifecycle markers
        # written by scheduled jobs. A copy keeps the configuration, but must
        # be eligible for its own reminders and post-event notifications.
        custom_fields = copy.deepcopy(source_event.custom_fields)
        if custom_fields:
            for lifecycle_key in EVENT_LIFECYCLE_CUSTOM_FIELD_KEYS:
                custom_fields.pop(lifecycle_key, None)

        # The source's organizers, rechecked: one who can no longer run an
        # event gives way to the duplicating officer, as on create, rather
        # than refusing the duplicate.
        try:
            organizers = await self._organizer_columns(
                source_event.organizer_id,
                source_event.alternate_organizer_id,
                organization_id,
                created_by,
            )
        except ValueError:
            try:
                organizers = await self._organizer_columns(
                    source_event.organizer_id, None, organization_id, created_by
                )
            except ValueError:
                organizers = await self._organizer_columns(
                    None, None, organization_id, created_by
                )

        # Fields to copy from the source event
        new_event = Event(
            organization_id=organization_id,
            created_by=created_by,
            # Always a draft: the officer is sent straight to the copy's edit
            # form and publishes from there. Copying the flag published a
            # duplicate of a hidden draft at once, and a duplicate of a
            # published event appeared on every calendar, at the source's own
            # date and room, before the officer had changed anything.
            is_draft=True,
            **organizers,
            # A duplicate is not linked to the original intake. Do not
            # copy its private fields into a draft that can be published.
            title=PUBLIC_OUTREACH_TITLE if private_outreach else source_event.title,
            description=None if private_outreach else source_event.description,
            event_type=source_event.event_type,
            location_id=None if private_outreach else source_event.location_id,
            location=None if private_outreach else source_event.location,
            location_details=(
                None if private_outreach else source_event.location_details
            ),
            start_datetime=source_event.start_datetime,
            end_datetime=source_event.end_datetime,
            requires_rsvp=source_event.requires_rsvp,
            rsvp_deadline=source_event.rsvp_deadline,
            max_attendees=source_event.max_attendees,
            allowed_rsvp_statuses=copy.deepcopy(source_event.allowed_rsvp_statuses),
            is_mandatory=source_event.is_mandatory,
            mandatory_membership_types=source_event.mandatory_membership_types,
            allow_guests=source_event.allow_guests,
            ask_dietary_restrictions=source_event.ask_dietary_restrictions,
            # Carried, not defaulted: a duplicate of an event whose roster the
            # organizer published must not quietly revert to managers-only.
            attendee_visibility=source_event.attendee_visibility,
            send_reminders=source_event.send_reminders,
            reminder_schedule=copy.deepcopy(source_event.reminder_schedule),
            reminder_target=source_event.reminder_target,
            check_in_window_type=source_event.check_in_window_type,
            check_in_minutes_before=source_event.check_in_minutes_before,
            check_in_minutes_after=source_event.check_in_minutes_after,
            require_checkout=source_event.require_checkout,
            allow_guest_check_in=source_event.allow_guest_check_in,
            guest_check_in_creates_prospect=source_event.guest_check_in_creates_prospect,
            custom_category=source_event.custom_category,
            custom_fields=custom_fields,
            attachments=copy.deepcopy(source_event.attachments),
            template_id=source_event.template_id,
            # The roles of the source's own signup sheet, not the sheet: the
            # copy is a draft at the source's date, and opens its own sheet
            # when the officer publishes it (open_planned_staffing). Nobody
            # who signed up for the source is carried over.
            staffing_roles=copy.deepcopy(source_event.staffing_roles),
            volunteer_setup_minutes=source_event.volunteer_setup_minutes,
            # A copy of a restricted meeting stays restricted, to the same
            # positions; see EventAudienceService.copy_positions.
            is_restricted=source_event.is_restricted,
            attendance_mode=source_event.attendance_mode,
            virtual_meeting_url=source_event.virtual_meeting_url,
            minutes_publish_target=source_event.minutes_publish_target,
            # Explicitly NOT copying: RSVPs, cancellation state, actual times, recurrence
        )

        self.db.add(new_event)
        await self.db.flush()
        await EventAudienceService(self.db).copy_positions(
            source_event.id, [new_event], organization_id
        )
        if self.event_credits_training(source_event):
            # Local import: training_session_service imports this module.
            from app.services.training_session_service import TrainingSessionService

            # The copy files its credit and counts toward attendance as the
            # source does. A copy is a session that has not been held, so it
            # is not finalized whatever the source is.
            training = TrainingSessionService(self.db)
            source_session, link_ids = await training.source_for_cloning(source_event)
            if source_session is not None:
                await training.clone_sessions_for_events(
                    source_session,
                    link_ids,
                    source_event.title,
                    [new_event],
                    created_by,
                )
        await self.db.commit()
        await self.db.refresh(new_event)

        # Eagerly load location relationship for the response
        if new_event.location_id:
            result = await self.db.execute(
                select(Event)
                .where(Event.id == new_event.id)
                .options(selectinload(Event.location_obj))
            )
            new_event = result.scalar_one()

        return new_event

    async def _lock_series(
        self, parent_id: UUID | str, organization_id: UUID | str
    ) -> List[Event]:
        """The series parent and every occurrence pointing at it, row-locked.

        Taken before a parent is removed or a series is cut short, so a
        concurrent "this and future" edit or organizer handover — both of
        which lock the same rows — cannot land on an occurrence between the
        decision about which one inherits the series and the write.
        """
        result = await self.db.execute(
            select(Event)
            .where(
                Event.organization_id == str(organization_id),
                or_(
                    Event.id == str(parent_id),
                    Event.recurrence_parent_id == str(parent_id),
                ),
            )
            .order_by(Event.start_datetime, Event.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return list(result.scalars().all())

    @staticmethod
    def _promote_series_successor(
        old_parent: Event, survivors: List[Event], now: datetime
    ) -> Optional[Event]:
        """Hand the series from ``old_parent`` to the earliest survivor.

        Removing the parent row would otherwise orphan the series: the ORM
        nulls every child's ``recurrence_parent_id``, each child is left a
        "recurring" event of one, a later series delete or cancel reaches only
        the row it was started from, and the pattern, end date, exceptions and
        rolling flag — stored only on the parent — are gone.

        The earliest occurrence that is not cancelled is preferred: the
        rolling-extension job and the series-end reminder both skip a
        cancelled parent, so promoting one would quietly stop the series.
        The caller flushes before deleting the old parent.
        """
        if not survivors:
            return None
        candidates = [e for e in survivors if not e.is_cancelled] or survivors
        successor = min(
            candidates, key=lambda e: (_utc_instant(e.start_datetime), str(e.id))
        )

        for field in SERIES_PARENT_FIELDS:
            setattr(successor, field, copy.deepcopy(getattr(old_parent, field)))
        successor.is_recurring = True
        successor.recurrence_parent_id = None

        # The series-end reminder records that it has fired on the parent's
        # custom_fields; without carrying it the organizer is told twice.
        custom_fields = copy.deepcopy(successor.custom_fields or {})
        if (old_parent.custom_fields or {}).get("series_end_reminder_sent"):
            custom_fields["series_end_reminder_sent"] = True
        else:
            custom_fields.pop("series_end_reminder_sent", None)
        successor.custom_fields = custom_fields or None

        # The parent's organizer pair is the series' current one (a "this and
        # future" handover always writes it), so an upcoming successor takes
        # it. A successor that already happened keeps the organizer who ran
        # it: past occurrences are a record.
        if _utc_instant(successor.start_datetime) >= now:
            successor.organizer_id = old_parent.organizer_id
            successor.alternate_organizer_id = old_parent.alternate_organizer_id

        for child in survivors:
            if child is not successor:
                child.recurrence_parent_id = successor.id
        return successor

    async def delete_event(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        *,
        actor_id: UUID | str | None = None,
    ) -> bool:
        """Delete an event.

        Deleting the parent of a recurring series passes the series to its
        next occurrence rather than breaking it up.

        ``actor_id`` is the officer acting, named on the waiver requests the
        change closes (``_void_waiver_requests``); omitted on automated paths.
        """
        # Before the event: settling an imported sign-up takes them this way
        # round, and changing credit here weighs those sign-ups again.
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = result.scalar_one_or_none()

        if not event:
            return False

        # Deleting cascades the RSVPs, which are the attendance record the
        # finalized hours were derived from. Same call the shift module makes:
        # a closed record is not deletable while it is closed.
        if attendance_is_finalized(event):
            raise ValueError(attendance_locked_error("deleting the event"))
        await EventAudienceService(self.db).refuse_orphaning([event])

        if event.is_recurring and event.recurrence_parent_id is None:
            series = await self._lock_series(event.id, organization_id)
            survivors = [e for e in series if str(e.id) != str(event.id)]
            if self._promote_series_successor(
                event, survivors, datetime.now(dt_timezone.utc)
            ):
                # The re-pointing has to reach the database before the delete:
                # at flush the ORM reloads the parent's children collection
                # and nulls the foreign key of every row still in it.
                await self.db.flush()
                self.db.expire(event, ["recurrence_children"])

        # Reachable on a reopened event, where entries from the earlier
        # finalize are still on the ledger waiting to be resynced by a
        # re-finalize that is now never going to happen.
        pending_reversals = await self._revoke_event_attendance_credit(
            event_id, organization_id, event=event
        )
        waiver_notices = await self._void_waiver_requests(
            [event], organization_id, "deleted", actor_id=actor_id
        )

        sheet_id = getattr(event, "staffing_shift_id", None)
        queued_files = self._queue_attachment_files([event], organization_id)
        await self.db.delete(event)
        try:
            await self.db.commit()
        except Exception as exc:
            await self.db.rollback()
            logger.warning(f"Event {event_id} delete refused by the database: {exc}")
            # meeting_minutes.event_id and every other reference to an event
            # is CASCADE or SET NULL; the one RESTRICT left is a series
            # occurrence pointing at this row, which can only appear here if
            # the series was extended after the lock above was taken.
            raise ValueError(
                "Cannot delete event because another event still references "
                "it (an occurrence was added to its series while deleting). "
                "Refresh and try again."
            )

        await self._remove_queued_files(queued_files, organization_id)
        await self._reverse_pipeline_after_commit(pending_reversals, organization_id)
        await self._send_waiver_notices(waiver_notices, organization_id)
        await self._stand_down_own_staffing(
            sheet_id,
            organization_id,
            DELETED_SHEET_REASON,
        )
        return True

    def _queue_attachment_files(
        self, events: List[Event], organization_id: UUID | str
    ) -> List[str]:
        """Queue every stored file the *events*' attachments name; return the
        new ``pending_file_deletions`` row ids.

        Only adds to the session, so the rows commit with the delete and a
        refused or rolled-back delete leaves none (owner decision 2026-11-23).
        A file another event or any other collected row still names is kept
        when the rows are processed.
        """
        from app.models.pending_file_deletion import PendingDeletionReason
        from app.services.file_storage_service import StorageArea
        from app.services.member_files import attachment_paths_by_area
        from app.services.pending_file_deletions import enqueue

        paths: Dict[str, StorageArea] = {}
        for event in events:
            paths.update(
                attachment_paths_by_area(
                    getattr(event, "attachments", None),
                    organization_id,
                    StorageArea.EVENT_ATTACHMENTS,
                )
            )
        return enqueue(
            self.db, str(organization_id), paths, PendingDeletionReason.EVENT_DELETED
        )

    async def _remove_queued_files(
        self, ids: List[str], organization_id: UUID | str
    ) -> None:
        """Remove the files *ids* queued, once the delete has committed.

        Never raises: what this cannot remove stays queued for the hourly
        sweep, and a failure here must not turn a completed delete into an
        error response.
        """
        if not ids:
            return
        from app.services import pending_file_deletions
        from app.services.file_storage_service import StorageArea

        await pending_file_deletions.process(
            self.db,
            str(organization_id),
            ids,
            areas=(StorageArea.EVENT_ATTACHMENTS,),
        )
        try:
            await self.db.commit()
        except Exception:
            await self.db.rollback()
            logger.exception(
                "Could not record the file removals after deleting events in {}",
                organization_id,
            )

    async def _move_own_staffing(
        self, event: Event, organization_id: UUID | str
    ) -> None:
        """Keep the signup sheet that staffs an event on the event's time.

        Inside the event's transaction. An event's own sheet (owner decision,
        2026-11-20) is moved directly. An event a public request was scheduled
        onto keeps its sheet on the request, so the request's confirmed date
        and volunteer setup time are brought onto the event's and the request's
        own sync moves the sheet (owner decision, 2026-12-17)."""
        # getattr: callers in tests hand in plain stand-ins without the column.
        if not getattr(event, "staffing_shift_id", None):
            # No sheet of its own, so any sheet is its request's. Only a real
            # event has a request to look up.
            if isinstance(event, Event):
                from app.services.event_request_service import follow_calendar_event

                await follow_calendar_event(
                    self.db,
                    event,
                    event.updated_by,
                    may_move_request=getattr(self, "may_move_requests", True),
                )
            return
        from app.services.event_staffing_service import move_event_staffing

        org = await self.db.scalar(
            select(Organization).where(Organization.id == str(organization_id))
        )
        await move_event_staffing(self.db, event, org)

    async def _retry_moved_sheet_waitlists(self) -> None:
        """Try the waiting lists of sheets this session moved with an event.

        After the commit, never before: a line is seated against committed
        seats. Covers every event the batch moved, not only the one in hand.
        """
        from app.services.event_request_service import (
            retry_waitlists_of_moved_sheets,
        )

        await retry_waitlists_of_moved_sheets(self.db)

    async def _stand_down_own_staffing(
        self,
        sheet_id: Optional[str],
        organization_id: UUID | str,
        reason: str,
        *,
        told_by_event: Collection[str] = (),
    ) -> None:
        """Cancel an event's own signup sheet and tell its crew, after the
        event's own commit (``cancel_shift`` commits)."""
        if not sheet_id:
            return
        from app.services.event_staffing_service import stand_down_event_staffing

        await stand_down_event_staffing(
            self.db,
            sheet_id,
            str(organization_id),
            None,
            reason,
            told_by_event=told_by_event,
        )

    @staticmethod
    def _own_sheet_ids(events: Sequence[Event]) -> List[str]:
        """The signup sheets these events own, for a series cancel or delete.

        Each occurrence owns its own sheet (a request-owned sheet is stood down
        by the request's sync instead). Read before the commit: a deleted
        row's columns cannot be read after it.
        """
        # getattr: callers in tests hand in plain stand-ins without the column.
        return [
            str(sheet_id)
            for sheet_id in (getattr(e, "staffing_shift_id", None) for e in events)
            if sheet_id
        ]

    async def delete_event_series(
        self,
        parent_event_id: UUID,
        organization_id: UUID | str,
        delete_future_only: bool = False,
        from_event_id: Optional[UUID | str] = None,
        *,
        actor_id: UUID | str | None = None,
    ) -> int:
        """Delete all events in a recurring series, or the tail of it.

        ``from_event_id`` names an occurrence of the series: it and every
        later occurrence are deleted and the earlier ones kept ("this and
        future occurrences"). Without it, ``delete_future_only`` cuts at the
        current time instead, and with neither the whole series goes.

        When occurrences are kept, the series stays whole: if the parent is
        among the deleted the earliest kept occurrence inherits the series,
        and the series ends at the last kept occurrence with rolling extension
        switched off — the extension job continues a series from its latest
        occurrence and would otherwise recreate the deleted ones.

        Returns the number of events deleted.

        ``actor_id`` is the officer acting, named on the waiver requests the
        change closes (``_void_waiver_requests``); omitted on automated paths.
        """
        # Before the event: settling an imported sign-up takes them this way
        # round, and changing credit here weighs those sign-ups again.
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        series = await self._lock_series(parent_event_id, organization_id)
        if not series:
            return 0

        cutoff: Optional[datetime] = None
        if from_event_id is not None:
            anchor = next((e for e in series if str(e.id) == str(from_event_id)), None)
            if anchor is None:
                raise ValueError("That occurrence is not part of this series")
            cutoff = _utc_instant(anchor.start_datetime)
        elif delete_future_only:
            cutoff = datetime.now(dt_timezone.utc)

        events = (
            series
            if cutoff is None
            else [e for e in series if _utc_instant(e.start_datetime) >= cutoff]
        )

        if not events:
            return 0

        # The single-event guards are not enough on their own: the series
        # endpoints reach the same rows in bulk, so an events.manage caller
        # could delete finalized attendance through the series door without
        # ever holding events.reopen_attendance. Refuse the whole batch rather
        # than silently deleting the open siblings and keeping the closed ones
        # — a partial series delete is not what the caller asked for. Only the
        # occurrences being deleted are checked: a finalized one before the
        # cutoff is kept, so it has nothing to refuse.
        locked = [e for e in events if attendance_is_finalized(e)]
        if locked:
            raise ValueError(
                attendance_locked_error(
                    f"deleting this series ({len(locked)} of {len(events)} "
                    "occurrences have finalized attendance)"
                )
            )
        await EventAudienceService(self.db).refuse_orphaning(events)

        deleting = {str(e.id) for e in events}
        survivors = [e for e in series if str(e.id) not in deleting]
        parent = next((e for e in series if str(e.id) == str(parent_event_id)), None)
        if survivors and parent is not None and parent.is_recurring:
            head: Optional[Event] = parent
            if str(parent.id) in deleting:
                head = self._promote_series_successor(
                    parent, survivors, datetime.now(dt_timezone.utc)
                )
            if head is not None:
                head.recurrence_end_date = max(
                    (e.start_datetime for e in survivors), key=_utc_instant
                )
                head.rolling_recurrence = False
            await self.db.flush()
            if str(parent.id) in deleting:
                self.db.expire(parent, ["recurrence_children"])

        pending_reversals = await self._revoke_series_attendance_credit(
            list(events), organization_id
        )
        waiver_notices = await self._void_waiver_requests(
            list(events), organization_id, "deleted", actor_id=actor_id
        )

        # Read before the delete: the rows, and their sheet ids, are gone after.
        sheet_ids = self._own_sheet_ids(events)
        queued_files = self._queue_attachment_files(list(events), organization_id)
        for event in events:
            await self.db.delete(event)

        try:
            await self.db.commit()
        except Exception as exc:
            await self.db.rollback()
            logger.warning(
                f"Series {parent_event_id} delete refused by the database: {exc}"
            )
            # See delete_event: the one RESTRICT reference to an event is an
            # occurrence pointing at its series parent.
            raise ValueError(
                "Cannot delete series because another event still references "
                "one of its occurrences (the series was extended while "
                "deleting). Refresh and try again."
            )

        await self._remove_queued_files(queued_files, organization_id)
        await self._reverse_pipeline_after_commit(pending_reversals, organization_id)
        await self._send_waiver_notices(waiver_notices, organization_id)
        for sheet_id in sheet_ids:
            await self._stand_down_own_staffing(
                sheet_id, organization_id, DELETED_SHEET_REASON
            )
        return len(events)

    # RSVP Methods

    async def _evaluate_session_phase_warning(
        self, event: Event, user_id: UUID | str
    ) -> Optional[str]:
        """Soft training-pipeline gate: if this event is a program-linked
        training session belonging to a phase *ahead* of the member's current
        enrollment phase, return a warning string; otherwise None.

        Only gates members actively enrolled in the session's program — a
        non-enrolled member (or a session not tied to a program/phase) is never
        gated. This warns; it never hard-blocks (the caller can override).
        """
        from app.models.training import (
            EnrollmentStatus,
            ProgramEnrollment,
            ProgramPhase,
            TrainingSession,
        )

        ts_result = await self.db.execute(
            select(TrainingSession).where(TrainingSession.event_id == str(event.id))
        )
        training_session = ts_result.scalar_one_or_none()
        if not training_session or not training_session.program_id:
            return None
        if not training_session.phase_id:
            return None

        enr_result = await self.db.execute(
            select(ProgramEnrollment).where(
                ProgramEnrollment.user_id == str(user_id),
                ProgramEnrollment.program_id == str(training_session.program_id),
                ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
            )
        )
        enrollment = enr_result.scalar_one_or_none()
        if not enrollment:
            return None

        session_phase = (
            await self.db.execute(
                select(ProgramPhase).where(
                    ProgramPhase.id == str(training_session.phase_id)
                )
            )
        ).scalar_one_or_none()
        if not session_phase:
            return None

        current_phase = None
        if enrollment.current_phase_id:
            current_phase = (
                await self.db.execute(
                    select(ProgramPhase).where(
                        ProgramPhase.id == str(enrollment.current_phase_id)
                    )
                )
            ).scalar_one_or_none()

        current_number = current_phase.phase_number if current_phase else 0
        if session_phase.phase_number <= current_number:
            return None

        current_label = (
            f"Phase {current_phase.phase_number} ({current_phase.name})"
            if current_phase
            else "an earlier phase"
        )
        return (
            f"This session is part of Phase {session_phase.phase_number} "
            f"({session_phase.name}), but you are currently in {current_label}."
        )

    @staticmethod
    def _without_unasked_needs(event: Event, rsvp_data: RSVPCreate) -> RSVPCreate:
        """*rsvp_data* without a dietary answer the event did not ask for.

        Owner decision 2026-12-02: only an event with
        ``ask_dietary_restrictions`` asks about food. An answer sent anyway is
        dropped rather than refused, so an older client that still sends the
        box keeps working; an existing RSVP keeps what it held (the key is
        removed, not cleared, per pitfall #1's update rule).
        """
        if (
            event.ask_dietary_restrictions
            or "dietary_restrictions" not in rsvp_data.model_fields_set
        ):
            return rsvp_data
        kept = rsvp_data.model_dump(exclude_unset=True)
        kept.pop("dietary_restrictions", None)
        return RSVPCreate.model_validate(kept)

    async def _remember_event_needs(
        self,
        user_id: UUID | str,
        organization_id: UUID | str,
        rsvp_data: RSVPCreate,
    ) -> None:
        """Keep the needs a member gave on their RSVP on their profile, so
        the next RSVP starts filled in (owner decision 2026-12-02).

        Only a field the RSVP actually sent is copied, and a blank clears the
        saved value, as clearing it in the form means. In the RSVP's own
        transaction, so the two cannot disagree. This path is always the
        member's own RSVP: an officer recording someone else's attendance
        goes elsewhere and never reaches here.
        """
        sent = rsvp_data.model_dump(exclude_unset=True)
        fields = {
            "dietary_restrictions": "event_dietary_restrictions",
            "accessibility_needs": "event_accessibility_needs",
        }
        changes = {
            profile: (sent[key] or "").strip() or None
            for key, profile in fields.items()
            if key in sent
        }
        if not changes:
            return
        await self.db.execute(
            update(User)
            .where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
            )
            .values(**changes)
            .execution_options(synchronize_session=False)
        )

    @staticmethod
    def _event_ended_at() -> Any:
        """When an event ended, in SQL: the recorded finish where a host
        recorded one, otherwise the scheduled end. The same rule as
        ``effective_end``; a query that tested ``end_datetime`` alone would
        treat an event that ran late as over before it was."""
        return func.coalesce(Event.actual_end_time, Event.end_datetime)

    async def apply_saved_needs_to_upcoming_rsvps(self, user: User) -> int:
        """Bring the member's RSVPs to events not yet over into line with the
        needs now saved on their profile (owner decision 2026-12-05).

        The profile is copied onto an RSVP only when the RSVP is sent, so a
        member who edited it afterwards left the hosts of events they had
        already answered planning from the old text. Only the member's own
        RSVPs in their own department, only where they are not declining (a
        member who is not going is not asked what they need), and a dietary
        answer only on an event that asks for one, as on the RSVP itself.

        Only an RSVP the member answered themselves. A host can put a member
        on a roster without the member doing anything, and copying the profile
        there would show that host what the member never chose to send them.
        The member's own answer is the history row with no ``changed_by`` that
        is not automatic; a host's addition names the host in it.

        Returns the number of RSVPs matched. Flushes; the caller commits.
        """
        upcoming = select(Event.id).where(
            Event.organization_id == str(user.organization_id),
            self._event_ended_at() > datetime.now(dt_timezone.utc),
        )
        answered_by_member = select(RSVPHistory.rsvp_id).where(
            RSVPHistory.user_id == str(user.id),
            RSVPHistory.changed_by.is_(None),
            RSVPHistory.is_automatic.is_(False),
        )
        mine = (
            EventRSVP.user_id == str(user.id),
            EventRSVP.organization_id == str(user.organization_id),
            EventRSVP.status != RSVPStatus.NOT_GOING,
            EventRSVP.id.in_(answered_by_member),
        )
        accessibility = await self.db.execute(
            update(EventRSVP)
            .where(*mine, EventRSVP.event_id.in_(upcoming))
            .values(accessibility_needs=user.event_accessibility_needs)
            .execution_options(synchronize_session=False)
        )
        await self.db.execute(
            update(EventRSVP)
            .where(
                *mine,
                EventRSVP.event_id.in_(
                    upcoming.where(Event.ask_dietary_restrictions.is_(True))
                ),
            )
            .values(dietary_restrictions=user.event_dietary_restrictions)
            .execution_options(synchronize_session=False)
        )
        return int(getattr(accessibility, "rowcount", 0) or 0)

    async def clear_expired_rsvp_needs(
        self, organization_id: UUID | str, now: Optional[datetime] = None
    ) -> int:
        """Clear the dietary and accessibility answers from RSVPs to events
        that ended more than ``RSVP_NEEDS_RETENTION_DAYS`` ago (owner decision
        2026-12-07).

        The answers exist so an event's hosts can plan it; once it is well
        over they are health-adjacent text with no reader. The RSVP itself and
        the member's saved profile copy are untouched. Not reversible. Safe to
        run twice: a cleared row no longer matches. Returns the number of
        RSVPs cleared. Flushes; the caller commits.
        """
        cutoff = (now or datetime.now(dt_timezone.utc)) - timedelta(
            days=RSVP_NEEDS_RETENTION_DAYS
        )
        result = await self.db.execute(
            update(EventRSVP)
            .where(
                EventRSVP.organization_id == str(organization_id),
                or_(
                    EventRSVP.dietary_restrictions.is_not(None),
                    EventRSVP.accessibility_needs.is_not(None),
                ),
                EventRSVP.event_id.in_(
                    select(Event.id).where(
                        Event.organization_id == str(organization_id),
                        self._event_ended_at() < cutoff,
                    )
                ),
            )
            .values(dietary_restrictions=None, accessibility_needs=None)
            .execution_options(synchronize_session=False)
        )
        return int(getattr(result, "rowcount", 0) or 0)

    async def _clearance_stops(
        self, event: Event, member: Optional[User], organization_id: UUID | str
    ) -> Optional[str]:
        """Why a member who is not cleared to staff may not attend, or None.

        Training is never stopped, whatever the department chose: a class is
        often how the member gets cleared again (owner decision 2026-12-27).
        An officer adding somebody to an event decides that themselves, so
        only a member's own answer and check-in are asked here.
        """
        if member is None:
            return None
        # getattr, as in rsvp_seats: callers in tests hand in plain stand-ins.
        if getattr(event, "event_type", None) == EventType.TRAINING:
            return None
        if str(member.organization_id) != str(organization_id):
            return None
        return await StaffingClearanceService(self.db).refusal(
            str(organization_id), member, ClearanceActivity.EVENTS
        )

    async def create_or_update_rsvp(
        self,
        event_id: UUID | str,
        user_id: UUID | str,
        rsvp_data: RSVPCreate,
        organization_id: UUID | str,
        override: bool = False,
        saved_needs: Optional[Dict[str, str]] = None,
    ) -> Tuple[Optional[EventRSVP], Optional[str]]:
        """Create or update an RSVP.

        ``saved_needs`` are the dietary and accessibility answers on the
        member's profile, for a caller whose screen does not show them. They
        fill a new reply that says nothing of them, and never replace what an
        earlier reply to this event already says: the member cannot see that
        it would change.
        """
        # Lock the event row to serialize concurrent RSVP capacity checks
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = event_result.scalar_one_or_none()

        if not event:
            return None, "Event not found"

        if event.is_cancelled:
            return None, "Cannot RSVP to cancelled event"

        if attendance_is_finalized(event):
            return None, attendance_locked_error("responding to this event")

        # EV-6: a draft (unpublished) event isn't RSVP-able. get_event filters
        # drafts for normal reads, but this path fetches the event directly, so
        # a member who knows a draft's id could otherwise RSVP before publication.
        if event.is_draft:
            return None, "Cannot RSVP to an unpublished event"

        # Only the audience answers a private meeting's RSVP, whatever the
        # answer. An events manager sees the meeting without being in it: a
        # Going from them would read as a seat nobody counts (rsvp_holds_seat),
        # and a Not Going or Maybe as a reply from someone who was never
        # asked, counted in the totals beside the audience's. Read with
        # locking reads under the event lock, the way the seat count reads
        # it, so the two agree.
        audience = await EventAudienceService(self.db).member_ids(event, locking=True)
        if audience is not None and str(user_id) not in audience:
            return None, OUTSIDE_AUDIENCE_RSVP

        # A suspended member may still say they are not coming; anything that
        # holds or asks for a place waits on the department's switch.
        rsvp_status = getattr(rsvp_data.status, "value", rsvp_data.status)
        if rsvp_status != RSVPStatus.NOT_GOING.value:
            member = await self.db.get(User, str(user_id))
            if (
                member is not None
                and str(member.organization_id) == str(organization_id)
                and not await may_attend_events(self.db, member)
            ):
                return None, SUSPENDED_FROM_EVENTS
            stopped = await self._clearance_stops(event, member, organization_id)
            if stopped:
                return None, stopped

        rsvp_data = self._without_unasked_needs(event, rsvp_data)

        # No requires_rsvp gate here, deliberately. That flag means "a response
        # is expected of every member" — it drives the Required badge, the
        # deadline, and the non-respondent reminder audience. It does not mean
        # "responses are permitted": a member who wants to tell the department
        # they are coming to an optional drill may always do so, and blocking
        # that left most events with no member-facing action at all.

        # EV-6: an event that has already ended is not RSVP-able. The rsvp_deadline
        # check below only fires when a deadline is set; without one, a past event
        # would otherwise still accept RSVPs.
        event_end = event.end_datetime
        if event_end and event_end.tzinfo is None:
            event_end = event_end.replace(tzinfo=dt_timezone.utc)
        if event_end and datetime.now(dt_timezone.utc) > event_end:
            return None, "Cannot RSVP to an event that has already ended"

        # Check RSVP deadline — ensure deadline is timezone-aware before comparing
        rsvp_deadline = event.rsvp_deadline
        if rsvp_deadline and rsvp_deadline.tzinfo is None:
            rsvp_deadline = rsvp_deadline.replace(tzinfo=dt_timezone.utc)
        if rsvp_deadline and datetime.now(dt_timezone.utc) > rsvp_deadline:
            return None, "RSVP deadline has passed"

        # Fetched here, ahead of the guest/capacity checks below, so those
        # checks can be computed from what will actually end up on the row —
        # not from the raw request alone. EV-21's exclude_unset=True update
        # means an existing RSVP's guest_count survives untouched when a
        # client omits it (e.g. a PATCH-shaped `{"status": "going"}`), so
        # `rsvp_data.guest_count` (which defaults to 0) and the row's true
        # post-update guest_count can now genuinely differ.
        existing_result = await self.db.execute(
            select(EventRSVP)
            .where(EventRSVP.event_id == str(event_id))
            .where(EventRSVP.user_id == str(user_id))
        )
        existing_rsvp = existing_result.scalar_one_or_none()
        # The seats this row holds decide below whether a going member keeps
        # them without a capacity check, and the read above answers from a
        # snapshot that can predate the event row lock. So a row that exists
        # is re-read by its key under a lock. The lookup itself is left plain
        # on purpose: a locking read that finds no row locks the index gap
        # instead, and two first responses to different events sharing that
        # gap would deadlock at their inserts.
        if existing_rsvp is not None:
            await self.db.refresh(existing_rsvp, with_for_update=True)

        # A member who is not going is not asked, so their first real answer is
        # the one that follows.
        first_answer = (
            existing_rsvp is None or existing_rsvp.status == RSVPStatus.NOT_GOING
        )
        if (
            saved_needs
            and first_answer
            and rsvp_data.status != RSVPStatus.NOT_GOING.value
        ):
            # model_copy marks what it adds as sent, which the update below
            # goes by.
            rsvp_data = rsvp_data.model_copy(
                update={
                    field: value
                    for field, value in saved_needs.items()
                    if field not in rsvp_data.model_fields_set
                    and not getattr(existing_rsvp, field, None)
                }
            )

        # The count every guest/capacity check below must use: the incoming
        # value when the client actually sent one (a new RSVP always counts
        # as sending one, via the schema default), otherwise whatever is
        # already stored — because that stored value is what exclude_unset
        # will leave in place. Using rsvp_data.guest_count directly here would
        # let an update that omits guest_count evade every check below by
        # appearing to be a 1-seat party while the row keeps its real,
        # possibly much larger, party size.
        effective_guest_count = (
            rsvp_data.guest_count
            if "guest_count" in rsvp_data.model_fields_set or existing_rsvp is None
            else (existing_rsvp.guest_count or 0)
        )
        # A volunteer holds a role on the event's crew and takes no
        # seat of their own (rsvp_seats); only their guests are audience.
        # getattr, as in rsvp_seats: callers in tests hand in plain stand-ins.
        volunteer = existing_rsvp is not None and bool(
            getattr(existing_rsvp, "is_volunteer", False)
        )
        member_seat = 0 if volunteer else 1
        # A crew seat answers the RSVP (AP2-24). Another answer would leave the
        # member on the crew of a night their RSVP says they miss. Everyone
        # holding a seat has a volunteer RSVP, so nobody else is looked up.
        if volunteer and rsvp_status != RSVPStatus.GOING.value:
            seat = await crew_seat_label(self.db, event_id, user_id, organization_id)
            if seat is not None:
                return None, (
                    f"You are on the crew for this night ({seat}). Give up that "
                    "seat under Apparatus & Crew on the event page to change "
                    "your answer."
                )

        # Validate RSVP status against allowed statuses
        allowed_statuses = event.allowed_rsvp_statuses or DEFAULT_ALLOWED_RSVP_STATUSES
        if rsvp_data.status not in allowed_statuses:
            return (
                None,
                "This event does not take "
                f"{RSVP_ANSWER_LABELS.get(rsvp_data.status, rsvp_data.status)} "
                "as an answer. Choose one of: "
                + ", ".join(RSVP_ANSWER_LABELS.get(s, s) for s in allowed_statuses)
                + ".",
            )

        # allow_guests has existed on the model since the beginning and was read
        # nowhere: guest_count was accepted on every event regardless, and then
        # left out of the capacity count below, so an event that forbade guests
        # could be filled with them and a capped event could be oversubscribed.
        # Scoped to a going response, for two reasons. A member declining is not
        # asking to bring anybody, and existing installations can hold rows with
        # guests on an allow_guests=false event because the old code never
        # enforced the flag — the modal prefills that historical count, so an
        # unconditional guard rejected their decline outright and left them
        # holding seats they had tried to give back.
        requested_guests = effective_guest_count
        if rsvp_data.status == RSVPStatus.GOING.value:
            if requested_guests and not event.allow_guests:
                return None, "This event does not allow guests"
        else:
            # A party that is not attending occupies no seats. Normalizing here
            # rather than leaving the stale count is what lets a legacy guest
            # party actually release its capacity by declining.
            requested_guests = 0
            effective_guest_count = 0
            rsvp_data = rsvp_data.model_copy(update={"guest_count": 0})

        # Refused here, with the other guards, rather than down at the capacity
        # check — and the position matters as much as the rule. Every return
        # below this point happens *after* the RSVP row has been added to or
        # mutated in the session, so a late rejection leaves dirty state the
        # next commit would persist. That is not hypothetical: rsvp_to_series
        # calls this in a loop and commits per occurrence, so one refused
        # occurrence would be written by the next one's commit while being
        # excluded from the reported count.
        #
        # A party that does not fit even an empty event has no queue position
        # to wait for, and since promote_from_waitlist refuses to skip the head
        # of the queue, admitting one would block everybody behind it.
        if event.max_attendees and rsvp_data.status == RSVPStatus.GOING.value:
            party_size = member_seat + effective_guest_count
            if party_size > event.max_attendees:
                seats = (
                    "1 person"
                    if event.max_attendees == 1
                    else f"{event.max_attendees} people"
                )
                return (
                    None,
                    f"This event holds {seats}, so a party "
                    f"of {party_size} cannot be accommodated.",
                )
            # A volunteer is never waitlisted: that would take them off the
            # crew list while they still hold their role. So guests a
            # volunteer brings must fit now, and the check runs here, before
            # the row is touched, for the reason given above. Locking read, as
            # at the capacity check below.
            if volunteer and effective_guest_count and existing_rsvp is not None:
                with self.db.no_autoflush:
                    others = await self.db.scalar(
                        select(func.coalesce(func.sum(rsvp_seats_sql()), 0))
                        .where(EventRSVP.event_id == str(event_id))
                        .where(EventRSVP.status == RSVPStatus.GOING)
                        .where(EventRSVP.id != existing_rsvp.id)
                        .where(rsvp_holds_seat(locking=True))
                        .with_for_update()
                    )
                room = max(0, event.max_attendees - (others or 0))
                if effective_guest_count > room:
                    return (
                        None,
                        "Your crew role holds your own place, "
                        f"but the event has room for {room} more "
                        f"guest{'' if room == 1 else 's'}.",
                    )

        # Soft pipeline phase gate — warn (overridable) when RSVPing to a session
        # ahead of the member's current phase. Only when actually attending.
        if not override and rsvp_data.status == "going":
            phase_warning = await self._evaluate_session_phase_warning(event, user_id)
            if phase_warning:
                return None, PHASE_GATE_PREFIX + phase_warning

        # existing_rsvp was already fetched above, ahead of the guest/capacity
        # checks, so effective_guest_count could be computed from it.

        # Seats this member held before the write, for the promotion decision
        # below. Reducing a guest count while staying "going" frees capacity
        # just as surely as declining does.
        previous_seats = (
            rsvp_seats(existing_rsvp)
            if existing_rsvp and existing_rsvp.status == RSVPStatus.GOING
            else 0
        )

        seatless = (
            existing_rsvp is not None
            and getattr(existing_rsvp, "present_without_seat", False) is True
        )

        old_status: Any = None
        if existing_rsvp:
            # Capture old status before updating
            old_status = getattr(existing_rsvp.status, "value", existing_rsvp.status)
            # Update existing RSVP. exclude_unset=True, not a full dump: an
            # omitted key means "leave this alone" (Pitfall #1's update
            # mirror). This matters most for dietary_restrictions/
            # accessibility_needs — the RSVP modal deliberately can't show
            # this RSVP's stored value (PHI, and GET /events/{id} is
            # cacheable), so it reopens them blank or prefilled from the
            # member's saved Event Needs, never from what this RSVP holds. A
            # full dump would have sent that value back on every edit — silently
            # replacing or deleting real accommodation data the next time a member changed
            # an unrelated field like guest_count or status. The frontend
            # sends `notes`/`status`/`guest_count` explicitly on every submit
            # (including an explicit null to actually clear notes), so they
            # are unaffected by this change.
            for field, value in rsvp_data.model_dump(exclude_unset=True).items():
                setattr(existing_rsvp, field, value)
            existing_rsvp.updated_at = datetime.now(dt_timezone.utc)
            # Their own answer now, so nothing older is left to restore.
            existing_rsvp.answer_before_check_in = None
            existing_rsvp.guests_before_check_in = None
            rsvp = existing_rsvp
        else:
            # Create new RSVP
            rsvp = EventRSVP(
                organization_id=organization_id,
                event_id=event_id,
                user_id=user_id,
                **rsvp_data.model_dump(),
            )
            self.db.add(rsvp)

        # Check capacity if user is going. The event row lock serializes the
        # decision, but it does NOT make a plain count current: under InnoDB's
        # default REPEATABLE READ a non-locking SELECT answers from the
        # snapshot taken at this transaction's first read, so it can still
        # report the tally from before the RSVP that beat us committed. The
        # count below is a locking read for that reason.
        # (previous_seats above already records what this member held, which is
        # what the promotion decision after the commit compares against.)
        if rsvp_data.status == RSVPStatus.GOING.value and event.max_attendees:
            # Seats, not rows: a member bringing two guests occupies three
            # places. func.sum over (1 + guest_count) rather than func.count for
            # exactly that reason — counting rows is what let a capped event be
            # oversubscribed by however many guests attendees brought.
            # coalesce is required: SUM over zero rows is NULL, and comparing
            # NULL against max_attendees would skip waitlisting entirely.
            capacity_query = (
                select(func.coalesce(func.sum(rsvp_seats_sql()), 0))
                .where(EventRSVP.event_id == str(event_id))
                .where(EventRSVP.status == RSVPStatus.GOING)
                .where(rsvp_holds_seat(locking=True))
            )
            if existing_rsvp:
                capacity_query = capacity_query.where(EventRSVP.id != existing_rsvp.id)
            capacity_query = capacity_query.with_for_update()

            # no_autoflush: the new RSVP was just add()ed as "going", and a
            # Query-invoked autoflush would insert it before the sum runs — the
            # row would count its own seats, waitlisting the party that exactly
            # fills the roster instead of the next one. The stakes are higher
            # than they were under a row count: a self-counted row now costs
            # 1 + its own guest_count seats rather than one.
            with self.db.no_autoflush:
                occupied_result = await self.db.execute(capacity_query)
            occupied_seats = occupied_result.scalar() or 0

            # ">" against the party size, not ">=" against the tally: the old
            # row count only had to ask "is the roster already full", but a
            # party of three does not fit a one-seat gap. (A party too big for
            # the event at all was already refused above, before this function
            # touched the session.)
            requested_seats = member_seat + effective_guest_count
            # A going member who asks for no more seats than they hold keeps
            # them. An event goes over its cap when an organizer lowers it or
            # adds attendees by hand, and without this every edit by somebody
            # already going (a note, or fewer guests) found no room and moved
            # them to the waitlist.
            would_fit = (
                occupied_seats + requested_seats <= event.max_attendees
                or 0 < requested_seats <= previous_seats
            )

            # EV-24: a member resubmitting an RSVP that is *already* waitlisted
            # (editing notes, say) reaches this same capacity check the modal
            # uses for a first-time RSVP — but this isn't one, and a plain
            # "does my own party fit" question ignores the party queued ahead
            # of them. promote_from_waitlist never promotes anyone while an
            # earlier, ever-admissible party is still waiting, even one that
            # does not currently fit (see "Whoever is first in line stays
            # first in line" above); this write has to honor the same rule; or
            # a member further back whose party happens to be small enough for
            # today's gap could resubmit and slip in ahead of someone who has
            # been waiting longer for those same seats.
            #
            # "earlier" is (responded_at, id), not responded_at alone:
            # production MySQL stores it as a second-precision DATETIME, so
            # two RSVPs queued in the same second tie on the column, and a
            # bare "<" finds neither ahead of the other. Without the id
            # tiebreaker, either tied row could resubmit and pass this check
            # even though promote_from_waitlist's own order (below, now given
            # the same tiebreaker) would have promoted the other one first.
            queue_jump = False
            if (
                would_fit
                and existing_rsvp is not None
                and old_status == RSVPStatus.WAITLISTED.value
            ):
                with self.db.no_autoflush:
                    earlier_result = await self.db.execute(
                        select(EventRSVP.id)
                        .where(EventRSVP.event_id == str(event_id))
                        .where(EventRSVP.status == RSVPStatus.WAITLISTED)
                        .where(EventRSVP.id != existing_rsvp.id)
                        .where(
                            or_(
                                EventRSVP.responded_at < existing_rsvp.responded_at,
                                and_(
                                    EventRSVP.responded_at
                                    == existing_rsvp.responded_at,
                                    EventRSVP.id < existing_rsvp.id,
                                ),
                            )
                        )
                        .where(promotable_party_sql(event))
                        .limit(1)
                        .with_for_update()
                    )
                queue_jump = earlier_result.first() is not None

            if existing_rsvp is not None and seatless:
                # Checked in when there was no room. They are in the building,
                # so an edit never sends them to the waitlist: they take a
                # seat if one is free now, and stay without one if not.
                rsvp.present_without_seat = not would_fit
                if not would_fit:
                    rsvp.guest_count = 0
            # A volunteer's guests were checked against the room above.
            elif (not would_fit or queue_jump) and not volunteer:
                # Auto-waitlist instead of rejecting
                rsvp.status = RSVPStatus.WAITLISTED
                # The queue is ordered on responded_at, here and in
                # promote_from_waitlist. A row that joins the queue from
                # another status joins it now: left alone, a member who
                # declined last week and asks for a seat today would be
                # promoted ahead of everyone who has waited since.
                if (
                    existing_rsvp is not None
                    and old_status != RSVPStatus.WAITLISTED.value
                ):
                    rsvp.responded_at = datetime.now(dt_timezone.utc)

        # Flush to ensure rsvp.id is available for history record
        await self.db.flush()

        # Record RSVP history if status changed or this is a new RSVP
        new_status: Any = getattr(rsvp.status, "value", rsvp.status)
        if old_status != new_status:
            history_entry = RSVPHistory(
                rsvp_id=rsvp.id,
                event_id=str(event_id),
                user_id=str(user_id),
                old_status=old_status,
                new_status=new_status,
                changed_at=datetime.now(dt_timezone.utc),
            )
            self.db.add(history_entry)

        await self._remember_event_needs(user_id, organization_id, rsvp_data)

        await self.db.commit()
        await self.db.refresh(rsvp)

        # Promote whenever this write *released* seats — not merely when the
        # status moved away from going. Three paths free capacity and only the
        # first used to be covered: declining, lowering a guest count while
        # staying going, and being waitlisted after asking for a larger party
        # than fits. Missing the latter two stranded waitlisted members behind
        # seats that were already empty, until some unrelated action happened
        # to trigger promotion.
        final_status = (
            rsvp.status.value if hasattr(rsvp.status, "value") else rsvp.status
        )
        current_seats = (
            rsvp_seats(rsvp) if final_status == RSVPStatus.GOING.value else 0
        )
        if event.max_attendees and current_seats < previous_seats:
            # Looped, because one release can admit several parties: a party of
            # four declining frees four seats, and promoting a single solo
            # member would leave three idle until some unrelated write happened
            # to trigger promotion again. promote_from_waitlist returns None as
            # soon as the head of the queue no longer fits, so this terminates
            # on its own; the bound is only so a bug in that condition cannot
            # spin the request.
            for _ in range(MAX_WAITLIST_PROMOTIONS_PER_RELEASE):
                if not await self.promote_from_waitlist(event_id, organization_id):
                    break

        if getattr(rsvp.status, "value", rsvp.status) in (
            RSVPStatus.GOING.value,
            RSVPStatus.WAITLISTED.value,
        ):
            if await self._withdraw_excuse_requests(event_id, user_id, organization_id):
                # A failed withdrawal rolls back, which expires every loaded
                # row; the caller reads this one after we return.
                await self.db.refresh(rsvp)

        return rsvp, None

    async def _withdraw_excuse_requests(
        self,
        event_id: UUID | str,
        user_id: UUID | str,
        organization_id: UUID | str,
    ) -> bool:
        """A member who now says they are coming no longer needs to be
        excused: withdraw their pending request for this event (owner
        decision 2026-12-05), as if they had withdrawn it themselves, so its
        deciders' prompts are archived and the decision log says so.

        After the RSVP has committed, and never allowed to undo it: a
        failure here is logged and the request stays for the member to
        withdraw. An approved request is left alone; reversing a decision is
        the deciders' call. Safe to repeat: once withdrawn, nothing is
        pending. Returns whether there was anything to withdraw.
        """
        from app.models.attendance_waiver import (
            AttendanceWaiverRequest,
            AttendanceWaiverStatus,
        )
        from app.services.attendance_waiver_service import AttendanceWaiverService

        org_id = str(organization_id)
        pending = (
            await self.db.execute(
                select(
                    AttendanceWaiverRequest.id, AttendanceWaiverRequest.workflow
                ).where(
                    AttendanceWaiverRequest.organization_id == org_id,
                    AttendanceWaiverRequest.event_id == str(event_id),
                    AttendanceWaiverRequest.user_id == str(user_id),
                    AttendanceWaiverRequest.status == AttendanceWaiverStatus.PENDING,
                )
            )
        ).all()
        if not pending:
            return False
        member = (
            await self.db.execute(
                select(User).where(
                    User.id == str(user_id), User.organization_id == org_id
                )
            )
        ).scalar_one_or_none()
        if member is None:
            return False
        for request_id, workflow in pending:
            try:
                await AttendanceWaiverService(self.db, workflow).withdraw(
                    org_id, member, str(request_id)
                )
            except Exception:
                await self.db.rollback()
                # The rollback expires every loaded row, and this member is
                # the identity-map instance of the signed-in user the RSVP
                # endpoint reads for its response: left expired, that read
                # is lazy IO outside a greenlet and the saved RSVP answers
                # 500 (EV2-42). The next withdrawal reads it too.
                await self.db.refresh(member)
                # Ids only (pitfall #33).
                logger.exception(
                    "Could not withdraw waiver request {} after member {} "
                    "RSVPed to event {}",
                    request_id,
                    user_id,
                    event_id,
                )
        return True

    async def get_rsvp_history(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        limit: int = 50,
    ) -> List[Dict[str, Any]]:
        """Get RSVP change history for an event"""
        # Verify event belongs to organization
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
        )
        event = event_result.scalar_one_or_none()
        if not event:
            raise ValueError("Event not found")

        # Fetch history with user names
        result = await self.db.execute(
            select(RSVPHistory)
            .where(RSVPHistory.event_id == str(event_id))
            .order_by(RSVPHistory.changed_at.desc(), RSVPHistory.id.desc())
            .limit(limit)
        )
        history_entries = result.scalars().all()

        # Collect user IDs for name lookup
        user_ids = set()
        for entry in history_entries:
            user_ids.add(entry.user_id)
            if entry.changed_by:
                user_ids.add(entry.changed_by)

        # Fetch user names
        user_names: Dict[str, str] = {}
        if user_ids:
            users_result = await self.db.execute(
                select(User).where(User.id.in_(list(user_ids)))
            )
            for u in users_result.scalars().all():
                user_names[u.id] = u.display_name or u.email

        # Build response
        items = []
        for entry in history_entries:
            items.append(
                {
                    "id": entry.id,
                    "rsvp_id": entry.rsvp_id,
                    "event_id": entry.event_id,
                    "user_id": entry.user_id,
                    "old_status": entry.old_status,
                    "new_status": entry.new_status,
                    "changed_at": entry.changed_at,
                    "changed_by": entry.changed_by,
                    "is_automatic": bool(entry.is_automatic),
                    "user_name": user_names.get(entry.user_id, "Unknown"),
                    "changer_name": (
                        user_names.get(entry.changed_by, "Unknown")
                        if entry.changed_by
                        else None
                    ),
                }
            )
        return items

    async def seat_holders(self, events: Sequence[Event]) -> Dict[str, Set[str]]:
        """The ids of the Going RSVPs holding a seat on each of ``events``.

        Read with every event included: the editor was allowed to change
        these events before the save, whatever audience it leaves them with.
        """
        rows = (
            await self.db.execute(
                select(EventRSVP.event_id, EventRSVP.id)
                .where(EventRSVP.event_id.in_([str(e.id) for e in events]))
                .where(EventRSVP.status == RSVPStatus.GOING)
                .where(rsvp_holds_seat(locking=True))
                # A locking read: the event row lock serializes this edit
                # with RSVPs, but a plain read answers from the transaction's
                # first snapshot and can miss a seat taken since (pitfall
                # #27).
                .with_for_update()
                .execution_options(**{INCLUDE_RESTRICTED: True})
            )
        ).all()
        holders: Dict[str, Set[str]] = {}
        for event_id, rsvp_id in rows:
            holders.setdefault(str(event_id), set()).add(str(rsvp_id))
        return holders

    async def settle_seats_after_audience_change(
        self, events: Sequence[Event], before: Dict[str, Set[str]]
    ) -> List[str]:
        """Reconcile seats with an audience edit; return the ids of events on
        which the edit freed seats, for the waitlist to be admitted.

        Only the audience holds seats (rsvp_holds_seat), so an edit moves
        seats without touching an RSVP. A member taken out gives theirs up,
        and the next in line should get it. A member brought back finds
        their old Going answer counting again: they keep the seat when it
        fits, and otherwise wait behind the members confirmed meanwhile,
        latest answer first, rather than overbook the meeting.
        """
        after = await self.seat_holders(events)
        freed: List[str] = []
        for event in events:
            # A closed roster is the record of who came; an audience edit
            # after it does not rewrite anyone's answer.
            if attendance_is_finalized(event):
                continue
            key = str(event.id)
            was, now = before.get(key, set()), after.get(key, set())
            if was - now and self._may_admit(event):
                freed.append(key)
            returning = now - was
            if not returning or not event.max_attendees:
                continue
            holders = (
                (
                    await self.db.execute(
                        select(EventRSVP)
                        .where(EventRSVP.id.in_(sorted(now)))
                        .with_for_update()
                        # The edit loaded these answers before it took the
                        # lock; count the party sizes the lock reads.
                        .execution_options(populate_existing=True)
                    )
                )
                .scalars()
                .all()
            )
            occupied = sum(rsvp_seats(r) for r in holders)
            # Someone already checked in is at the meeting and stays Going,
            # and a volunteer with no guests takes no seat to give back.
            movable = [
                r
                for r in holders
                if str(r.id) in returning and not r.checked_in and rsvp_seats(r)
            ]
            demoted = False
            for rsvp in sorted(
                movable, key=lambda r: (r.responded_at, str(r.id)), reverse=True
            ):
                if occupied <= event.max_attendees:
                    break
                rsvp.status = RSVPStatus.WAITLISTED
                # The queue is ordered by responded_at: a member joining it
                # now waits behind those already in line, as when an officer
                # moves someone to the waitlist.
                rsvp.responded_at = datetime.now(dt_timezone.utc)
                occupied -= rsvp_seats(rsvp)
                demoted = True
            # Demoting latest first can leave room a smaller party behind
            # an oversized one would fit; the waitlist's own promotion skips
            # parties that can never fit, so let it fill what is left.
            if demoted and key not in freed and self._may_admit(event):
                freed.append(key)
        return freed

    @staticmethod
    def _may_admit(event: Event) -> bool:
        """An event members can still be confirmed for: not a draft, whose
        notices would name an event they cannot see, not cancelled, and not
        yet ended."""
        if event.is_draft or event.is_cancelled:
            return False
        ends = EventService._as_utc(event.end_datetime)
        return ends is not None and ends > datetime.now(dt_timezone.utc)

    @staticmethod
    def _capacity_opened(old_cap: Optional[int], event: Event) -> bool:
        """Whether a save's capacity change should admit the event's waitlist.

        The cap was raised or removed, on an event members can still act on:
        a draft's notices would tell members about an event they cannot see,
        and an event that has ended is past confirming anyone for.
        """
        if not old_cap:
            return False
        new_cap = event.max_attendees
        if new_cap and new_cap <= old_cap:
            return False
        return EventService._may_admit(event)

    @staticmethod
    def _guests_allowed_again(event: Event) -> bool:
        """Whether a save to an event that took no guests lets in the parties
        EV2-80 holds on its waitlist: one with guests is passed over until
        then, so a seat may already be open for it."""
        return bool(event.allow_guests) and EventService._may_admit(event)

    async def settle_seats_after_position_changes(self) -> int:
        """After a commit that changed positions: settle the seats it moved
        at private meetings, and return how many members were admitted.

        The flush hook in app/core/event_audience notes which positions
        changed hands, and reads and locks nothing: it runs inside the
        caller's own locks, and its reads would answer from the request's
        first snapshot. Here, after the commit, the meetings those positions
        are invited to are found afresh, each is locked first in a stable
        order, and its seats are counted with current reads (pitfall #27).
        An answer that came back with a position keeps its seat when it fits
        and otherwise waits behind those confirmed since, as after an
        audience edit; a seat a departure freed goes to the next in line,
        and admission recounts before it admits anyone.
        """
        gained = sorted(self.db.info.pop(POSITIONS_GAINED, None) or set())
        lost = sorted(self.db.info.pop(POSITIONS_LOST, None) or set())
        # What the flush saw before the change, unioned with what is found
        # now: an audience edit committed in between can drop the only link
        # to a meeting the change affected. Every candidate is recounted
        # under its meeting's lock, so one that needs nothing costs a read.
        returning: Set[Tuple[str, str, str]] = set(
            self.db.info.pop(SEATS_RETURNING_BEFORE, None) or set()
        )
        freed: Set[Tuple[str, str]] = set(
            self.db.info.pop(SEATS_FREED_BEFORE, None) or set()
        )
        gained_by: Dict[str, Set[str]] = {}
        for user_id, position_id in gained:
            gained_by.setdefault(user_id, set()).add(position_id)
        for changes, departing in ((gained, False), (lost, True)):
            for user_id, position_id in changes:
                rows = await self.db.execute(
                    answers_reached(user_id, position_id, departing=departing)
                )
                for rsvp_id, event_id, organization_id in rows.all():
                    if departing:
                        freed.add((str(event_id), str(organization_id)))
                    else:
                        returning.add(
                            (str(rsvp_id), str(event_id), str(organization_id))
                        )
        by_event: Dict[Tuple[str, str], Set[str]] = {}
        for rsvp_id, event_id, organization_id in returning:
            by_event.setdefault((event_id, organization_id), set()).add(rsvp_id)
        for (event_id, organization_id), rsvp_ids in sorted(by_event.items()):
            if await self._wait_returning_answers(
                event_id, organization_id, rsvp_ids, gained_by
            ):
                freed.add((event_id, organization_id))
        if returning:
            await self.db.commit()
        admitted = 0
        for event_id, organization_id in sorted(freed):
            admitted += await self.admit_from_waitlist(
                event_id, organization_id, upcoming_only=True
            )
        return admitted

    async def _wait_returning_answers(
        self,
        event_id: str,
        organization_id: str,
        rsvp_ids: Set[str],
        gained_by: Dict[str, Set[str]],
    ) -> bool:
        """Move answers that came back over a meeting's cap to the waitlist,
        latest first. True when one moved: demoting latest first can leave
        room a smaller party in line would fit.

        An answer that counted already, by name or through another position,
        did not come back and keeps its seat: a meeting left over its cap by
        a lowered capacity keeps the members it had."""
        event = (
            await self.db.execute(
                select(Event)
                .where(
                    Event.id == event_id,
                    Event.organization_id == organization_id,
                )
                .with_for_update()
                .execution_options(populate_existing=True, **{INCLUDE_RESTRICTED: True})
            )
        ).scalar_one_or_none()
        if (
            event is None
            or not event.max_attendees
            or event.is_cancelled
            or attendance_is_finalized(event)
            # The candidates were found before the lock; the meeting may
            # have ended since.
            or not self._not_yet_ended(event)
        ):
            return False
        holders = (
            (
                await self.db.execute(
                    select(EventRSVP)
                    .where(
                        EventRSVP.event_id == event_id,
                        EventRSVP.status == RSVPStatus.GOING,
                        rsvp_holds_seat(locking=True),
                    )
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            )
            .scalars()
            .all()
        )
        occupied = sum(rsvp_seats(r) for r in holders)
        movable = [
            r
            for r in holders
            if str(r.id) in rsvp_ids
            and not r.checked_in
            and rsvp_seats(r)
            and not await self._held_without(r, gained_by.get(str(r.user_id), set()))
        ]
        moved = False
        for rsvp in sorted(
            movable, key=lambda r: (r.responded_at, str(r.id)), reverse=True
        ):
            if occupied <= event.max_attendees:
                break
            rsvp.status = RSVPStatus.WAITLISTED
            # Behind those already in line, as when an officer moves someone.
            rsvp.responded_at = datetime.now(dt_timezone.utc)
            occupied -= rsvp_seats(rsvp)
            moved = True
        return moved and self._may_admit(event)

    def _is_over(self, event: Event) -> bool:
        """Whether the event has ended, by its recorded end when it has one."""
        ended_at = self._as_utc(self.effective_end(event))
        return ended_at is not None and ended_at <= datetime.now(dt_timezone.utc)

    @classmethod
    def _attendance_open(cls, event: Event) -> bool:
        """Whether the event is still to finish, by its recorded end if it has
        one: a drill ended early is over, whatever its schedule says."""
        ends = cls.effective_end(event)
        return ends is not None and ends > datetime.now(dt_timezone.utc)

    @staticmethod
    def _not_yet_ended(event: Event) -> bool:
        end = event.end_datetime
        if end.tzinfo is None:
            end = end.replace(tzinfo=dt_timezone.utc)
        return end > datetime.now(dt_timezone.utc)

    async def _held_without(self, rsvp: EventRSVP, positions: Set[str]) -> bool:
        """Whether ``rsvp`` counts without the invitations of ``positions``."""
        return (
            await self.db.execute(
                select(EventRSVP.id).where(
                    EventRSVP.id == rsvp.id,
                    rsvp_holds_seat(locking=True, ignoring_positions=sorted(positions)),
                )
            )
        ).first() is not None

    async def admit_from_waitlist(
        self,
        event_id: UUID | str,
        organization_id: UUID | str,
        *,
        upcoming_only: bool = False,
    ) -> int:
        """Promote from the waitlist until the queue stops moving.

        For a change that opens several seats at once (a raised or removed
        capacity). Each promotion is its own locked decision and commit, so
        this is the same rule a released seat follows, applied until the head
        of the queue no longer fits. Returns how many members were admitted.
        """
        # Each promotion takes one member off the waitlist, so the number
        # waiting now is the most this can do. Bounded for the reason
        # MAX_WAITLIST_PROMOTIONS_PER_RELEASE exists, but not by that figure:
        # a removed cap can rightly admit more than fifty.
        waiting = await self._waitlist_size(event_id, organization_id)
        admitted = 0
        for _ in range(waiting):
            # The change that opened the seats was already authorized, and it
            # can have taken the caller out of a private meeting's audience
            # (a handover, an audience edit): promote without their view.
            if not await self.promote_from_waitlist(
                event_id,
                organization_id,
                include_restricted=True,
                upcoming_only=upcoming_only,
            ):
                break
            admitted += 1
        return admitted

    async def _waitlist_size(
        self, event_id: UUID | str, organization_id: UUID | str
    ) -> int:
        """How many responses are on an event's waitlist now."""
        waiting: int = (
            await self.db.execute(
                select(func.count())
                .select_from(EventRSVP)
                .where(EventRSVP.event_id == str(event_id))
                .where(EventRSVP.organization_id == str(organization_id))
                .where(EventRSVP.status == RSVPStatus.WAITLISTED)
            )
        ).scalar_one()
        return waiting

    async def promote_from_waitlist(
        self,
        event_id: UUID | str,
        organization_id: UUID | str,
        *,
        passing_over: Collection[str] = (),
        include_restricted: bool = False,
        upcoming_only: bool = False,
    ) -> Optional[EventRSVP]:
        """
        Promote the earliest waitlisted RSVP for an event to 'going'.

        ``include_restricted`` is for an internal caller acting on a change
        it already authorized; the officer's Promote keeps their view.
        ``upcoming_only`` admits nobody once the event has ended, for a
        caller settling seats unattended rather than a member giving one up.

        Uses SELECT ... FOR UPDATE to prevent two concurrent promotions
        from both succeeding when only one capacity slot is available.

        Returns the promoted RSVP or None if no waitlisted users exist.
        """
        # Lock the event row to serialize promotions against capacity
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(
                populate_existing=True,
                **({INCLUDE_RESTRICTED: True} if include_restricted else {}),
            )
        )
        event = event_result.scalar_one_or_none()
        if not event:
            return None
        # Nobody is confirmed for a meeting that will not take place, or told
        # about one that is not announced yet.
        if event.is_cancelled or event.is_draft:
            return None
        if upcoming_only and not self._not_yet_ended(event):
            return None
        # No cap means no seat to wait for, so everyone waiting is admissible.
        # Returning here instead left members waitlisted for good on an event
        # whose cap an organizer had removed, and made Promote a no-op.
        cap: Optional[int] = event.max_attendees or None

        # Nobody is promoted onto a closed roster. This runs unattended from
        # remove_attendee too, so it returns quietly rather than erroring.
        if attendance_is_finalized(event):
            return None

        # Lock and fetch the earliest waitlisted RSVP. This now happens *before*
        # the capacity read because capacity is measured in seats: how much room
        # is needed depends on how many guests this particular party brings.
        #
        # Ordering by responded_at is not a preference — create_or_update_rsvp's
        # waitlist position is computed on the same column, and if the two ever
        # disagree the app tells a member they are next and then promotes
        # somebody else. The id tiebreaker matches that same check's
        # EV-24 fix: a second-precision timestamp tie must resolve the same
        # way here as it does there, or the two can each think the other goes
        # first.
        #
        # The seat filter excludes parties that can *never* fit — bigger than
        # the whole event. create_or_update_rsvp now rejects those outright,
        # but rows predating that check exist, and an organizer who lowers
        # max_attendees after somebody queued creates one at any time. Filtering
        # here rather than checking after the fetch is what actually lets the
        # queue move: the head of the line becomes the earliest *promotable*
        # party, instead of an impossible one that blocks everyone behind it.
        head_of_queue = (
            select(EventRSVP)
            .where(EventRSVP.event_id == str(event_id))
            .where(EventRSVP.organization_id == str(organization_id))
            .where(EventRSVP.status == RSVPStatus.WAITLISTED)
            # Only a member who may attend is handed the seat: a suspended
            # member waits until the department allows it, rather than taking
            # a place they cannot use from somebody behind them (and a member
            # who has left never gets one, pitfall #32).
            .where(
                EventRSVP.user_id.in_(
                    select(User.id).where(
                        User.organization_id == str(organization_id),
                        User.deleted_at.is_(None),
                        User.status.in_(
                            (
                                await load_suspension_policy(self.db, organization_id)
                            ).event_statuses()
                        ),
                    )
                )
            )
        )
        head_of_queue = head_of_queue.where(promotable_party_sql(event))
        # Read under the event lock with locking reads: a plain read answers
        # from the transaction's first snapshot, which can predate the member
        # leaving the audience, and the promotion mail names the meeting.
        audience = await EventAudienceService(self.db).member_ids(event, locking=True)
        if audience is not None:
            # A member who has left a restricted meeting's audience keeps
            # their place in the queue but is never handed the seat, or told
            # about a meeting they can no longer open.
            head_of_queue = head_of_queue.where(EventRSVP.user_id.in_(sorted(audience)))
        if passing_over:
            # Responses an officer has just moved to the waitlist by hand:
            # the seats they gave up are not theirs to take straight back.
            head_of_queue = head_of_queue.where(
                EventRSVP.id.notin_([str(rsvp_id) for rsvp_id in passing_over])
            )
        result = await self.db.execute(
            head_of_queue.order_by(EventRSVP.responded_at.asc(), EventRSVP.id.asc())
            .limit(1)
            .with_for_update()
        )
        waitlisted_rsvp: Optional[EventRSVP] = result.scalar_one_or_none()

        if not waitlisted_rsvp:
            return None

        if cap is not None:
            # Verify there is actually capacity before promoting. Locking read:
            # the event row lock does not refresh this transaction's REPEATABLE
            # READ snapshot, so a plain read can miss an RSVP committed since.
            # Seats, not rows — must match create_or_update_rsvp's arithmetic, or a
            # party of three gets promoted into a one-seat gap the RSVP path
            # correctly refused.
            occupied_result = await self.db.execute(
                select(func.coalesce(func.sum(rsvp_seats_sql()), 0))
                .where(EventRSVP.event_id == str(event_id))
                .where(EventRSVP.status == RSVPStatus.GOING)
                .where(rsvp_holds_seat(locking=True))
                .with_for_update()
            )
            occupied_seats = occupied_result.scalar() or 0

            # Whoever is first in line stays first in line. Skipping past a party
            # that does not fit *yet* to promote a smaller one behind them would
            # silently reorder the queue and contradict the position the member was
            # shown. (A party that can never fit was already excluded by the query
            # above — that is a different case, and the only one worth passing
            # over.)
            needed_seats = rsvp_seats(waitlisted_rsvp)
            if occupied_seats + needed_seats > cap:
                return None

        waitlisted_rsvp.status = RSVPStatus.GOING
        waitlisted_rsvp.updated_at = datetime.now(dt_timezone.utc)

        # W19-3: record the promotion in RSVP Activity, marked automatic. A row
        # with only a null changed_by would read as the member's own change.
        self.db.add(
            RSVPHistory(
                rsvp_id=waitlisted_rsvp.id,
                event_id=str(event_id),
                user_id=str(waitlisted_rsvp.user_id),
                old_status=RSVPStatus.WAITLISTED.value,
                new_status=RSVPStatus.GOING.value,
                changed_at=datetime.now(dt_timezone.utc),
                is_automatic=True,
            )
        )

        await self.db.commit()
        await self.db.refresh(waitlisted_rsvp)

        # Tell the promoted member they're off the waitlist. Without this the
        # status flips silently and they have no way to know a spot opened up,
        # so they may miss an event they're now confirmed for. Non-fatal: a
        # failed notification must not undo the promotion.
        try:
            notifications_service = NotificationsService(self.db)
            await notifications_service.log_notification(
                organization_id=organization_id,
                log_data={
                    "channel": NotificationChannel.IN_APP,
                    "category": "event_waitlist_promotion",
                    "recipient_id": str(waitlisted_rsvp.user_id),
                    "subject": f"You're off the waitlist: {event.title}",
                    "message": (
                        f'A spot opened up for "{event.title}" and you have '
                        f"been moved off the waitlist — you are now confirmed "
                        f"as going."
                    ),
                    "action_url": f"/events/{event.id}",
                },
            )
        except Exception as e:
            logger.error(
                "Failed to notify waitlist promotion for user {} event {}: {}",
                waitlisted_rsvp.user_id,
                event.id,
                e,
            )

        # W19-1: and by email, the channel of record (pitfall 18) — the bell
        # alone left a member who reads only their inbox unaware they now hold
        # a seat. Their own "Off the waitlist" email switch is the reader for
        # it. Non-fatal for the same reason as the bell.
        try:
            await self._email_waitlist_promotion(
                event, str(waitlisted_rsvp.user_id), organization_id
            )
        except Exception as e:
            logger.error(
                "Failed to email waitlist promotion for user {} event {}: {}",
                waitlisted_rsvp.user_id,
                event.id,
                e,
            )

        return waitlisted_rsvp

    async def _email_waitlist_promotion(
        self, event: Event, user_id: str, organization_id: UUID | str
    ) -> bool:
        """Email a member promoted off *event*'s waitlist, unless they have
        turned that email off. Returns whether an email was handed to the
        mailer."""
        from app.services.email_service import EmailService

        user = (
            await self.db.execute(
                select(User)
                .where(User.id == user_id)
                .where(User.organization_id == str(organization_id))
            )
        ).scalar_one_or_none()
        if not user or not user.email:
            return False

        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        if not member_receives_email(
            user.notification_preferences,
            EmailKind.EVENT_WAITLIST,
            department_required_kinds(org),
        ):
            return False

        location_name = await self.event_location_name(event, organization_id)

        return await EmailService(organization=org).send_waitlist_promotion_email(
            to_email=user.email,
            recipient_name=user.display_name or user.email,
            event_title=event.title,
            event_start=event.start_datetime,
            location_name=location_name,
            event_url=f"{settings.FRONTEND_URL}/events/{event.id}",
            db=self.db,
            organization_id=str(organization_id),
        )

    async def rsvp_to_series(
        self,
        parent_event_id: UUID | str,
        user_id: UUID | str,
        organization_id: UUID | str,
        rsvp_data: RSVPCreate,
        override: bool = False,
        saved_needs: Optional[Dict[str, str]] = None,
    ) -> int:
        """
        RSVP to all future, non-cancelled events in a recurring series.

        A "going" response is first checked against the training-pipeline
        phase gate for every occurrence; if any is ahead of the member's
        phase, :class:`SeriesPhaseGateWarning` lists them all and nothing is
        written. ``override=True`` (the member confirmed that list) skips the
        check, as the single-event path's ``override`` does.

        Each occurrence goes through :meth:`create_or_update_rsvp` rather than
        being written here directly. This used to hand-roll the insert, which
        meant the series path had no capacity tally, no event-row lock, and no
        allow_guests, deadline or draft guard — a member applying to a series
        was saved as "going" on a full occurrence, and a guest party overbooked
        it by several seats. Delegating restores all of those at once, along
        with RSVP history and waitlist promotion, and leaves exactly one write
        path to keep correct.

        The cost is one locked transaction per occurrence instead of a single
        bulk commit. That is the deliberate trade: duplicating the capacity and
        locking logic in a second place is how these two drifted far enough
        apart for the gap to go unnoticed.

        Returns the count of occurrences the response was actually applied to;
        ``last_series_skipped`` holds how many refused it.
        """
        now = datetime.now(dt_timezone.utc)

        # Find all future events in the series (parent + children)
        result = await self.db.execute(
            select(Event)
            .where(Event.organization_id == str(organization_id))
            .where(Event.is_cancelled.is_(False))
            .where(Event.start_datetime > now)
            .where(
                or_(
                    Event.id == str(parent_event_id),
                    Event.recurrence_parent_id == str(parent_event_id),
                )
            )
            .order_by(Event.start_datetime.asc(), Event.id.asc())
        )
        series_events = result.scalars().all()
        event_ids = [event.id for event in series_events]

        # EV-23: the same soft gate an individual RSVP applies, but evaluated
        # across the whole series before anything is written, so the member
        # confirms once against the full list rather than per occurrence.
        if not override and rsvp_data.status == "going":
            ahead: List[Dict[str, Any]] = []
            for event in series_events:
                warning = await self._evaluate_session_phase_warning(event, user_id)
                if not warning:
                    continue
                start = event.start_datetime
                if start is not None and start.tzinfo is None:
                    start = start.replace(tzinfo=dt_timezone.utc)
                ahead.append(
                    {
                        "event_id": str(event.id),
                        "title": event.title,
                        "start_datetime": start.isoformat() if start else None,
                        "message": warning,
                    }
                )
            if ahead:
                raise SeriesPhaseGateWarning(ahead)

        rsvp_count = 0
        self.last_series_skipped = 0
        for event_id in event_ids:
            # An occurrence that refuses the response — finalized, full past
            # what this party needs, guests not allowed, deadline gone — is
            # skipped rather than failing the batch. The member is answering
            # for the rest of the series, not asking to force one date.
            #
            # override=True: the phase gate was already evaluated for every
            # occurrence above, and either nothing was ahead or the member
            # confirmed the list (override). Re-checking per occurrence would
            # only abort the batch half-way through.
            rsvp, error = await self.create_or_update_rsvp(
                # Passed through as stored. create_or_update_rsvp stringifies
                # whatever it is given, so coercing to UUID here would only add
                # a way for a non-canonical id to raise.
                event_id=event_id,
                user_id=user_id,
                rsvp_data=rsvp_data,
                organization_id=organization_id,
                override=True,
                saved_needs=saved_needs,
            )
            if error or rsvp is None:
                # Roll back before moving on. create_or_update_rsvp commits its
                # own successful writes, so this discards only what a refusal
                # left uncommitted — and without it, any error path that ever
                # returns after the row is added would be persisted by the
                # *next* occurrence's commit rather than dropped.
                await self.db.rollback()
                logger.info(
                    "Series RSVP skipped event {}: {}",
                    event_id,
                    error or "no RSVP returned",
                )
                self.last_series_skipped += 1
                continue

            rsvp_count += 1

        return rsvp_count

    async def list_event_rsvps(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        status_filter: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[EventRSVP]:
        """List all RSVPs for an event"""
        # Verify event belongs to organization
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
        )
        event = event_result.scalar_one_or_none()

        if not event:
            return []

        query = (
            select(EventRSVP)
            .where(EventRSVP.event_id == str(event_id))
            .options(selectinload(EventRSVP.user))
        )

        if status_filter:
            query = query.where(EventRSVP.status == status_filter)

        # The id breaks ties: members added in one batch share a responded_at,
        # and a client reading the roster page by page would otherwise see a
        # row twice or not at all.
        query = (
            query.order_by(EventRSVP.responded_at.desc(), EventRSVP.id)
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        rsvps = list(result.scalars().all())
        # The org-scoped event above is the one these rows belong to; attaching
        # it lets the endpoint report each member's credited check-in without
        # a lazy load, which an async session cannot perform.
        for rsvp in rsvps:
            set_committed_value(rsvp, "event", event)
        return rsvps

    async def list_event_attendees_for_member(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        skip: int = 0,
        limit: int = 100,
    ) -> Tuple[Optional[Event], List[EventRSVP]]:
        """Return the going-only roster an ordinary member is allowed to see.

        Deliberately narrower than :meth:`list_event_rsvps`: only ``going``
        RSVPs, ordered oldest-first so the list reads as a sign-up sheet rather
        than a leaderboard. Returns the org-scoped event alongside the rows so
        the caller can resolve visibility without a second fetch — and so a
        missing event is distinguishable from an event with an empty roster.

        This method does NOT decide who may call it. Visibility is resolved by
        the endpoint, which has the organization's settings in hand.
        """
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
        )
        event = event_result.scalar_one_or_none()

        if not event:
            return None, []

        query = (
            select(EventRSVP)
            .where(EventRSVP.event_id == str(event_id))
            .where(EventRSVP.status == RSVPStatus.GOING)
            .options(selectinload(EventRSVP.user))
            # The id breaks ties between responses at one instant, so an
            # offset page never repeats or skips one.
            .order_by(EventRSVP.responded_at.asc(), EventRSVP.id.asc())
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return event, list(result.scalars().all())

    def _record_managers_answer(
        self,
        rsvp: EventRSVP,
        event_id: UUID | str,
        user_id: UUID | str,
        old_status: Any,
        manager_id: UUID | str,
    ) -> None:
        """Put an answer an officer set for a member in RSVP Activity.

        ``changed_by`` is what tells it from the member's own answer, which
        ``apply_saved_needs_to_upcoming_rsvps`` relies on. The row must have
        been flushed, so that it has its id.
        """
        old = getattr(old_status, "value", old_status)
        new: Any = getattr(rsvp.status, "value", rsvp.status)
        if old == new:
            return
        self.db.add(
            RSVPHistory(
                rsvp_id=rsvp.id,
                event_id=str(event_id),
                user_id=str(user_id),
                old_status=old,
                new_status=new,
                changed_at=datetime.now(dt_timezone.utc),
                changed_by=str(manager_id),
            )
        )

    async def _may_be_added(
        self, event: Event, user_id: UUID | str, organization_id: UUID | str
    ) -> Optional[str]:
        """Why an officer may not put this member on the event, or None."""
        if event.is_cancelled:
            return "Cannot add attendees to a cancelled event"
        result = await self.db.execute(
            select(User)
            .where(User.id == str(user_id))
            .where(User.organization_id == str(organization_id))
        )
        user = result.scalar_one_or_none()
        if not user:
            return "User not found in organization"
        if not await may_attend_events(self.db, user):
            return SUSPENDED_FROM_EVENTS
        return None

    async def manager_add_attendee(
        self,
        event_id: UUID,
        user_id: UUID,
        organization_id: UUID | str,
        manager_id: UUID | str,
        status: str = "going",
        checked_in: bool = False,
        notes: Optional[str] = None,
        *,
        skip_existing: bool = False,
    ) -> Tuple[Optional[EventRSVP], Optional[str]]:
        """
        Manager adds an attendee to an event and optionally marks them checked in.

        This allows managers to add someone who had trouble logging in, or
        to retroactively give credit for attendance.

        ``skip_existing`` is for a caller adding many members at once: one who
        has already answered is left exactly as they are, and the call returns
        ``(None, ALREADY_ANSWERED)`` (EV2-11). Decided here, under the event
        lock, so an answer sent while the batch runs is not overwritten.
        """
        # Verify event exists and belongs to organization
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = event_result.scalar_one_or_none()

        if not event:
            return None, "Event not found"

        if attendance_is_finalized(event):
            return None, attendance_locked_error("adding an attendee")

        refusal = await self._may_be_added(event, user_id, organization_id)
        if refusal:
            return None, refusal

        # Check if RSVP already exists
        existing_result = await self.db.execute(
            select(EventRSVP)
            .where(EventRSVP.event_id == str(event_id))
            .where(EventRSVP.user_id == str(user_id))
        )
        existing_rsvp = existing_result.scalar_one_or_none()
        if skip_existing and existing_rsvp is not None:
            return None, ALREADY_ANSWERED

        now = datetime.now(dt_timezone.utc)

        was_update = existing_rsvp is not None
        new_status = RSVPStatus(status)
        earlier = existing_rsvp.status if existing_rsvp is not None else None
        was_going = False
        # A member recorded as present is made Going below whatever answer
        # was sent, so that answer gives up nothing.
        stays_present = checked_in or bool(existing_rsvp and existing_rsvp.checked_in)

        if existing_rsvp:
            was_going = existing_rsvp.status == RSVPStatus.GOING
            # The queue is ordered on responded_at, so a member put on the
            # waitlist joins at the back, as on the member's own path; one
            # already waiting keeps their place.
            if (
                not stays_present
                and new_status == RSVPStatus.WAITLISTED
                and existing_rsvp.status != RSVPStatus.WAITLISTED
            ):
                existing_rsvp.responded_at = now
            # Only a Going or waitlisted response carries guests; left on a
            # Maybe or Not going row they come back as seats nobody asked for
            # when the answer next changes.
            if not stays_present and new_status in (
                RSVPStatus.NOT_GOING,
                RSVPStatus.MAYBE,
            ):
                existing_rsvp.guest_count = 0
            existing_rsvp.status = new_status
            if notes is not None:
                existing_rsvp.notes = notes
            existing_rsvp.updated_at = now

            if checked_in and not existing_rsvp.checked_in:
                existing_rsvp.checked_in = True
                existing_rsvp.checked_in_at = now
                existing_rsvp.overridden_by = str(manager_id)
                existing_rsvp.overridden_at = now

            rsvp = existing_rsvp
        else:
            # Create new RSVP
            rsvp = EventRSVP(
                organization_id=organization_id,
                event_id=event_id,
                user_id=user_id,
                status=new_status,
                guest_count=0,
                notes=notes,
                responded_at=now,
                checked_in=checked_in,
                checked_in_at=now if checked_in else None,
                overridden_by=manager_id if checked_in else None,
                overridden_at=now if checked_in else None,
            )
            self.db.add(rsvp)

        if rsvp.checked_in:
            # Whatever answer was sent with it: a member recorded as present
            # is Going (see mark_present).
            await mark_present(self.db, event, rsvp, earlier)
            # As check_in_attendee: the placeholder a self check-in starts
            # (W80-14). It skips a member who already holds the record.
            await self.db.flush()
            await self._auto_create_training_record(
                event, rsvp, user_id, organization_id
            )

        await self.db.flush()
        self._record_managers_answer(rsvp, event_id, user_id, earlier, manager_id)
        await self.db.commit()
        await self.db.refresh(rsvp)

        # Transient attribute the endpoint reads to audit-log overwrites.
        # Not a mapped column; lost when the object is detached.
        rsvp.was_update = was_update

        # The seats a Going member gave up go to the waitlist, as they do when
        # the member changes their own answer or is removed.
        if was_going and rsvp.status != RSVPStatus.GOING and event.max_attendees:
            await self._fill_freed_seats(event_id, organization_id, moved=rsvp)

        return rsvp, None

    async def _fill_freed_seats(
        self,
        event_id: UUID | str,
        organization_id: UUID | str,
        *,
        moved: EventRSVP,
    ) -> None:
        """Promote from the waitlist into seats ``manager_add_attendee`` freed.

        ``moved`` is the response that call changed. If it is now on the
        waitlist it is passed over: an officer who moves a Going member to the
        waitlist was otherwise answered with that member promoted straight
        back into the seat they had just given up, and told a spot had opened.
        They keep their place in the queue for the next seat that opens.
        """
        passing_over = [str(moved.id)] if moved.status == RSVPStatus.WAITLISTED else []
        # Bounded by the waitlist, as admit_from_waitlist is.
        for _ in range(await self._waitlist_size(event_id, organization_id)):
            if not await self.promote_from_waitlist(
                event_id,
                organization_id,
                passing_over=passing_over,
                upcoming_only=True,
            ):
                break

    async def override_rsvp_attendance(
        self,
        event_id: UUID,
        user_id: UUID,
        organization_id: UUID | str,
        manager_id: UUID | str,
        override_data: RSVPOverride,
    ) -> Tuple[Optional[EventRSVP], Optional[str]]:
        """
        Override attendance details for an RSVP (manager action).

        Allows managers to fix check-in/check-out times and credit hours
        for attendees who had issues scanning in/out.

        ``add_member`` also records somebody with no answer on the event. It
        is one write under the event's lock because ``mark_present`` needs to
        know what they had really answered: added as Going first, a member
        took a seat at a full event and lost the answer a postponement
        restores (EV2-83).
        """
        # Verify event exists and belongs to organization
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = event_result.scalar_one_or_none()

        if not event:
            return None, "Event not found"

        if attendance_is_finalized(event):
            return None, attendance_locked_error("correcting attendance")

        if override_data.add_member:
            refusal = await self._may_be_added(event, user_id, organization_id)
            if refusal:
                return None, refusal

        # Get the RSVP
        rsvp_result = await self.db.execute(
            select(EventRSVP)
            .where(EventRSVP.event_id == str(event_id))
            .where(EventRSVP.user_id == str(user_id))
        )
        rsvp = rsvp_result.scalar_one_or_none()

        now = datetime.now(dt_timezone.utc)
        earlier = rsvp.status if rsvp is not None else None
        # Joins the session below, once nothing can refuse the times.
        added = rsvp is None
        if rsvp is None:
            if not override_data.add_member:
                return None, "RSVP not found for this user"
            rsvp = EventRSVP(
                organization_id=str(organization_id),
                event_id=str(event_id),
                user_id=str(user_id),
                status=RSVPStatus.GOING,
                guest_count=0,
                responded_at=now,
                checked_in=False,
            )

        override_fields = override_data.model_dump(
            exclude_unset=True, exclude={"add_member"}
        )
        confirmed = override_fields.pop("confirm_outside_event", False)

        # Validate override times if both provided
        check_in = override_fields.get(
            "override_check_in_at", rsvp.override_check_in_at
        )
        check_out = override_fields.get(
            "override_check_out_at", rsvp.override_check_out_at
        )
        if check_in and check_out and check_out <= check_in:
            return None, "Override check-out time must be after check-in time"
        # A corrected check-out left with only a tap to measure from is
        # compared with the check-in crediting will use (the tap clamped to
        # the start, pitfall #29): one at or before it would be stored and
        # then credited as zero minutes by override_span's floor. Checked when
        # this request sets the check-out or clears the corrected check-in
        # beneath a stored one. Correcting only the check-in of a member who
        # tapped in and out after the end leaves no check-out override, so
        # there is nothing to compare.
        times_touched = (
            "override_check_out_at" in override_fields
            or "override_check_in_at" in override_fields
        )
        if check_out and not check_in and times_touched:
            tapped_in = self._credited_tap_check_in_time(event, rsvp)
            check_out_utc = self._as_utc(check_out)
            if (
                tapped_in is not None
                and check_out_utc is not None
                and check_out_utc <= tapped_in
            ):
                return None, "Check-out must be after check-in"

        chosen_minutes = override_fields.get("override_duration_minutes")
        if (times_touched or chosen_minutes is not None) and not confirmed:
            # The time this request leaves alone is the one credited beside
            # the corrected one: the stored override, or the member's tap.
            # With neither, credit runs to the event's end, so that is what is
            # judged.
            tapped_out = getattr(rsvp, "checked_out_at", None)
            event_end = self.effective_end(event)
            warning = await correction_warning(
                self.db,
                organization_id,
                event,
                rsvp,
                check_in or self._credited_tap_check_in_time(event, rsvp),
                check_out
                or (
                    self.counted_check_out(tapped_out, event_end)
                    if tapped_out
                    else event_end
                ),
                chosen_minutes,
            )
            if warning:
                return None, CORRECTION_CONFIRM_PREFIX + warning

        # A correction to one time stores no minutes: it is credited when read
        # (credited_minutes), from the corrected time and the member's other
        # tap, so a later change to the event's end still moves it. Stored
        # minutes are only ever chosen on purpose or derived from two
        # corrected times, which nothing else moves, so "differs from the
        # pair's span" below reliably means chosen.
        # A duration auto-derived from the previous pair of override times
        # stops describing anything once either time is cleared, yet it would
        # still outrank the remaining clock when finalize credits training and
        # admin hours. Only a derived value is dropped: one that differs from
        # the old span was entered on purpose (here or by a training session's
        # correction), stands independently of the times, and a request that
        # names the duration itself always wins.
        previous_in = rsvp.override_check_in_at
        previous_out = rsvp.override_check_out_at
        clears_derived_duration = False
        if (
            previous_in
            and previous_out
            and not (check_in and check_out)
            and "override_duration_minutes" not in override_fields
            and rsvp.override_duration_minutes is not None
        ):
            previous_span = int((previous_out - previous_in).total_seconds() / 60)
            clears_derived_duration = rsvp.override_duration_minutes in {
                previous_span,
                max(0, previous_span),
            }

        if added:
            self.db.add(rsvp)

        for field, value in override_fields.items():
            setattr(rsvp, field, value)

        # If overriding check-in time, also mark as checked in
        if override_fields.get("override_check_in_at"):
            rsvp.checked_in = True
            await mark_present(self.db, event, rsvp, earlier)
            if not rsvp.checked_in_at:
                rsvp.checked_in_at = override_fields["override_check_in_at"]

        # Auto-calculate duration if both override times are set and no explicit duration override
        if (
            rsvp.override_check_in_at
            and rsvp.override_check_out_at
            and "override_duration_minutes" not in override_fields
        ):
            duration = (
                rsvp.override_check_out_at - rsvp.override_check_in_at
            ).total_seconds() / 60
            rsvp.override_duration_minutes = int(duration)
        elif clears_derived_duration:
            rsvp.override_duration_minutes = None

        rsvp.overridden_by = str(manager_id)
        rsvp.overridden_at = now
        rsvp.updated_at = now

        await self.db.flush()
        self._record_managers_answer(rsvp, event_id, user_id, earlier, manager_id)
        await self.db.commit()
        await self.db.refresh(rsvp)
        # Transient, for the audit entry; see manager_add_attendee.
        rsvp.was_added = added

        return rsvp, None

    async def _follow_training_changes(
        self,
        event: Event,
        was_training: bool,
        old_title: Optional[str],
        organization_id: UUID | str,
    ) -> Optional[Tuple[Any, Tuple[str, Optional[str]]]]:
        """Keep an event's training credit in step with an edit to the event.

        * Re-typed away from Training (possible only while attendance is
          open): the credit its attendance gave is taken back, since the event
          no longer credits training.
        * Renamed, where the credit is filed under the title (no session, or
          one with no course named after the old title): the session and the
          records this event wrote follow the new title.

        Does not commit. Returns the training service and the session to
        reverse pipeline credit for after the caller commits, if any.
        """
        is_training = self.event_credits_training(event)
        if not was_training and not is_training:
            return None
        # Local import: training_session_service imports this module.
        from app.services.training_session_service import TrainingSessionService

        training = TrainingSessionService(self.db)
        if was_training and not is_training:
            session_ref = await training.void_event_credit(event, organization_id)
            return (training, session_ref) if session_ref else None
        if old_title is not None and event.title != old_title:
            session = await training.get_session_by_event(
                event.id, organization_id, include_restricted=True
            )
            files_under_title = session is None or (
                session.course_id is None and session.course_name == old_title
            )
            if files_under_title:
                if session is not None:
                    session.course_name = event.title
                # The records were filed under the old title too, and a title
                # can be fixed on a finalized event — where no re-finalize will
                # come along to carry the new one across.
                await training.rename_event_records(
                    event, old_title, organization_id, session
                )
        return None

    async def _void_training_credit_before_removal(
        self, events: List[Event], organization_id: UUID | str
    ) -> List[Tuple[Any, Tuple[str, Optional[str]]]]:
        """Void the training credit of events about to be deleted or cancelled.

        Only an open event can reach here — a finalized one is refused before
        it — but an open event can be a reopened one, whose earlier finalize
        credited its attendees. Deleting it nulls ``source_event_id`` (SET
        NULL), which would leave those records completed with no attendance
        behind them. Returns the sessions whose program credit must be reversed
        once the caller has committed.
        """
        training_events = [e for e in events if self.event_credits_training(e)]
        if not training_events:
            return []
        # Local import: training_session_service imports this module.
        from app.services.training_session_service import TrainingSessionService

        training = TrainingSessionService(self.db)
        pending = []
        for event in training_events:
            session_ref = await training.void_event_credit(event, organization_id)
            if session_ref:
                pending.append((training, session_ref))
        return pending

    async def _void_waiver_requests(
        self,
        events: List[Event],
        organization_id: UUID | str,
        cause: str,
        *,
        actor_id: UUID | str | None = None,
    ) -> List[Any]:
        """Void the waiver requests of events being cancelled or deleted.

        Inside the caller's transaction, while it holds the events: the
        request is about a session that will no longer be held. Pending and
        approved requests are voided, and an approved one gives its waiver
        back (owner decision 2026-11-23); denied requests are kept as the
        member's record (attendance_waiver_service.void_pending_for_events).
        Returns the emails owed to the members once the caller commits
        (``_send_waiver_notices``).
        """
        # Local import: the waiver engine imports this module's models and
        # services through the training compliance chain.
        from app.services.attendance_waiver_service import void_pending_for_events

        return list(
            await void_pending_for_events(
                self.db,
                str(organization_id),
                [str(e.id) for e in events],
                cause,
                actor_id=str(actor_id) if actor_id else None,
            )
        )

    async def _reconfirm_waiver_requests_if_moved(
        self,
        previous_starts: Dict[str, Optional[datetime]],
        events: List[Event],
        organization_id: UUID | str,
        *,
        postponed: bool = False,
        actor_id: UUID | str | None = None,
    ) -> List[Any]:
        """Send the waiver requests of events whose start moved back to their
        members (attendance_waiver_service.reconfirm_for_rescheduled_events).

        Inside the caller's transaction, while it holds the events; an event
        whose start is where it was is skipped without a query. Returns the
        emails owed once the caller commits (``_send_waiver_notices``).
        """
        moved = [
            str(e.id)
            for e in events
            if self._as_utc(e.start_datetime)
            != self._as_utc(previous_starts.get(str(e.id)))
        ]
        if not moved:
            return []
        # Local import, as in _void_waiver_requests.
        from app.services.attendance_waiver_service import (
            reconfirm_for_rescheduled_events,
        )

        return list(
            await reconfirm_for_rescheduled_events(
                self.db,
                str(organization_id),
                moved,
                postponed=postponed,
                actor_id=str(actor_id) if actor_id else None,
            )
        )

    async def _send_waiver_notices(
        self, notices: List[Any], organization_id: UUID | str
    ) -> None:
        """The emails ``_reconfirm_waiver_requests_if_moved`` and
        ``_void_waiver_requests`` owe, after the commit; a failure is logged
        there and never fails the move, cancellation or deletion."""
        if not notices:
            return
        from app.services.attendance_waiver_service import send_member_notices

        await send_member_notices(self.db, str(organization_id), notices)

    @staticmethod
    async def _reverse_pipeline_after_commit(
        pending: List[Tuple[Any, Tuple[str, Optional[str]]]],
        organization_id: UUID | str,
    ) -> None:
        for training, session_ref in pending:
            await training.reverse_event_pipeline_credit(session_ref, organization_id)

    async def remove_attendee(
        self, event_id: UUID, user_id: UUID, organization_id: UUID | str
    ) -> Optional[str]:
        """
        Remove an attendee's RSVP from an event (manager action).

        Returns an error string on failure, or None on success.
        """
        # Before the event: settling an imported sign-up takes them this way
        # round, and changing credit here weighs those sign-ups again.
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        # Verify event exists and belongs to organization
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = event_result.scalar_one_or_none()

        if not event:
            return "Event not found"

        if attendance_is_finalized(event):
            return attendance_locked_error("removing an attendee")

        # Get the RSVP
        rsvp_result = await self.db.execute(
            select(EventRSVP)
            .where(EventRSVP.event_id == str(event_id))
            .where(EventRSVP.user_id == str(user_id))
        )
        rsvp = rsvp_result.scalar_one_or_none()

        if not rsvp:
            return "RSVP not found for this user"

        was_going = rsvp.status == RSVPStatus.GOING

        # Take the credited hours with the attendance record. source_rsvp_id is
        # an ondelete="SET NULL" FK, so without this the entry survives the
        # delete pointing at nothing and the member keeps credit for an event
        # they are no longer recorded at.
        await AdminHoursService(self.db).delete_event_attendance_entries(
            str(rsvp.id), str(organization_id)
        )

        # And the training credit, on a reopened Training event whose earlier
        # finalize credited this member.
        training = None
        session_ref = None
        if self.event_credits_training(event):
            # Local import: training_session_service imports this module.
            from app.services.training_session_service import TrainingSessionService

            training = TrainingSessionService(self.db)
            session_ref = await training.void_event_credit(
                event, organization_id, only_user_ids={str(user_id)}
            )

        await self.db.delete(rsvp)
        await self.db.commit()

        if training is not None and session_ref:
            await training.reverse_event_pipeline_credit(
                session_ref, organization_id, user_ids={str(user_id)}
            )

        # Auto-promote from waitlist if a "going" attendee was removed. Looped
        # as on the RSVP path: removing a party of four frees four seats, and
        # one promotion left three idle. Not once the event is over: tidying
        # the roster afterwards told the next in line they were now confirmed.
        if was_going and event.max_attendees:
            for _ in range(MAX_WAITLIST_PROMOTIONS_PER_RELEASE):
                if not await self.promote_from_waitlist(
                    event_id, organization_id, upcoming_only=True
                ):
                    break

        return None

    async def check_in_attendee(
        self,
        event_id: UUID,
        user_id: UUID,
        organization_id: UUID | str,
        manager_id: UUID | str | None = None,
    ) -> Tuple[Optional[EventRSVP], Optional[str]]:
        """
        Check in an attendee (manager action)

        If RSVP doesn't exist, creates one automatically with status 'going'.
        This allows check-in to work for events that don't require RSVP.
        Validates the check-in window to prevent check-ins outside allowed times.
        """
        # Verify event belongs to organization
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = event_result.scalar_one_or_none()

        if not event:
            return None, "Event not found"

        if event.is_cancelled:
            return None, "Event has been cancelled"

        if attendance_is_finalized(event):
            return None, attendance_locked_error("checking a member in")

        # Get organization timezone for user-facing messages
        org_result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        org = org_result.scalar_one_or_none()
        tz_name = org.timezone if org else None

        # Validate check-in window (manager path ignores the early notice)
        now = datetime.now(dt_timezone.utc)
        is_valid, error_msg, _notice = self._validate_check_in_window(
            event, now, tz_name
        )
        if not is_valid:
            # The shared message tells a member to ask an event organizer,
            # which said to the organizer sent them in a circle (workflow
            # review W80-8). Here the caller is the organizer, so name the
            # control that records a late arrival.
            if error_msg and error_msg.startswith(CHECK_IN_CLOSED_PREFIX):
                return None, (
                    "Check-in has closed for this event. To record a member "
                    "who was there, use Add a member and enter when they "
                    "arrived and left."
                )
            return None, error_msg

        # Verify user belongs to organization
        user_result = await self.db.execute(
            select(User)
            .where(User.id == str(user_id))
            .where(User.organization_id == str(organization_id))
        )
        user = user_result.scalar_one_or_none()

        if not user:
            return None, "User not found in organization"

        if not await may_attend_events(self.db, user):
            return None, SUSPENDED_FROM_EVENTS

        # Get or create RSVP
        rsvp_result = await self.db.execute(
            select(EventRSVP)
            .where(EventRSVP.event_id == str(event_id))
            .where(EventRSVP.user_id == str(user_id))
        )
        rsvp = rsvp_result.scalar_one_or_none()
        earlier = rsvp.status if rsvp else None

        if not rsvp:
            # Auto-create RSVP when checking in
            rsvp = EventRSVP(
                organization_id=organization_id,
                event_id=event_id,
                user_id=user_id,
                status=RSVPStatus.GOING,
                guest_count=0,
                responded_at=datetime.now(dt_timezone.utc),
            )
            self.db.add(rsvp)

        if rsvp.checked_in:
            return None, "Already checked in"

        rsvp.checked_in = True
        await mark_present(self.db, event, rsvp, earlier)
        # An officer checking a member in is vouching for their attendance, so
        # credit runs from the event's start even when the officer works
        # through the list after the event began (owner decision, 2026-11-16).
        # Stored as the check-in itself rather than as an override: an override
        # marks the row "(times edited)" and reads as a correction on the
        # approval page, which this is not. An early check-in is kept as the
        # tap, since crediting already clamps it to the start. A member who
        # really did arrive late is corrected with Edit Times. Self check-ins
        # are untouched and still count a late tap from when it landed. The
        # moment the officer acted is kept in the audit log.
        started = credit_start(event)
        if started is not None and now > started:
            rsvp.checked_in_at = started
        else:
            rsvp.checked_in_at = now

        # The same placeholder a self check-in starts, under the same lock: an
        # officer checking a member in left them with no in-progress record
        # until finalize (workflow review W80-14).
        await self.db.flush()
        await self._auto_create_training_record(event, rsvp, user_id, organization_id)

        # Unnamed, the change would read as the member's own.
        if manager_id is not None:
            self._record_managers_answer(rsvp, event_id, user_id, earlier, manager_id)
        await self.db.commit()
        await self.db.refresh(rsvp)

        return rsvp, None

    async def get_event_stats(
        self, event_id: UUID, organization_id: UUID | str
    ) -> Optional[EventStats]:
        """Get statistics for an event"""
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
        )
        event = event_result.scalar_one_or_none()

        if not event:
            return None

        # Count RSVPs by status
        rsvps_result = await self.db.execute(
            select(
                EventRSVP.status,
                func.count(EventRSVP.id),
                func.sum(EventRSVP.guest_count),
                func.sum(case((EventRSVP.checked_in.is_(True), 1), else_=0)),
                func.sum(case((rsvp_holds_seat(), rsvp_seats_sql()), else_=0)),
            )
            .where(EventRSVP.event_id == str(event_id))
            .group_by(EventRSVP.status)
        )
        rsvp_counts = rsvps_result.all()

        going_count = 0
        not_going_count = 0
        maybe_count = 0
        total_guests = 0
        checked_in_count = 0

        occupied_seats = 0
        for status, count, guests, checked_in, seats in rsvp_counts:
            if status == RSVPStatus.GOING:
                going_count = count
                occupied_seats = seats or 0
                total_guests = guests or 0
                # Only count checked-in attendees who are still GOING
                checked_in_count = checked_in or 0
            elif status == RSVPStatus.NOT_GOING:
                not_going_count = count
            elif status == RSVPStatus.MAYBE:
                maybe_count = count

        total_rsvps = going_count + not_going_count + maybe_count

        # Calculate capacity percentage. Measured in seats, matching what
        # max_attendees now caps: a roster of 8 members who brought 2 guests
        # fills a 10-seat event, and reporting that as 80% would have an
        # organizer expecting room that the RSVP path will refuse.
        capacity_percentage = None
        # Volunteers take no seat of their own (rsvp_seats).
        if event.max_attendees and event.max_attendees > 0:
            capacity_percentage = round((occupied_seats / event.max_attendees) * 100, 2)

        return EventStats(
            event_id=event.id,
            total_rsvps=total_rsvps,
            going_count=going_count,
            not_going_count=not_going_count,
            maybe_count=maybe_count,
            checked_in_count=checked_in_count,
            total_guests=total_guests,
            capacity_percentage=capacity_percentage,
        )

    async def record_actual_times(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        actual_start_time: Optional[datetime],
        actual_end_time: Optional[datetime],
        finalized_by: UUID | str | None = None,
        can_manage_training: bool = False,
    ) -> Tuple[Optional[Event], Optional[str]]:
        """
        Record actual start and end times for an event

        This allows tracking the actual duration of the event for attendance purposes.
        """
        # Get event
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .options(selectinload(Event.location_obj))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = event_result.scalar_one_or_none()

        if not event:
            return None, "Event not found"

        # As End Event: a cancelled event has no attendance to time, and the
        # auto-finalize below would re-credit what cancelling voided.
        if event.is_cancelled:
            return None, "Cannot record actual times for a cancelled event"

        if attendance_is_finalized(event):
            return None, attendance_locked_error("recording actual times")

        # These record what happened. An end still to come would finalize now,
        # crediting every member to a time that has not been reached, and on a
        # Training event it was saved while the finalize it promised refused.
        now = datetime.now(dt_timezone.utc)
        for sent in (actual_start_time, actual_end_time):
            sent_at = self._as_utc(sent)
            if sent_at is not None and sent_at > now:
                return None, "Actual times cannot be in the future"

        # With no actual start, the scheduled one is where credit runs from
        # (credit_start). An end at or before it finalizes everyone
        # at zero minutes behind the lock, the pair End Event refuses too.
        scheduled_start = self._as_utc(event.start_datetime)
        ends_at = self._as_utc(actual_end_time)
        if (
            ends_at is not None
            and actual_start_time is None
            and event.actual_start_time is None
            and scheduled_start is not None
            and ends_at <= scheduled_start
        ):
            return None, (
                "Actual end time must be after the event's start. If the event "
                "began early, record its actual start time too."
            )

        # Validate the resulting pair, including a previously recorded value when
        # this request updates only one side of the interval.
        effective_start = (
            actual_start_time
            if actual_start_time is not None
            else event.actual_start_time
        )
        effective_end = (
            actual_end_time if actual_end_time is not None else event.actual_end_time
        )
        if (
            effective_start is not None
            and effective_end is not None
            and effective_end <= effective_start
        ):
            return None, "Actual end time must be after actual start time"

        # Update times
        previous_start = credit_start(event)
        if actual_start_time is not None:
            event.actual_start_time = actual_start_time
        if actual_end_time is not None:
            previous_end = event.actual_end_time
            if previous_end is not None and self._as_utc(previous_end) != self._as_utc(
                actual_end_time
            ):
                await self._clear_bulk_check_outs(event, previous_end)
            event.actual_end_time = actual_end_time
        if actual_start_time is not None:
            await self._follow_actual_start(event, previous_start)

        event.updated_at = datetime.now(dt_timezone.utc)

        await self.db.commit()
        await self.db.refresh(event)

        # Auto-finalize attendance when actual end time is recorded
        if actual_end_time is not None:
            await self.finalize_event_attendance(
                event_id,
                organization_id,
                finalized_by=finalized_by,
                can_manage_training=can_manage_training,
            )
            # Finalize re-reads the event with populate_existing, which resets
            # its relationships; the endpoint serializes location_obj, and a
            # lazy load there raises MissingGreenlet.
            reloaded = await self.db.execute(
                select(Event)
                .where(Event.id == str(event_id))
                .where(Event.organization_id == str(organization_id))
                .options(selectinload(Event.location_obj))
                .execution_options(populate_existing=True)
            )
            event = reloaded.scalar_one_or_none()
            if event is None:
                return None, "Event not found"

        return event, None

    async def _follow_actual_start(
        self, event: Event, previous_start: Optional[datetime]
    ) -> None:
        """Measure stored attendance again from a newly recorded start (EV2-84).

        Two values were written against the start known at the time. A
        check-out stored its minutes at the tap. An officer's check-in is
        stored at the start itself, so it moves with the start, later as well
        as earlier: left behind by a later one, it would match no start the
        next time an officer corrects it. Only a check-in that is exactly the
        start it was stored against, the one recorded before or the scheduled
        one, was written that way: any other time is when somebody really
        checked in, and stays. A volunteer's times come from their signup sheet
        and are never moved.

        The caller holds the event's row lock and commits.
        """
        started = credit_start(event)
        if started is None or started == previous_start:
            return
        rows = await self.db.execute(
            select(EventRSVP)
            .where(
                EventRSVP.event_id == str(event.id),
                EventRSVP.organization_id == str(event.organization_id),
                EventRSVP.checked_in.is_(True),
                EventRSVP.override_duration_minutes.is_(None),
                EventRSVP.override_check_in_at.is_(None),
                EventRSVP.override_check_out_at.is_(None),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        stored_against = {previous_start, self._as_utc(event.start_datetime)}
        for rsvp in rows.scalars().all():
            tapped_in = self._as_utc(rsvp.checked_in_at)
            if (
                tapped_in is not None
                and not rsvp.is_volunteer
                and rsvp.early_check_in_minutes is None
                and tapped_in in stored_against
            ):
                rsvp.checked_in_at = started
            minutes = self.tapped_minutes(event, rsvp, self.effective_end(event))
            if minutes is not None:
                rsvp.attendance_duration_minutes = minutes

    async def attendance_lock_error_for(
        self,
        event_id: UUID,
        organization_id: UUID,
        action: str,
    ) -> Optional[str]:
        """Return the lock refusal for an event, or None if it is still open.

        For callers that loop over many members (bulk add): checking once up
        front fails the request with a single 409 instead of stamping the same
        sentinel onto every row of a per-user error list.
        """
        result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
        )
        event = result.scalar_one_or_none()
        if event is None or not attendance_is_finalized(event):
            return None
        return attendance_locked_error(action)

    async def finalize_event_attendance(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        finalized_by: UUID | str | None = None,
        can_manage_training: bool = False,
    ) -> Tuple[int, Optional[str]]:
        """Finalize attendance; see ``finalize_event_attendance_detailed``.

        Returns:
            Tuple of (number_of_rsvps_updated, error_message)
        """
        outcome = await self.finalize_event_attendance_detailed(
            event_id,
            organization_id,
            finalized_by=finalized_by,
            can_manage_training=can_manage_training,
        )
        return outcome.updated_count, outcome.error

    async def finalize_event_attendance_detailed(
        self,
        event_id: UUID | str,
        organization_id: UUID | str,
        finalized_by: UUID | str | None = None,
        can_manage_training: bool = False,
        require_training: bool = False,
    ) -> "FinalizeOutcome":
        """
        Finalize attendance: settle every attendee's credited time and close
        the event.

        When require_checkout is false (the default), members check in but never
        check out, leaving attendance_duration_minutes as NULL. This method
        calculates duration using: actual_end_time (if recorded) > end_datetime,
        minus the member's check-in time.

        On a Training event it also writes the members' training credit —
        this is the one place attendance becomes training records. See
        ``TrainingSessionService.record_event_attendance`` for what each kind
        of Training event credits; a Training event's attendance can only be
        finalized once the event has ended.

        Finalizing closes the event: the attendance-affecting writes are refused
        afterwards until ``reopen_event_attendance`` runs. Because of that lock
        this can only be reached on an open event, so any admin-hours entry it
        finds for one of these RSVPs is left over from an earlier cycle and is
        resynced to the corrected numbers rather than skipped.

        ``can_manage_training`` is the caller's training.manage, which the
        training pipeline requires before it will move program progress.
        ``require_training`` refuses, under the lock, an event that is no
        longer a Training event — for a caller that asked to credit training.
        """
        # Before the event: settling an imported sign-up takes them this way
        # round, and changing credit here weighs those sign-ups again.
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        outcome = FinalizeOutcome()
        self.last_finalize_outcome = outcome

        # populate_existing: sessions do not expire on commit, so End Event and
        # Record Times hand this method an Event already in the identity map.
        # Without it the lock would be taken but the stale object returned, and
        # a finalize that committed while this call waited would go unseen.
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = event_result.scalar_one_or_none()

        if not event:
            outcome.error = "Event not found"
            return outcome

        # Cancelling voided this event's credit; finalizing would write it back
        # for an event that did not happen.
        if event.is_cancelled:
            outcome.error = "Cannot finalize attendance for a cancelled event"
            return outcome

        if attendance_is_finalized(event):
            outcome.error = attendance_locked_error("finalizing attendance again")
            return outcome

        # Determine effective end time: actual_end_time takes priority
        effective_end = self.effective_end(event)
        if not effective_end:
            outcome.error = "Event has no end time"
            return outcome

        credits_training = self.event_credits_training(event)
        if require_training and not credits_training:
            outcome.error = "This event is no longer a Training event"
            return outcome
        training = None
        training_session = None
        pending_approvals: List[Any] = []
        if credits_training:
            # A class still running has no final roster or durations to credit.
            if datetime.now(dt_timezone.utc) < effective_end:
                outcome.error = (
                    "A training event's attendance can be finalized once the "
                    "event has ended"
                )
                return outcome
            # Local import: training_session_service imports this module.
            from app.services.training_session_service import TrainingSessionService

            training = TrainingSessionService(self.db)
            # Straight after the event lock, before any RSVP is read: event,
            # session, approvals, RSVPs is the order every writer takes.
            training_session, pending_approvals = (
                await training.lock_for_event_finalize(event, organization_id)
            )

        # A volunteer's time is kept on the event's signup sheet, and is
        # carried onto their RSVP as it is recorded. Run once more here, under
        # the lock, so the roster read below cannot miss a sheet check-in
        # whose own mirror failed, or one recorded before the request had an
        # event to credit (owner decision, 2026-11-24).
        await self._mirror_staffing_sheet(event, organization_id)

        # Two different sets, and conflating them is what left whole
        # categories of attendee uncredited:
        #
        #   `derivable` — checked in, never checked out, no duration yet. These
        #   are the rows finalize has to *compute* a duration for.
        #
        #   `attended`  — every checked-in row. These are the rows that have to
        #   reach the hours ledger, whether their duration was derived here,
        #   measured from a real check-out, or set by hand.
        #
        # Crediting only `derivable` meant a member who tapped out — or whom
        # End Event bulk-checked-out, which stamps checked_out_at on everyone
        # before this runs — was skipped by the query and never credited at
        # all. Reported by review on PR #1791; the miss predates the lock, but
        # the lock is what made it unrecoverable without a chief.
        #
        # One LOCKING read, with the derivable subset taken from it. The event
        # lock serializes the attendance writers, but under REPEATABLE READ a
        # plain SELECT answers from the snapshot this request took before it
        # waited for that lock (pitfall #27): an Edit Times save or a check-in
        # this finalize queued behind would be invisible to it, and credited
        # from the stale row. FOR UPDATE reads the committed rows, and
        # populate_existing makes the RSVPs End Event already loaded show them.
        attended_result = await self.db.execute(
            select(EventRSVP)
            .where(
                EventRSVP.event_id == str(event_id),
                EventRSVP.organization_id == str(organization_id),
                EventRSVP.checked_in.is_(True),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        attended = list(attended_result.scalars().all())
        rsvps = [
            r
            for r in attended
            if r.checked_out_at is None
            and r.override_duration_minutes is None
            and r.attendance_duration_minutes is None
        ]

        if not attended and not credits_training:
            # No member checked in — the ordinary shape of an open house or a
            # recruitment night, whose whole roster is guests. This return is
            # why the applicant advance below cannot live at the tail of this
            # method: the events most likely to carry prospective members are
            # exactly the ones that never reach it. (A Training event carries
            # on: an empty roster still has to take back credit an earlier
            # finalize gave.)
            await self._record_attendance_finalized(
                event, organization_id, finalized_by
            )
            await self._advance_prospects_after_finalize(event)
            await self._complete_request_after_finalize(event, finalized_by)
            return outcome

        # A tap-out after the end counts only to the end. The tap was clamped
        # to the end known when it landed; the end may since have moved either
        # way (an event that ran late and was ended later, an actual end
        # recorded after the fact, or the scheduled end extended past a tap it
        # had capped), so every tapped duration is settled again against the
        # final end. A member who left before it gets back exactly what they
        # tapped, and a manager's override stands.
        for rsvp in attended:
            if (
                rsvp.override_duration_minutes is not None
                or rsvp.override_check_in_at is not None
                or rsvp.override_check_out_at is not None
            ):
                continue
            tapped = self.tapped_minutes(event, rsvp, effective_end)
            if tapped is not None:
                rsvp.attendance_duration_minutes = tapped

        updated_count = 0
        for rsvp in rsvps:
            # Credit runs from the event's start, not from whenever the tap
            # landed — see _credited_check_in_time.
            check_in_time = self._credited_check_in_time(event, rsvp)
            if not check_in_time:
                continue

            duration_minutes = (effective_end - check_in_time).total_seconds() / 60
            duration_minutes = max(0, int(duration_minutes))
            rsvp.attendance_duration_minutes = duration_minutes
            updated_count += 1
        outcome.updated_count = updated_count

        # Close the event and credit the hours in the SAME transaction that
        # holds its row lock. Every attendance writer takes that lock too, so
        # one arriving mid-finalize blocks and then finds the event closed —
        # rather than committing a check-in between the roster read above and
        # the close, which left an attendee checked in, uncredited, and behind
        # a lock nobody could see a reason for. (A writer that committed
        # *before* this call took the lock is seen only because that roster
        # read is a locking one.)
        #
        # Crediting is inside the lock rather than after it, which is a
        # correction to the first cut of this: committing the close first
        # released the lock while the credit loop was still running off a
        # captured roster, so a reopen could land mid-loop and the stale writes
        # would then overwrite a correction — or recreate credit on an event
        # that had since been cancelled. Per-RSVP failures are already caught
        # and logged below, and a hard failure now rolls the whole finalize
        # back and leaves the event open, which is the honest outcome.
        self._stamp_attendance_finalized(event, finalized_by)

        credit = None
        if training is not None:
            credit = await training.record_event_attendance(
                event,
                training_session,
                pending_approvals,
                attended,
                effective_end,
                finalized_by,
                organization_id,
            )
            outcome.training_credit = True
            outcome.training_records_completed = credit.records_completed
            outcome.training_approval_pending = credit.approval_pending
            outcome.training_attendees_pending = credit.attendees_pending
            outcome.training_uncredited_names = list(credit.uncredited_names)
            outcome.training_attendees_uncredited = len(credit.uncredited_names)
            outcome.training_approval_id = credit.approval_id
            # Training events no longer credit admin hours. Entries an earlier
            # finalize wrote for this event (mapped before the rule, or re-typed
            # to training while reopened) would keep counting the same hours
            # the training records now hold, so they go.
            outcome.admin_hours_entries_removed = await AdminHoursService(
                self.db
            ).withdraw_unearned_event_entries(
                str(organization_id), event_id=str(event.id)
            )

        # Auto-credit event hours to admin hours categories via mappings.
        # A Training event is credited to training records above instead.
        admin_credited = [] if credits_training else attended
        for rsvp in admin_credited:
            try:
                await self.credit_admin_hours_for_rsvp(event, rsvp, effective_end)
            except DBAPIError:
                # A deadlock rolls back the whole transaction, taking the
                # credits already written and the close stamp with it.
                # Finalize must fail rather than go on and report success.
                raise
            except Exception:
                logger.exception("Failed to credit admin hours for RSVP {}", rsvp.id)

        # One commit closes the event and lands every credit together, then
        # releases the row lock. _record_attendance_finalized re-stamps (a
        # no-op), commits, and archives the validation prompt.
        await self._record_attendance_finalized(event, organization_id, finalized_by)
        if training is not None and credit is not None:
            await training.after_event_attendance_recorded(
                credit, organization_id, finalized_by, can_manage_training
            )
        await self._advance_prospects_after_finalize(event)
        await self._complete_request_after_finalize(event, finalized_by)

        return outcome

    async def _mirror_staffing_sheet(
        self, event: Event, organization_id: UUID | str
    ) -> None:
        """Carry the event's signup sheet attendance onto its RSVPs.

        Part of finalize's own transaction, under the event lock, and not
        swallowed: a volunteer left off the roster would be finalized without
        credit, behind a lock, which is the outcome finalize exists to prevent.
        """
        from app.services.outreach_sheet_credit import (
            event_sheet_id,
            sync_sheet_attendance,
        )

        sheet_id = await event_sheet_id(self.db, event)
        if sheet_id:
            await sync_sheet_attendance(self.db, sheet_id, str(organization_id))
            await self.db.flush()

    async def credit_admin_hours_for_rsvp(
        self, event: Event, rsvp: EventRSVP, effective_end: datetime
    ) -> int:
        """Write one attendee's credited time to the admin hours ledger.

        Shared by finalize and by the outreach sheet mirror
        (``outreach_sheet_credit``), so both credit an attendee by the same
        rules (pitfall #29). Always a resync: an entry already there for this
        RSVP is corrected in place, which is what makes a second call a no-op
        (pitfall #36). Returns the number of entries created or updated. The
        caller holds the event's row lock and commits.
        """
        # Same clamp as the duration: the window handed to admin hours has to
        # match the duration credited, or the two disagree on the record.
        check_in_time = self._credited_check_in_time(event, rsvp)
        # The same rule as training credit, so an explicit 0 override credits
        # nothing here either rather than falling through to the measured
        # minutes.
        duration = self.credited_minutes(event, rsvp, effective_end)
        if duration is not None and duration <= 0:
            # A correction to no credit has to reach the ledger like any other
            # correction: returning first left the credit an earlier finalize
            # wrote. Only attendance-derived entries go; one taken over by hand
            # is the member's or an officer's.
            await AdminHoursService(self.db).withdraw_unearned_event_entries(
                str(event.organization_id), rsvp_id=str(rsvp.id)
            )
            return 0
        if not check_in_time or duration is None:
            return 0
        check_out_time = self._credited_check_out_time(
            rsvp, check_in_time, effective_end
        )
        return await AdminHoursService(self.db).credit_event_attendance(
            organization_id=str(event.organization_id),
            user_id=str(rsvp.user_id),
            event_id=str(event.id),
            rsvp_id=str(rsvp.id),
            event_title=event.title or "Event",
            check_in_at=check_in_time,
            check_out_at=check_out_time,
            duration_minutes=duration,
            event_type=event.event_type.value if event.event_type else None,
            custom_category=event.custom_category,
            resync=True,
        )

    async def _complete_request_after_finalize(
        self, event: Event, finalized_by: UUID | str | None
    ) -> None:
        """Close the outreach request this event came from (owner decision,
        2026-11-20); see ``complete_request_for_finalized_event``.

        Runs after the close is durable and swallows its own failure, as the
        applicant advance beside it does: the attendance and credited hours
        are what finalizing is for, and a request left scheduled is one press
        of Mark completed away, now that its date has passed.
        """
        from app.services.event_request_service import (
            complete_request_for_finalized_event,
        )

        try:
            await complete_request_for_finalized_event(
                self.db, event, str(finalized_by) if finalized_by else None
            )
        except Exception:
            logger.exception(
                "Could not complete the request for finalized event {}", event.id
            )
            try:
                await self.db.rollback()
            except Exception:
                logger.exception("Rollback after that failure also failed")

    async def _advance_prospects_after_finalize(self, event: Event) -> None:
        """Move applicants this event's now-settled attendance clears.

        Called from both of ``finalize_event_attendance``'s exits rather than
        once at its tail, because the early "no member checked in" return is
        the ordinary path for the very events that carry applicants.

        Runs after the close is durable and swallows its own failures. The
        hours, the durations and the lock are what finalizing is for; an
        applicant who does not advance is recoverable — the nightly
        ``prospect_attendance_advance`` task re-attempts everyone still parked
        on a stage this event would clear, so a failure here costs a day rather
        than stranding somebody.
        """
        # Local import: guest_check_in_service imports this module.
        from app.services.guest_check_in_service import GuestCheckInService

        try:
            await GuestCheckInService(self.db).advance_prospects_for_settled_event(
                event
            )
        except Exception:
            logger.exception(
                "Could not advance prospective members for finalized event {}",
                event.id,
            )

    async def _revoke_event_attendance_credit(
        self,
        event_id: UUID | str,
        organization_id: UUID | str,
        event: Optional[Event] = None,
    ) -> List[Tuple[Any, Tuple[str, Optional[str]]]]:
        """Drop the admin-hours entries derived from this event's attendance.

        Reopening leaves the entries in place on the assumption that
        re-finalizing will resync them. A reopened event can instead be deleted
        or cancelled, and then that re-finalize never happens: deletion nulls
        both source ids (they are ``ondelete="SET NULL"``) and cancellation
        leaves them pointing at an event that did not happen, so every attendee
        keeps hours with no attendance behind them. Called from both paths.
        """
        rsvp_result = await self.db.execute(
            select(EventRSVP.id)
            .join(Event, Event.id == EventRSVP.event_id)
            .where(
                EventRSVP.event_id == str(event_id),
                Event.organization_id == str(organization_id),
            )
        )
        admin_hours = AdminHoursService(self.db)
        for rsvp_id in rsvp_result.scalars().all():
            await admin_hours.delete_event_attendance_entries(
                str(rsvp_id), str(organization_id)
            )
        # The same holds for the training credit a reopened Training event's
        # earlier finalize wrote. The caller reverses the program credit once
        # it has committed.
        if event is None:
            return []
        return await self._void_training_credit_before_removal([event], organization_id)

    async def _revoke_series_attendance_credit(
        self, events: List[Event], organization_id: UUID | str
    ) -> List[Tuple[Any, Tuple[str, Optional[str]]]]:
        """``_revoke_event_attendance_credit`` for occurrences cancelled or
        deleted together.

        The series doors voided the training credit and left the admin hours,
        so an occurrence that had been finalized and reopened kept every
        attendee's hours after it was cancelled or deleted with its series.
        """
        await AdminHoursService(self.db).delete_event_attendance_entries_for_events(
            [str(e.id) for e in events], str(organization_id)
        )
        return await self._void_training_credit_before_removal(events, organization_id)

    @staticmethod
    def _stamp_attendance_finalized(
        event: Event,
        finalized_by: UUID | str | None = None,
    ) -> None:
        """Mark the event closed, in memory only.

        Deliberately does not commit: the caller decides the transaction
        boundary, and for finalize that boundary matters. The close has to land
        in the same transaction that holds the event's row lock, or the lock is
        released before the state it was protecting is written and a concurrent
        check-in slips into the gap.
        """
        # Deep copy before reassigning: a shallow copy of a JSON column shares
        # nested references with SQLAlchemy's committed state, which can make
        # the reassignment a silent no-op (see CLAUDE.md pitfall #12).
        custom = copy.deepcopy(event.custom_fields or {})
        if not custom.get("attendance_finalized"):
            custom["attendance_finalized"] = True
            event.custom_fields = custom
        if event.attendance_finalized_at is None:
            event.attendance_finalized_at = datetime.now(dt_timezone.utc)
        # A finalize path with no acting user (the auto-finalize inside
        # record_actual_times, when it is reached without one) leaves the actor
        # NULL rather than attributing the close to nobody in particular.
        if finalized_by is not None and event.attendance_finalized_by is None:
            event.attendance_finalized_by = str(finalized_by)

    async def _record_attendance_finalized(
        self,
        event: Event,
        organization_id: UUID | str,
        finalized_by: UUID | str | None = None,
    ) -> None:
        """Durably record that attendance finalization ran for this event.

        ``attendance_finalized_at`` is the lock every attendance write checks.
        The ``custom_fields`` marker is written alongside it because the
        post-event validation reminder task keys off that marker — without it,
        finalizing before the task ever runs (end_event, record_actual_times
        auto-finalize, or the manual endpoint) still produces a stale "validate
        attendance" prompt later. Also archives any prompt already sent.
        """
        # Deep copy before reassigning: a shallow copy of a JSON column shares
        # nested references with SQLAlchemy's committed state, which can make
        # the reassignment a silent no-op (see CLAUDE.md pitfall #12).
        self._stamp_attendance_finalized(event, finalized_by)
        await self.db.commit()

        await NotificationsService(self.db).archive_related_notifications(
            organization_id,
            "event_validation",
            "event_id",
            event.id,
        )

    async def reopen_event_attendance(
        self,
        event_id: UUID | str,
        organization_id: UUID | str,
    ) -> Tuple[Optional[Event], Optional[str]]:
        """Reopen a finalized event so attendance can be corrected.

        Clears the lock and puts the derived state back the way finalize found
        it, so re-finalizing genuinely recomputes rather than rubber-stamping
        the old numbers:

        * Durations that finalize *derived* are cleared — the rows with a
          check-in, no check-out and no manual override. Finalize only fills a
          NULL duration, so leaving them set would mean a corrected end time
          changed nothing on the next finalize. End Event's bulk check-outs are
          cleared with them (see ``_clear_bulk_check_outs``). A duration
          measured from a member's own check-out, or set by hand as an
          override, is not derived and stays.
        * The ``attendance_finalized`` marker goes, so the post-event validation
          task can prompt again for an event that is open once more; the
          ``validation_notification_sent`` marker goes with it, or the task
          would consider itself already done and never re-prompt.

        Admin-hours entries are deliberately left in place. Re-finalizing
        resyncs them (see ``credit_event_attendance``), which keeps each entry's
        id, approval state and audit trail across the correction — deleting and
        recreating them would silently revoke approvals a supervisor gave.

        The caller is responsible for audit-logging who reopened it and why.
        """
        result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = result.scalar_one_or_none()

        if not event:
            return None, "Event not found"

        if not attendance_is_finalized(event):
            return None, "Attendance for this event is not finalized"

        now = datetime.now(dt_timezone.utc)
        if self.event_credits_training(event):
            # The session's finalized flag follows the event's lock, and an
            # approval still pending was issued against the numbers this
            # reopen exists to correct. Taken before the RSVPs: event,
            # session, approvals, RSVPs is the order every writer locks in.
            from app.services.training_session_service import TrainingSessionService

            await TrainingSessionService(self.db).reopen_for_event(
                event, organization_id, now
            )

        rsvp_result = await self.db.execute(
            select(EventRSVP).where(
                EventRSVP.event_id == str(event_id),
                EventRSVP.checked_in.is_(True),
                EventRSVP.checked_out_at.is_(None),
                EventRSVP.override_duration_minutes.is_(None),
            )
        )
        for rsvp in rsvp_result.scalars().all():
            rsvp.attendance_duration_minutes = None

        # End Event's bulk check-outs are derived too, though they carry a
        # check-out: each is stamped with the event's recorded end, so a
        # corrected end would otherwise change nobody's credit.
        await self._clear_bulk_check_outs(event, event.actual_end_time)

        event.attendance_finalized_at = None
        event.attendance_finalized_by = None

        # Deep copy before reassigning — a shallow copy of a JSON column shares
        # nested references with the committed state and the write can be a
        # silent no-op (CLAUDE.md pitfall #12).
        custom = copy.deepcopy(event.custom_fields or {})
        for marker in ("attendance_finalized", "validation_notification_sent"):
            custom.pop(marker, None)
        event.custom_fields = custom

        event.updated_at = now

        await self.db.commit()

        # Re-read rather than refresh(): the endpoint serializes what this
        # returns through _build_event_response, which reads location_obj, and
        # the fetch above carries no eager loads on purpose — the row lock is
        # for the event row alone. Left lazy, that read is IO outside the
        # greenlet context and raises MissingGreenlet, which surfaced as a 500
        # on reopening any event that has a location; events with no
        # location_id short-circuit on the NULL FK and appeared to work.
        reloaded = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .options(selectinload(Event.location_obj))
        )
        event = reloaded.scalar_one_or_none()
        if not event:
            # Deleted between the commit and this read. The reopen stands;
            # there is simply nothing left to serialize.
            return None, "Event not found"

        return event, None

    async def _clear_bulk_check_outs(
        self, event: Event, bulk_end: Optional[datetime]
    ) -> None:
        """Undo End Event's bulk check-out so finalize derives those members.

        End Event stamps one instant as both the event's ``actual_end_time``
        and every open attendee's ``checked_out_at``, with a duration measured
        to it. That duration is the measured tier of ``credited_minutes``, so
        while it stands a corrected end time changes nobody's credit — an
        officer who pressed End Event two hours late could not take the two
        hours back. A row whose check-out matches ``bulk_end`` exactly is one
        of those; a member's own check-out, or a manual override, is left.
        """
        end = self._as_utc(bulk_end)
        if end is None:
            return
        result = await self.db.execute(
            select(EventRSVP).where(
                EventRSVP.event_id == str(event.id),
                EventRSVP.organization_id == str(event.organization_id),
                EventRSVP.checked_in.is_(True),
                EventRSVP.checked_out_at.is_not(None),
                EventRSVP.override_duration_minutes.is_(None),
            )
        )
        for rsvp in result.scalars().all():
            # Compared in Python: MySQL hands the column back naive.
            if self._as_utc(rsvp.checked_out_at) == end:
                rsvp.checked_out_at = None
                rsvp.attendance_duration_minutes = None

    async def end_event(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        ended_by: UUID | str | None = None,
        can_manage_training: bool = False,
    ) -> Tuple[Optional[Event], int, Optional[str]]:
        """
        End an in-progress event: record actual_end_time as now,
        bulk-checkout all checked-in members, and finalize attendance.

        Returns:
            Tuple of (event, checked_out_count, error_message)
        """
        # Whole seconds: MySQL DATETIME(0) *rounds* a fraction, so 12:00:00.7
        # is stored as 12:00:01 — an end time a second in the future, which
        # the finalize below reads back and refuses as "the event has not
        # ended yet". Flooring keeps every stored stamp at or before the clock.
        now = datetime.now(dt_timezone.utc).replace(microsecond=0)

        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .options(selectinload(Event.location_obj))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = event_result.scalar_one_or_none()

        if not event:
            return None, 0, "Event not found"

        if event.is_cancelled:
            return None, 0, "Cannot end a cancelled event"

        if attendance_is_finalized(event):
            return None, 0, attendance_locked_error("ending the event")

        if event.actual_end_time:
            return None, 0, "Event has already ended"

        # The page offers End Event only while the event runs; the route had
        # no such check. An end at or before the start is the pair
        # record_actual_times refuses, and the finalize below would credit
        # every early check-in zero minutes and lock the roster.
        started_at = self._as_utc(event.actual_start_time or event.start_datetime)
        if started_at is not None and now <= started_at:
            return None, 0, "Cannot end an event that has not started yet"

        # Record actual start time if not already set
        if not event.actual_start_time:
            event.actual_start_time = event.start_datetime

        event.actual_end_time = now
        event.updated_at = now

        # Bulk-checkout all checked-in members who haven't checked out
        rsvp_result = await self.db.execute(
            select(EventRSVP).where(
                EventRSVP.event_id == str(event_id),
                EventRSVP.checked_in.is_(True),
                EventRSVP.checked_out_at.is_(None),
            )
        )
        rsvps = list(rsvp_result.scalars().all())

        for rsvp in rsvps:
            rsvp.checked_out_at = now
            # Stamp the duration here too. Finalize derives one only for rows
            # that have no check-out, and this loop has just given every one of
            # them a check-out — so without this the bulk-checked-out crew ends
            # the event with no duration and no hours credited, which is
            # exactly what ending an event is supposed to record.
            if rsvp.attendance_duration_minutes is None:
                check_in_time = self._credited_check_in_time(event, rsvp)
                if check_in_time:
                    minutes = (now - check_in_time).total_seconds() / 60
                    rsvp.attendance_duration_minutes = max(0, int(minutes))

        await self.db.commit()
        await self.db.refresh(event)

        # Finalize attendance durations
        # The detailed outcome stays on last_finalize_outcome for the endpoint.
        await self.finalize_event_attendance(
            event_id,
            organization_id,
            finalized_by=ended_by,
            can_manage_training=can_manage_training,
        )

        return event, len(rsvps), None

    async def get_qr_check_in_data(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        user_id: UUID | str | None = None,
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """
        Get QR code check-in data for an event

        Returns check-in URL and validates that the event is within the valid
        check-in window based on the event's check_in_window_type settings
        (same logic as self_check_in).

        ``user_id`` is the member who scanned. When given, the answer carries
        that member's own check-in and check-out times so the page can offer
        check-out to someone already checked in; without it both are None.

        Returns: (data_dict, error_message)
        """
        # Get event with location and organization (for timezone)
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .options(selectinload(Event.location_obj))
        )
        event = event_result.scalar_one_or_none()

        # A draft is not announced yet, so its QR payload (title, description,
        # location, times) is not served, and a scan of it is not recorded.
        # Self-check-in refuses a draft too, so there is nothing to scan into.
        if not event or event.is_draft:
            return None, "Event not found"

        if event.is_cancelled:
            return None, "Event has been cancelled"

        # Refuse the QR payload outright rather than letting a member scan into
        # a self-check-in the lock will reject a tap later.
        if attendance_is_finalized(event):
            return None, attendance_locked_error("check-in")

        # Fetch organization timezone for display
        org_result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        org = org_result.scalar_one_or_none()
        org_timezone = org.timezone if org else None

        # `is_valid` is the strict on-time window, kept for the "Check-in Not
        # Available" time-range display. `_validate_check_in_window` is the
        # actual gate self_check_in enforces, and admits a Flexible/Window
        # tap up to an hour early with a notice -- can_check_in mirrors that,
        # so the button renders whenever a tap would actually succeed.
        now = datetime.now(dt_timezone.utc)
        check_in_start, check_in_end = self._get_check_in_window(event)
        is_valid = check_in_start <= now <= check_in_end
        can_check_in, _early_error, _early_notice = self._validate_check_in_window(
            event, now, org_timezone
        )

        location_name = None
        if event.location_obj:
            location_name = event.location_obj.name

        # The same test finalize applies (pitfall #29): every Training event's
        # attendance becomes a training record when it is finalized, session or
        # not. Whether an officer must approve it first is the session's call.
        records_training = self.event_credits_training(event)
        training_requires_approval = False
        if records_training:
            session_result = await self.db.execute(
                select(TrainingSession.require_completion_confirmation).where(
                    TrainingSession.event_id == event.id,
                    TrainingSession.organization_id == str(organization_id),
                )
            )
            training_requires_approval = bool(session_result.scalars().first())

        user_checked_in_at: Optional[datetime] = None
        user_checked_out_at: Optional[datetime] = None
        if user_id is not None:
            own_result = await self.db.execute(
                select(EventRSVP.checked_in, EventRSVP.checked_in_at)
                .add_columns(EventRSVP.checked_out_at)
                .where(EventRSVP.event_id == str(event.id))
                .where(EventRSVP.user_id == str(user_id))
                .where(EventRSVP.organization_id == str(organization_id))
            )
            own = own_result.first()
            if own is not None and own.checked_in and own.checked_in_at:
                user_checked_in_at = own.checked_in_at
                user_checked_out_at = own.checked_out_at

        return {
            "event_id": str(event.id),
            "event_name": event.title,
            "event_type": event.event_type.value if event.event_type else None,
            "event_description": event.description,
            "start_datetime": event.start_datetime.replace(tzinfo=None).isoformat()
            + "Z",
            "end_datetime": event.end_datetime.replace(tzinfo=None).isoformat() + "Z",
            "actual_end_time": (
                (event.actual_end_time.replace(tzinfo=None).isoformat() + "Z")
                if event.actual_end_time
                else None
            ),
            "check_in_start": check_in_start.replace(tzinfo=None).isoformat() + "Z",
            "check_in_end": check_in_end.replace(tzinfo=None).isoformat() + "Z",
            "is_valid": is_valid,
            "can_check_in": can_check_in,
            "has_ended": now > (self.effective_end(event) or now),
            "location": event.location,
            "location_id": str(event.location_id) if event.location_id else None,
            "location_name": location_name,
            "require_checkout": event.require_checkout or False,
            "timezone": org_timezone,
            # The QR page decides from this whether to show the guest code and
            # offer to print it; left out, the schema's False told every manager
            # guest check-in was off. The token itself is not here: it is a
            # credential, served only to events.manage by the guest-link route.
            "allow_guest_check_in": bool(event.allow_guest_check_in),
            "records_training": records_training,
            "training_requires_approval": training_requires_approval,
            "user_checked_in_at": (
                user_checked_in_at.replace(tzinfo=None).isoformat() + "Z"
                if user_checked_in_at
                else None
            ),
            "user_checked_out_at": (
                user_checked_out_at.replace(tzinfo=None).isoformat() + "Z"
                if user_checked_out_at
                else None
            ),
        }, None

    # A self check-in this far ahead of the scheduled start is worth putting in
    # front of the event's manager. Below it, an early tap is somebody walking
    # through the door as the event begins, and listing those would bury the
    # one that matters under a page of "2 minutes early".
    EARLY_CHECK_IN_WARNING_MINUTES = 10

    @staticmethod
    def _as_utc(value: Optional[datetime]) -> Optional[datetime]:
        """Treat a naive datetime as UTC.

        MySQL DATETIME carries no offset, so a value read back through
        DateTime(timezone=True) arrives naive; subtracting it from an aware one
        raises TypeError.
        """
        if value is None:
            return None
        return value if value.tzinfo else value.replace(tzinfo=dt_timezone.utc)

    @classmethod
    def _forget_sent_reminders_if_moved(
        cls, event: Event, old_start: Optional[datetime]
    ) -> None:
        """Let reminders go out again for an event whose start moved.

        ``reminders_sent`` lists the reminder intervals already sent, and the
        reminder task skips those. They were sent for the old time, so after a
        move members would get no reminder for the new one (workflow review
        W80-16; owner decision 2026-11-08: reset whenever the start moves,
        accepting that a small correction may send a reminder twice). The
        outreach roles-still-open marker goes for the same reason: that
        reminder counts down to the start. The others record things that
        happened, not a time. Deep-copied before reassigning (CLAUDE.md
        pitfall #12).
        """
        if cls._as_utc(event.start_datetime) == cls._as_utc(old_start):
            return
        custom = event.custom_fields or {}
        timed = [key for key in TIMED_REMINDER_MARKERS if key in custom]
        if not timed:
            return
        updated = copy.deepcopy(custom)
        for key in timed:
            updated.pop(key)
        event.custom_fields = updated

    @staticmethod
    def _with_own_lifecycle_markers(
        event: Event, incoming: Optional[Dict[str, Any]]
    ) -> Optional[Dict[str, Any]]:
        """A ``custom_fields`` replacement carrying this row's own lifecycle
        markers and nobody else's.

        The column is replaced whole, but the markers belong to the row they
        were written on. Dropping them would strip ``attendance_finalized``
        while the column keeps the event locked, and the post-event validation
        task, which reads only the marker, would nag about an event nobody can
        edit. Copying them in is worse: the edit form echoes what it loaded,
        and a series save writes the anchor's onto every occurrence, so an open
        event would be locked through the legacy marker with no Reopen offered,
        because the event page reads the column.
        """
        own = {
            key: copy.deepcopy(value)
            for key, value in (event.custom_fields or {}).items()
            if key in EVENT_LIFECYCLE_CUSTOM_FIELD_KEYS
        }
        if incoming is None and not own:
            return None
        merged = {
            key: copy.deepcopy(value)
            for key, value in (incoming or {}).items()
            if key not in EVENT_LIFECYCLE_CUSTOM_FIELD_KEYS
        }
        merged.update(own)
        return merged

    @classmethod
    def _minutes_before_start(cls, event: Event, moment: datetime) -> Optional[int]:
        """Whole minutes between ``moment`` and the event's scheduled start.

        None when the moment is at or after the start, so the column reads as
        "not early" rather than as zero — a stored 0 and an absent value would
        otherwise be indistinguishable in every query that filters on it.
        """
        scheduled_start = cls._as_utc(event.start_datetime)
        if scheduled_start is None:
            return None
        moment_utc = cls._as_utc(moment)
        if moment_utc is None:
            return None
        minutes = int((scheduled_start - moment_utc).total_seconds() / 60)
        return minutes if minutes > 0 else None

    @staticmethod
    def event_credits_training(event: Event) -> bool:
        """Whether finalizing this event's attendance writes training records.

        Every Training-type event does, with or without a training session
        attached: the session only decides what the record is filed under and
        whether an officer must approve it first. The self check-in page reads
        this to tell a member their attendance will be recorded (pitfall #29),
        so the two cannot disagree.
        """
        flag: bool = event.event_type == EventType.TRAINING
        return flag

    @classmethod
    def effective_end(cls, event: Event) -> Optional[datetime]:
        """When the event's attendance stops counting: the recorded actual end,
        else the scheduled one, as a UTC-aware datetime."""
        return cls._as_utc(event.actual_end_time or event.end_datetime)

    @classmethod
    def credited_minutes(
        cls,
        event: Event,
        rsvp: EventRSVP,
        effective_end: Optional[datetime],
    ) -> Optional[int]:
        """Minutes of attendance this member is credited with.

        The precedence the department agreed for training credit:

        1. A manager's override (Edit Times writes one from the two times it
           is given). An explicit override of 0 means no credit and is honoured
           as such — ``is not None``, not truthiness, or a 0 would fall through
           to the member's measured time. A correction to one time stores no
           minutes, and is measured here from it and the other credited time
           (``override_span``).
        2. The measured duration — a real check-out, or End Event's bulk
           check-out — which is ``attendance_duration_minutes`` once set.
           Finalize also stores the duration it derives there, so after the
           derive loop this tier covers every checked-in row without an
           override.
        3. Derived: from the credited check-in (early taps clamped to the
           event's start) to the event's effective end.

        None when there is nothing to measure from — no credited check-in, or
        no end.
        """
        measured = cls.measured_minutes(event, rsvp, effective_end)
        if measured is not None:
            return measured
        start = cls._credited_check_in_time(event, rsvp)
        end = cls._as_utc(effective_end)
        if start is None or end is None:
            return None
        return max(0, int((end - start).total_seconds() / 60))

    @classmethod
    def measured_minutes(
        cls,
        event: Event,
        rsvp: EventRSVP,
        effective_end: Optional[datetime],
    ) -> Optional[int]:
        """Tiers 1 and 2 of ``credited_minutes``: the minutes a member has
        been corrected or measured to, without the span to the event's end
        that tier 3 assumes for a member still checked in.

        A correction to one time is measured from it and the member's other
        tap (``override_span``), ahead of the tapped duration it corrects.
        The roster shows this, so it reads what finalize will credit.
        """
        if rsvp.override_duration_minutes is not None:
            return max(0, int(rsvp.override_duration_minutes))
        span = cls.override_span(event, rsvp, effective_end)
        if span is not None:
            return span
        # A tap-out is stored capped at the end known when it landed; finalize
        # measures it again against the end it finalizes with, and so does
        # this, or the roster understates a member after the end is extended.
        tapped = cls.tapped_minutes(event, rsvp, effective_end)
        if tapped is not None:
            return tapped
        if rsvp.attendance_duration_minutes is not None:
            return max(0, int(rsvp.attendance_duration_minutes))
        return None

    @classmethod
    def tapped_minutes(
        cls,
        event: Event,
        rsvp: EventRSVP,
        effective_end: Optional[datetime],
    ) -> Optional[int]:
        """Minutes from the credited check-in to the member's own check-out,
        counted only to ``effective_end``, floored at 0. None without a
        check-out or a credited check-in. Finalize stores this for every
        tapped row without an override; the roster reports it before then.
        """
        tap = cls._as_utc(rsvp.checked_out_at)
        if tap is None:
            return None
        check_in_time = cls._credited_check_in_time(event, rsvp)
        if check_in_time is None:
            return None
        counted_to = cls.counted_check_out(tap, effective_end)
        return max(0, int((counted_to - check_in_time).total_seconds() / 60))

    @staticmethod
    def event_training_record_query(
        organization_id: Any,
        user_id: Any,
        event_id: Any,
        *,
        adopt_course_name: Optional[str] = None,
        dates: Optional[List[date]] = None,
        lock: bool = False,
    ):
        """The select that finds a member's training record for an event.

        The record this event's finalize wrote carries ``source_event_id``,
        and that is the whole key: title edits, a moved start and a manual
        record with the same name cannot confuse it.

        ``adopt_course_name`` (session-backed events only) also matches a row
        written before the source existed — the in-progress record a member's
        own check-in starts, or one a pre-upgrade finalize completed — by the
        course name and the event's day, as every writer used to. A CANCELLED
        row is never adopted: it is a voided credit, not a live one. Sourced
        rows sort first so an adopted duplicate can never win.

        ``lock`` makes it a locking read. Under REPEATABLE READ a plain read
        answers from the transaction's first snapshot, which predates the
        event lock the caller took, and would miss a row a concurrent check-in
        committed in between.
        """
        condition = TrainingRecord.source_event_id == str(event_id)
        if adopt_course_name:
            day_dates = list(dates or [])
            condition = or_(
                condition,
                and_(
                    TrainingRecord.source_event_id.is_(None),
                    TrainingRecord.course_name == adopt_course_name,
                    TrainingRecord.status != TrainingStatus.CANCELLED,
                    or_(
                        TrainingRecord.scheduled_date.in_(day_dates),
                        TrainingRecord.completion_date.in_(day_dates),
                    ),
                ),
            )
        query = (
            select(TrainingRecord)
            .where(
                TrainingRecord.organization_id == str(organization_id),
                TrainingRecord.user_id == str(user_id),
                condition,
            )
            .order_by(
                TrainingRecord.source_event_id.is_(None).asc(),
                TrainingRecord.completion_date.is_(None).desc(),
            )
        )
        return query.with_for_update() if lock else query

    @classmethod
    def _credited_check_out_time(
        cls,
        rsvp: EventRSVP,
        check_in_time: datetime,
        effective_end: datetime,
    ) -> datetime:
        """The end of the window an admin-hours entry records.

        A manager's corrected check-out wins over the tap it corrects, the same
        order ``TrainingSessionService._resync_admin_hours`` already uses. The
        window has to agree with the credited duration: an entry stamped with
        the original check-out beside the override's minutes reads as a
        contradiction, and editing it later recomputes the minutes from the
        wrong window. A check-out at or before the check-in cannot bound a
        window, so the tap (or the event's end) is used instead.
        """
        override = cls._as_utc(rsvp.override_check_out_at)
        if override is not None and override > check_in_time:
            return override
        tap = cls._as_utc(rsvp.checked_out_at)
        if tap is None:
            return effective_end
        return cls.counted_check_out(tap, effective_end)

    @classmethod
    def override_span(
        cls,
        event: Event,
        rsvp: EventRSVP,
        effective_end: Optional[datetime],
    ) -> Optional[int]:
        """Minutes credited by a manager's corrected time or times.

        From the credited check-in (the override, else the tap clamped to the
        event's start) to the credited check-out (the override, else the tap
        clamped to ``effective_end``), floored at 0. None when no time is
        overridden, or when the other end is unknown: a corrected check-in
        for a member still checked in runs to the end, like any other.
        """
        override_out = cls._as_utc(rsvp.override_check_out_at)
        if rsvp.override_check_in_at is None and override_out is None:
            return None
        start = cls._credited_check_in_time(event, rsvp)
        end = override_out
        if end is None:
            tap = cls._as_utc(rsvp.checked_out_at)
            if tap is None:
                return None
            end = cls.counted_check_out(tap, effective_end)
        if start is None:
            return None
        return max(0, int((end - start).total_seconds() / 60))

    @classmethod
    def counted_check_out(
        cls, tap: datetime, effective_end: Optional[datetime]
    ) -> datetime:
        """Where a member's own check-out stops counting: the tap, or the
        event's end if they tapped out after it.

        The other end of the clamp ``_credited_check_in_time`` puts on an early
        tap (owner decision 2026-12-15). A member who leaves partway through is
        credited to when they left; one who lingers, or forgets until the car
        park, is credited to the end. A manager's override is not a tap and is
        never clamped.
        """
        tap = cls._as_utc(tap) or tap
        end = cls._as_utc(effective_end)
        return min(tap, end) if end is not None else tap

    @classmethod
    def credited_check_out_time(
        cls, event: Event, rsvp: EventRSVP
    ) -> Optional[datetime]:
        """The check-out this member is credited to, for display.

        The override if a manager set one, otherwise the member's own tap
        clamped back to the event's end (``counted_check_out``); None when they
        have not checked out. The Edit Times dialog pre-fills it: an override
        is never clamped, so pre-filling a tap after the end turned an
        unchanged save into credit for the minutes past it (pitfall #29).
        """
        override = cls._as_utc(rsvp.override_check_out_at)
        if override is not None:
            return override
        tap = cls._as_utc(rsvp.checked_out_at)
        if tap is None:
            return None
        return cls.counted_check_out(tap, cls.effective_end(event))

    @classmethod
    def credited_check_in_time(
        cls, event: Event, rsvp: EventRSVP
    ) -> Optional[datetime]:
        """The check-in this member is credited from, for display.

        Reported on the RSVP so the Edit Times dialog can pre-fill it. Left to
        re-derive it, the dialog pre-filled the raw tap, and saving it unchanged
        turned an early check-in into an override, which is never clamped
        (pitfall #29: the screen reports what the backend decided).
        """
        return cls._credited_check_in_time(event, rsvp)

    @classmethod
    def _credited_check_in_time(
        cls, event: Event, rsvp: EventRSVP
    ) -> Optional[datetime]:
        """When this member's attendance starts counting.

        A training runs from the moment it started: the recorded actual start,
        else the scheduled one (``credit_start``). Somebody who
        taps their ID card in the parking lot forty minutes early was not being
        trained for those forty minutes, and crediting them inflates the hours
        that flow on to training records, admin hours categories and every
        compliance report built on top of them. So a self-recorded check-in is
        clamped forward to that start; a late one is left alone, since
        arriving late really does mean less time.

        A manager's ``override_check_in_at`` is honoured verbatim and never
        clamped. That is the escape hatch for the case the clamp gets wrong —
        volunteers who genuinely were setting up an hour before the doors
        opened — and it is a deliberate act by somebody accountable for it,
        which a tap is not.
        """
        override = cls._as_utc(rsvp.override_check_in_at)
        if override:
            return override
        return cls._credited_tap_check_in_time(event, rsvp)

    @classmethod
    def _credited_tap_check_in_time(
        cls, event: Event, rsvp: EventRSVP
    ) -> Optional[datetime]:
        """The member's own check-in as credited, ignoring any override: the
        tap clamped forward to the event's start (see
        ``_credited_check_in_time``)."""
        checked_in_at = cls._as_utc(rsvp.checked_in_at)
        if checked_in_at is None:
            return None

        # The event's start, or for a signup-sheet volunteer at an event with a
        # setup time the earlier arrival time they were asked to work from
        # (owner decision, 2026-12-17).
        counted_from = credited_from(event, rsvp)
        if counted_from is None:
            return checked_in_at
        return max(checked_in_at, counted_from)

    @staticmethod
    def _get_check_in_window(
        event: Event,
    ) -> Tuple[datetime, datetime]:
        """
        Calculate the check-in window boundaries based on event settings.

        Returns: (check_in_start, check_in_end) — both UTC-aware datetimes.
        """
        check_in_window_type = event.check_in_window_type or CheckInWindowType.FLEXIBLE

        def _ensure_utc(dt: datetime) -> datetime:
            """Attach UTC tzinfo to naive datetimes from the database."""
            return dt.replace(tzinfo=dt_timezone.utc) if dt.tzinfo is None else dt

        if check_in_window_type == CheckInWindowType.FLEXIBLE:
            minutes_before = (
                event.check_in_minutes_before
                if event.check_in_minutes_before is not None
                else 60
            )
            check_in_start = _ensure_utc(event.start_datetime) - timedelta(
                minutes=minutes_before
            )
            check_in_end = _ensure_utc(
                event.actual_end_time if event.actual_end_time else event.end_datetime
            )

        elif check_in_window_type == CheckInWindowType.STRICT:
            check_in_start = _ensure_utc(
                event.actual_start_time
                if event.actual_start_time
                else event.start_datetime
            )
            check_in_end = _ensure_utc(
                event.actual_end_time if event.actual_end_time else event.end_datetime
            )

        else:  # WINDOW type
            minutes_before = (
                event.check_in_minutes_before
                if event.check_in_minutes_before is not None
                else 15
            )
            minutes_after = (
                event.check_in_minutes_after
                if event.check_in_minutes_after is not None
                else DEFAULT_WINDOW_CHECK_IN_MINUTES_AFTER
            )
            check_in_start = _ensure_utc(event.start_datetime) - timedelta(
                minutes=minutes_before
            )
            check_in_end = _ensure_utc(event.end_datetime) + timedelta(
                minutes=minutes_after
            )

        return check_in_start, check_in_end

    def _validate_check_in_window(
        self, event: Event, now: datetime, tz_name: Optional[str] = None
    ) -> Tuple[bool, Optional[str], Optional[str]]:
        """
        Validate whether check-in is allowed for the event's check-in window.

        Window-type policy:
        - STRICT is a hard gate by design — no check-in before the window opens.
        - FLEXIBLE / WINDOW allow a check-in up to one hour before the official
          window and return an informational notice telling the member when the
          window (set by the event creator) begins.
        - A check-in after the window has closed is never self-served; it
          requires an event organizer to record it (via the manager override).

        Returns: (is_allowed, error_message, notice). On a blocked attempt the
        error is set and notice is None; on an allowed-but-early attempt the
        error is None and notice carries the user-facing window message.
        """
        check_in_start, check_in_end = self._get_check_in_window(event)
        window_type = event.check_in_window_type or CheckInWindowType.FLEXIBLE

        def _local_time(dt: datetime) -> str:
            """Format a UTC datetime as 'HH:MM AM/PM TZ' in the org's timezone."""
            utc_dt = dt if dt.tzinfo else dt.replace(tzinfo=dt_timezone.utc)
            if tz_name:
                try:
                    local = utc_dt.astimezone(ZoneInfo(tz_name))
                    return f"{local.strftime('%I:%M %p')} {local.strftime('%Z')}"
                except Exception:
                    # Misconfigured org timezone — fall back to UTC rather than
                    # 500-ing the check-in window message.
                    pass
            return f"{utc_dt.strftime('%I:%M %p')} UTC"

        if now < check_in_start:
            opens_at = _local_time(check_in_start)
            earliest_flexible_check_in = check_in_start - timedelta(hours=1)
            if (
                window_type == CheckInWindowType.STRICT
                or now < earliest_flexible_check_in
            ):
                # Strict events have no grace period. Flexible/window events
                # retain the kiosk's one-hour early-arrival grace, but cannot
                # be checked into arbitrarily far in advance.
                return (
                    False,
                    f"Check-in is not available yet. Opens at {opens_at}.",
                    None,
                )
            # Flexible / window events: let the member check in early, but tell
            # them when the official window the organizer configured starts.
            return (
                True,
                None,
                f"You're a bit early. The official check-in window for this "
                f"event opens at {opens_at}.",
            )

        if now > check_in_end:
            return (
                False,
                f"{CHECK_IN_CLOSED_PREFIX} Ask an event organizer to "
                "record a late check-in.",
                None,
            )

        return True, None, None

    async def self_check_in(
        self,
        event_id: UUID | str,
        user_id: UUID | str,
        organization_id: UUID | str,
        is_checkout: bool = False,
        override: bool = False,
    ) -> Tuple[Optional[EventRSVP], Optional[str], Optional[str]]:
        """
        Allow a user to check themselves in or out via QR code

        Args:
            event_id: Event ID
            user_id: User ID
            organization_id: Organization ID
            is_checkout: True if this is a check-out request

        Returns: (rsvp, error_message, notice). ``notice`` is a non-blocking,
        user-facing message (e.g. an early check-in succeeded but the official
        window opens later); it is None unless such a case applies.
        """
        # Get event
        event_result = await self.db.execute(
            select(Event)
            .where(Event.id == str(event_id))
            .where(Event.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        event = event_result.scalar_one_or_none()

        if not event:
            return None, "Event not found", None

        # EV-6 refuses an RSVP to a draft; a check-in creates one, so it is
        # refused for the same reason (QR scan, NFC tap and kiosk alike).
        if event.is_draft:
            return None, "Cannot check in to an unpublished event", None

        if event.is_cancelled:
            return None, "Event has been cancelled", None

        # Checkout is refused alongside check-in: finalize already credited a
        # duration for anyone who never tapped out, so a late checkout would be
        # writing a second answer over one the ledger has already spent.
        if attendance_is_finalized(event):
            return None, attendance_locked_error("check-in"), None

        # Verify user belongs to organization
        user_result = await self.db.execute(
            select(User)
            .where(User.id == str(user_id))
            .where(User.organization_id == str(organization_id))
        )
        user = user_result.scalar_one_or_none()

        if not user:
            return None, "User not found in organization", None

        # Checking in is attendance; checking out only records when a member
        # who is already there left, so a suspension that lands mid-event (or
        # a switch turned off since) must not stop their departure being
        # recorded and their hours being measured from it.
        if not is_checkout and not await may_attend_events(self.db, user):
            return None, SUSPENDED_FROM_EVENTS, None
        if not is_checkout:
            stopped = await self._clearance_stops(event, user, organization_id)
            if stopped:
                return None, stopped, None

        # Soft pipeline phase gate — warn (overridable) when checking in to a
        # session ahead of the member's current phase. Not applied on checkout.
        if not is_checkout and not override:
            phase_warning = await self._evaluate_session_phase_warning(event, user_id)
            if phase_warning:
                return None, PHASE_GATE_PREFIX + phase_warning, None

        # Get organization timezone for user-facing messages
        org_result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        org = org_result.scalar_one_or_none()
        tz_name = org.timezone if org else None

        now = datetime.now(dt_timezone.utc)

        # A window event keeps check-in open for a while after the end, for a
        # late arrival to be recorded. Leaving is over when the event is
        # (EV2-9), as on the other two window types; a member who never tapped
        # out is credited to the end when attendance is finalized.
        ends_at = self.effective_end(event)
        if is_checkout and ends_at is not None and now > ends_at:
            return None, CHECK_OUT_CLOSED, None

        # Validate check-in window (may allow an early check-in with a notice)
        is_valid, error_msg, notice = self._validate_check_in_window(
            event, now, tz_name
        )
        if not is_valid:
            return None, error_msg, None

        # Get or create RSVP
        rsvp_result = await self.db.execute(
            select(EventRSVP)
            .where(EventRSVP.event_id == str(event_id))
            .where(EventRSVP.user_id == str(user_id))
        )
        rsvp = rsvp_result.scalar_one_or_none()
        earlier = rsvp.status if rsvp else None

        if not rsvp:
            if is_checkout:
                return None, "Cannot check out without checking in first", None

            # Auto-create RSVP when checking in
            rsvp = EventRSVP(
                organization_id=organization_id,
                event_id=event_id,
                user_id=user_id,
                status=RSVPStatus.GOING,
                guest_count=0,
                responded_at=datetime.now(dt_timezone.utc),
            )
            self.db.add(rsvp)

        # Handle check-out
        if is_checkout:
            if not rsvp.checked_in:
                return None, "You are not checked in to this event", None

            if rsvp.checked_out_at:
                return None, "You have already checked out of this event", None

            rsvp.checked_out_at = now

            # Calculate attendance duration, credited from the scheduled start
            # rather than from an early tap (see _credited_check_in_time), and
            # to the event's end rather than a late one (counted_check_out). A
            # member who tapped in forty minutes early and out on time attended
            # the event, not the parking lot.
            check_in_time = self._credited_check_in_time(event, rsvp)
            if check_in_time:
                counted_to = self.counted_check_out(now, self.effective_end(event))
                duration = (counted_to - check_in_time).total_seconds() / 60
                rsvp.attendance_duration_minutes = max(0, int(duration))

            await self.db.commit()
            await self.db.refresh(rsvp)

            return rsvp, None, None

        # Handle check-in
        if rsvp.checked_in:
            # Already checked in - return special message to prompt for checkout
            return rsvp, "ALREADY_CHECKED_IN", None

        rsvp.checked_in = True
        await mark_present(self.db, event, rsvp, earlier)
        rsvp.checked_in_at = now
        # Record how far ahead of the scheduled start this landed, so the
        # event's manager is shown who tapped in early instead of having to
        # compare timestamps by eye. Deliberately a snapshot of what was true
        # at the tap: it is an observation about when the member arrived, not a
        # value to recompute if the organizer later moves the event.
        rsvp.early_check_in_minutes = self._minutes_before_start(event, now)

        # The training placeholder goes in with the check-in, while this
        # transaction still holds the event lock. Written after the commit, it
        # raced a finalize that could land in between and then found nothing
        # to void, leaving the member "in progress" on a closed event.
        # Flushed first so the savepoint it uses covers only the placeholder.
        await self.db.flush()
        await self._auto_create_training_record(event, rsvp, user_id, organization_id)

        await self.db.commit()
        await self.db.refresh(rsvp)

        return rsvp, None, notice

    async def _auto_create_training_record(
        self,
        event: Event,
        rsvp: EventRSVP,
        user_id: UUID | str,
        organization_id: UUID | str,
    ) -> None:
        """
        Start an in-progress training record when a member checks in to a
        training session with auto_create_records enabled.

        Runs inside the check-in's transaction, under its event lock, in a
        savepoint; never commits. Any failure unwinds the placeholder alone and
        is logged — the check-in still commits, and a record the member lacks
        is written by finalize regardless.
        """
        if event.event_type != EventType.TRAINING:
            return

        try:
            async with self.db.begin_nested():
                session_result = await self.db.execute(
                    select(TrainingSession).where(
                        TrainingSession.event_id == event.id,
                        TrainingSession.organization_id == str(organization_id),
                    )
                )
                training_session = session_result.scalar_one_or_none()
                if not training_session or not training_session.auto_create_records:
                    return

                # Filed under the session's day on the department's calendar;
                # a record written before that carries the UTC day, so the
                # duplicate check accepts both.
                event_dates = local_and_utc_dates(
                    event.start_datetime,
                    await resolve_scheduling_timezone(self.db, organization_id),
                )

                # The record this event's attendance wrote, or one started
                # before the source link existed.
                existing_record_result = await self.db.execute(
                    self.event_training_record_query(
                        organization_id,
                        user_id,
                        event.id,
                        adopt_course_name=training_session.course_name,
                        dates=event_dates,
                    )
                )
                if existing_record_result.scalars().first():
                    return

                self.db.add(
                    TrainingRecord(
                        organization_id=organization_id,
                        user_id=user_id,
                        source_event_id=str(event.id),
                        course_id=training_session.course_id,
                        category_id=training_session.category_id,
                        course_name=training_session.course_name,
                        course_code=training_session.course_code,
                        training_type=training_session.training_type,
                        scheduled_date=event_dates[0],
                        completion_date=None,
                        status=TrainingStatus.IN_PROGRESS,
                        hours_completed=0.0,
                        credit_hours=training_session.credit_hours,
                        instructor=training_session.instructor,
                        location_id=(
                            str(event.location_id) if event.location_id else None
                        ),
                        # The record's column is shorter than the event's.
                        location=(event.location or "")[:255] or None,
                        certification_number=None,
                        issuing_agency=(
                            training_session.issuing_agency
                            if training_session.issues_certification
                            else None
                        ),
                        created_by=user_id,
                    )
                )
        except Exception:
            logger.opt(exception=True).error(
                "Failed to auto-create training record for user {} "
                "at event {} (session {}). Check-in succeeded but "
                "training credit was not recorded.",
                user_id,
                event.id,
                event.title,
            )

    async def get_check_in_monitoring_stats(
        self, event_id: UUID, organization_id: UUID | str
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """
        Get real-time check-in monitoring statistics for an event.

        Returns:
            Tuple of (stats_dict, error_message)
        """
        # The organizer rides along on the event fetch rather than costing a
        # query of its own: this screen polls every ten seconds, so a second
        # round trip here is one per poll per open dashboard. The join is
        # constrained to the event's own organization, so a created_by pointing
        # outside it resolves to no row rather than naming a stranger.
        creator = aliased(User)
        result = await self.db.execute(
            select(Event, creator)
            .outerjoin(
                creator,
                and_(
                    creator.id == Event.created_by,
                    creator.organization_id == Event.organization_id,
                ),
            )
            .where(Event.id == str(event_id))
        )
        row = result.first()
        event = row[0] if row else None

        if not event:
            return None, "Event not found"

        if event.organization_id != organization_id:
            return None, "Event not found in your organization"

        creator_row = row[1] if row else None
        created_by_name = None
        if creator_row:
            created_by_name = creator_row.display_name or creator_row.username

        # Use the same check-in window logic as the QR self-check-in page
        now = datetime.now(dt_timezone.utc)
        check_in_start, check_in_end = self._get_check_in_window(event)
        is_check_in_active = check_in_start <= now <= check_in_end

        # Get all RSVPs with user details
        rsvp_result = await self.db.execute(
            select(EventRSVP, User)
            .join(User, EventRSVP.user_id == User.id)
            .where(EventRSVP.event_id == str(event_id))
            .order_by(EventRSVP.checked_in_at.desc())
        )
        rsvps_with_users = rsvp_result.all()

        # Get total eligible members in organization
        member_scope = (
            User.organization_id == str(organization_id),
            User.deleted_at.is_(None),
            User.status.in_(
                (
                    await load_suspension_policy(self.db, organization_id)
                ).event_statuses()
            ),
        )
        if event.is_restricted:
            # Measured against the members it is for: all seven of a board
            # read as a few percent of the department.
            member_ids = await self.db.scalars(select(User.id).where(*member_scope))
            total_eligible_members = len(
                await EventAudienceService(self.db).keep_audience(event, member_ids)
            )
        else:
            eligible_members_result = await self.db.execute(
                select(func.count(User.id)).where(*member_scope)
            )
            total_eligible_members = eligible_members_result.scalar() or 0

        # Calculate stats
        total_rsvps = len(rsvps_with_users)
        checked_in_rsvps = [r for r, u in rsvps_with_users if r.checked_in]
        total_checked_in = len(checked_in_rsvps)
        check_in_rate = (
            (total_checked_in / total_eligible_members * 100)
            if total_eligible_members > 0
            else 0
        )

        # Get recent check-ins (last 10), plus every materially early one.
        #
        # The early list is not capped at ten and is not a slice of the recent
        # list: it is the whole point of the panel above it, and a manager who
        # can only see the ten most recent taps cannot act on the one from an
        # hour ago that is still wrong.
        recent_check_ins: List[Dict[str, Any]] = []
        early_check_ins: List[Dict[str, Any]] = []
        for rsvp, user in rsvps_with_users:
            if not (rsvp.checked_in and rsvp.checked_in_at):
                continue
            entry = {
                "user_id": str(user.id),
                "user_name": user.display_name,
                "user_email": user.email,
                "checked_in_at": rsvp.checked_in_at,
                "rsvp_status": rsvp.status.value,
                "guest_count": rsvp.guest_count or 0,
                "early_check_in_minutes": rsvp.early_check_in_minutes,
                # An override is the manager having already ruled on this tap,
                # so it stops being something to flag at them.
                "check_in_overridden": rsvp.override_check_in_at is not None,
            }
            if len(recent_check_ins) < 10:
                recent_check_ins.append(entry)
            if (
                rsvp.early_check_in_minutes is not None
                and rsvp.early_check_in_minutes >= self.EARLY_CHECK_IN_WARNING_MINUTES
                and rsvp.override_check_in_at is None
            ):
                early_check_ins.append(entry)

        early_check_ins.sort(
            key=lambda e: e["early_check_in_minutes"] or 0, reverse=True
        )

        # Calculate average check-in time (minutes before event start)
        avg_check_in_time = None
        last_check_in_at = None
        if checked_in_rsvps:
            check_in_times = []
            for rsvp in checked_in_rsvps:
                if rsvp.checked_in_at:
                    if attendance_rule.is_members_own_tap(event, rsvp):
                        time_diff = (
                            event.start_datetime - rsvp.checked_in_at
                        ).total_seconds() / 60
                        check_in_times.append(time_diff)
                    if not last_check_in_at or rsvp.checked_in_at > last_check_in_at:
                        last_check_in_at = rsvp.checked_in_at

            if check_in_times:
                avg_check_in_time = sum(check_in_times) / len(check_in_times)

        stats = {
            "event_id": str(event.id),
            "event_name": event.title,
            "event_type": event.event_type.value,
            "created_by_name": created_by_name,
            "start_datetime": event.start_datetime,
            "end_datetime": event.end_datetime,
            "is_check_in_active": is_check_in_active,
            "check_in_window_start": check_in_start,
            "check_in_window_end": check_in_end,
            "total_eligible_members": total_eligible_members,
            "total_rsvps": total_rsvps,
            "total_checked_in": total_checked_in,
            "check_in_rate": round(check_in_rate, 2),
            "recent_check_ins": recent_check_ins,
            "early_check_ins": early_check_ins,
            "early_check_in_count": len(early_check_ins),
            "early_check_in_threshold_minutes": self.EARLY_CHECK_IN_WARNING_MINUTES,
            "avg_check_in_time_minutes": (
                # ``is not None``: an average of exactly zero is an answer.
                round(avg_check_in_time, 2)
                if avg_check_in_time is not None
                else None
            ),
            "last_check_in_at": last_check_in_at,
        }

        return stats, None

    # ============================================================
    # Event Templates
    # ============================================================

    async def _assert_template_location_in_org(
        self, location_id: Optional[str], organization_id: UUID | str
    ) -> None:
        # EV2-2 (XC-1): a template's default_location_id is client-supplied and
        # stamped onto the template. Validate it is in the caller's org (mirrors
        # the EV-8 create_event check), so a foreign id can't be persisted.
        if location_id:
            location_service = LocationService(self.db)
            if not await location_service.get_location(
                location_id, str(organization_id)
            ):
                raise ValueError("Location not found")

    async def _assert_template_links_in_org(
        self, settled: Dict[str, Any], organization_id: UUID | str
    ) -> None:
        """Refuse a template link to another department's row (pitfall #14c).

        Only membership is checked, as for the course: a category, program or
        requirement since deactivated still saves, so Save as Template from an
        older event never fails. Applying the template drops what is no longer
        offered. The messages are the generic ones the session paths use, so
        they cannot probe another department for an id.
        """
        for key, model, message in (
            ("category_id", TrainingCategory, "Invalid training category"),
            ("program_id", TrainingProgram, "Invalid training program"),
            ("requirement_id", TrainingRequirement, "Invalid training requirement"),
        ):
            if settled.get(key) and not await is_in_org(
                self.db, model, settled[key], organization_id
            ):
                raise ValueError(message)
        phase_id = settled.get("phase_id")
        if phase_id:
            # ProgramPhase carries no organization_id: scoped through its
            # program, as _validate_linkage_ids does.
            found = await self.db.execute(
                select(ProgramPhase.id)
                .join(TrainingProgram, ProgramPhase.program_id == TrainingProgram.id)
                .where(
                    ProgramPhase.id == str(phase_id),
                    TrainingProgram.organization_id == str(organization_id),
                )
            )
            if found.scalar_one_or_none() is None:
                raise ValueError("Invalid program phase")
        attendance_ids = settled.get("attendance_requirement_ids") or []
        if attendance_ids:
            found = await self.db.execute(
                select(func.count(TrainingRequirement.id)).where(
                    TrainingRequirement.id.in_(attendance_ids),
                    TrainingRequirement.organization_id == str(organization_id),
                )
            )
            if found.scalar_one() != len(attendance_ids):
                raise ValueError("Invalid attendance requirement")

    async def _settle_template_training(
        self,
        data: Dict[str, Any],
        organization_id: UUID | str,
        current_type: Optional[str] = None,
    ) -> None:
        """Settle ``training_details`` in a template create/update payload.

        Only a Training template carries training details. A non-null value
        on any other type is refused; a template that is (or becomes) another
        type has the column cleared, so a PATCH moving a template off Training
        drops what it stored, and an explicit null is accepted on any type.

        The endpoint dumps the request with ``exclude_unset=True``, which
        drops the nested object's defaults and leaves its UUIDs as objects the
        JSON column cannot serialise, so the value is re-validated and dumped
        with ``mode="json"`` here: the column always holds the complete
        canonical shape (pitfall #20).

        The course, instructor and links are checked to be in the caller's
        org (pitfall #14c) and nothing more: a course or link since
        deactivated, or an instructor who has since left, still saves, so Save
        as Template from an older event never fails. Applying the template
        falls back for each.
        """
        resulting = data.get("event_type", current_type)
        if isinstance(resulting, Enum):
            resulting = resulting.value
        details = data.get("training_details")
        if details is not None:
            if resulting != EventType.TRAINING.value:
                raise ValueError(
                    "Training details can only be saved on a Training template"
                )
            settled = EventTemplateTrainingDetails.model_validate(details).model_dump(
                mode="json"
            )
            course_id = settled.get("course_id")
            if course_id and not await is_in_org(
                self.db, TrainingCourse, course_id, organization_id
            ):
                raise ValueError("Training course not found")
            instructor_id = settled.get("instructor_id")
            if instructor_id and not await is_in_org(
                self.db, User, instructor_id, organization_id
            ):
                raise ValueError("Invalid instructor")
            await self._assert_template_links_in_org(settled, organization_id)
            data["training_details"] = settled
        elif resulting != EventType.TRAINING.value:
            data["training_details"] = None

    async def _settle_template_staffing(
        self,
        data: Dict[str, Any],
        organization_id: UUID | str,
        current_type: Any = None,
    ) -> None:
        """Settle ``staffing_roles`` in a template create/update payload.

        Only a template of a type that can open a signup sheet carries one
        (``STAFFABLE_EVENT_TYPES``). Roles on any other type are refused; a template that
        is (or becomes) another type has the column cleared, and an explicit
        null or an empty list clears it on any type. The stored value is the
        canonical shape (pitfall #20), checked against the department's roles
        at the write; applying the template drops a role removed since.
        """
        from app.services.dashboard_widget_service import STAFFABLE_EVENT_TYPES

        resulting = data.get("event_type", current_type)
        if isinstance(resulting, Enum):
            resulting = resulting.value
        if data.get("staffing_roles"):
            data["staffing_roles"] = await self._settle_planned_staffing(
                data["staffing_roles"], resulting, organization_id
            )
        elif "staffing_roles" in data or resulting not in STAFFABLE_EVENT_TYPES:
            data["staffing_roles"] = None

    async def _settle_template_audience(
        self,
        data: Dict[str, Any],
        organization_id: UUID | str,
        current: Optional[EventTemplate] = None,
    ) -> None:
        """Check, in ``data``, what a template makes of a restricted meeting.

        The template is held to the rules an event made from it is: its
        positions belong to the department, a restricted template plans no
        signup sheet, and a virtual one books no room. Positions are kept
        only while the template is restricted, and a link only while its
        meeting is not in person. Runs after the staffing is settled.
        """
        if "attendance_mode" in data and data["attendance_mode"] is None:
            raise ValueError("attendance_mode cannot be cleared")
        if "minutes_publish_target" in data and data["minutes_publish_target"] is None:
            raise ValueError("minutes_publish_target cannot be cleared")

        def resulting(field: str, default: Any = None) -> Any:
            if field in data:
                return data[field]
            return getattr(current, field) if current is not None else default

        restricted = bool(resulting("is_restricted", False))
        if "audience_position_ids" in data:
            positions = [str(p) for p in data["audience_position_ids"] or []]
            await EventAudienceService(self.db).validate(
                {AudienceEntryKind.POSITION: positions}, organization_id
            )
            data["audience_position_ids"] = positions or None
        if not restricted:
            data["audience_position_ids"] = None
        refuse_planned_signups(restricted, resulting("staffing_roles"))
        mode = resulting("attendance_mode", AttendanceMode.IN_PERSON.value)
        settle_attendance_mode(
            mode, resulting("default_location_id"), resulting("default_location")
        )
        link = link_for_mode(mode, resulting("virtual_meeting_url"))
        if link != resulting("virtual_meeting_url"):
            data["virtual_meeting_url"] = link

    @staticmethod
    def _settle_template_event_settings(
        data: Dict[str, Any], current: Optional[EventTemplate] = None
    ) -> None:
        """Settle, in ``data``, the settings that depend on another one.

        Member types are kept only while the template is mandatory and the
        pipeline follow-up only while guests can sign in, as the event form
        keeps them, so a setting nothing shows cannot come back later. A blank
        category and an empty list are stored as NULL.
        """

        def resulting(field: str) -> bool:
            if field in data:
                return bool(data[field])
            return bool(current is not None and getattr(current, field))

        for field in ("mandatory_membership_types", "allowed_rsvp_statuses"):
            if field in data:
                data[field] = list(dict.fromkeys(data[field] or [])) or None
        if "custom_category" in data:
            data["custom_category"] = (data["custom_category"] or "").strip() or None
        if not resulting("is_mandatory"):
            data["mandatory_membership_types"] = None
        if not resulting("allow_guest_check_in"):
            # A null stays null, for apply_updates to refuse.
            if data.get("guest_check_in_creates_prospect", False) is not None:
                data["guest_check_in_creates_prospect"] = False

    async def create_template(
        self,
        template_data: Dict[str, Any],
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> EventTemplate:
        """Create a new event template"""
        await self._assert_template_location_in_org(
            template_data.get("default_location_id"), organization_id
        )
        await self._settle_template_training(template_data, organization_id)
        await self._settle_template_staffing(template_data, organization_id)
        await self._settle_template_audience(template_data, organization_id)
        self._settle_template_event_settings(template_data)
        template = EventTemplate(
            organization_id=str(organization_id),
            created_by=str(created_by),
            **template_data,
        )
        self.db.add(template)
        await self.db.commit()
        await self.db.refresh(template)
        return template

    async def list_templates(
        self,
        organization_id: UUID | str,
        include_inactive: bool = False,
        skip: int = 0,
        limit: int = 100,
    ) -> List[EventTemplate]:
        """List all event templates for an organization"""
        query = select(EventTemplate).where(
            EventTemplate.organization_id == str(organization_id)
        )
        if not include_inactive:
            query = query.where(EventTemplate.is_active.is_(True))
        query = (
            query.order_by(EventTemplate.name, EventTemplate.id)
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(query)
        templates = list(result.scalars().all())
        await self._drop_removed_template_positions(templates, organization_id)
        return templates

    async def _drop_removed_template_positions(
        self, templates: List[EventTemplate], organization_id: UUID | str
    ) -> None:
        """Leave out of each template's positions one the department removed.

        The ids sit in JSON, so deleting a position does not cascade to them.
        Settled here, on the read, so no screen has to tell a removed position
        from one its own (possibly cached) list has not caught up with; the
        stored row keeps the id until a save sends the list again. Committed
        state, so reading a template does not make it dirty.
        """
        named = {str(p) for t in templates for p in (t.audience_position_ids or [])}
        if not named:
            return
        result = await self.db.execute(
            select(Position.id).where(
                Position.id.in_(named),
                Position.organization_id == str(organization_id),
            )
        )
        live = {str(row[0]) for row in result.all()}
        for template in templates:
            ids = template.audience_position_ids or []
            kept = [p for p in ids if str(p) in live]
            if len(kept) != len(ids):
                set_committed_value(template, "audience_position_ids", kept or None)

    async def get_template(
        self, template_id: UUID, organization_id: UUID | str
    ) -> Optional[EventTemplate]:
        """Get a specific event template"""
        event_template = await self._load_stored_template(template_id, organization_id)
        if event_template is not None:
            await self._drop_removed_template_positions(
                [event_template], organization_id
            )
        return event_template

    async def _load_stored_template(
        self, template_id: UUID | str, organization_id: UUID | str
    ) -> Optional[EventTemplate]:
        """The template as stored, without removed positions left out.

        A save must compare against the stored list: compared against the
        pruned one, a list equal to it (or a clear when it is already empty)
        writes nothing and leaves a removed id in the row. populate_existing
        discards a pruned committed value from an earlier read in this session.
        """
        result = await self.db.execute(
            select(EventTemplate)
            .where(EventTemplate.id == str(template_id))
            .where(EventTemplate.organization_id == str(organization_id))
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def update_template(
        self,
        template_id: UUID,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
        updated_by: UUID | str | None = None,
    ) -> Optional[EventTemplate]:
        """Update an event template"""
        template = await self._load_stored_template(template_id, organization_id)
        if not template:
            return None

        if "default_location_id" in update_data:
            await self._assert_template_location_in_org(
                update_data.get("default_location_id"), organization_id
            )

        await self._settle_template_training(
            update_data, organization_id, current_type=template.event_type
        )
        await self._settle_template_staffing(
            update_data, organization_id, current_type=template.event_type
        )
        await self._settle_template_audience(update_data, organization_id, template)
        self._settle_template_event_settings(update_data, template)

        apply_updates(template, update_data)

        if updated_by:
            template.updated_by = str(updated_by)
        template.updated_at = datetime.now(dt_timezone.utc)
        await self.db.commit()
        await self.db.refresh(template)
        await self._drop_removed_template_positions([template], organization_id)
        return template

    async def delete_template(
        self, template_id: UUID, organization_id: UUID | str
    ) -> bool:
        """Soft-delete a template by deactivating it"""
        template = await self.get_template(template_id, organization_id)
        if not template:
            return False

        template.is_active = False
        template.updated_at = datetime.now(dt_timezone.utc)
        await self.db.commit()
        return True

    # ============================================================
    # Recurring Events
    # ============================================================

    @staticmethod
    def _nth_weekday_of_month(
        year: int,
        month: int,
        weekday: int,
        ordinal: int,
        reference: datetime,
    ) -> Optional[datetime]:
        """
        Find the Nth weekday of a given month/year.

        weekday: 0=Mon … 6=Sun
        ordinal: 1-5 for 1st-5th, -1 for last
        Returns a datetime with the same time as *reference*, or None if
        the ordinal doesn't exist (e.g. 5th Monday in February).
        """
        if ordinal == -1:
            # Last occurrence: start from month's last day and walk back
            last_day = calendar.monthrange(year, month)[1]
            d = last_day
            while d >= 1:
                candidate = reference.replace(year=year, month=month, day=d)
                if candidate.weekday() == weekday:
                    return candidate
                d -= 1
            return None

        # Nth occurrence: walk from day 1
        count = 0
        for d in range(1, calendar.monthrange(year, month)[1] + 1):
            candidate = reference.replace(year=year, month=month, day=d)
            if candidate.weekday() == weekday:
                count += 1
                if count == ordinal:
                    return candidate
        return None

    @classmethod
    def _first_fitting_start(
        cls,
        start: datetime,
        pattern: str,
        until: datetime,
        custom_days: Optional[List[int]],
        weekday: Optional[int],
        week_ordinal: Optional[int],
        month: Optional[int],
    ) -> Optional[datetime]:
        """The first date from ``start`` on that the pattern names, or None when
        there is none by ``until``. The start itself for a pattern that names
        no weekday."""
        if pattern == RecurrencePattern.CUSTOM.value and custom_days:
            week = (start + timedelta(days=i) for i in range(7))
            return next((day for day in week if day.weekday() in custom_days), None)
        if weekday is None or week_ordinal is None:
            return start
        if pattern == RecurrencePattern.MONTHLY_WEEKDAY.value:
            months = [
                (year, m)
                for year in range(start.year, until.year + 1)
                for m in range(1, 13)
                if (start.year, start.month) <= (year, m) <= (until.year, until.month)
            ]
        elif pattern == RecurrencePattern.ANNUALLY_WEEKDAY.value and month is not None:
            months = [(year, month) for year in range(start.year, until.year + 1)]
        else:
            return start
        for year, m in months:
            candidate = cls._nth_weekday_of_month(year, m, weekday, week_ordinal, start)
            if candidate is not None and candidate >= start:
                return candidate
        return None

    def _generate_recurrence_dates(
        self,
        start_datetime: datetime,
        end_datetime: datetime,
        pattern: str,
        recurrence_end_date: datetime,
        custom_days: Optional[List[int]] = None,
        weekday: Optional[int] = None,
        week_ordinal: Optional[int] = None,
        month: Optional[int] = None,
        exceptions: Optional[List[str]] = None,
        timezone_: Optional[ZoneInfo] = None,
        anchor_day: Optional[int] = None,
        align_start: bool = True,
    ) -> List[Tuple[datetime, datetime]]:
        """
        Generate all occurrence dates for a recurring event.

        Returns list of (start, end) datetime tuples.

        The start is "no earlier than": a pattern that names weekdays begins
        on the first date that fits it (EV2-74). A caller extending a series
        passes ``align_start=False`` to step from the occurrence it gives.

        With ``timezone_`` (the department's zone) the series is stepped in
        wall-clock time there and each occurrence converted back to UTC, in
        the same naive-or-aware form the start came in (naive is read as
        UTC). Stepping the stored UTC instant instead moved a weekly 7pm drill
        to 6pm when daylight saving ended, and — because a US evening is
        already the next day in UTC — matched custom weekdays, the Nth
        weekday of a month and the skipped dates against the wrong day
        (workflow review W18-1). The client sends all three as the
        department's calendar.
        """
        naive_in = start_datetime.tzinfo is None
        if timezone_ is not None:

            def _local(value: datetime) -> datetime:
                aware = value if value.tzinfo else value.replace(tzinfo=dt_timezone.utc)
                return aware.astimezone(timezone_).replace(tzinfo=None)

            def _utc(value: datetime) -> datetime:
                out = value.replace(tzinfo=timezone_).astimezone(dt_timezone.utc)
                return out.replace(tzinfo=None) if naive_in else out

            local_occurrences = self._generate_recurrence_dates(
                start_datetime=_local(start_datetime),
                end_datetime=_local(end_datetime),
                pattern=pattern,
                recurrence_end_date=_local(recurrence_end_date),
                custom_days=custom_days,
                weekday=weekday,
                week_ordinal=week_ordinal,
                month=month,
                exceptions=exceptions,
                anchor_day=anchor_day,
                align_start=align_start,
            )
            return [(_utc(s), _utc(e)) for s, e in local_occurrences]

        duration = end_datetime - start_datetime
        occurrences: List[Tuple[datetime, datetime]] = []
        current = start_datetime
        if align_start:
            first = self._first_fitting_start(
                start_datetime,
                pattern,
                recurrence_end_date,
                custom_days,
                weekday,
                week_ordinal,
                month,
            )
            if first is None:
                return []
            current = first
        # Anchor day-of-month for monthly/annual patterns: each step clamps to
        # the target month's length using this original day, so a series never
        # drifts down permanently after a short month (e.g. the 31st must not
        # become the 28th from March onward once February clamps it). A caller
        # extending a series from a later, possibly clamped, occurrence passes
        # the series' own day, or the extension carried the clamp forward.
        if anchor_day is None:
            anchor_day = start_datetime.day
        # Skipped dates are left out as the series is built, not afterwards,
        # so they do not count against the cap: filtering after it ended a
        # series early while its stored end date said otherwise.
        exception_dates = set(exceptions or [])

        while current <= recurrence_end_date:
            if current.strftime("%Y-%m-%d") not in exception_dates:
                occurrences.append((current, current + duration))

            # Stop materializing once past the cap the caller enforces,
            # so a far-future end date can't build tens of thousands of tuples.
            if len(occurrences) > MAX_RECURRING_OCCURRENCES:
                break

            if pattern == RecurrencePattern.DAILY.value:
                current += timedelta(days=1)
            elif pattern == RecurrencePattern.WEEKLY.value:
                current += timedelta(weeks=1)
            elif pattern == RecurrencePattern.BIWEEKLY.value:
                current += timedelta(weeks=2)
            elif pattern == RecurrencePattern.MONTHLY.value:
                # Move to the anchor day of next month, clamped to that month's
                # length. Using anchor_day (the original day) rather than the
                # possibly-clamped current.day keeps a 31st-of-month series on
                # the 31st in long months instead of pinning it to 28 forever.
                m = current.month + 1
                y = current.year
                if m > 12:
                    m = 1
                    y += 1
                last_day = calendar.monthrange(y, m)[1]
                current = current.replace(
                    year=y, month=m, day=min(anchor_day, last_day)
                )
            elif (
                pattern == RecurrencePattern.MONTHLY_WEEKDAY.value
                and weekday is not None
                and week_ordinal is not None
            ):
                # e.g., 2nd Monday of every month
                m = current.month + 1
                y = current.year
                if m > 12:
                    m = 1
                    y += 1
                candidate = self._nth_weekday_of_month(
                    y, m, weekday, week_ordinal, current
                )
                # Months without the ordinal are skipped, however many in a
                # row: a "5th Monday" can be absent for two months running, and
                # trying only one more month ended the series there.
                skipped = 0
                while candidate is None and skipped < 12:
                    m += 1
                    if m > 12:
                        m = 1
                        y += 1
                    if date(y, m, 1) > recurrence_end_date.date():
                        break
                    candidate = self._nth_weekday_of_month(
                        y, m, weekday, week_ordinal, current
                    )
                    skipped += 1
                if candidate is None:
                    break
                current = candidate
            elif pattern == RecurrencePattern.ANNUALLY.value:
                # Same month/day next year, anchored to the original day so a
                # Feb 29 series returns to the 29th in later leap years instead
                # of being pinned to Feb 28 after the first non-leap year.
                y = current.year + 1
                last_day = calendar.monthrange(y, current.month)[1]
                current = current.replace(year=y, day=min(anchor_day, last_day))
            elif (
                pattern == RecurrencePattern.ANNUALLY_WEEKDAY.value
                and weekday is not None
                and week_ordinal is not None
                and month is not None
            ):
                # e.g., 4th Monday of July every year
                # Years without the ordinal are skipped, as months are above: a
                # fifth Friday of January is missing three years in a row, and
                # stopping at the first of them ended the series while its
                # stored end date said otherwise.
                y = current.year + 1
                candidate = None
                while candidate is None and y <= recurrence_end_date.year:
                    candidate = self._nth_weekday_of_month(
                        y, month, weekday, week_ordinal, current
                    )
                    y += 1
                if candidate is None:
                    break
                current = candidate
            elif pattern == RecurrencePattern.CUSTOM.value and custom_days:
                # Find next matching weekday
                found = False
                for i in range(1, 8):
                    next_date = current + timedelta(days=i)
                    if next_date.weekday() in custom_days:
                        current = next_date
                        found = True
                        break
                if not found:
                    break
            else:
                break

        return occurrences

    async def create_recurring_event(
        self,
        event_data: Dict[str, Any],
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Tuple[List[Event], Optional[str]]:
        """
        Create a series of recurring events.

        Creates a parent event and individual occurrences.
        """
        recurrence_pattern = event_data.pop("recurrence_pattern")
        recurrence_end_date = event_data.pop("recurrence_end_date", None)
        rolling_recurrence = event_data.pop("rolling_recurrence", False)
        recurrence_custom_days = event_data.pop("recurrence_custom_days", None)
        recurrence_weekday = event_data.pop("recurrence_weekday", None)
        recurrence_week_ordinal = event_data.pop("recurrence_week_ordinal", None)
        recurrence_month = event_data.pop("recurrence_month", None)
        recurrence_exceptions = event_data.pop("recurrence_exceptions", None)
        raw_training_details = event_data.pop("training_details", None)

        # Training details become one training session per occurrence. On a
        # rolling series the job that extends it copies the latest
        # occurrence's session and attendance links on to each new one.
        training = None
        training_details = None
        course = None
        if raw_training_details is not None:
            # Local import: training_session_service imports this module.
            from app.services.training_session_service import TrainingSessionService

            if event_data.get("event_type") != EventType.TRAINING.value:
                return [], "Training details can only be added to a Training event"
            training_details = TrainingSessionAttach(**raw_training_details)
            training = TrainingSessionService(self.db)
            course, error = await training.resolve_attach_details(
                training_details, organization_id
            )
            if error:
                return [], error

        # EV-17 / XC-1: RecurringEventCreate carries `attachments` too, and it
        # is copied onto every generated occurrence — so an unvalidated foreign
        # file_path would be planted across the whole series at once.
        try:
            validate_attachments_for_org(event_data.get("attachments"), organization_id)
        except ValueError as exc:
            return [], str(exc)

        # Validate the client-supplied location belongs to the caller's org
        # (same guard as create_event): without it a foreign location_id is
        # stored on every occurrence and leaks that org's location name back
        # through the eager-loaded relationship in the response.
        if event_data.get("location_id"):
            location_service = LocationService(self.db)
            if not await location_service.get_location(
                event_data["location_id"], str(organization_id)
            ):
                return [], "Location not found"

        # Same XC-1 shape as location_id above: a client-supplied template_id
        # must belong to the caller's org before it's stored on every
        # occurrence. (EventCreate, the plain single-event schema, has no
        # template_id field at all, so only this recurring path can set it.)
        if event_data.get("template_id"):
            if not await self.get_template(event_data["template_id"], organization_id):
                return [], "Template not found"

        try:
            event_data.update(
                await self._organizer_columns(
                    event_data.pop("organizer_id", None),
                    event_data.pop("alternate_organizer_id", None),
                    organization_id,
                    created_by,
                )
            )
            audience = pop_audience(event_data)
            await EventAudienceService(self.db).validate(audience, organization_id)
            settle_attendance_mode(
                event_data.get("attendance_mode"),
                event_data.get("location_id"),
                event_data.get("location"),
            )
            refuse_planned_signups(
                event_data.get("is_restricted"), event_data.get("staffing_roles")
            )
        except ValueError as exc:
            return [], str(exc)
        if "virtual_meeting_url" in event_data:
            # A request that left the mode out gets the column default, in
            # person, which keeps no link: the request dict is dumped with
            # exclude_unset, so the default is not in it to read.
            event_data["virtual_meeting_url"] = link_for_mode(
                event_data.get("attendance_mode") or AttendanceMode.IN_PERSON.value,
                event_data["virtual_meeting_url"],
            )

        # Generate occurrence dates
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        # Rolling recurrence: auto-set end date to 12 months from start
        if rolling_recurrence and not recurrence_end_date:
            # 365 days counting the start: a calendar year on, inclusive, was
            # 366 occurrences of a daily series (367 across a leap day) and
            # always over the cap; and `replace(year + 1)` raised on Feb 29.
            start = event_data["start_datetime"]
            recurrence_end_date = start + timedelta(days=364)
            # "4th Monday of July" entered the day after one can next fall
            # more than a year on. The series needs that first date to exist:
            # the job that extends it steps from the latest occurrence.
            start_wall = _wall_time(start, tz)
            first = self._first_fitting_start(
                start_wall,
                recurrence_pattern,
                start_wall + ROLLING_FIRST_DATE_SEARCH,
                recurrence_custom_days,
                recurrence_weekday,
                recurrence_week_ordinal,
                recurrence_month,
            )
            if first is not None:
                recurrence_end_date = max(recurrence_end_date, _stored_time(first, tz))
        occurrences = self._generate_recurrence_dates(
            timezone_=tz,
            start_datetime=event_data["start_datetime"],
            end_datetime=event_data["end_datetime"],
            pattern=recurrence_pattern,
            recurrence_end_date=recurrence_end_date,
            custom_days=recurrence_custom_days,
            weekday=recurrence_weekday,
            week_ordinal=recurrence_week_ordinal,
            month=recurrence_month,
            exceptions=recurrence_exceptions,
        )

        if len(occurrences) == 0:
            return [], "No valid occurrences generated for the given recurrence pattern"

        if len(occurrences) > MAX_RECURRING_OCCURRENCES:
            return [], (
                f"Too many occurrences (max {MAX_RECURRING_OCCURRENCES}). "
                "Please narrow the date range."
            )

        # The deadline is entered against the series' start; each occurrence
        # keeps that same lead before its own start (see rsvp_deadline_at).
        rsvp_deadline = event_data.pop("rsvp_deadline", None)
        try:
            refuse_late_rsvp_deadline(rsvp_deadline, event_data["start_datetime"])
        except ValueError as exc:
            return [], str(exc)
        deadline_lead = (
            None
            if rsvp_deadline is None
            else rsvp_deadline_lead(
                rsvp_deadline, _wall_time(event_data["start_datetime"], tz), tz
            )
        )

        def _occurrence_deadline(start: datetime) -> Optional[datetime]:
            if deadline_lead is None:
                return None
            return rsvp_deadline_at(start, deadline_lead, tz)

        # Create parent event (first occurrence)
        parent_event = Event(
            organization_id=str(organization_id),
            created_by=str(created_by),
            is_recurring=True,
            recurrence_pattern=RecurrencePattern(recurrence_pattern),
            recurrence_end_date=recurrence_end_date,
            rolling_recurrence=rolling_recurrence,
            recurrence_custom_days=recurrence_custom_days,
            recurrence_weekday=recurrence_weekday,
            recurrence_week_ordinal=recurrence_week_ordinal,
            recurrence_month=recurrence_month,
            recurrence_exceptions=recurrence_exceptions,
            start_datetime=occurrences[0][0],
            end_datetime=occurrences[0][1],
            rsvp_deadline=_occurrence_deadline(occurrences[0][0]),
            **{
                k: v
                for k, v in event_data.items()
                if k not in ("start_datetime", "end_datetime")
            },
        )
        self.db.add(parent_event)
        await self.db.flush()  # Get the parent ID

        created_events = [parent_event]

        # Create child events for subsequent occurrences
        for start, end in occurrences[1:]:
            child_event = Event(
                organization_id=str(organization_id),
                created_by=str(created_by),
                is_recurring=True,
                recurrence_parent_id=parent_event.id,
                recurrence_pattern=RecurrencePattern(recurrence_pattern),
                start_datetime=start,
                end_datetime=end,
                rsvp_deadline=_occurrence_deadline(start),
                **{
                    k: v
                    for k, v in event_data.items()
                    if k not in ("start_datetime", "end_datetime")
                },
            )
            self.db.add(child_event)
            created_events.append(child_event)

        if audience:
            await self.db.flush()
            await EventAudienceService(self.db).replace(
                created_events, audience, organization_id, created_by
            )

        if training is not None and training_details is not None:
            await training.add_sessions_for_events(
                created_events, training_details, course, organization_id, created_by
            )

        await self.db.commit()

        # Re-query with eager loading so server-computed columns
        # (created_at, updated_at) and relationships (location_obj, the
        # audience) are available without lazy-loading, which would raise
        # MissingGreenlet in async mode when Pydantic serializes the
        # response. The creator gets back every date they just made, even
        # one whose audience leaves them out.
        event_ids = [e.id for e in created_events]
        result = await self.db.execute(
            select(Event)
            .where(Event.id.in_(event_ids))
            .options(
                selectinload(Event.location_obj),
                selectinload(Event.audience_entries),
            )
            .order_by(Event.start_datetime)
            .execution_options(populate_existing=True, **{INCLUDE_RESTRICTED: True})
        )
        created_events = list(result.scalars().all())

        return created_events, None

    async def import_events_from_csv(
        self,
        rows: List[Dict[str, str]],
        organization_id: UUID | str,
        created_by: UUID | str,
    ) -> Tuple[int, List[Dict[str, Any]]]:
        """
        Import events from parsed CSV rows.

        Args:
            rows: List of dicts with keys matching CSV columns.
            organization_id: The org to create events for.
            created_by: The user performing the import.

        Returns:
            (imported_count, errors) where errors is a list of
            {"row": int, "error": str}.
        """
        valid_event_types = {et.value for et in EventType}
        imported_count = 0
        errors: List[Dict[str, Any]] = []

        date_formats = [
            "%Y-%m-%dT%H:%M:%S",
            "%Y-%m-%dT%H:%M",
            "%Y-%m-%d %H:%M:%S",
            "%Y-%m-%d %H:%M",
            "%m/%d/%Y %H:%M:%S",
            "%m/%d/%Y %H:%M",
            "%m/%d/%Y %I:%M %p",
        ]

        # The file's times carry no zone and are the department's wall-clock
        # times: the template's "18:00" is an evening meeting. Read as UTC,
        # an Eastern department's 7 pm meeting was imported at 3 pm.
        tz = await resolve_scheduling_timezone(self.db, organization_id)

        def _parse_datetime(value: str) -> Optional[datetime]:
            """Try multiple datetime formats, return a UTC datetime or None."""
            stripped = value.strip()
            for fmt in date_formats:
                try:
                    dt = datetime.strptime(stripped, fmt)
                except ValueError:
                    continue
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=tz)
                return dt.astimezone(dt_timezone.utc)
            return None

        for idx, row in enumerate(rows, start=2):
            # Row numbering starts at 2 (1 = header row)
            title = row.get("title", "").strip()
            if not title:
                errors.append({"row": idx, "error": "Missing required field: title"})
                continue

            raw_event_type = row.get("event_type", "").strip().lower()
            if not raw_event_type:
                errors.append(
                    {"row": idx, "error": "Missing required field: event_type"}
                )
                continue
            # Allow underscore or space-separated values
            event_type_value = raw_event_type.replace(" ", "_")
            if event_type_value not in valid_event_types:
                errors.append(
                    {
                        "row": idx,
                        "error": (
                            f"Invalid event_type '{raw_event_type}'. "
                            f"Valid types: {', '.join(sorted(valid_event_types))}"
                        ),
                    }
                )
                continue

            raw_start = row.get("start_datetime", "").strip()
            if not raw_start:
                errors.append(
                    {"row": idx, "error": "Missing required field: start_datetime"}
                )
                continue
            start_dt = _parse_datetime(raw_start)
            if start_dt is None:
                errors.append(
                    {
                        "row": idx,
                        "error": f"Invalid start_datetime format: '{raw_start}'",
                    }
                )
                continue

            raw_end = row.get("end_datetime", "").strip()
            if not raw_end:
                errors.append(
                    {"row": idx, "error": "Missing required field: end_datetime"}
                )
                continue
            end_dt = _parse_datetime(raw_end)
            if end_dt is None:
                errors.append(
                    {
                        "row": idx,
                        "error": f"Invalid end_datetime format: '{raw_end}'",
                    }
                )
                continue

            if end_dt <= start_dt:
                errors.append(
                    {"row": idx, "error": "end_datetime must be after start_datetime"}
                )
                continue
            try:
                check_event_length(start_dt, end_dt)
            except ValueError as exc:
                errors.append({"row": idx, "error": str(exc)})
                continue

            location = row.get("location", "").strip() or None
            description = row.get("description", "").strip() or None
            # Checked here, by name: past the column's length MySQL refuses
            # the insert, and its error text quoted the whole statement.
            too_long = next(
                (
                    f"{name} is longer than {limit} characters"
                    for name, value, limit in (
                        ("title", title, 200),
                        ("location", location, 300),
                    )
                    if value and len(value) > limit
                ),
                None,
            )
            if too_long:
                errors.append({"row": idx, "error": too_long})
                continue

            # Uploading a corrected file again must add only the rows that were
            # missed, not a second copy of every event the first one made. A
            # cancelled event may be put back.
            already = await self.db.execute(
                select(Event.id)
                .where(
                    Event.organization_id == str(organization_id),
                    Event.title == title,
                    Event.event_type == EventType(event_type_value),
                    Event.start_datetime == start_dt,
                    (
                        Event.location.is_(None)
                        if location is None
                        else Event.location == location
                    ),
                    Event.is_cancelled.is_(False),
                )
                .limit(1)
            )
            if already.scalar_one_or_none() is not None:
                errors.append(
                    {"row": idx, "error": "This event is already on the calendar"}
                )
                continue

            raw_mandatory = row.get("is_mandatory", "").strip().lower()
            is_mandatory = raw_mandatory in ("true", "yes", "1")

            try:
                # Isolate each row in a savepoint so a single row that fails at
                # flush (e.g. a DB constraint) rolls back only itself instead of
                # poisoning the session and discarding every other row — the
                # method's contract is partial success (imported_count plus
                # per-row errors), and the final commit persists the good rows.
                async with self.db.begin_nested():
                    event = Event(
                        organization_id=str(organization_id),
                        created_by=str(created_by),
                        title=title,
                        event_type=EventType(event_type_value),
                        start_datetime=start_dt,
                        end_datetime=end_dt,
                        location=location,
                        description=description,
                        is_mandatory=is_mandatory,
                        reminder_target=default_reminder_target(is_mandatory),
                    )
                    self.db.add(event)
                imported_count += 1
            except Exception as exc:
                # Not ``str(exc)``: a database error's text carries the SQL
                # statement and every bound parameter.
                logger.warning(
                    "CSV import row {} for organization {} failed: {}",
                    idx,
                    organization_id,
                    type(exc).__name__,
                )
                errors.append({"row": idx, "error": "This row could not be saved."})

        if imported_count > 0:
            await self.db.commit()

        return imported_count, errors

    @staticmethod
    def parse_csv_file(file_content: bytes) -> List[Dict[str, str]]:
        """
        Parse CSV bytes into a list of dicts.

        Normalizes header names to lowercase with underscores.
        """
        try:
            text = file_content.decode("utf-8-sig")
        except UnicodeDecodeError:
            # What Excel on Windows writes for "CSV (Comma delimited)".
            text = file_content.decode("cp1252", errors="replace")
        reader = csv.DictReader(io.StringIO(text))
        rows: List[Dict[str, str]] = []
        for raw_row in reader:
            # DictReader files the values past the last column under None.
            problem = surplus_values_problem(
                f"Line {reader.line_num}", raw_row.pop(None, None) or [], 0
            )
            if problem:
                raise ValueError(problem)
            normalized: Dict[str, str] = {}
            for key, value in raw_row.items():
                norm_key = key.strip().lower().replace(" ", "_")
                normalized[norm_key] = (value or "").strip()
            rows.append(normalized)
        return rows

    async def send_event_reminders(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        reminder_type: str = "non_respondents",
    ) -> Tuple[List[str], Optional[str]]:
        """
        Identify members who need reminders for an event.

        Args:
            event_id: The event to send reminders for.
            organization_id: The organization scope.
            reminder_type: "non_respondents" (only those without RSVPs)
                           or "all" (every active member who has not
                           answered Not Going).

        Returns:
            Tuple of (list of user IDs to remind, error message or None).
        """
        # Verify the event exists and belongs to the organization
        result = await self.db.execute(
            select(Event).where(
                Event.id == str(event_id),
                Event.organization_id == str(organization_id),
            )
        )
        event = result.scalar_one_or_none()
        if not event:
            return [], "Event not found"

        if event.is_cancelled:
            return [], "Cannot send reminders for a cancelled event"
        if event.is_draft:
            # The scheduled reminders skip drafts; members cannot see one yet.
            return [], "Cannot send reminders for an unpublished event"
        if self._is_over(event):
            return [], REMINDER_AFTER_END

        # Get all active members in the organization
        members_result = await self.db.execute(
            select(User.id).where(
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
                User.status.in_(
                    (
                        await load_suspension_policy(self.db, organization_id)
                    ).event_statuses()
                ),
            )
        )
        all_member_ids = await EventAudienceService(self.db).keep_audience(
            event, (row[0] for row in members_result.all())
        )
        # Members on leave for a training session or business meeting are not
        # asked to RSVP (owner decision 2026-12-01, event_leave).
        away = (
            await on_leave_by_event(
                self.db, str(organization_id), all_member_ids, [as_leave_event(event)]
            )
        ).get(str(event.id), set())

        if reminder_type == "all":
            # Leave stops the nudge, not the reminder: a member on leave who
            # answered Going or Maybe anyway is reminded like anyone attending.
            # A member who answered Not Going is left out, the scheduled
            # reminder's rule (owner decision 2026-12-22).
            answers = {
                str(user_id): status
                for user_id, status in (
                    await self.db.execute(
                        select(EventRSVP.user_id, EventRSVP.status).where(
                            EventRSVP.event_id == str(event_id)
                        )
                    )
                ).all()
            }
            attending = {
                uid
                for uid, status in answers.items()
                if status in (RSVPStatus.GOING, RSVPStatus.MAYBE)
            }
            all_member_ids = [
                uid
                for uid in all_member_ids
                if answers.get(uid) != RSVPStatus.NOT_GOING
                and (uid not in away or uid in attending)
            ]
            logger.info(
                "Sending reminders to all {} members for event {}",
                len(all_member_ids),
                event_id,
            )
            return all_member_ids, None

        # For non_respondents: exclude members who already have an RSVP
        rsvp_result = await self.db.execute(
            select(EventRSVP.user_id).where(EventRSVP.event_id == str(event_id))
        )
        rsvp_user_ids = {str(row[0]) for row in rsvp_result.all()}

        non_respondents = [
            uid
            for uid in all_member_ids
            if uid not in rsvp_user_ids and uid not in away
        ]

        logger.info(
            "Sending reminders to {} non-respondents (out of {} total) " "for event {}",
            len(non_respondents),
            len(all_member_ids),
            event_id,
        )

        return non_respondents, None

    # ------------------------------------------------------------------
    # Analytics (#44, #46, #47)
    # ------------------------------------------------------------------

    async def get_analytics_summary(
        self,
        organization_id: UUID | str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
    ) -> Dict[str, Any]:
        """Return aggregated analytics for the attendance trends dashboard.

        Includes total events, average attendance rate, event type
        distribution, monthly trend counts, average check-in lead time,
        and top events by attendance.
        """

        tz = await resolve_reporting_timezone(self.db, organization_id)
        range_start, range_end = local_range_utc(start_date, end_date, tz)
        base_filter = [
            Event.organization_id == str(organization_id),
            published_event_clause(),
        ]
        if range_start is not None:
            base_filter.append(Event.start_datetime >= range_start)
        if range_end is not None:
            base_filter.append(Event.start_datetime < range_end)

        # 1) Total events
        total_q = select(func.count(Event.id)).where(*base_filter)
        total_events = (await self.db.execute(total_q)).scalar() or 0

        # 2) RSVP / check-in aggregates
        rsvp_filter = [*base_filter, EventRSVP.organization_id == str(organization_id)]

        agg_q = (
            select(
                func.count(EventRSVP.id).label("total_rsvps"),
                func.sum(case((EventRSVP.checked_in.is_(True), 1), else_=0)).label(
                    "checked_in_count"
                ),
            )
            .join(Event, Event.id == EventRSVP.event_id)
            .where(*rsvp_filter)
        )
        row = (await self.db.execute(agg_q)).one()
        total_rsvps = row.total_rsvps or 0
        checked_in_count = row.checked_in_count or 0

        # W21-6 (owner decision): "Avg Attendance Rate" is the mean of each
        # past event's own rate, over events that have ended and had anyone
        # Going. The rule lives in event_attendance_rate, which the event
        # attendance report reads too, so the two cannot drift.
        going_expr = attendance_rule.going_count()
        per_event_q = (
            select(
                going_expr.label("going_count"),
                attendance_rule.checked_in_count().label("checked_in_count"),
            )
            .join(Event, Event.id == EventRSVP.event_id)
            .where(
                *rsvp_filter, attendance_rule.ended_by(datetime.now(dt_timezone.utc))
            )
            .group_by(Event.id)
            .having(going_expr > 0)
        )
        graded = [
            (int(r.going_count), int(r.checked_in_count or 0))
            for r in (await self.db.execute(per_event_q)).all()
            if r.going_count
        ]
        avg_attendance_rate = attendance_rule.average_attendance_rate(
            attendance_rule.checked_in_share(going, present)
            for going, present in graded
        )
        check_in_rate = attendance_rule.pooled_check_in_rate(graded)

        # 3) Average check-in time before event start (minutes)
        #    Uses raw SQL text for MySQL TIMESTAMPDIFF.
        from sqlalchemy import literal_column

        avg_seconds_expr = func.avg(
            func.timestampdiff(
                literal_column("SECOND"),
                EventRSVP.checked_in_at,
                Event.start_datetime,
            )
        ).label("avg_seconds_before")
        checkin_time_q = (
            select(avg_seconds_expr)
            .join(Event, Event.id == EventRSVP.event_id)
            .where(*rsvp_filter, attendance_rule.members_own_tap_clause())
        )
        avg_seconds = (await self.db.execute(checkin_time_q)).scalar()
        avg_checkin_minutes_before: Optional[float] = None
        if avg_seconds is not None:
            avg_checkin_minutes_before = round(float(avg_seconds) / 60.0, 1)

        # 4) Event type distribution
        type_q = (
            select(
                Event.event_type,
                func.count(Event.id).label("cnt"),
            )
            .where(*base_filter)
            .group_by(Event.event_type)
            .order_by(func.count(Event.id).desc())
        )
        type_rows = (await self.db.execute(type_q)).all()
        event_type_distribution = [
            {
                "event_type": (
                    r.event_type.value
                    if hasattr(r.event_type, "value")
                    else str(r.event_type)
                ),
                "count": r.cnt,
            }
            for r in type_rows
        ]

        # 5) Monthly event counts, by the department's month. Grouped here
        # rather than with EXTRACT in SQL: that reads the UTC month, which files
        # a 9 PM meeting on the 31st under the next month, and MySQL's
        # CONVERT_TZ needs time-zone tables an installation may not have loaded.
        starts = (
            await self.db.execute(select(Event.start_datetime).where(*base_filter))
        ).scalars()
        month_counts: Dict[str, int] = {}
        for start in starts:
            if start is None:
                continue
            key = to_local(start, tz).strftime("%Y-%m")
            month_counts[key] = month_counts.get(key, 0) + 1
        monthly_event_counts = [
            {"month": month, "count": count}
            for month, count in sorted(month_counts.items())
        ]

        # 6) Top events by attendance (top 10)
        top_q = (
            select(
                Event.id.label("event_id"),
                Event.title,
                Event.event_type,
                Event.start_datetime,
                func.sum(
                    case((EventRSVP.status == RSVPStatus.GOING, 1), else_=0)
                ).label("going_count"),
                func.sum(case((EventRSVP.checked_in.is_(True), 1), else_=0)).label(
                    "checked_in_count"
                ),
            )
            .join(EventRSVP, EventRSVP.event_id == Event.id)
            .where(*rsvp_filter)
            .group_by(Event.id, Event.title, Event.event_type, Event.start_datetime)
            .having(
                func.sum(case((EventRSVP.status == RSVPStatus.GOING, 1), else_=0)) > 0
            )
            .order_by(
                func.sum(case((EventRSVP.checked_in.is_(True), 1), else_=0)).desc()
            )
            .limit(10)
        )
        top_rows = (await self.db.execute(top_q)).all()
        top_events = []
        for r in top_rows:
            g = r.going_count or 0
            c = r.checked_in_count or 0
            top_events.append(
                {
                    "event_id": r.event_id,
                    "title": r.title,
                    "event_type": (
                        r.event_type.value
                        if hasattr(r.event_type, "value")
                        else str(r.event_type)
                    ),
                    "start_datetime": r.start_datetime,
                    "going_count": g,
                    "checked_in_count": c,
                    "attendance_rate": round(c / g, 4) if g > 0 else 0.0,
                }
            )

        return {
            "total_events": total_events,
            "total_rsvps": total_rsvps,
            "total_checked_in": checked_in_count,
            "avg_attendance_rate": round(avg_attendance_rate, 4),
            "check_in_rate": round(check_in_rate, 4),
            "avg_checkin_minutes_before": avg_checkin_minutes_before,
            "event_type_distribution": event_type_distribution,
            "monthly_event_counts": monthly_event_counts,
            "top_events": top_events,
        }

    async def send_event_notification(
        self,
        event_id: UUID,
        organization_id: UUID | str,
        notification_type: str,
        target: str = "all",
        message: Optional[str] = None,
        *,
        recipients: Optional[Collection[str]] = None,
    ) -> Tuple[int, str]:
        """
        Build a recipient list for an event notification and log it.

        Args:
            event_id: The event to notify about.
            organization_id: The organization scope.
            notification_type: One of announcement, reminder, follow_up,
                               missed_event, check_in_confirmation.
            target: Target audience — all, going, not_responded,
                    checked_in, not_checked_in.
            message: Optional custom message body.
            recipients: The members to send to, in place of ``target``, for
                a caller that has already decided who is due the notice
                (Send reminders). Still limited to current members.

        Returns:
            Tuple of (recipients_count, human-readable summary message).

        Raises:
            ValueError: If the event is not found or is cancelled.
        """
        # Verify the event exists and belongs to the organization
        result = await self.db.execute(
            select(Event).where(
                Event.id == str(event_id),
                Event.organization_id == str(organization_id),
            )
        )
        event = result.scalar_one_or_none()
        if not event:
            raise ValueError("Event not found")

        if event.is_cancelled:
            raise ValueError("Cannot send notifications for a cancelled event")
        # Members cannot open a draft, so its notice led to a 404; Send
        # reminders refuses one for the same reason (EV2-15).
        if event.is_draft:
            raise ValueError("This event has not been published yet.")
        if notification_type == "missed_event":
            # Nobody has missed an event that is not over. The panel offers
            # every kind of notice at any time.
            ended_at = self._as_utc(self.effective_end(event))
            if ended_at is None or ended_at > datetime.now(dt_timezone.utc):
                raise ValueError(
                    "A missed event notice can be sent once the event has ended."
                )
        elif notification_type == "reminder" and self._is_over(event):
            raise ValueError(REMINDER_AFTER_END)

        # Fetch all active members
        members_result = await self.db.execute(
            select(User.id).where(
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
                User.status.in_(
                    (
                        await load_suspension_policy(self.db, organization_id)
                    ).event_statuses()
                ),
            )
        )
        # A restricted event's notices reach its audience alone, whichever
        # target is picked: every target below is limited to this set.
        all_member_ids = set(
            await EventAudienceService(self.db).keep_audience(
                event, (row[0] for row in members_result.all())
            )
        )

        # Fetch RSVPs for filtering
        rsvp_result = await self.db.execute(
            select(EventRSVP).where(EventRSVP.event_id == str(event_id))
        )
        rsvps = rsvp_result.scalars().all()

        rsvp_by_user: Dict[str, Any] = {}
        for rsvp in rsvps:
            rsvp_by_user[str(rsvp.user_id)] = rsvp

        # Build recipient list based on target
        recipient_ids: List[str] = []

        if target == "all":
            recipient_ids = list(all_member_ids)
        elif target == "going":
            recipient_ids = [
                uid
                for uid, r in rsvp_by_user.items()
                if r.status == RSVPStatus.GOING and uid in all_member_ids
            ]
        elif target == "not_responded":
            responded_ids = set(rsvp_by_user.keys())
            # A nudge to answer: not for a member on leave for a training
            # session or business meeting (owner decision 2026-12-01).
            away = (
                await on_leave_by_event(
                    self.db,
                    str(organization_id),
                    all_member_ids,
                    [as_leave_event(event)],
                )
            ).get(str(event.id), set())
            recipient_ids = [
                uid
                for uid in all_member_ids
                if uid not in responded_ids and uid not in away
            ]
        elif target == "checked_in":
            recipient_ids = [
                uid
                for uid, r in rsvp_by_user.items()
                if r.checked_in and uid in all_member_ids
            ]
        elif target == "not_checked_in":
            checked_in_ids = {uid for uid, r in rsvp_by_user.items() if r.checked_in}
            # Members who RSVP'd going but did not check in
            recipient_ids = [
                uid
                for uid, r in rsvp_by_user.items()
                if r.status == RSVPStatus.GOING
                and uid not in checked_in_ids
                and uid in all_member_ids
            ]

        if recipients is not None:
            # The caller's list, not a second answer to "who": Send reminders
            # leaves out members on leave, and the audience "all" does not.
            recipient_ids = [
                str(uid) for uid in recipients if str(uid) in all_member_ids
            ]

        # Two kinds say something about the member, so the audience picked
        # cannot widen them past the members it is true of: "you missed it"
        # is not sent to anyone who checked in, and "your check-in has been
        # confirmed" only to those who did.
        present = {uid for uid, r in rsvp_by_user.items() if r.checked_in}
        if notification_type == "missed_event":
            recipient_ids = [uid for uid in recipient_ids if uid not in present]
        elif notification_type == "check_in_confirmation":
            recipient_ids = [uid for uid in recipient_ids if uid in present]

        if not recipient_ids:
            # Reported as sent, a notice that reached nobody cleared the
            # organizer's message from the panel; a refusal leaves it there
            # to send to another audience.
            raise ValueError("Nobody in that audience would receive this notice.")

        type_labels = {
            "announcement": "Announcement",
            "reminder": "Reminder",
            "follow_up": "Follow-up",
            "missed_event": "Missed event notice",
            "check_in_confirmation": "Check-in confirmation",
        }
        label = type_labels.get(notification_type, notification_type)

        logger.info(
            "Event notification: type={}, target={}, event={}, "
            "recipients={}, custom_message={}",
            notification_type,
            target,
            event_id,
            len(recipient_ids),
            bool(message),
        )

        # Build notification subject and body
        subject = f"{label}: {event.title}"
        default_messages = {
            "announcement": (
                f'New announcement for "{event.title}". '
                f"Check the event page for details."
            ),
            "reminder": (
                f'Reminder: "{event.title}" is coming up. '
                f"Please check the event details."
            ),
            "follow_up": (
                f'Follow-up regarding "{event.title}". '
                f"Please review the event page."
            ),
            "missed_event": (
                f'You missed "{event.title}". ' f"Please review the event details."
            ),
            "check_in_confirmation": (
                f'Your check-in for "{event.title}" has been confirmed.'
            ),
        }
        body = message or default_messages.get(
            notification_type,
            f'Notification regarding "{event.title}".',
        )
        action_url = f"/events/{event_id}"
        now = datetime.now(dt_timezone.utc)

        # Create in-app notifications for each recipient
        notif_service = NotificationsService(self.db)
        delivered_count = 0
        for uid in recipient_ids:
            entry, error = await notif_service.log_notification(
                organization_id=organization_id,
                log_data={
                    "recipient_id": uid,
                    "channel": NotificationChannel.IN_APP,
                    "subject": subject,
                    "message": body,
                    "category": NotificationCategory.EVENTS,
                    "action_url": action_url,
                    "delivered": True,
                    "sent_at": now,
                },
            )
            if entry:
                delivered_count += 1
            else:
                logger.warning(
                    "Failed to deliver notification to user {}: {}",
                    uid,
                    error,
                )

        # And by email, the channel of record (CLAUDE.md pitfall 18).
        # Non-fatal: the bell entries are already written, and a mail outage
        # must not turn a delivered notice into an error for the organizer.
        try:
            await self._email_event_notification(
                event,
                recipient_ids,
                organization_id,
                notification_type,
                subject,
                body,
            )
        except Exception as e:
            logger.error(
                "Failed to email {} notification for event {}: {}",
                notification_type,
                event_id,
                e,
            )

        summary = (
            f"{label} notification sent to " f"{counted(delivered_count, 'recipient')}"
        )

        return delivered_count, summary

    async def _email_event_notification(
        self,
        event: Event,
        user_ids: List[str],
        organization_id: UUID | str,
        notification_type: str,
        subject: str,
        body: str,
    ) -> int:
        """Email an organizer's notice to the members in *user_ids* who
        receive its kind, in one send however many members it reaches.
        Returns how many emails were accepted."""
        from app.services.email_service import EmailService, wrap_email_body

        kind = NOTIFICATION_EMAIL_KINDS.get(notification_type)
        if kind is None:
            return 0
        org, recipients = await self._event_email_recipients(
            user_ids, organization_id, kind, event=event
        )
        if not recipients:
            return 0
        url = f"{settings.FRONTEND_URL}/events/{event.id}"
        body_html = (
            f"<p>{_html.escape(body)}</p>"
            '<p style="text-align: center;">'
            f'<a href="{_html.escape(url)}" class="button" role="link">'
            "View Event</a></p>"
        )
        success, _ = await EmailService(organization=org).send_email(
            to_emails=[user.email for user in recipients],
            subject=subject,
            html_body=wrap_email_body(org, event.title, body_html),
            text_body=f"{body}\n\nView Event: {url}",
            db=self.db,
            template_type="event_notification",
        )
        return success
