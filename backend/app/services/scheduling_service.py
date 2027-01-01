"""
Scheduling Service

Business logic for shift scheduling including shift management,
attendance tracking, and calendar views.
"""

import html as _html
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from enum import Enum
from typing import (
    Any,
    Collection,
    Dict,
    Iterable,
    List,
    Mapping,
    Optional,
    Sequence,
    Set,
    Tuple,
)
from uuid import UUID
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import and_, case, delete, func
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.error_codes import CodedValueError, ErrorCode
from app.core.utils import generate_uuid, list_within_detail_limit, utc_isoformat
from app.models.apparatus import Apparatus, EquipmentCheckTemplate
from app.models.call_tracking import CallTrackingMode
from app.models.external_shift_hours import ExternalShiftHours
from app.models.leave_request import LeaveRequest, LeaveRequestStatus
from app.models.notification import NotificationLog
from app.models.scheduling_module_config import SchedulingModuleConfig
from app.models.training import (
    WORKING_ASSIGNMENT_STATUSES,
    AssignmentStatus,
    BasicApparatus,
    EnrollmentStatus,
    PatternType,
    ProgramEnrollment,
    RequirementType,
    Shift,
    ShiftAssignment,
    ShiftAttendance,
    ShiftCall,
    ShiftCompletionReport,
    ShiftDutyType,
    ShiftPattern,
    ShiftPatternOccurrence,
    ShiftPosition,
    ShiftPreWorkSession,
    ShiftStatus,
    ShiftSwapRequest,
    ShiftTemplate,
    ShiftTemplateEquipmentCheck,
    ShiftTimeOff,
    SwapRequestStatus,
    TimeOffStatus,
    TrainingProgram,
    TrainingRequirement,
    TrainingStatus,
)
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    MemberLeaveOfAbsence,
    Organization,
    User,
    UserStatus,
)
from app.schemas.organization import SchedulingNotificationSettings
from app.services.apparatus_setup_switch import replaced_setup_ids
from app.services.call_tracking_service import CallTrackingService
from app.services.clearance_policy import ClearanceActivity
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.equipment_occasion_service import (
    EDIT_LOOKBACK_DAYS,
    EquipmentOccasionService,
)
from app.services.evaluation_credit_retry import record_resync_failure
from app.services.external_shift_hours_service import ExternalShiftHoursService
from app.services.imported_signup_service import ImportedSignupService
from app.services.member_leave_service import MemberLeaveService
from app.services.member_supervisor_service import MemberSupervisorService
from app.services.notifications_service import NotificationsService
from app.services.position_recipients import current_holder_ids
from app.services.scheduling_module_config_service import (
    department_seat_labels,
    load_medical_clearance_rule,
    load_trainer_cards,
)
from app.services.shift_eligibility_service import (
    DEFAULT_LATE_SIGNUP_GRACE_MINUTES,
    DEFAULT_SIGNUP_CLOSES_MINUTES_BEFORE,
)
from app.services.shift_scope import BoundShiftScope
from app.services.shift_wording import shift_wording
from app.services.staffing_clearance_service import (
    NOT_CLEARED,
    NOT_CLEARED_EVENTS,
    NOT_CLEARED_SELF,
    StaffingClearanceService,
)
from app.services.suspension_policy import (
    SUSPENDED_FROM_SHIFTS,
    SuspensionPolicy,
    is_suspended,
    load_suspension_policy,
)
from app.services.training_compliance import (
    CreditedHours,
    completion_window,
    counted_through,
    counts_shift_attendance,
    evaluate_member_requirement_detail,
    load_compliance_grading,
    load_credited_shift_dates,
    member_join_date,
    requirement_as_of,
)
from app.services.training_waiver_service import fetch_org_waivers
from app.utils.apparatus_ref import (
    apparatus_in_use,
    apparatus_ref_exists,
    resolve_apparatus_display_map,
    resolve_apparatus_ref,
)
from app.utils.counted import counted
from app.utils.db_retry import is_deadlock_error
from app.utils.duty_shifts import duty_shifts_only, shift_noun
from app.utils.hours import hours_from_minutes, sum_hours_to_quarter
from app.utils.link_tokens import link_token_hash
from app.utils.member_names import format_display_name
from app.utils.membership import is_administrative, is_retired
from app.utils.model_updates import apply_updates, reject_null_for_required
from app.utils.org_locks import SIGNUP_MATCHING, lock_organization_scope
from app.utils.org_scoping import assert_all_in_org, assert_in_org
from app.utils.org_timezone import (
    org_today,
    resolve_org_today,
    resolve_scheduling_timezone,
)
from app.utils.positions import (
    CANONICAL_POSITIONS,
    MAX_TRAINING_SEATS,
    SEAT_NAME_MAX_LENGTH,
    UnknownSeatError,
    crew_slots_left,
    given_up_seats,
    normalize_stored_positions,
    normalize_training_positions,
    position_label,
    resolve_department_seat,
    resolve_seat,
    training_seat_base,
    training_seat_token,
    training_seat_tokens,
)
from app.utils.shift_seats import member_seat_on_shift, seat_key, seat_matches


def sunday_week_start(day: date) -> date:
    """The Sunday that starts the week containing ``day``.

    The department's week runs Sunday to Saturday, which is how the shift board
    draws it. Python's ``weekday()`` counts from Monday, so a week built from it
    disagreed with the board every Sunday: "Shifts this week" counted the week
    just ending while the board showed the one starting.
    """
    return day - timedelta(days=(day.weekday() + 1) % 7)


def _scheduling_minutes(
    settings: Dict[str, Any], key: str, default: int, ceiling: int
) -> int:
    """Read one clamped minute count out of an org's scheduling settings.

    Module-level rather than a closure inside ``_signup_window_error`` because
    two rules now depend on the same number and must not drift: the officer's
    signup deadline, and how long past a shift's end its signup may still be
    reopened. A reopen bound looser than the window it lifts would hand the
    officer a button whose only outcome is the refusal it just cleared.

    Unvalidated JSON an admin can hand-edit. Degrade to the built-in window
    rather than raising: an exception here would refuse every signup in the
    department over one mistyped value (pitfall #19).
    """
    sched = settings.get("scheduling")
    if not isinstance(sched, dict):
        sched = {}
    try:
        value = int(sched.get(key, default))
    except (TypeError, ValueError):
        return default
    return min(max(value, 0), ceiling)


def _leave_refusal_with_dates(leaves: Sequence[MemberLeaveOfAbsence]) -> str:
    """Why an officer cannot assign a member during their leave, with the
    dates, so they can pick a day either side of it (owner decision
    2026-12-27)."""
    start = min(leave.start_date for leave in leaves)
    ends = [leave.end_date for leave in leaves]
    if any(end is None for end in ends):
        away = f"from {_notice_date(start, '')}, with no end date set"
        outside = "before it"
    else:
        last = max(end for end in ends if end is not None)
        away = f"from {_notice_date(start, '')} to {_notice_date(last, '')}"
        outside = "before or after it"
    return (
        f"Member is on a leave of absence {away}, so they cannot be assigned "
        f"to this shift. They can be assigned {outside}."
    )


def _notice_date(value, fallback: str) -> str:
    """A shift or leave date as a notice prints it: ``Sep 30, 2026``.

    Notification bodies and email subjects are read by members, who were being
    shown ``2026-09-30``. ``%b %d, %Y`` is the form the scheduled reminders and
    the email-template preview already use, so a member sees one date format
    whichever sender wrote to them. A shift date is the org-local calendar day
    and carries no time, so there is nothing to convert.
    """
    return value.strftime("%b %d, %Y") if value else fallback


def _position_label(position, custom_labels=None) -> str:
    """Human-readable position for a notification body.

    `ShiftPosition` is declared twice — once in `app.models.training` and once
    in `app.schemas.scheduling` — so an `isinstance` check against either one
    misses members of the other, and the enum falls through to its repr:
    members were told they had been assigned to the
    "ShiftPosition.FIREFIGHTER position". Reading `.value` off whatever arrives
    is indifferent to which class it came from, and also covers the ORM
    attribute, whose `str()` is the same repr.

    The value is then the seat *token*, which is not always what the department
    calls the seat: the EMT seat is stored as "ems", so a body built from the
    token told a member they were assigned to the "ems position" for a seat
    every screen calls EMT.

    ``custom_labels`` (``department_seat_labels``) names a department's own
    seat the way its Position Names do, rather than by the stored value.
    """
    value = getattr(position, "value", position)
    if not value:
        return "unspecified"
    return position_label(value, custom_labels)


#: How far past a shift's end a member's own check-out still counts.
SELF_CHECK_OUT_GRACE = timedelta(hours=1)


def self_check_out_time(
    checked_in_at: datetime, shift_end: Optional[datetime], now: datetime
) -> Tuple[datetime, bool]:
    """When a member's own check-out is recorded, and whether it was capped.

    Owner decision 2026-12-15 (SCH2-5): a check-out more than an hour after
    the shift ended is recorded at that hour, so a member who forgets to
    check out is not credited every hour until they remember. Checking out
    five days after a 12-hour shift used to record 120 hours. An officer can
    still correct the record, and close-out can enter the hours by hand.

    A shift with no end time has nothing to cap against. A member who only
    checked in after the cap is credited nothing rather than negative time.
    """
    end = _as_utc(shift_end)
    current = _as_utc(now) or now
    if end is None:
        return current, False
    latest = end + SELF_CHECK_OUT_GRACE
    if current <= latest:
        return current, False
    return max(latest, _as_utc(checked_in_at) or latest), True


def _as_utc(value: Optional[datetime]) -> Optional[datetime]:
    """A stored DATETIME as an aware UTC instant.

    MySQL DATETIME carries no offset, so a value read back through
    ``DateTime(timezone=True)`` arrives naive, and comparing it against an
    aware ``now`` raises TypeError — which would 500 every check-in and every
    signup. Everything is stored as UTC (see UTCResponseBase), so that is what
    a naive value is.
    """
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _to_minute(value: Optional[datetime]) -> Optional[datetime]:
    """A time as an aware UTC instant cut to the minute, for telling whether
    the close-out wizard sent a time back changed: its fields hold minutes,
    so a stored check-in's seconds never survive the round trip."""
    instant = _as_utc(value)
    if instant is None:
        return None
    return instant.astimezone(timezone.utc).replace(second=0, microsecond=0)


def _minutes_phrase(total: int) -> str:
    """ "90 minutes" as "an hour and a half" — how an officer would say it.

    The refusal is read by somebody who has just been told they cannot work a
    shift; "closed 120 minutes before" makes them do arithmetic to find out how
    early they needed to act.
    """
    if total % 60 == 0 and total >= 60:
        hours = total // 60
        return f"{hours} hour{'s' if hours != 1 else ''}"
    if total > 60:
        hours, rest = divmod(total, 60)
        return (
            f"{hours} hour{'s' if hours != 1 else ''} "
            f"{rest} minute{'s' if rest != 1 else ''}"
        )
    return f"{total} minute{'s' if total != 1 else ''}"


# The least time after its start an open-ended shift is treated as running.
#
# `end_time` is nullable, so "when did this shift finish" has no answer for
# some rows, and the roster deadline needs one or it cannot bound them at all.
# Twelve hours because it is `checkin_closes_hours_after`'s own default, which
# is the department's existing statement about how long after a shift people
# may still be dealing with it.
#
# A *floor*, not the value: `open_ended_cushion_hours` takes the department's
# configured setting when it is larger, so a department that widened check-in
# to seventy-two hours does not get a roster that locks sixty hours before
# check-in does. It does not follow the setting *down*, because check-in
# closing early says nothing about a crew still being out, and locking a live
# shift's roster is the failure that actually strands people mid-shift.
OPEN_ENDED_SHIFT_CUSHION_HOURS = 12


def _checklist_timing(settings: Dict[str, Any]) -> Dict[str, Any]:
    """The department's checklist-timing block, or an empty one.

    `or {}` alone only survives a *falsy* wrong type. A legacy or hand-edited
    organization holding a truthy non-object at either level — a string, a
    list — reached `.get` on it and raised AttributeError, which is not a
    degraded window but a 500: `/scheduling/settings` is read by every member,
    and the roster deadline resolves through here too. Both readers of this
    block now go through one function so neither can drift back (pitfall #19:
    unvalidated JSON degrades, it does not raise).
    """
    reports = settings.get("shift_reports")
    if not isinstance(reports, dict):
        return {}
    timing = reports.get("checklist_timing")
    return timing if isinstance(timing, dict) else {}


def open_ended_cushion_hours(settings: Dict[str, Any]) -> int:
    """How long past its start an open-ended shift still counts as running.

    Reads the department's ``checkin_closes_hours_after`` so the two windows
    agree: with it at seventy-two, check-in accepts an arrival at hour twenty
    while a fixed twelve-hour cushion had already refused every non-admin
    roster operation at hour twelve — two conflicting statements about the same
    shift. Floored at the built-in default so tightening check-in cannot lock a
    crew out of a roster they are still working.

    Unvalidated JSON an admin can hand-edit, so a bad value degrades to the
    floor rather than raising (pitfall #19).
    """
    timing = _checklist_timing(settings)
    try:
        configured = int(timing.get("checkin_closes_hours_after", 0))
    except (TypeError, ValueError):
        configured = 0
    return max(OPEN_ENDED_SHIFT_CUSHION_HOURS, min(configured, 72))


def _extra_tour_days(template: Any) -> int:
    """Whole days a template's stated length runs past its clock times.

    07:00 to 07:00 stated as 48 hours is a two-day tour, one day longer than
    the times alone say. A length that is not the clock span plus whole days
    does not describe a tour, and the times stand.
    """
    try:
        s_h, s_m = map(int, template.start_time_of_day.split(":"))
        e_h, e_m = map(int, template.end_time_of_day.split(":"))
        stated = float(template.duration_hours)
    except (AttributeError, TypeError, ValueError):
        return 0
    minutes = (e_h * 60 + e_m) - (s_h * 60 + s_m)
    span = (minutes if minutes > 0 else minutes + 24 * 60) / 60
    days = (stated - span) / 24
    return round(days) if days >= 1 and abs(days - round(days)) < 0.01 else 0


def closeout_backlog_halves(
    organization_id: Any, settings: Dict[str, Any], now: datetime
) -> tuple[tuple, tuple]:
    """Criteria for the shifts that have ended and were never closed out.

    Returned as two halves rather than one clause, because a shift's end is not
    one column. A shift that states an ``end_time`` ended at it; one that states
    none ended when the department's open-ended cushion ran out, and the cushion
    is the same number the roster lock stands on. Anything that reads this needs
    to know which half a row came from — the hub's metric dates each row's age
    from the column that made it eligible, and dating an open-ended shift from
    its start announces it as three days overdue the moment it appears in a
    department running a seventy-two hour cushion.

    Cancelled and finalized shifts are excluded here rather than by each caller.
    A cancelled shift did not run, so there is nothing to record about it, and
    counting one makes a backlog that can never reach zero.

    Pure, and the single definition of this population: the administration
    metric and the close-out queue read it through this so they cannot come to
    different answers about which shifts are waiting.
    """
    cushion = timedelta(hours=open_ended_cushion_hours(settings))
    scoped = (
        Shift.organization_id == organization_id,
        Shift.status != ShiftStatus.CANCELLED,
        Shift.is_finalized.is_(False),
    )
    ended = (*scoped, Shift.end_time.isnot(None), Shift.end_time < now)
    open_ended = (
        *scoped,
        Shift.end_time.is_(None),
        Shift.start_time < now - cushion,
    )
    return ended, open_ended


def shift_not_over_criteria(settings: Dict[str, Any], now: datetime):
    """Shifts that have not yet ended, as one clause — what an open-shift list
    may offer.

    The exact complement of ``closeout_backlog_halves``'s two "ended" halves:
    a shift with an ``end_time`` is over at it, and an open-ended one is over a
    cushion after its start. The open-shift board filtered only by
    ``shift_date``, so a shift dated today that ended at 20:00 was still listed
    — with a live Sign Up button for a scheduling admin — at 22:00. Comparing
    instants in UTC, rather than the calendar day, is what keeps a shift that
    crosses midnight listed until it actually ends.
    """
    cushion = timedelta(hours=open_ended_cushion_hours(settings))
    return or_(
        and_(Shift.end_time.isnot(None), Shift.end_time >= now),
        and_(Shift.end_time.is_(None), Shift.start_time >= now - cushion),
    )


def closeout_backlog_criteria(
    organization_id: Any, settings: Dict[str, Any], now: datetime
):
    """The same population as one clause, for a caller that lists rather than counts."""
    ended, open_ended = closeout_backlog_halves(organization_id, settings, now)
    return or_(and_(*ended), and_(*open_ended))


def closeout_effective_end(settings: Dict[str, Any]):
    """When a shift was over, as an orderable SQL expression.

    ``end_time`` where there is one, else ``start_time`` plus the cushion — the
    same rule ``closeout_backlog_halves`` selects on and the same one
    ``shiftEndInstant`` applies in the client. Ordering a queue by it is what
    makes "oldest first" and pagination agree; ordering by ``start_time``
    instead interleaves an open-ended shift with shifts that ended hours before
    it did.
    """
    cushion = open_ended_cushion_hours(settings)
    return case(
        (Shift.end_time.isnot(None), Shift.end_time),
        else_=Shift.start_time + text(f"INTERVAL {int(cushion)} HOUR"),
    )


def _stated_or_assumed_end(shift: Any, settings: Dict[str, Any]) -> Optional[datetime]:
    """When the shift ends: its end time, or the open-ended cushion past its
    start. None when it states neither."""
    end = _as_utc(getattr(shift, "end_time", None))
    start = _as_utc(getattr(shift, "start_time", None))
    if end is None and start is not None:
        end = start + timedelta(hours=open_ended_cushion_hours(settings))
    return end


def holds_day(shift: Any, day: date, org: Optional[Organization]) -> date:
    """The day to read clearance holds on for a seat on this shift.

    Its own *day*, so correcting an old roster is not stopped by a hold placed
    since, except while the crew is still out: a shift that began yesterday
    evening takes a new seat today, and a hold placed since midnight counts.
    """
    today = org_today(org)
    if day >= today:
        return day
    end = _stated_or_assumed_end(shift, (org.settings if org else None) or {})
    return today if end is not None and end >= datetime.now(timezone.utc) else day


def _roster_deadline_from(shift: Any, settings: Dict[str, Any]) -> Optional[datetime]:
    """The last instant this shift's roster may change, from data alone.

    Pure, because two callers need it and only one of them can reach the
    database: ``_roster_deadline`` loads the organization and delegates here,
    while ``_signup_window_error`` is a static rule that already receives the
    settings and must cap a stored override against the same bound.

    None when the shift states neither an end nor a readable start — a row this
    rule cannot judge is not one it should lock.
    """
    end = _stated_or_assumed_end(shift, settings)
    if end is None:
        return None
    grace = _scheduling_minutes(
        settings, "late_signup_grace_minutes", DEFAULT_LATE_SIGNUP_GRACE_MINUTES, 1440
    )
    return end + timedelta(minutes=grace)


# The widest span a member-facing shift listing will scan. Matches
# MAX_OPEN_SHIFTS_DAYS on /shifts/open, which bounds the same kind of read for
# the same reason: eligibility is not expressible in SQL, so the rows have to
# be fetched before they can be filtered.
MEMBER_SHIFT_WINDOW_DAYS = 366


#: The Requests tab, opened on its swaps.
SWAP_REQUESTS_URL = "/scheduling?tab=requests&requestView=swaps"

#: The subject of the notice a member gets when the waiting list seats them.
#: Also how ``_waitlist_seat_email_allowed`` finds the earlier ones.
WAITLIST_SEAT_SUBJECT = "A seat opened up for you"

#: How far back a seat from the waiting list counts against the email limit.
WAITLIST_SEAT_EMAIL_WINDOW = timedelta(hours=24)

#: The most seats from the waiting list a member is emailed about, across all
#: sheets, within the window. One sheet is emailed about once in it.
WAITLIST_SEAT_EMAIL_CAP = 3


class SignupActor(str, Enum):
    """Who is doing the seating, which is what decides the deadline.

    The signup window is not one cutoff but three, because the three have
    genuinely different jobs. A member choosing to work a shift is making a
    commitment beforehand; an officer standing in front of a short crew is
    solving a problem now; a scheduling administrator entering what actually
    happened is keeping records, and records are written after the fact by
    definition.

    Resolved by the endpoint, not by the service — the service stays ignorant
    of the caller's permissions, matching how every other check in this file
    is layered.
    """

    #: Self-signup, a standing claim, or accepting a swap offer.
    MEMBER = "member"
    #: Holds ``scheduling.assign``, or is this shift's own officer.
    ASSIGNER = "assigner"
    #: Holds ``scheduling.manage``. Never bounded — this is the records path.
    MANAGER = "manager"


@dataclass(frozen=True)
class OpenSeats:
    """Which seats on one shift nobody has taken yet.

    ``filter_shifts_with_open_positions`` answers "is anything open here" and
    stops at the first gap, which is the right question for a staffing-gap
    report and the wrong one for a member: a firefighter is not helped by a
    shift whose only empty chair is the driver's. This carries the answer per
    position so the two can be intersected.
    """

    #: Position names, casefolded, with at least one unclaimed seat.
    positions: Set[str] = field(default_factory=set)
    #: Training-seat tokens ("training:driver"), casefolded, with an unclaimed
    #: seat. Apart from ``positions`` because a training seat is open or taken
    #: on its own count whatever shape the crew's seats have: a shift judged on
    #: headcount, or one whose crew is full, can still have room for a trainee.
    training: Set[str] = field(default_factory=set)
    #: For a shift that names no seats: whether the crew is still short of its
    #: stated size. ``None`` means no size was ever stated, which is not the
    #: same as full — see ``open_positions_by_shift``.
    unnamed_headroom: Optional[bool] = None
    #: Whether the shift names seats at all, so a caller can tell an empty
    #: ``positions`` set ("every named seat is taken") apart from a shift that
    #: has no named seats and is judged on headcount instead.
    has_named_seats: bool = False
    #: Set when ``exclude_user_id`` is already on this shift. Carried as its own
    #: flag rather than as an empty answer: "you are on it" and "it is full"
    #: are different facts, and an unsized shift's ``unnamed_headroom`` of
    #: ``None`` legitimately means "still claimable", so an empty ``OpenSeats``
    #: cannot stand in for either.
    member_already_assigned: bool = False


# What ``review_time_off`` answers a reviewer who neither manages scheduling
# nor supervises the requester today; the endpoint maps it to 403.
NOT_REQUESTERS_SUPERVISOR = (
    "Only a scheduling officer or the member's current supervisor can review "
    "this request"
)


def _seated_order(assignment: Any) -> Tuple[str, str]:
    """Oldest first, then by id where two were seated in the same second."""
    created = getattr(assignment, "created_at", None)
    return (created.isoformat() if created else "~", str(assignment.id))


class SchedulingService:
    """Service for scheduling management"""

    PROTECTED_FIELDS = frozenset(
        {
            "id",
            "organization_id",
            "created_at",
            "updated_at",
            "created_by",
        }
    )

    INACTIVE_ASSIGNMENT_STATUSES = [
        AssignmentStatus.DECLINED,
        AssignmentStatus.CANCELLED,
    ]
    # Crew who took the shift (see the model's WORKING_ASSIGNMENT_STATUSES).
    WORKING_ASSIGNMENT_STATUSES = list(WORKING_ASSIGNMENT_STATUSES)

    def __init__(self, db: AsyncSession):
        self.db = db
        # An unavailable rig's status reason is for apparatus permission
        # holders. Off until the caller has checked its viewer, so a path that
        # forgets to set it withholds the reason.
        self.show_apparatus_status_reason = False
        # Advisories produced by the last write, for the endpoint to attach to
        # its response. Initialised here so a caller that reads them after a
        # path which sets nothing gets an empty list rather than AttributeError.
        self.last_assignment_warnings: List[Dict[str, Any]] = []
        self.last_generation_warnings: List[str] = []
        self.last_generation_seat_warnings: List[str] = []
        # Whether the last swap review needed the qualification override, so
        # the endpoint audits the override only when it actually waived one.
        self.last_review_overrode_qualification = False
        # Whether the last assignment write seated a member in an ungranted
        # custom seat by officer override, so the endpoint audits it only when
        # the override actually waived something.
        self.last_assignment_overrode_seat = False
        # Whether the last create_assignment lost a deadlock before saving
        # anything, so the whole request may be run again.
        self.last_assignment_deadlocked = False
        # Whether the last assignment write seated a member who is not
        # medically cleared for the seat by officer override, so the endpoint
        # audits it only when the override actually waived the gate.
        self.last_assignment_overrode_clearance = False
        # Whether the last close-out's overrides let it past an outstanding
        # equipment check, or a missing trainee report or evaluation, so the
        # endpoint audits an override only when it waived something.
        self.last_finalize_waived_checks = False
        self.last_finalize_waived_reports = False

    # ============================================
    # Generic Helpers
    # ============================================

    @staticmethod
    def _orm_to_dict(
        record: Any,
        name_map: Optional[Dict[str, str]] = None,
        name_field: str = "user_id",
        name_key: str = "user_name",
    ) -> Dict[str, Any]:
        """Convert an ORM record to a dict, optionally adding a resolved name.

        ``name_map`` maps string IDs to display names.  When provided,
        ``record.<name_field>`` is looked up and stored under ``name_key``.
        """
        d: Dict[str, Any] = {
            c.key: getattr(record, c.key) for c in record.__table__.columns
        }
        if name_map is not None:
            raw_id = getattr(record, name_field, None)
            d[name_key] = name_map.get(str(raw_id)) if raw_id else None
        return d

    async def _crud_create(
        self,
        model_class: Any,
        data_dict: dict,
        org_id: UUID | str,
        created_by: UUID | str | None = None,
    ) -> Tuple[Optional[Any], Optional[str]]:
        """Generic create: instantiate *model_class*, add, commit, refresh."""
        try:
            kwargs: Dict[str, Any] = {"organization_id": org_id, **data_dict}
            if created_by is not None:
                kwargs["created_by"] = created_by
            record = model_class(**kwargs)
            self.db.add(record)
            await self.db.commit()
            await self.db.refresh(record)
            return record, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def _crud_update(
        self,
        record: Any,
        update_data: dict,
        protected_fields: Optional[frozenset] = None,
    ) -> Tuple[Optional[Any], Optional[str]]:
        """Generic update: apply *update_data* to an existing ORM *record*,
        skipping protected fields, then commit and refresh."""
        try:
            pf = protected_fields or self.PROTECTED_FIELDS
            reject_null_for_required(record, update_data, skip=pf)
            for key, value in update_data.items():
                if key not in pf:
                    setattr(record, key, value)
            await self.db.commit()
            await self.db.refresh(record)
            return record, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def _crud_delete(
        self,
        record: Any,
    ) -> Tuple[bool, Optional[str]]:
        """Generic delete: remove *record*, commit."""
        try:
            await self.db.delete(record)
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, str(e)

    @staticmethod
    def _frontend_url() -> str:
        """Base URL for links in outgoing email."""
        from app.core.config import settings

        return (getattr(settings, "FRONTEND_URL", "") or "").rstrip("/")

    async def _member_display_name(self, user_id: Any) -> str:
        """The name a member goes by, or an empty string if it cannot be resolved.

        Empty rather than a placeholder: the templates open with
        "Hello {{recipient_name}}," and an unresolved name reads better as
        "Hello," than as "Hello Unknown,".
        """
        result = await self.db.execute(select(User).where(User.id == str(user_id)))
        user = result.scalar_one_or_none()
        if not user:
            return ""
        return user.display_name or ""

    async def _send_notification(
        self,
        recipient_ids: set,
        subject: str,
        message: str,
        category: str,
        organization_id: UUID | str,
        action_url: str = "",
        notification_metadata: Optional[dict] = None,
        send_email: bool = False,
        email_subject: Optional[str] = None,
        email_html_body: Optional[str] = None,
        email_cc: Optional[list] = None,
        email_template_type: Optional[str] = None,
        email_template: Optional[Any] = None,
        email_context: Optional[dict] = None,
        email_defaults: Optional[tuple] = None,
        org: Optional[Any] = None,
        email_kind: Optional[EmailKind] = None,
    ) -> None:
        """Create in-app NotificationLog records and optionally send email.

        This is the shared backbone for all scheduling notification methods.
        Failures are logged but never propagated.

        Pass *email_template* (an ``EmailTemplateType``) together with
        *email_context* and *email_defaults* — ``(subject, html, text)`` — to
        send through the department's editable template, falling back to those
        defaults. Callers that have no template still pass *email_html_body*
        and get the generic chrome.

        *email_kind* is required when *send_email* is set: recipients who have
        turned that kind of email off still get the in-app entry, but not the
        email.
        """
        try:
            for rid in recipient_ids:
                notif = NotificationLog(
                    id=generate_uuid(),
                    organization_id=str(organization_id),
                    recipient_id=rid,
                    channel="in_app",
                    category=category,
                    subject=subject,
                    message=message,
                    action_url=action_url,
                    notification_metadata=notification_metadata,
                    delivered=True,
                )
                self.db.add(notif)
            await self.db.flush()

            if send_email and org:
                try:
                    from app.services.email_service import EmailService, wrap_email_body

                    if email_kind is None:
                        raise ValueError("send_email needs an email_kind")
                    recipient_result = await self.db.execute(
                        select(User.email, User.notification_preferences).where(
                            User.id.in_(list(recipient_ids)),
                            User.organization_id == str(organization_id),
                            User.email.isnot(None),
                        )
                    )
                    department_required = department_required_kinds(org)
                    to_emails = [
                        email
                        for email, prefs in recipient_result.all()
                        if email
                        and member_receives_email(
                            prefs, email_kind, department_required
                        )
                    ]
                    if to_emails:
                        email_svc = EmailService(organization=org)
                        rendered: Optional[Tuple[str, str, Optional[str]]]
                        if email_template and email_defaults:
                            # None when the department switched this
                            # template off: the in-app entry above stands
                            # and no email goes out.
                            rendered = await email_svc._render_unless_switched_off(
                                template_type=email_template,
                                context=dict(email_context or {}),
                                db=self.db,
                                organization_id=str(organization_id),
                                default_subject=email_defaults[0],
                                default_html=email_defaults[1],
                                default_text=email_defaults[2],
                            )
                        else:
                            # message is assembled from member names and
                            # position labels, so it is escaped rather than
                            # dropped into the body as markup.
                            content = (
                                email_html_body or f"<p>{_html.escape(message)}</p>"
                            )
                            send_subject = email_subject or subject
                            rendered = (
                                send_subject,
                                wrap_email_body(org, send_subject, content),
                                None,
                            )
                        if rendered is not None:
                            send_subject, html, text = rendered
                            await email_svc.send_email(
                                to_emails=to_emails,
                                subject=send_subject,
                                html_body=html,
                                text_body=text,
                                cc_emails=email_cc or None,
                                db=self.db,
                                template_type=email_template_type or category,
                            )
                except Exception as email_err:
                    logger.warning(
                        "Notification email failed (category={}): {}",
                        category,
                        email_err,
                    )
        except Exception as e:
            logger.warning("Notification failed (category={}): {}", category, e)

    # ============================================
    # Position Helpers
    # ============================================

    @classmethod
    def resolve_shift_seat(cls, shift: Shift, position: Any) -> str:
        """The seat ``position`` names on ``shift``, or ``UnknownSeatError``.

        The shift's own seat list is the authority — the same list the seat
        cap and the eligibility intersection read — so a seat is accepted
        exactly where it can also be counted and granted. See
        ``app.utils.positions.resolve_seat`` for the rule.

        A training shift's training seats are seats on it too, named by their
        ``training:`` token.
        """
        return resolve_seat(
            position,
            [
                *[
                    slot.get("position")
                    for slot in cls.normalize_positions(shift.positions)
                ],
                *cls._training_tokens(shift),
            ],
        )

    @classmethod
    def training_seat_on_shift(cls, shift: Shift, position: Any) -> Optional[str]:
        """The seat ``position`` trains for, when it names a training seat.

        None for every ordinary seat. A crew seat the shift itself lists wins
        over the token's shape: nothing stops a department naming its own seat
        "training:something", and a seat in ``positions`` is counted and
        granted as the crew seat it is.
        """
        base = training_seat_base(position)
        if base is None:
            return None
        folded = str(getattr(position, "value", position)).strip().casefold()
        for slot in cls.normalize_positions(shift.positions):
            if str(slot.get("position") or "").strip().casefold() == folded:
                return None
        return base

    @staticmethod
    def _training_seat_capacity(shift: Shift, base: str) -> int:
        """How many training seats ``shift`` has for the seat ``base``."""
        folded = base.casefold()
        return sum(
            seat["position"].casefold() == folded
            for seat in normalize_training_positions(
                getattr(shift, "training_positions", None)
            )
        )

    @staticmethod
    def _training_tokens(shift: Any) -> List[str]:
        """The ``training:`` tokens of a shift's training seats, one per seat."""
        return training_seat_tokens(getattr(shift, "training_positions", None))

    @classmethod
    def _crew_slots_left(cls, shift: Any) -> List[Dict[str, Any]]:
        """The shift's crew seats, less those its training seats use."""
        return crew_slots_left(
            cls.normalize_positions(shift.positions),
            getattr(shift, "training_positions", None),
        )

    @staticmethod
    def seat_balance(
        apparatus: Any, crew_size: int, training_positions: Any, slots: List[Any]
    ) -> Optional[int]:
        """Seats on the apparatus left over once the crew and trainees are in.

        Negative when the shift asks for more people than the apparatus seats.

        ``apparatus`` is either apparatus row, or its ``ApparatusDisplay``. The
        vehicle's own seating capacity decides; an apparatus that does not
        state one has the seats its crew positions name. None when nothing
        says how many people it carries — or there is no apparatus, as on a
        station duty shift — so there is no number to hold the shift to.
        """
        if apparatus is None:
            return None
        seats = getattr(apparatus, "seating_capacity", None)
        if not seats:
            riding = getattr(apparatus, "crew_positions", None) or getattr(
                apparatus, "positions", None
            )
            seats = len(SchedulingService.normalize_positions(riding))
        if not seats:
            return None
        spare_used = sum(
            name is None for name in given_up_seats(training_positions, slots)
        )
        return seats - crew_size - spare_used

    async def _shift_seat_balance(
        self,
        shift: Any,
        organization_id: UUID | str,
        training_positions: Any,
        crew_aboard: int = 0,
    ) -> Optional[int]:
        """``seat_balance`` for a shift carrying ``training_positions``.

        A shift that names no seats is as big as its minimum staffing, or as
        the crew already on it when an officer has seated more.
        """
        if not shift.apparatus_id:
            return None
        apparatus = (
            await self._get_apparatus_map(organization_id, [shift.apparatus_id])
        ).get(shift.apparatus_id)
        slots = self.normalize_positions(shift.positions)
        return self.seat_balance(
            apparatus,
            len(slots) or max(shift.min_staffing or 0, crew_aboard),
            training_positions,
            slots,
        )

    def trainee_riding_seats(
        self, shifts: Sequence[Any], assignments: Sequence[Any]
    ) -> Dict[str, str]:
        """assignment id -> the crew seat a trainee rides in, for those in one.

        Several training seats for one seat are matched to their trainees in
        the order they took them, whatever order the caller holds them in, so
        every screen and the printed roster pair them alike.
        """
        given_up: Dict[str, List[Tuple[str, Optional[str]]]] = {}
        by_id = {str(shift.id): shift for shift in shifts}
        for shift_id, shift in by_id.items():
            stored = getattr(shift, "training_positions", None)
            if stored:
                given_up[shift_id] = [
                    (training_seat_token(entry["position"]).casefold(), seat)
                    for entry, seat in zip(
                        normalize_training_positions(stored),
                        given_up_seats(
                            stored, self.normalize_positions(shift.positions)
                        ),
                    )
                ]
        riding: Dict[str, str] = {}
        for assignment in sorted(assignments, key=_seated_order):
            pairs = given_up.get(str(assignment.shift_id))
            if not pairs:
                continue
            shift = by_id[str(assignment.shift_id)]
            if self.training_seat_on_shift(shift, assignment.position) is None:
                continue
            token = str(getattr(assignment.position, "value", assignment.position))
            for index, (seat_token, seat) in enumerate(pairs):
                if seat_token == token.casefold():
                    pairs.pop(index)
                    if seat:
                        riding[str(assignment.id)] = seat
                    break
        return riding

    async def trainee_crew_seats(
        self,
        organization_id: UUID | str,
        shifts: Sequence[Any],
        assignments: Sequence[Any],
    ) -> Dict[str, str]:
        """assignment id -> the crew seat a trainee fills, where they fill one.

        A trainee using a crew seat counts as that crew member only when they
        are cleared for the seat themselves (owner decision, 2026-12-22): a
        firefighter learning to drive still fills the firefighter's seat they
        ride in. One who is not cleared, or who rides in a spare seat, is
        absent here and is not crew.

        A seat the department blocks on medical clearance is never filled this
        way, cleared or not. The whole department sees whether a trainee
        counts, so counting only the cleared ones would show who is not.
        """
        riding = self.trainee_riding_seats(shifts, assignments)
        if not riding:
            return {}
        trainees = [a for a in assignments if str(a.id) in riding]

        # Imported here: the eligibility service imports this module.
        from app.services.shift_eligibility_service import ShiftEligibilityService

        members = {
            str(member.id): member
            for member in (
                await self.db.execute(
                    select(User).where(
                        User.id.in_({str(a.user_id) for a in trainees}),
                        User.organization_id == str(organization_id),
                    )
                )
            )
            .scalars()
            .all()
        }
        enforcement, gated = await load_medical_clearance_rule(self.db, organization_id)
        eligibility = ShiftEligibilityService(self.db)
        filled: Dict[str, str] = {}
        for assignment in trainees:
            seat = riding[str(assignment.id)]
            member = members.get(str(assignment.user_id))
            if member is None:
                continue
            if enforcement == "block" and seat.casefold() in gated:
                continue
            cleared = await eligibility.get_eligible_positions(
                member, str(organization_id), str(assignment.shift_id)
            )
            if seat.casefold() not in {str(name).casefold() for name in cleared}:
                continue
            if not await self._check_driver_qualification_message(
                str(member.id), str(assignment.shift_id), str(organization_id), seat
            ):
                filled[str(assignment.id)] = seat
        return filled

    async def department_seat_names(self, organization_id: Any) -> List[str]:
        """Every seat this department has defined beyond the built-ins.

        Its Position Names settings, plus any seat typed onto one of its shift
        templates or apparatus. Each read is filtered to the department: a seat
        another department defined is not a seat here.
        """
        org = str(organization_id)
        names: List[str] = []
        custom = (
            await self.db.execute(
                select(SchedulingModuleConfig.custom_positions).where(
                    SchedulingModuleConfig.organization_id == org
                )
            )
        ).scalar_one_or_none()
        for entry in custom or []:
            if isinstance(entry, dict) and entry.get("value"):
                names.append(str(entry["value"]))
        seat_lists = [
            (
                await self.db.execute(
                    select(ShiftTemplate.positions).where(
                        ShiftTemplate.organization_id == org
                    )
                )
            )
            .scalars()
            .all(),
            (
                await self.db.execute(
                    select(BasicApparatus.positions).where(
                        BasicApparatus.organization_id == org
                    )
                )
            )
            .scalars()
            .all(),
            (
                await self.db.execute(
                    select(Apparatus.crew_positions).where(
                        Apparatus.organization_id == org
                    )
                )
            )
            .scalars()
            .all(),
        ]
        for rows in seat_lists:
            for positions in rows:
                names.extend(
                    str(slot.get("position"))
                    for slot in self.normalize_positions(positions)
                    if slot.get("position")
                )
        return names

    async def resolve_department_seat(self, organization_id: Any, position: Any) -> str:
        """The seat a standing shift claims, checked against the department.

        A standing claim names a seat before any shift exists to check it
        against, so it is held to the department's vocabulary here; each date
        it later seats the member on is checked by ``resolve_shift_seat``.
        """
        return resolve_department_seat(
            position, await self.department_seat_names(organization_id)
        )

    @staticmethod
    def normalize_positions(
        positions: Any,
    ) -> List[Dict[str, Any]]:
        """Convert any legacy position format to structured PositionSlot dicts.

        Supported inputs:
        - ``None`` → ``[]``
        - ``["officer", "emt"]`` → ``[{"position": "officer", "required": True}, ...]``
        - ``[{"position": "officer", "required": True}, ...]`` → pass-through
        - Event metadata dicts (flat_positions / resources) → expanded

        Display only. Saving this output would flatten an event template's
        metadata into seats — use ``app.utils.positions`` on a write path.
        """
        if not positions:
            return []
        # Already structured list
        if isinstance(positions, list):
            out: List[Dict[str, Any]] = []
            for p in positions:
                if isinstance(p, str):
                    out.append({"position": p, "required": True})
                elif isinstance(p, dict) and "position" in p:
                    out.append(
                        {
                            "position": p["position"],
                            "required": p.get("required", True),
                            "allow_administrative_members": p.get(
                                "allow_administrative_members"
                            )
                            is True,
                        }
                    )
                # Skip unrecognised entries silently
            return out
        # Event metadata dict
        if isinstance(positions, dict):
            flat = positions.get("flat_positions")
            if isinstance(flat, list) and flat:
                # The templates form writes seat objects here, not bare
                # strings; binding an entry straight in as the seat *name*
                # produced {"position": {"position": "officer", ...}} — a seat
                # nobody can be assigned to, which then failed ShiftResponse.
                # The list branch above already settles both shapes.
                return SchedulingService.normalize_positions(flat)
            resources = positions.get("resources")
            if isinstance(resources, list):
                result: List[Dict[str, Any]] = []
                for r in resources:
                    qty = r.get("quantity", 1) if isinstance(r, dict) else 1
                    pos_list = r.get("positions", []) if isinstance(r, dict) else []
                    for _ in range(qty):
                        for entry in pos_list:
                            if isinstance(entry, dict):
                                result.append(
                                    {
                                        "position": entry.get("position", ""),
                                        "required": entry.get("required") is not False,
                                        "allow_administrative_members": entry.get(
                                            "allow_administrative_members"
                                        )
                                        is True,
                                    }
                                )
                            else:
                                result.append(
                                    {
                                        "position": entry,
                                        "required": True,
                                        "allow_administrative_members": False,
                                    }
                                )
                return result
        return []

    # ============================================
    # Enrichment Helpers
    # ============================================

    async def _get_apparatus_map(
        self, organization_id: UUID | str, apparatus_ids: List[str]
    ) -> Dict[str, Any]:
        """Load apparatus display fields for a set of shift apparatus IDs.

        Covers both apparatus tables: a shift carries whichever id the shift
        form was served, so loading only ``BasicApparatus`` left every shift on
        a full-Apparatus department with a blank unit number and no min-staffing
        fallback. See utils/apparatus_ref.
        """
        return await resolve_apparatus_display_map(
            self.db, apparatus_ids, organization_id
        )

    async def _get_user_name_map(self, user_ids: List[str]) -> Dict[str, str]:
        """Load user display names for a set of user IDs, returning {id: name}.

        Every caller renders the name on an everyday surface (shift boards,
        swap/trade lists, notifications), so this is the display name — the
        preferred name when one is set. Reports that need the legal name read
        the columns themselves.
        """
        if not user_ids:
            return {}
        result = await self.db.execute(
            select(User.id, User.first_name, User.last_name, User.preferred_name).where(
                User.id.in_(user_ids)
            )
        )
        name_map: Dict[str, str] = {}
        for row in result.all():
            name_map[str(row.id)] = (
                format_display_name(row.first_name, row.last_name, row.preferred_name)
                or "Unknown"
            )
        return name_map

    def _enrich_shift_dict(
        self,
        shift_dict: Dict[str, Any],
        apparatus_map: Dict[str, Any],
        user_name_map: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        """Add apparatus details, min_staffing, and shift officer
        name to a shift dict."""
        aid = shift_dict.get("apparatus_id")
        # Normalize positions to structured format
        shift_slots = self.normalize_positions(shift_dict.get("positions"))
        shift_dict["positions"] = shift_slots or None
        stored_training = shift_dict.get("training_positions")
        shift_dict["training_positions"] = [
            {
                "position": seat["position"],
                "seat": training_seat_token(seat["position"]),
                "in_place_of": given_up,
            }
            for seat, given_up in zip(
                normalize_training_positions(stored_training),
                given_up_seats(stored_training, shift_slots),
            )
        ]
        balance = self.seat_balance(
            apparatus_map.get(aid) if aid else None,
            len(shift_slots) or shift_dict.get("min_staffing") or 0,
            stored_training,
            shift_slots,
        )
        shift_dict["spare_seats"] = None if balance is None else max(balance, 0)
        shift_dict["seats_short"] = max(-(balance or 0), 0)
        if aid and aid in apparatus_map:
            a = apparatus_map[aid]
            shift_dict["apparatus_name"] = a.name
            shift_dict["apparatus_unit_number"] = a.unit_number
            shift_dict["apparatus_type"] = a.apparatus_type
            # The shift's own seats first: they are what signup, assignment
            # and the open-seat count are held to. Offering the vehicle's over
            # them put seats on the crew board that the server then refused.
            shift_dict["apparatus_positions"] = (
                shift_slots or self.normalize_positions(a.positions) or None
            )
            if shift_dict.get("min_staffing") is None:
                shift_dict["min_staffing"] = a.min_staffing
            down = a.unavailable
            shift_dict["apparatus_unavailable"] = (
                {
                    "status_name": down.status_name,
                    "since": down.since,
                    "reason": (
                        down.reason if self.show_apparatus_status_reason else None
                    ),
                }
                if down
                else None
            )
        else:
            shift_dict["apparatus_name"] = None
            shift_dict["apparatus_unit_number"] = None
            shift_dict["apparatus_type"] = None
            shift_dict["apparatus_unavailable"] = None
            shift_dict["apparatus_positions"] = shift_slots or None
            if shift_dict.get("min_staffing") is None:
                shift_dict["min_staffing"] = None

        # Resolve shift officer name
        officer_id = shift_dict.get("shift_officer_id")
        if officer_id and user_name_map:
            shift_dict["shift_officer_name"] = user_name_map.get(str(officer_id))
        elif "shift_officer_name" not in shift_dict:
            shift_dict["shift_officer_name"] = None

        return shift_dict

    async def _attach_training_labels(
        self, dicts: List[Dict[str, Any]]
    ) -> List[Dict[str, Any]]:
        """Populate training_program_name / training_evaluator_name on
        assignment dicts so the crew board can label training slots without
        a second round-trip.
        """
        program_ids = {
            str(d["training_program_id"]) for d in dicts if d.get("training_program_id")
        }
        evaluator_ids = [
            str(d["training_evaluator_id"])
            for d in dicts
            if d.get("training_evaluator_id")
        ]
        prog_map: Dict[str, str] = {}
        if program_ids:
            rows = await self.db.execute(
                select(TrainingProgram.id, TrainingProgram.name).where(
                    TrainingProgram.id.in_(program_ids)
                )
            )
            prog_map = {str(r[0]): r[1] for r in rows.all()}
        eval_map = (
            await self._get_user_name_map(list(set(evaluator_ids)))
            if evaluator_ids
            else {}
        )
        for d in dicts:
            pid = d.get("training_program_id")
            d["training_program_name"] = prog_map.get(str(pid)) if pid else None
            eid = d.get("training_evaluator_id")
            d["training_evaluator_name"] = eval_map.get(str(eid)) if eid else None
        return dicts

    async def enrich_assignments(
        self, assignments: List[ShiftAssignment]
    ) -> List[Dict[str, Any]]:
        """Convert assignment ORM objects to dicts with user_name populated."""
        if not assignments:
            return []
        user_ids = list({a.user_id for a in assignments if a.user_id})
        name_map = await self._get_user_name_map(user_ids)
        dicts = [self._orm_to_dict(a, name_map) for a in assignments]
        await self._attach_outreach_role_labels(dicts)
        await self._attach_on_leave(dicts)
        return await self._attach_training_labels(dicts)

    async def _attach_on_leave(self, dicts: List[Dict[str, Any]]) -> None:
        """Mark each seated member on a leave of absence that shift's day.

        Leave refuses a new shift seat (owner decision 2026-12-27), but a
        seat already held when the leave is edited stays (2026-12-16), and a
        member on leave may still join a community outreach sheet. The roster
        marks those "On leave". Only a leave of absence: approved time off is
        refused at signup and is not marked here. A fixed
        number of reads for the batch: the shifts' dates, then the leaves.
        """
        for d in dicts:
            d["on_leave"] = False
        shift_ids = {str(d["shift_id"]) for d in dicts if d.get("shift_id")}
        org_ids = {str(d["organization_id"]) for d in dicts if d.get("organization_id")}
        if not shift_ids or len(org_ids) != 1:
            return
        org_id = next(iter(org_ids))
        dates = {
            str(shift_id): shift_date
            for shift_id, shift_date in (
                await self.db.execute(
                    select(Shift.id, Shift.shift_date).where(
                        Shift.organization_id == org_id,
                        Shift.id.in_(list(shift_ids)),
                    )
                )
            ).all()
            if shift_date is not None
        }
        if not dates:
            return
        leaves = await MemberLeaveService(self.db).get_active_leaves_for_users(
            org_id,
            [str(d["user_id"]) for d in dicts if d.get("user_id")],
            min(dates.values()),
            max(dates.values()),
        )
        for d in dicts:
            day = dates.get(str(d.get("shift_id")))
            if day is None:
                continue
            d["on_leave"] = any(
                leave.start_date <= day
                and (leave.end_date is None or leave.end_date >= day)
                for leave in leaves.get(str(d.get("user_id")), [])
            )

    async def _attach_outreach_role_labels(self, dicts: List[Dict[str, Any]]) -> None:
        """Stamp the department's label onto any outreach role in the batch.

        Outreach roles are department-configurable, so the stored value
        (``tour_guide``) is not what a member should read. Skipped entirely
        when the batch holds no outreach seats, which is every duty roster.
        """
        org_ids = {
            str(d["organization_id"])
            for d in dicts
            if d.get("outreach_role") and d.get("organization_id")
        }
        if not org_ids:
            return

        from app.services.event_request_service import get_outreach_roles
        from app.utils.outreach_roles import role_label

        rows = await self.db.execute(
            select(Organization).where(Organization.id.in_(org_ids))
        )
        configured = {
            str(org.id): get_outreach_roles(org) for org in rows.scalars().all()
        }
        for d in dicts:
            role = d.get("outreach_role")
            if role:
                d["outreach_role_label"] = role_label(
                    configured.get(str(d.get("organization_id")), []), role
                )

    async def _outreach_titles(
        self, organization_id: UUID | str, shifts: List[Shift]
    ) -> Dict[str, str]:
        """The event each outreach sheet in the batch staffs, by shift id.

        Costs nothing for a batch of duty shifts, which is nearly every one.
        """
        sheet_ids = [str(s.id) for s in shifts if s.is_outreach]
        if not sheet_ids:
            return {}
        from app.services.event_request_service import outreach_sheet_titles

        org = await self.db.scalar(
            select(Organization).where(Organization.id == str(organization_id))
        )
        return await outreach_sheet_titles(
            self.db, org, str(organization_id), sheet_ids
        )

    async def enrich_assignments_with_shifts(
        self, assignments: List[ShiftAssignment], organization_id: UUID | str
    ) -> List[Dict[str, Any]]:
        """Convert assignment ORM objects to dicts with user_name
        and shift data populated."""
        if not assignments:
            return []
        user_ids = list({a.user_id for a in assignments if a.user_id})
        name_map = await self._get_user_name_map(user_ids)

        # Batch-load shifts for all assignments. Org-scoped: the ids come from
        # the caller's own assignments, but the filter is what makes that
        # guarantee live in the query rather than in the caller — and it is why
        # this method takes organization_id at all.
        shift_ids = list({a.shift_id for a in assignments if a.shift_id})
        shift_map: Dict[str, Any] = {}
        if shift_ids:
            shift_result = await self.db.execute(
                select(Shift).where(
                    Shift.id.in_(shift_ids),
                    Shift.organization_id == str(organization_id),
                )
            )
            shifts = list(shift_result.scalars().all())
            # My Shifts tells a member when to turn out but could not tell them
            # which rig: the assignment carried apparatus_id and nothing else,
            # so the row had no unit to name. Only the two display fields are
            # resolved here — EmbeddedShiftInfo is deliberately minimal, and the
            # rest of _enrich_shift_dict's output (positions, min_staffing) is
            # for the crew board, not a member's own list.
            apparatus_map = await self._get_apparatus_map(
                organization_id, [s.apparatus_id for s in shifts if s.apparatus_id]
            )
            outreach_titles = await self._outreach_titles(organization_id, shifts)
            for s in shifts:
                apparatus = (
                    apparatus_map.get(s.apparatus_id) if s.apparatus_id else None
                )
                shift_map[str(s.id)] = {
                    "id": s.id,
                    "shift_date": s.shift_date.isoformat() if s.shift_date else None,
                    "start_time": s.start_time.isoformat() if s.start_time else None,
                    "end_time": s.end_time.isoformat() if s.end_time else None,
                    "notes": s.notes,
                    "apparatus_id": s.apparatus_id,
                    "apparatus_name": apparatus.name if apparatus else None,
                    "apparatus_unit_number": (
                        apparatus.unit_number if apparatus else None
                    ),
                    "shift_officer_id": s.shift_officer_id,
                    "color": s.color,
                    "is_outreach": bool(s.is_outreach),
                    "outreach_title": outreach_titles.get(str(s.id)),
                }

        result = []
        for a in assignments:
            d = self._orm_to_dict(a, name_map)
            d["shift"] = shift_map.get(str(a.shift_id))
            result.append(d)
        await self._attach_outreach_role_labels(result)
        return await self._attach_training_labels(result)

    async def enrich_swap_requests(
        self, swap_requests: List[ShiftSwapRequest]
    ) -> List[Dict[str, Any]]:
        """Convert swap request ORM objects to dicts with user names and shift dates."""
        if not swap_requests:
            return []
        # Collect all user IDs and shift IDs
        user_ids: set = set()
        shift_ids: set = set()
        for sr in swap_requests:
            if sr.requesting_user_id:
                user_ids.add(sr.requesting_user_id)
            if sr.target_user_id:
                user_ids.add(sr.target_user_id)
            if sr.offering_shift_id:
                shift_ids.add(sr.offering_shift_id)
            if sr.requesting_shift_id:
                shift_ids.add(sr.requesting_shift_id)

        name_map = await self._get_user_name_map(list(user_ids))

        # Get shift dates and start times in a single query
        shift_info_map: Dict[str, Dict[str, Any]] = {}
        if shift_ids:
            shift_result = await self.db.execute(
                select(Shift.id, Shift.shift_date, Shift.start_time).where(
                    Shift.id.in_(list(shift_ids))
                )
            )
            # A column-tuple select skips the ORM load event that tags naive
            # MySQL datetimes as UTC, so the offset is added here: without it
            # the browser reads the start time as its own local time.
            for row in shift_result.all():
                shift_info_map[str(row[0])] = {
                    "date": row[1],
                    "start_time": utc_isoformat(row[2]),
                }

        result = []
        for sr in swap_requests:
            d = self._orm_to_dict(sr)
            d["awaiting_target"] = sr.awaiting_target
            d["requesting_user_name"] = (
                name_map.get(str(sr.requesting_user_id))
                if sr.requesting_user_id
                else None
            )
            d["target_user_name"] = (
                name_map.get(str(sr.target_user_id)) if sr.target_user_id else None
            )
            offering_info = (
                shift_info_map.get(str(sr.offering_shift_id))
                if sr.offering_shift_id
                else None
            )
            d["offering_shift_date"] = offering_info["date"] if offering_info else None
            d["offering_shift_start_time"] = (
                offering_info["start_time"] if offering_info else None
            )
            requesting_info = (
                shift_info_map.get(str(sr.requesting_shift_id))
                if sr.requesting_shift_id
                else None
            )
            d["requesting_shift_date"] = (
                requesting_info["date"] if requesting_info else None
            )
            d["requesting_shift_start_time"] = (
                requesting_info["start_time"] if requesting_info else None
            )
            result.append(d)
        return result

    async def enrich_time_off_requests(
        self, time_off_requests: List[ShiftTimeOff]
    ) -> List[Dict[str, Any]]:
        """Convert time-off ORM objects to dicts with user_name populated."""
        if not time_off_requests:
            return []
        user_ids = list({t.user_id for t in time_off_requests if t.user_id})
        name_map = await self._get_user_name_map(user_ids)
        return [self._orm_to_dict(t, name_map) for t in time_off_requests]

    async def enrich_attendance_records(
        self,
        attendance_records: List[ShiftAttendance],
        member_call_counts: Optional[Dict[str, int]] = None,
    ) -> List[Dict[str, Any]]:
        """Convert attendance ORM objects to dicts with user_name and
        live call_count populated.

        If ``member_call_counts`` is provided it will be used to fill in
        ``call_count`` for each member.  When omitted the stored value
        on the ORM object (snapshotted at finalization) is used as-is.
        """
        if not attendance_records:
            return []
        user_ids = list({a.user_id for a in attendance_records if a.user_id})
        name_map = await self._get_user_name_map(user_ids)
        result = []
        for a in attendance_records:
            d = self._orm_to_dict(a, name_map)
            if member_call_counts is not None:
                d["call_count"] = member_call_counts.get(str(a.user_id), 0)
            result.append(d)
        return result

    async def compute_member_call_counts(self, shift_id: UUID) -> Dict[str, int]:
        """Count calls per member from ShiftCall.responding_members JSON."""
        call_result = await self.db.execute(
            select(ShiftCall.responding_members).where(
                ShiftCall.shift_id == str(shift_id)
            )
        )
        counts: Dict[str, int] = {}
        for (members,) in call_result.all():
            if not members:
                continue
            for uid in members:
                uid_str = str(uid)
                counts[uid_str] = counts.get(uid_str, 0) + 1
        return counts

    # ============================================
    # Shift Management
    # ============================================

    async def create_shift(
        self,
        organization_id: UUID | str,
        shift_data: Dict[str, Any],
        created_by: UUID | str,
    ) -> Tuple[Optional[Shift], Optional[str]]:
        """Create a new shift"""
        try:
            officer_id = shift_data.get("shift_officer_id")
            if officer_id:
                officer_error = await self._shift_officer_error(
                    officer_id, organization_id
                )
                if officer_error:
                    return None, officer_error
            # SCH-6: validate a client-supplied apparatus_id is in-org (it drives
            # the min-staffing lookup) so a shift can't carry a foreign apparatus
            # reference.
            #
            # Accepts an id from *either* apparatus table. GET /apparatus-options
            # serves full Apparatus ids when that module has records and
            # BasicApparatus ids otherwise, so checking BasicApparatus alone
            # rejected the very ids the shift form had just been given — a
            # department on the Apparatus module could not assign an apparatus to
            # a shift at all. See utils/apparatus_ref.
            apparatus_id = shift_data.get("apparatus_id")
            if apparatus_id:
                apparatus_ref = await resolve_apparatus_ref(
                    self.db, apparatus_id, organization_id
                )
                if not apparatus_ref.exists:
                    return None, "Apparatus not found"
                apparatus = apparatus_ref.full or apparatus_ref.basic
                positions = getattr(apparatus, "crew_positions", None) or getattr(
                    apparatus, "positions", None
                )
                if apparatus:
                    if not shift_data.get("positions") and positions:
                        shift_data["positions"] = self.normalize_positions(positions)
                    apparatus_min_staffing = getattr(apparatus, "min_staffing", None)
                    if (
                        shift_data.get("min_staffing") is None
                        and apparatus_min_staffing is not None
                    ):
                        shift_data["min_staffing"] = apparatus_min_staffing
            if "positions" in shift_data:
                shift_data["positions"] = normalize_stored_positions(
                    shift_data["positions"]
                )

            # A client-supplied FK, so it is org-checked before it is stored
            # (pitfall #14c). This one decides which equipment checklists the
            # shift carries, so a foreign id would not merely dangle — it would
            # point the crew at another department's checklists.
            template_id = shift_data.get("template_id")
            if template_id:
                owned = await self.db.execute(
                    select(
                        ShiftTemplate.is_active, ShiftTemplate.open_to_all_members
                    ).where(
                        ShiftTemplate.id == template_id,
                        ShiftTemplate.organization_id == organization_id,
                    )
                )
                template_row = owned.one_or_none()
                if template_row is None:
                    return None, "Shift template not found"
                # A deactivated template has left the new-shift picker; a
                # request naming one anyway is refused rather than quietly
                # building a shift on a template the department retired.
                if not template_row.is_active:
                    return None, (
                        "That shift template is inactive. Reactivate it or "
                        "choose another template."
                    )
                # The template's "open to all members" box is a statement
                # about every shift built from it; ShiftCreate carries no such
                # field, so the template is the only place it can come from.
                if "open_to_all_members" not in shift_data:
                    shift_data["open_to_all_members"] = bool(
                        template_row.open_to_all_members
                    )

            training = shift_data.pop("training_positions", None)
            shift = Shift(
                organization_id=organization_id, created_by=created_by, **shift_data
            )
            if training:
                seats, refusal = await self._fitted_training_seats(
                    shift, organization_id, training
                )
                if refusal:
                    return None, refusal
                shift.training_positions = seats or None
            self.db.add(shift)
            await self.db.flush()

            # Auto-assign shift officer to apparatus "officer" position
            if shift.shift_officer_id:
                await self._sync_officer_assignment(
                    shift,
                    shift.shift_officer_id,
                    organization_id,
                    created_by,
                    new_shift=True,
                )

            await self.db.commit()
            await self.db.refresh(shift)
            await self.apply_standing_claims(organization_id, [shift])
            return shift, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def seat_member_self_service(
        self,
        organization_id: UUID,
        shift_id: Any,
        assignment_data: Dict[str, Any],
        acting_user_id: UUID,
    ) -> Tuple[Optional[ShiftAssignment], Optional[str]]:
        """Seat a member on their own behalf, with the self-signup rules.

        The seating callable handed to ``StandingShiftService``. It exists to
        pin ``self_signup=True``: a standing claim stands in for the member
        tapping the calendar, so it has to clear the same eligibility,
        capacity, past-shift and driver checks that tap would. Calling
        ``create_assignment`` directly defaults the flag to False and quietly
        seats the member on dates they could not have claimed by hand.

        A driver block arrives as a ``CodedValueError`` because the interactive
        endpoint turns it into a specific 409 for the member to read. Across a
        series it is one date to skip, not a reason to abandon the other
        eleven months, so it is flattened to an error string here.
        """
        try:
            return await self.create_assignment(
                organization_id,
                shift_id,
                assignment_data,
                acting_user_id,
                self_signup=True,
            )
        except CodedValueError as exc:
            return None, str(exc)

    async def apply_standing_claims(
        self, organization_id: UUID | str, shifts: List[Shift]
    ) -> int:
        """Seat members whose standing claims match newly created shifts.

        This is the reader that makes a standing shift more than a stored
        preference: without it a member's series would go quiet the moment the
        department generated the next month's schedule — the very month they
        set it up for.

        Runs after the shifts are committed and swallows its own failures. A
        claim that cannot be honoured leaves a seat open on a roster an
        officer can see; a claim that raised here would instead lose the whole
        generation run that has already been written.
        """
        if not shifts:
            return 0
        try:
            from app.services.standing_shift_service import StandingShiftService

            service = StandingShiftService(self.db)
            seated = 0
            for shift in shifts:
                await self._reload_if_expired(shift)
                seated += await service.apply_to_shift(
                    organization_id, shift, self.seat_member_self_service
                )
        except Exception as exc:
            logger.warning("Standing shift claims could not be applied: {}", exc)
            seated = 0
        # A refused seat rolls the session back (``create_assignment``), which
        # expires these already-committed shifts. The callers hand them on to
        # be serialized, and an expired attribute cannot load lazily under
        # asyncio: the shift was saved and the response would be a 500.
        for shift in shifts:
            await self._reload_if_expired(shift)
        return seated

    async def _reload_if_expired(self, obj: Any) -> None:
        """Load a row again when a rollback has expired it.

        The work that follows a committed change (swap clean-up, notices,
        RSVP and waiting-list sync) guards its own failures by rolling back,
        and a rollback expires every row the session holds. An expired row
        cannot load lazily under asyncio, so reading or serializing it turns
        a change that was saved into an error.
        """
        # ``raiseerr=False``: an object that is not a mapped row has nothing
        # a rollback could expire.
        state = sa_inspect(obj, raiseerr=False)
        if state is not None and state.expired_attributes:
            await self.db.refresh(obj)

    async def get_shifts(
        self,
        organization_id: UUID | str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        skip: int = 0,
        limit: Optional[int] = 100,
        open_to_all_only: bool = False,
    ) -> Tuple[List[Shift], int]:
        """Get shifts with date filtering and pagination.

        ``limit=None`` returns every shift in the range: the calendar views
        pass it, because their date range is the bound.

        ``open_to_all_only`` keeps just the shifts flagged
        ``open_to_all_members`` — the set every eligible member can see
        without evaluating their rank or qualifications.
        """
        query = select(Shift).where(Shift.organization_id == str(organization_id))

        if start_date:
            query = query.where(Shift.shift_date >= start_date)
        if end_date:
            query = query.where(Shift.shift_date <= end_date)
        if open_to_all_only:
            query = query.where(Shift.open_to_all_members.is_(True))

        # Count
        count_query = select(func.count()).select_from(query.subquery())
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        # Paginated results. The id breaks ties between shifts sharing a
        # date and start time, so a page boundary never repeats or skips one.
        query = query.order_by(
            Shift.shift_date.asc(), Shift.start_time.asc(), Shift.id.asc()
        ).offset(skip)
        if limit is not None:
            query = query.limit(limit)
        result = await self.db.execute(query)
        shifts = list(result.scalars().all())

        return shifts, total

    async def get_closeout_backlog(
        self,
        organization_id: UUID | str,
        skip: int = 0,
        limit: int = 100,
        now: Optional[datetime] = None,
    ) -> Tuple[List[Shift], int]:
        """Shifts that have ended and were never closed out, oldest first.

        The row list behind the administration hub's "needs close-out" metric.
        Both read ``closeout_backlog_criteria``, so the number on the hub card
        and the length of the queue it links to cannot disagree — which they
        did while the client re-derived the population from a date range of its
        own choosing.

        Ordered by when each shift was actually over, not by ``start_time``:
        an open-ended shift ended a cushion after it began, so ordering by the
        start interleaves it with shifts that were over hours before it was,
        and "oldest first" then means nothing across a page boundary. The id
        breaks ties so a boundary never repeats or skips a row.
        """
        now = now or datetime.now(timezone.utc)
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        settings = (org.settings or {}) if org else {}

        criteria = closeout_backlog_criteria(str(organization_id), settings, now)
        total = (
            await self.db.execute(
                select(func.count()).select_from(Shift).where(criteria)
            )
        ).scalar()

        result = await self.db.execute(
            select(Shift)
            .where(criteria)
            .order_by(closeout_effective_end(settings).asc(), Shift.id.asc())
            .offset(skip)
            .limit(limit)
        )
        return list(result.scalars().all()), total or 0

    @staticmethod
    def _bound_shift_window(
        start_date: Optional[date],
        end_date: Optional[date],
        today: date,
    ) -> Tuple[date, date]:
        """Close an open-ended range to a bounded window.

        Anchored on whichever end the caller gave, so "everything from today"
        looks forward and "everything up to the audit date" looks back — the
        two ways an open end is actually used. ``today`` is the department's
        date.
        """
        span = timedelta(days=MEMBER_SHIFT_WINDOW_DAYS)
        if start_date is None:
            if end_date is None:
                return today, today + span
            return end_date - span, end_date
        if end_date is None or end_date - start_date > span:
            return start_date, start_date + span
        return start_date, end_date

    async def get_member_visible_shifts(
        self,
        user: User,
        organization_id: UUID | str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        skip: int = 0,
        limit: int = 100,
        sees_every_signup_sheet: bool = False,
    ) -> Tuple[List[Shift], int]:
        """Filter by signup eligibility before counting and paginating.

        ``sees_every_signup_sheet`` keeps each community outreach signup sheet
        whatever the member could sign up for. It is the caller's answer to
        whether the member holds the sheet-only assignment grant, which seats
        volunteers on every sheet; this service knows nothing of permissions.

        Eligibility depends on the member's rank, held positions, training and
        qualifications, none of which the shift row carries, so it cannot be a
        WHERE clause — every candidate has to be fetched and filtered in
        Python. That makes the date window the only bound available, and an
        unbounded one is a full read of the organization's shift table for a
        single page. Open ends are therefore closed to
        ``MEMBER_SHIFT_WINDOW_DAYS``, the same span ``/shifts/open`` enforces,
        and an explicit range wider than that is clamped rather than rejected:
        the officer path on this same endpoint accepts any range, and a member
        should not get a 400 where an officer gets a page.
        """
        start_date, end_date = self._bound_shift_window(
            start_date, end_date, await resolve_org_today(self.db, organization_id)
        )
        query = select(Shift).where(
            Shift.organization_id == str(organization_id),
            Shift.shift_date >= start_date,
            Shift.shift_date <= end_date,
        )
        query = query.order_by(
            Shift.shift_date.asc(), Shift.start_time.asc(), Shift.id.asc()
        )
        candidates = list((await self.db.execute(query)).scalars().all())
        if not candidates:
            return [], 0

        from app.services.shift_eligibility_service import ShiftEligibilityService

        eligibility = await ShiftEligibilityService(
            self.db
        ).get_eligible_positions_bulk(
            user,
            str(organization_id),
            [str(shift.id) for shift in candidates],
        )
        seated = await self.member_seated_shift_ids(
            user.id, organization_id, [shift.id for shift in candidates]
        )
        visible = [
            shift
            for shift in candidates
            if eligibility.get(str(shift.id), [])
            or str(shift.id) in seated
            or str(shift.shift_officer_id or "") == str(user.id)
            or (
                sees_every_signup_sheet and getattr(shift, "is_outreach", False) is True
            )
        ]
        return visible[skip : skip + limit], len(visible)

    #: The statuses under which a member can open a shift's detail whatever
    #: their eligibility — the same set ``_ensure_member_can_view_shift`` uses.
    SEATED_ASSIGNMENT_STATUSES = (
        AssignmentStatus.ASSIGNED,
        AssignmentStatus.CONFIRMED,
        AssignmentStatus.PENDING,
    )

    async def member_seated_shift_ids(
        self, user_id: Any, organization_id: UUID | str, shift_ids: List[Any]
    ) -> set[str]:
        """Which of ``shift_ids`` the member holds a live seat on.

        A member seated by pattern generation or an officer, or whose
        qualification lapsed after they were seated, is not necessarily
        eligible to *sign up* for the shift — but it is still theirs, and a
        list filtered by eligibility alone dropped it from their own calendar
        while its detail page stayed open to them.
        """
        if not shift_ids:
            return set()
        result = await self.db.execute(
            select(ShiftAssignment.shift_id).where(
                ShiftAssignment.shift_id.in_([str(value) for value in shift_ids]),
                ShiftAssignment.organization_id == str(organization_id),
                ShiftAssignment.user_id == str(user_id),
                ShiftAssignment.assignment_status.in_(self.SEATED_ASSIGNMENT_STATUSES),
            )
        )
        return {str(value) for value in result.scalars().all()}

    async def filter_shifts_with_open_positions(
        self,
        organization_id: UUID | str,
        shifts: List[Shift],
        exclude_user_id: Optional[str] = None,
    ) -> List[Shift]:
        """Return only the shifts that still have at least one open position.

        A shift is "open" when its required named positions are not all
        filled, or — when it defines no required positions — when the count
        of active (assigned/confirmed) members is below its minimum staffing.
        This mirrors the understaffing logic used by the compliance report so
        the open-shifts list and the staffing report agree on what counts as
        an unfilled position.

        When ``exclude_user_id`` is given, shifts that user is already
        actively assigned to are dropped — computed from the same assignment
        scan so the caller does not need a second query.
        """
        if not shifts:
            return []

        shift_ids = [s.id for s in shifts]
        _active_statuses = [
            AssignmentStatus.ASSIGNED.value,
            AssignmentStatus.CONFIRMED.value,
        ]
        assignments_result = await self.db.execute(
            select(
                ShiftAssignment.id,
                ShiftAssignment.shift_id,
                ShiftAssignment.user_id,
                ShiftAssignment.position,
                ShiftAssignment.created_at,
            )
            .where(ShiftAssignment.shift_id.in_(shift_ids))
            .where(ShiftAssignment.organization_id == str(organization_id))
            .where(ShiftAssignment.assignment_status.in_(_active_statuses))
            .order_by(ShiftAssignment.created_at)
        )
        assigned = assignments_result.all()
        # A trainee cleared for the crew seat they ride in fills it.
        filling = await self.trainee_crew_seats(organization_id, shifts, assigned)
        active_positions: Dict[str, List[str]] = {}
        user_assigned_shift_ids: set[str] = set()
        for assignment_id, shift_id, user_id, position, _created in assigned:
            pos = filling.get(str(assignment_id)) or str(
                getattr(position, "value", position)
            )
            active_positions.setdefault(str(shift_id), []).append(pos)
            if exclude_user_id and str(user_id) == str(exclude_user_id):
                user_assigned_shift_ids.add(str(shift_id))

        # Normalize each shift's required positions once, up front, so it is
        # reused by both the apparatus-fallback decision and the open check.
        required_by_shift: Dict[str, List[Dict[str, Any]]] = {
            str(s.id): [
                slot
                for slot in self.normalize_positions(s.positions)
                if slot.get("required", True)
            ]
            for s in shifts
        }

        # A shift may not carry its own min_staffing; fall back to the apparatus
        # default headcount, but only query for shifts that actually need it
        # (no required positions and no shift-level min_staffing of their own).
        apparatus_ids = list(
            {
                s.apparatus_id
                for s in shifts
                if s.apparatus_id
                and s.min_staffing is None
                and not required_by_shift[str(s.id)]
            }
        )
        # Resolved across both apparatus tables — a shift's apparatus_id may name
        # either, and an id that fails to resolve silently drops the
        # understaffing badge for that shift. See utils/apparatus_ref.
        apparatus_min_staffing: Dict[str, int] = {
            key: value.min_staffing
            for key, value in (
                await resolve_apparatus_display_map(
                    self.db, apparatus_ids, organization_id
                )
            ).items()
            if value.min_staffing is not None
        }

        open_shifts: List[Shift] = []
        for shift in shifts:
            if str(shift.id) in user_assigned_shift_ids:
                continue
            active_pos = list(active_positions.get(str(shift.id), []))
            required_slots = required_by_shift[str(shift.id)]
            if required_slots:
                # Greedily match each required slot against a held position so
                # duplicate slots (e.g. two firefighters) are each consumed once.
                pos_pool = list(active_pos)
                has_open = False
                for slot in required_slots:
                    slot_name = slot["position"].lower()
                    matched = False
                    for idx, ap in enumerate(pos_pool):
                        if ap.lower() == slot_name:
                            pos_pool.pop(idx)
                            matched = True
                            break
                    if not matched:
                        has_open = True
                        break
            else:
                min_staff = shift.min_staffing
                if min_staff is None and shift.apparatus_id:
                    min_staff = apparatus_min_staffing.get(shift.apparatus_id)
                if min_staff is None:
                    min_staff = 1
                # A trainee who fills no crew seat is not counted in the crew.
                trainee_seats = {
                    token.casefold() for token in self._training_tokens(shift)
                }
                crew = [ap for ap in active_pos if ap.casefold() not in trainee_seats]
                has_open = len(crew) < min_staff
            if has_open:
                open_shifts.append(shift)
        return open_shifts

    async def open_positions_by_shift(
        self,
        organization_id: UUID | str,
        shifts: List[Shift],
        exclude_user_id: Optional[str] = None,
    ) -> Dict[str, OpenSeats]:
        """Which seat names are still unclaimed, per shift.

        Deliberately mirrors the seat cap in ``_validate_assignment_candidate``
        rather than the required-seat rule in
        ``filter_shifts_with_open_positions``, because this is what decides
        whether a member is *offered* a seat and the validator is what decides
        whether they get it. Where the two disagreed, a member was shown a
        shift and then refused it with "Position was filled after this request
        was submitted" — a message describing a race, for a seat that had been
        full for days. So, matching the validator and not the listing:

        - **every** seat counts, not just ``required`` ones. The validator caps
          a position at ``len(matching_slots)`` over all of them, so an
          unclaimed optional seat is one a member can genuinely take.
        - a seat is held by any assignment that is not ``DECLINED`` or
          ``CANCELLED``. The listing counts only ``ASSIGNED``/``CONFIRMED``,
          which leaves ``PENDING`` and ``NO_SHOW`` holding a seat against the
          validator and not against the board — the same mismatch, one status
          further along.

        Names are casefolded on both sides, as the listing's own matching and
        the client's ``canTakeSeat`` already do, and as ``CANONICAL_POSITIONS``
        stores them.

        One assignment scan for every shift passed; ``exclude_user_id``'s own
        shifts are reported from it too, so a caller filtering "shifts I am not
        already on" needs no second query.
        """
        if not shifts:
            return {}

        shift_ids = [str(shift.id) for shift in shifts]
        assignments = await self.db.execute(
            select(
                ShiftAssignment.shift_id,
                ShiftAssignment.user_id,
                ShiftAssignment.position,
            )
            .where(ShiftAssignment.shift_id.in_(shift_ids))
            .where(ShiftAssignment.organization_id == str(organization_id))
            .where(
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                )
            )
        )
        held: Dict[str, Dict[str, int]] = {}
        held_total: Dict[str, int] = {}
        own_shift_ids: Set[str] = set()
        for shift_id, user_id, position in assignments.all():
            key = str(shift_id)
            name = str(getattr(position, "value", position) or "").lower()
            counts = held.setdefault(key, {})
            counts[name] = counts.get(name, 0) + 1
            held_total[key] = held_total.get(key, 0) + 1
            if exclude_user_id and str(user_id) == str(exclude_user_id):
                own_shift_ids.add(key)

        # Normalized once up front: both the apparatus-fallback decision and
        # the per-shift answer below ask the same question of the same column.
        slots_by_shift: Dict[str, List[Dict[str, Any]]] = {
            str(shift.id): self._crew_slots_left(shift) for shift in shifts
        }

        # Only shifts that name no seats need the apparatus fallback, so only
        # those are looked up — one statement across both apparatus tables.
        apparatus_ids = list(
            {
                shift.apparatus_id
                for shift in shifts
                if shift.apparatus_id
                and shift.min_staffing is None
                and not slots_by_shift[str(shift.id)]
            }
        )
        apparatus_min_staffing: Dict[str, int] = {
            key: value.min_staffing
            for key, value in (
                await resolve_apparatus_display_map(
                    self.db, apparatus_ids, organization_id
                )
            ).items()
            if value.min_staffing is not None
        }

        result: Dict[str, OpenSeats] = {}
        for shift in shifts:
            key = str(shift.id)
            if key in own_shift_ids:
                result[key] = OpenSeats(member_already_assigned=True)
                continue
            counts = held.get(key, {})
            slots = slots_by_shift[key]
            # Training seats are counted on their own, whichever shape the
            # crew's seats take, and a trainee is left out of the headcount.
            training_capacity: Dict[str, int] = {}
            for token in self._training_tokens(shift):
                folded = token.casefold()
                if not any(
                    str(slot.get("position", "") or "").casefold() == folded
                    for slot in slots
                ):
                    training_capacity[folded] = training_capacity.get(folded, 0) + 1
            open_training = {
                token
                for token, seats in training_capacity.items()
                if seats > counts.get(token, 0)
            }
            trainees = sum(counts.get(token, 0) for token in training_capacity)
            if slots:
                capacity: Dict[str, int] = {}
                for slot in slots:
                    name = str(slot.get("position", "") or "").lower()
                    if name:
                        capacity[name] = capacity.get(name, 0) + 1
                result[key] = OpenSeats(
                    positions={
                        name
                        for name, seats in capacity.items()
                        if seats > counts.get(name, 0)
                    },
                    training=open_training,
                    has_named_seats=True,
                )
                continue

            min_staff = shift.min_staffing
            if min_staff is None and shift.apparatus_id:
                min_staff = apparatus_min_staffing.get(shift.apparatus_id)
            # No stated size anywhere is left as None rather than defaulting to
            # a crew of one. The validator caps such a shift at nothing at all,
            # and inventing a limit here would hide a shift a member could
            # genuinely join because nobody has finished configuring it.
            result[key] = OpenSeats(
                training=open_training,
                unnamed_headroom=(
                    None
                    if min_staff is None
                    else held_total.get(key, 0) - trainees < min_staff
                ),
            )
        return result

    async def open_shift_candidate_criteria(
        self,
        organization_id: UUID | str,
        start_date: Optional[date],
        end_date: date,
        now: Optional[datetime] = None,
        outreach_end_date: Optional[date] = None,
    ) -> list:
        """The WHERE clauses that make a shift a candidate for an open-shift list.

        The one definition of the population. ``_open_shift_candidates`` and the
        MCP ``list_open_shifts`` tool both select through it; the tool pages
        with a keyset cursor and its own cap, so it cannot share the query
        itself, and when it kept a copy of these clauses the copy missed the
        has-the-shift-ended filter and kept offering shifts that were over.

        ``outreach_end_date`` lets outreach signup sheets reach further than
        duty shifts (owner decision, 2026-11-20): an outreach event is booked
        weeks out, behind a lead time of its own, so a 30-day window hid most
        of them from the members asked to staff them.

        ``start_date`` is ``None`` only when the caller bounds the start itself.
        """
        now = now or datetime.now(timezone.utc)
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        settings = (org.settings or {}) if org else {}
        in_window: Any = Shift.shift_date <= end_date
        if outreach_end_date and outreach_end_date > end_date:
            in_window = or_(
                in_window,
                and_(
                    Shift.is_outreach.is_(True),
                    Shift.shift_date <= outreach_end_date,
                ),
            )
        starts = [] if start_date is None else [Shift.shift_date >= start_date]
        return [
            Shift.organization_id == str(organization_id),
            *starts,
            in_window,
            Shift.is_finalized.is_(False),
            Shift.status != ShiftStatus.CANCELLED,
            shift_not_over_criteria(settings, now),
        ]

    async def _open_shift_candidates(
        self,
        organization_id: UUID | str,
        start_date: date,
        end_date: date,
        apparatus_id: Optional[str] = None,
        max_candidates: int = 500,
        now: Optional[datetime] = None,
        outreach_end_date: Optional[date] = None,
        scope: Optional[BoundShiftScope] = None,
    ) -> List[Shift]:
        """Shifts in the window that could still be signed up for.

        The SQL half of ``get_open_shifts`` and ``get_claimable_shifts``, which
        differ only in how they judge a candidate. Date range, finalized status,
        apparatus, and whether the shift has already ended are filtered here so
        neither fetches rows it will discard; ``max_candidates`` only bounds
        pathological data.

        The date window alone is not enough: it is calendar days, so it keeps
        every shift dated today however long ago it ended. A shift that is over
        has no gap left to fill, for a member or for the department.

        ``scope`` is a staffing tile's filter, applied before the cap so other
        stations' shifts cannot crowd out the ones asked for. Its window counts
        a shift that began yesterday and is still running, so a range opening
        on the window's first day is not also cut by shift date.
        """
        from_window_start = bool(
            scope and scope.window_days and start_date <= scope.window_days[0]
        )
        criteria = await self.open_shift_candidate_criteria(
            organization_id,
            None if from_window_start else start_date,
            end_date,
            now=now,
            outreach_end_date=outreach_end_date,
        )
        query = select(Shift).where(*criteria)
        if scope:
            query = query.where(*scope.shift_criteria())
        if apparatus_id:
            query = query.where(Shift.apparatus_id == apparatus_id)
        query = query.order_by(Shift.shift_date.asc(), Shift.start_time.asc()).limit(
            max_candidates
        )
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_open_shifts(
        self,
        organization_id: UUID | str,
        start_date: date,
        end_date: date,
        apparatus_id: Optional[str] = None,
        exclude_user_id: Optional[str] = None,
        max_candidates: int = 500,
        outreach_end_date: Optional[date] = None,
        scope: Optional[BoundShiftScope] = None,
    ) -> List[Shift]:
        """Return every shift in the window that still has an open position.

        Department-wide, and judged on *required* seats: this is the staffing-gap
        answer the administration hub and the MCP tool read. For the member-facing
        board — "a seat I could actually claim" — use ``get_claimable_shifts``.

        Unlike fetching a fixed page and filtering it, this is exact for the
        window: fully-staffed shifts can no longer push open ones out of an
        arbitrary page.
        """
        candidates = await self._open_shift_candidates(
            organization_id,
            start_date,
            end_date,
            apparatus_id=apparatus_id,
            max_candidates=max_candidates,
            outreach_end_date=outreach_end_date,
            scope=scope,
        )
        return await self.filter_shifts_with_open_positions(
            organization_id, candidates, exclude_user_id=exclude_user_id
        )

    async def get_claimable_shifts(
        self,
        user: User,
        organization_id: UUID | str,
        start_date: date,
        end_date: date,
        apparatus_id: Optional[str] = None,
        max_candidates: int = 500,
        outreach_end_date: Optional[date] = None,
        scope: Optional[BoundShiftScope] = None,
    ) -> List[Shift]:
        """The open-shift board, as one member sees it.

        ``get_open_shifts`` asks whether the department still needs somebody on
        this shift; this asks whether *this member* can take a seat on it. The
        two used to be conflated, with the shift-level answer handed to a
        member-level screen, so a firefighter was shown a shift whose only empty
        chair was the driver's and refused at signup.

        A shift is kept when the member's eligible positions overlap its
        unclaimed seats — or, for a shift that names no seats, when the member
        is eligible for anything at all and the crew is still short of its
        stated size (a shift that states no size is claimable, matching the
        validator, which caps it at nothing).

        Outreach sheets are deliberately left on the shift-level rule. Their
        seats are *roles*, not positions — signup rewrites the position to
        ``OUTREACH_SEAT_POSITION`` and the endpoint reports per-role
        ``remaining`` counts the client already filters on — so intersecting
        their ``positions`` here would be a second, wrong rule.
        """
        from app.services.shift_eligibility_service import ShiftEligibilityService

        candidates = await self._open_shift_candidates(
            organization_id,
            start_date,
            end_date,
            apparatus_id=apparatus_id,
            max_candidates=max_candidates,
            outreach_end_date=outreach_end_date,
            scope=scope,
        )
        if not candidates:
            return []

        member_id = str(user.id)
        outreach = [s for s in candidates if getattr(s, "is_outreach", False)]
        duty = [s for s in candidates if not getattr(s, "is_outreach", False)]

        open_seats = await self.open_positions_by_shift(
            organization_id, duty, exclude_user_id=member_id
        )
        # Outreach sheets keep the shift-level rule; they still need the
        # already-signed-up and still-has-room checks the duty shifts get from
        # their seat counts.
        outreach_open = {
            str(shift.id)
            for shift in await self.filter_shifts_with_open_positions(
                organization_id, outreach, exclude_user_id=member_id
            )
        }
        eligibility = await ShiftEligibilityService(
            self.db
        ).get_eligible_positions_bulk(
            user,
            str(organization_id),
            [str(shift.id) for shift in candidates],
        )

        # A seat beside a trainee is a designated trainer's, so for a member
        # without the card it is not a seat they can claim, and a shift whose
        # only opening is that seat is not listed for them.
        trainer_only = await self.trainer_gated_seats(user.id, organization_id, duty)
        # Nor is one the medical clearance gate would refuse them.
        for shift_id, seats_refused in (
            await self.clearance_gated_seats(
                user.id, organization_id, candidates, eligibility
            )
        ).items():
            eligibility[shift_id] = [
                seat
                for seat in eligibility[shift_id]
                if str(seat).casefold() not in seats_refused
            ]

        keep: List[Shift] = []
        for shift in candidates:
            key = str(shift.id)
            if not eligibility.get(key):
                continue
            if getattr(shift, "is_outreach", False):
                if key in outreach_open:
                    keep.append(shift)
                continue
            seats = open_seats.get(key)
            if seats is None or seats.member_already_assigned:
                continue
            eligible = {str(value).lower() for value in eligibility[key] if value}
            # An open training seat the member is in the program for is a
            # seat they can claim, however full the crew is.
            if eligible & seats.training:
                keep.append(shift)
                continue
            # Past this point only the crew's seats are on offer, so a member
            # whose one eligibility here is a taken training seat has nothing.
            crew_eligible = {
                seat
                for seat in eligible
                if self.training_seat_on_shift(shift, seat) is None
                and seat.casefold() not in trainer_only.get(key, set())
            }
            if seats.has_named_seats:
                if crew_eligible & seats.positions:
                    keep.append(shift)
            elif crew_eligible and seats.unnamed_headroom is not False:
                keep.append(shift)
        return await self._drop_leave_days(user, organization_id, keep)

    async def _drop_leave_days(
        self, user: User, organization_id: UUID | str, shifts: List[Shift]
    ) -> List[Shift]:
        """Leave out shifts on days the member is on a leave of absence.

        A member on leave is not asked to sign up (owner decision
        2026-12-01), so the open-shift list that drives the Dashboard's
        prompts does not offer those days. That holds even where the
        department lets a member on leave sign up: they can, from the board,
        but nothing asks them to (owner decision 2026-12-27).
        """
        days = [s.shift_date for s in shifts if s.shift_date is not None]
        if not days:
            return shifts
        leaves = await MemberLeaveService(self.db).get_active_leaves_for_user(
            str(organization_id), str(user.id), min(days), max(days)
        )
        if not leaves:
            return shifts
        return [
            s
            for s in shifts
            if s.shift_date is None
            or not any(
                leave.start_date <= s.shift_date
                and (leave.end_date is None or leave.end_date >= s.shift_date)
                for leave in leaves
            )
        ]

    async def get_shift_by_id(
        self,
        shift_id: UUID | str,
        organization_id: UUID | str,
        for_update: bool = False,
    ) -> Optional[Shift]:
        """Get a shift by ID.

        ``for_update`` locks the row for the caller's transaction. Seat
        capacity is a read-then-write — count the occupants, then insert — so
        two members claiming the last seat at the same moment both read the
        same count and both get in. Locking the shift serializes them on one
        row, the way ``event_service`` already locks the event row before
        counting "going" RSVPs against ``max_attendees``.

        ``for_update`` also asks SQLAlchemy to refresh an already-loaded
        object's attributes from the freshly-locked row
        (``populate_existing``). Several endpoints (``finalize_shift``,
        ``save_closeout_calls``) authorize the caller with a plain,
        non-locking ``get_shift_by_id`` first (via
        ``_authorize_shift_management``) before the service method makes its
        own locking call on the same session. Without ``populate_existing``,
        SQLAlchemy's identity map returns that earlier object unchanged: the
        `FOR UPDATE` query still correctly blocks and reads the latest
        committed row at the database level, but the caller's Python object
        keeps the stale values from the first read, silently defeating the
        lock's entire purpose for anything that then reads an attribute off
        the "locked" shift (e.g. ``shift.is_finalized``).
        """
        query = (
            select(Shift)
            .where(Shift.id == str(shift_id))
            .where(Shift.organization_id == str(organization_id))
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        shift: Optional[Shift] = result.scalar_one_or_none()
        return shift

    # ============================================
    # Personal calendar (ICS) feed
    # ============================================

    async def ensure_calendar_token(
        self, user_id: UUID | str, organization_id: UUID | str
    ) -> Optional[str]:
        """Return the member's calendar-feed token, generating one on first
        use. Scoped to the org so a caller can only touch their own record."""
        from app.services.integration_services.ical_service import generate_feed_token

        user = (
            await self.db.execute(
                select(User)
                .where(User.id == str(user_id))
                .where(User.organization_id == str(organization_id))
            )
        ).scalar_one_or_none()
        if not user:
            return None
        if not user.calendar_feed_token:
            user.calendar_feed_token = generate_feed_token()[:64]
            await self.db.commit()
            await self.db.refresh(user)
        token: Optional[str] = user.calendar_feed_token
        return token

    async def rotate_calendar_token(
        self, user_id: UUID | str, organization_id: UUID | str
    ) -> Optional[str]:
        """Issue a new calendar-feed token, invalidating any existing feed URL."""
        from app.services.integration_services.ical_service import generate_feed_token

        user = (
            await self.db.execute(
                select(User)
                .where(User.id == str(user_id))
                .where(User.organization_id == str(organization_id))
            )
        ).scalar_one_or_none()
        if not user:
            return None
        user.calendar_feed_token = generate_feed_token()[:64]
        await self.db.commit()
        await self.db.refresh(user)
        token: Optional[str] = user.calendar_feed_token
        return token

    async def get_user_by_calendar_token(self, token: str) -> Optional[User]:
        """Resolve the member owning a calendar-feed token (public, unauth)."""
        if not token:
            return None
        result = await self.db.execute(
            select(User)
            .where(User.calendar_feed_token_hash == link_token_hash(token))
            .where(User.deleted_at.is_(None))
            # A member who has left keeps the token but not the feed (PP2-8).
            .where(User.status.in_(ACTIVE_ACCOUNT_STATUSES))
        )
        user: Optional[User] = result.scalar_one_or_none()
        return user

    @staticmethod
    def _auto_generation_window(
        today: date,
        horizon_weeks: Any,
        first_day: Optional[date],
        last_day: Optional[date],
    ) -> Optional[Tuple[date, date]]:
        """The dates automatic generation covers for one pattern, or None.

        From today to the horizon, clamped to the pattern's own start and end.
        """
        try:
            weeks = max(int(horizon_weeks), 1)
        except (TypeError, ValueError):
            weeks = 4
        start = max(today, first_day) if first_day else today
        end = today + timedelta(weeks=weeks)
        if last_day and last_day < end:
            end = last_day
        return None if start > end else (start, end)

    async def auto_generate_new_pattern(
        self,
        pattern: ShiftPattern,
        organization_id: UUID | str,
        created_by: UUID | str,
        reference_date: Optional[date] = None,
    ) -> Optional[Tuple[List[Shift], Optional[str]]]:
        """Fill a just-created pattern as the daily run would, without the wait.

        Owner decision (2026-12-31): with automatic generation on, saving a
        pattern puts its shifts on the calendar instead of leaving them for the
        next morning's run. None when the setting is off or the pattern has no
        dates inside the horizon yet; otherwise the shifts and any error.
        """
        settings = (
            await self.db.execute(
                select(Organization.settings).where(
                    Organization.id == str(organization_id)
                )
            )
        ).scalar_one_or_none()
        scheduling = (settings or {}).get("scheduling") or {}
        if not scheduling.get("auto_generate_enabled"):
            return None
        today = reference_date or await resolve_org_today(self.db, organization_id)
        window = self._auto_generation_window(
            today,
            scheduling.get("auto_generate_weeks", 4),
            pattern.start_date,
            pattern.end_date,
        )
        if window is None:
            return None
        return await self.generate_shifts_from_pattern(
            pattern.id, organization_id, window[0], window[1], created_by
        )

    async def auto_generate_shifts_for_org(
        self,
        organization_id: UUID,
        horizon_weeks: int = 4,
        reference_date: Optional[date] = None,
    ) -> int:
        """Generate upcoming shifts for all active patterns up to the horizon.

        Idempotent — ``generate_shifts_from_pattern`` skips shifts that already
        exist — so this is safe to run daily to keep the leading edge filled.
        Each pattern is clamped to its own active window. Returns the total
        number of shifts created this run.
        """
        today = reference_date or await resolve_org_today(self.db, organization_id)

        patterns = (
            (
                await self.db.execute(
                    select(ShiftPattern)
                    .where(ShiftPattern.organization_id == str(organization_id))
                    .where(ShiftPattern.is_active.is_(True))
                )
            )
            .scalars()
            .all()
        )

        held = await self.inactive_templates_by_pattern(patterns, organization_id)
        # Read before the loop: a refused seat or a failed generation rolls the
        # session back, which expires every pattern loaded here, and an
        # expired attribute cannot load lazily under asyncio. The patterns
        # after the first failure were then never generated.
        plans = [
            (str(p.id), p.name or "Unnamed pattern", p.start_date, p.end_date)
            for p in patterns
        ]
        total = 0
        # Seats each pattern left empty this run, reported to the schedulers
        # once the run is done (see notify_generation_skips).
        skipped_by_pattern: Dict[str, List[str]] = {}
        for pattern_id, name, first_day, last_day in plans:
            if pattern_id in held:
                # Skipped, not failed: the pattern is paused by its template's
                # deactivation and resumes on its own once that changes.
                logger.info(
                    "Auto-generation skipped pattern {}: template inactive ({})",
                    pattern_id,
                    ", ".join(held[pattern_id]),
                )
                continue
            window = self._auto_generation_window(
                today, horizon_weeks, first_day, last_day
            )
            if window is None:
                continue
            start, end = window
            try:
                created, err = await self.generate_shifts_from_pattern(
                    pattern_id,
                    organization_id,
                    start,
                    end,
                    None,
                )
                if err:
                    logger.warning(
                        "Auto-generation for pattern {} failed: {}",
                        pattern_id,
                        err,
                    )
                    continue
                total += len(created)
                skipped = list(self.last_generation_warnings or []) + list(
                    self.last_generation_seat_warnings or []
                )
                # Counts only: the warning text names members, and a count is
                # enough to send someone to the pattern.
                if skipped:
                    logger.warning(
                        "Auto-generation for pattern {} left {} seat(s) unfilled",
                        pattern_id,
                        len(skipped),
                    )
                    skipped_by_pattern[name] = skipped
            except Exception as e:
                logger.warning(
                    "Auto-generation for pattern {} errored: {}", pattern_id, e
                )
        if skipped_by_pattern:
            try:
                await self.notify_generation_skips(organization_id, skipped_by_pattern)
            except Exception as e:
                # The shifts are already committed; a failed notice must not
                # report the run as failed.
                await self.db.rollback()
                logger.warning(
                    "Generation skip notice for org {} failed: {}", organization_id, e
                )
        return total

    # Lines of an emailed or in-app skip list; the rest is summarised as a
    # count so a pattern whose crew lost eligibility wholesale stays readable.
    GENERATION_SKIP_LIST_LIMIT = 50

    async def notify_generation_skips(
        self, organization_id: UUID | str, skipped_by_pattern: Dict[str, List[str]]
    ) -> int:
        """Tell the schedulers which seats automatic generation left empty.

        A manual Generate names these in its toast; the scheduled run had only
        a count in the server log, so a department whose members lack a rank,
        qualification or open position saw crews left short with no notice
        (KNOWN_LIMITATIONS, shifts-module review item 2). Every
        ``scheduling.manage`` holder gets a bell entry; those who keep
        Scheduling officer duties email also get the list by email.

        Sent once per run. A rerun does not repeat it: the occurrence ledger
        means the same occurrence is not generated, and so not skipped, twice.
        Returns the number of officers notified.
        """
        from app.api.dependencies import duty_holders
        from app.core.config import settings
        from app.services.email_service import EmailService, wrap_email_body
        from app.services.officer_alert_copies import add_in_app_copies

        org = await self.db.get(Organization, str(organization_id))
        if org is None:
            return 0
        users = (
            await self.db.execute(
                select(User)
                .where(User.organization_id == str(organization_id))
                .where(User.status.in_(ACTIVE_ACCOUNT_STATUSES))
                .where(User.deleted_at.is_(None))
                .options(selectinload(User.roles))
            )
        ).scalars()
        # Resolved as a request resolves it: a rank's default grants count,
        # so a captain with no position of their own is still a scheduler.
        schedulers = duty_holders(users, "scheduling.manage")
        if not schedulers:
            return 0

        lines = [
            f"{name}: {warning}"
            for name, warnings in sorted(skipped_by_pattern.items())
            for warning in warnings
        ]
        shown = lines[: self.GENERATION_SKIP_LIST_LIMIT]
        more = len(lines) - len(shown)
        count = len(lines)
        subject = (
            f"Automatic shift generation left {count} "
            f"seat{'s' if count != 1 else ''} unfilled"
        )
        summary = (
            "The scheduled run generated shifts but could not seat everyone the "
            "pattern names. The seats are open on the schedule; fill them by hand "
            "or check the members' rank, qualifications and open positions."
        )
        tail = f"\n…and {more} more" if more else ""
        action_path = "/scheduling/admin/planning/patterns"

        await add_in_app_copies(
            self.db,
            organization_id=str(organization_id),
            recipient_ids=[str(u.id) for u in schedulers],
            category="shift_generation_skips",
            subject=subject,
            message=summary + "\n\n" + "\n".join(shown) + tail,
            action_url=action_path,
        )
        await self.db.commit()

        required = department_required_kinds(org)
        emails = [
            u.email
            for u in schedulers
            if u.email
            and member_receives_email(
                u.notification_preferences, EmailKind.SCHEDULING_DUTIES, required
            )
        ]
        if emails:
            url = f"{settings.FRONTEND_URL}{action_path}"
            items = "".join(f"<li>{_html.escape(line)}</li>" for line in shown)
            more_html = f"<p>…and {more} more.</p>" if more else ""
            html_body = wrap_email_body(
                org,
                "Shift generation left seats unfilled",
                f"<p>{_html.escape(summary)}</p><ul>{items}</ul>{more_html}"
                f'<p style="text-align: center;"><a href="{_html.escape(url)}" '
                'class="button" role="link">Open shift patterns</a></p>',
            )
            text_body = (
                summary + "\n\n" + "\n".join(shown) + tail + f"\n\nOpen: {url}\n"
            )
            email_service = EmailService(organization=org)
            # One message per officer: a shared To line would show every
            # scheduler's address to the others.
            for address in emails:
                await email_service.send_email(
                    to_emails=[address],
                    subject=subject,
                    html_body=html_body,
                    text_body=text_body,
                    db=self.db,
                    template_type="shift_generation_skips",
                )
            # The message-history rows the sends above wrote.
            await self.db.commit()
        return len(schedulers)

    async def get_shifts_for_user_feed(
        self, user: User, start_date: date, end_date: date
    ) -> List[Shift]:
        """Active (non-cancelled) shifts the member is assigned to in a window,
        for the personal ICS feed."""
        result = await self.db.execute(
            select(Shift)
            .join(ShiftAssignment, ShiftAssignment.shift_id == Shift.id)
            .where(ShiftAssignment.user_id == str(user.id))
            .where(
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                )
            )
            .where(Shift.organization_id == str(user.organization_id))
            .where(Shift.shift_date.between(start_date, end_date))
            .where(Shift.status != ShiftStatus.CANCELLED)
            .order_by(Shift.start_time.asc())
        )
        return list(result.scalars().all())

    async def _shift_officer_error(
        self,
        user_id: UUID | str,
        organization_id: UUID | str,
        unchanged: bool = False,
    ) -> Optional[str]:
        """Why this member cannot be a shift's officer, or None.

        Naming an officer seats them on the crew board, so they must be a
        current member (probationary included), as any seat requires.
        ``unchanged`` keeps an edit to a shift whose officer has since left
        from being refused over a field it did not touch.
        """
        if not await self._user_in_org(user_id, organization_id):
            return "Shift officer not found"
        if unchanged:
            return None
        policy = await load_suspension_policy(self.db, organization_id)
        active = await self.db.execute(
            select(User.id).where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
                User.status.in_(policy.shift_statuses()),
            )
        )
        if active.scalar_one_or_none() is None:
            return "Shift officer is not an active member"
        return None

    async def _user_in_org(
        self, user_id: UUID | str, organization_id: UUID | str
    ) -> bool:
        """Return True if user_id belongs to the given organization.

        Used to reject caller-supplied user IDs (attendance, assignments)
        that reference members of a different organization (cross-tenant write).
        """
        if not user_id:
            return False
        result = await self.db.execute(
            select(User.id)
            .where(User.id == str(user_id))
            .where(User.organization_id == str(organization_id))
        )
        return result.scalar_one_or_none() is not None

    async def _all_users_in_org(
        self, user_ids: List[Any], organization_id: UUID | str
    ) -> bool:
        """Batched form of ``_user_in_org`` for a list of ids.

        One ``IN`` query rather than one per id — a caller-supplied list can
        run to 100 entries (e.g. ``ShiftCall.responding_members``), and a
        per-id loop would cost up to 100 serial round trips on one request.
        """
        ids = {str(uid) for uid in user_ids if uid}
        if not ids:
            return True
        result = await self.db.execute(
            select(User.id).where(
                User.id.in_(ids),
                User.organization_id == str(organization_id),
            )
        )
        found = {row for row in result.scalars().all()}
        return ids <= found

    async def _program_in_org(
        self, program_id: str, organization_id: UUID | str
    ) -> bool:
        """Return True if training_program_id belongs to the given org."""
        if not program_id:
            return False
        result = await self.db.execute(
            select(TrainingProgram.id)
            .where(TrainingProgram.id == str(program_id))
            .where(TrainingProgram.organization_id == str(organization_id))
        )
        return result.scalar_one_or_none() is not None

    async def _validate_training_slot_fields(
        self, data: Dict[str, Any], organization_id: UUID | str
    ) -> Optional[str]:
        """Validate optional training-slot fields on an assignment payload.

        Returns an error string if a supplied program/evaluator id is not in
        the caller's organization, else None. Blank values are treated as
        "not set" and stripped from ``data`` so they don't persist empties.
        """
        program_id = data.get("training_program_id")
        if program_id:
            if not await self._program_in_org(program_id, organization_id):
                return "Training program not found"
        elif "training_program_id" in data:
            data["training_program_id"] = None

        evaluator_id = data.get("training_evaluator_id")
        if evaluator_id:
            if not await self._user_in_org(evaluator_id, organization_id):
                return "Training evaluator not found"
        elif "training_evaluator_id" in data:
            data["training_evaluator_id"] = None
        return None

    async def get_active_shift_for_apparatus(
        self,
        apparatus_id: str,
        organization_id: UUID | str,
    ) -> Optional[Shift]:
        """The shift an apparatus QR code or NFC tag should check a member into.

        In order: a shift running now; else one that ended within the last two
        hours (a late check-in after the tour); else the next one to start.
        Cancelled and finalized shifts are never chosen (owner decision
        SCHED-18). This used to take the earliest shift dated today with no
        time check and no status filter, so on an apparatus with day and night
        shifts a tap at 2000 landed on the 0600 shift, and a cancelled shift
        won over the one that ran.

        A shift with no end time counts as running from its start to the end
        of its own date.
        """
        today = await resolve_org_today(self.db, organization_id)
        now = datetime.now(timezone.utc)
        usable = (
            Shift.apparatus_id == apparatus_id,
            Shift.organization_id == str(organization_id),
            Shift.is_finalized.is_(False),
            Shift.status != ShiftStatus.CANCELLED,
        )

        running: Optional[Shift] = (
            await self.db.execute(
                select(Shift)
                .where(
                    *usable,
                    Shift.start_time <= now,
                    or_(
                        Shift.end_time > now,
                        and_(Shift.end_time.is_(None), Shift.shift_date == today),
                    ),
                )
                # Overlapping shifts: the one that started last is the one
                # the member is arriving for.
                .order_by(Shift.start_time.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if running:
            return running

        just_ended: Optional[Shift] = (
            await self.db.execute(
                select(Shift)
                .where(
                    *usable,
                    Shift.end_time <= now,
                    Shift.end_time >= now - timedelta(hours=2),
                )
                .order_by(Shift.end_time.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if just_ended:
            return just_ended

        upcoming: Optional[Shift] = (
            await self.db.execute(
                select(Shift)
                .where(*usable, Shift.start_time > now)
                .order_by(Shift.start_time.asc())
                .limit(1)
            )
        ).scalar_one_or_none()

        return upcoming

    async def _sync_officer_assignment(
        self,
        shift: "Shift",
        officer_id: str,
        organization_id: UUID | str,
        assigned_by: UUID | str | None = None,
        *,
        new_shift: bool = False,
    ) -> None:
        """Ensure the shift officer is assigned to the 'officer'
        position on the shift's crew board.

        When a shift officer is designated and the crew board has an 'officer'
        position, this creates or updates assignments so the officer fills that
        seat on the board. ``assigned_by`` is whoever named the officer, and
        is what the new seat records; the officer did not assign themselves.
        ``new_shift`` is for a shift created in this transaction.
        """
        # The crew board draws the shift's own seats, or the apparatus's when
        # the shift names none. An officer's seat in either list seats them: a
        # shift that leaves the seat out still shows its named officer, as
        # additional crew, and the full Apparatus module may list no crew
        # positions at all, so the apparatus alone cannot say.
        seat_lists = [self.normalize_positions(shift.positions)]
        apparatus_id = shift.apparatus_id
        if apparatus_id:
            apparatus = (
                await self._get_apparatus_map(organization_id, [apparatus_id])
            ).get(apparatus_id)
            if apparatus:
                seat_lists.append(self.normalize_positions(apparatus.positions))

        # An officer's seat a trainee is using is not one to put the officer in.
        training = getattr(shift, "training_positions", None)
        has_officer_position = any(
            str(slot.get("position") or "").lower() == "officer"
            for slots in seat_lists
            for slot in crew_slots_left(slots, training)
        )
        if not has_officer_position:
            # Named with no seat, they still run the shift.
            unavailable = await self._unseated_officer_refusal(
                organization_id, shift, officer_id
            )
            if unavailable:
                raise ValueError(
                    f"The member cannot be named shift officer: {unavailable}."
                )
            # No seat to put them in, but they still lead the shift.
            if await self._non_riding_officer(shift, organization_id):
                raise ValueError(
                    "The member cannot be named shift officer: they no longer ride."
                )
            return

        # Check if the officer already holds a live seat on this shift. A
        # declined or cancelled row is not a seat: matching only "not
        # declined" re-labelled a CANCELLED row as the officer seat and left
        # the officer off the roster, and skipping a DECLINED one sent the
        # insert below into uq_shift_assignment_shift_user.
        existing_result = await self.db.execute(
            select(ShiftAssignment)
            .where(ShiftAssignment.shift_id == str(shift.id))
            .where(ShiftAssignment.user_id == str(officer_id))
            .where(
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                )
            )
        )
        existing_assignment = existing_result.scalar_one_or_none()

        displaced_result = await self.db.execute(
            select(ShiftAssignment)
            .where(ShiftAssignment.shift_id == str(shift.id))
            .where(ShiftAssignment.user_id != str(officer_id))
            .where(ShiftAssignment.position == ShiftPosition.OFFICER)
            .where(
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                )
            )
        )
        displaced_rows = list(displaced_result.scalars().all())

        # Naming a shift officer seats them, and moves whoever held the
        # officer seat into a firefighter seat, without passing through
        # _validate_assignment_candidate: that would also refuse an overlap,
        # and one duty officer may be named on two units' shifts at once
        # (owner decision 2026-12-15, SCH2-81). Leave, approved time off,
        # eligibility and the medical clearance gate are applied here to each
        # seat that changes hands. A refusal refuses the whole
        # shift change: the override, with its reason and audit event, is
        # made from the crew roster, and an officer already seated there by
        # override is not checked again.
        if existing_assignment is None or (
            existing_assignment.position != ShiftPosition.OFFICER
        ):
            unavailable = await self._officer_move_refusal(
                organization_id, shift, officer_id, ShiftPosition.OFFICER
            )
            if unavailable:
                raise ValueError(
                    f"The member cannot be named shift officer: {unavailable}."
                )
            refusal = await self._medical_clearance_refusal(
                organization_id,
                shift,
                officer_id,
                ShiftPosition.OFFICER,
                clearance_override=None,
                self_service=False,
            )
            if refusal:
                raise ValueError(
                    f"{refusal} Seat them as officer from the crew roster, "
                    f"where a scheduling manager can override it, before "
                    f"naming them shift officer."
                )
        for displaced in displaced_rows:
            unavailable = await self._officer_move_refusal(
                organization_id, shift, displaced.user_id, ShiftPosition.FIREFIGHTER
            )
            if unavailable:
                raise ValueError(
                    f"Naming a new shift officer moves the member in the officer "
                    f"seat to the firefighter seat, and that member cannot take "
                    f"it: {unavailable}. Move or remove them first."
                )
            refusal = await self._medical_clearance_refusal(
                organization_id,
                shift,
                displaced.user_id,
                ShiftPosition.FIREFIGHTER,
                clearance_override=None,
                self_service=False,
            )
            if refusal:
                raise ValueError(
                    f"Naming a new shift officer moves the member in the officer "
                    f"seat to the firefighter seat. {refusal} Move or remove "
                    f"them first."
                )

        if displaced_rows and getattr(shift, "training_positions", None):
            await self._refuse_displacing_into_a_trainees_seat(
                shift,
                organization_id,
                leaving={str(officer_id), *(str(r.user_id) for r in displaced_rows)},
                displaced=len(displaced_rows),
            )

        if existing_assignment:
            # Officer already assigned — update their position to "officer"
            if existing_assignment.position != ShiftPosition.OFFICER:
                existing_assignment.position = ShiftPosition.OFFICER
        else:
            # A new shift has no old row to clear, and a DELETE that finds none
            # locks the gap: two shifts naming one officer would deadlock on it.
            if not new_shift:
                await self._clear_inactive_assignment(
                    shift.id, officer_id, organization_id
                )
            # Create a new assignment for the officer
            new_assignment = ShiftAssignment(
                organization_id=str(organization_id),
                shift_id=str(shift.id),
                user_id=str(officer_id),
                position=ShiftPosition.OFFICER,
                assignment_status=AssignmentStatus.ASSIGNED,
                assigned_by=str(assigned_by) if assigned_by else None,
            )
            self.db.add(new_assignment)

        # If a different member had the "officer" position, move them to "firefighter"
        for displaced in displaced_rows:
            displaced.position = ShiftPosition.FIREFIGHTER

    async def _refuse_displacing_into_a_trainees_seat(
        self,
        shift: Shift,
        organization_id: UUID | str,
        *,
        leaving: Set[str],
        displaced: int,
    ) -> None:
        """Refuse an officer change that would put one more person on the rig.

        The outgoing officer moves to a firefighter seat, and on a training
        shift the trainee may be using it.
        """
        rows = await self.db.execute(
            select(ShiftAssignment.user_id, ShiftAssignment.position)
            .where(
                ShiftAssignment.shift_id == str(shift.id),
                ShiftAssignment.organization_id == str(organization_id),
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                ),
            )
            .with_for_update()
        )
        staying = [
            str(getattr(position, "value", position)).casefold()
            for user_id, position in rows.all()
            if str(user_id) not in leaving
            and self.training_seat_on_shift(shift, position) is None
        ]
        firefighter = ShiftPosition.FIREFIGHTER.value
        if self.normalize_positions(shift.positions):
            free = sum(
                str(slot.get("position") or "").casefold() == firefighter
                for slot in self._crew_slots_left(shift)
            ) - staying.count(firefighter)
            full = free < displaced
        else:
            balance = await self._shift_seat_balance(
                shift,
                organization_id,
                shift.training_positions,
                len(staying) + displaced + 1,
            )
            full = balance is not None and balance < 0
        if full:
            raise ValueError(
                "Naming a new shift officer moves the member in the officer seat "
                "to a firefighter seat, and this training shift has none free. "
                "Move or remove them first."
            )

    async def _unseated_officer_refusal(
        self, organization_id: UUID | str, shift: Shift, user_id: Any
    ) -> Optional[str]:
        """Why this member may not be named officer of a shift that has no
        officer seat: a leave, or not cleared to staff on its date."""
        await self._lock_members_for_seating(organization_id, [user_id], shared=True)
        if shift.shift_date and await StaffingClearanceService(self.db).on_leave(
            str(organization_id), shift.shift_date, [str(user_id)], lock=True
        ):
            return "they are on leave of absence for this date"
        if await self._clearance_refusal(organization_id, shift, user_id):
            return "they are not cleared to staff on this date"
        return None

    async def _officer_move_refusal(
        self,
        organization_id: UUID | str,
        shift: Shift,
        user_id: Any,
        position: ShiftPosition,
    ) -> Optional[str]:
        """Why this member may not be moved into ``position`` when a shift
        officer is named: leave, approved time off, or not eligible for it."""
        if shift.shift_date:
            unavailable = await self._leave_or_time_off_refusal(
                organization_id, user_id, shift.shift_date
            )
            if unavailable:
                return unavailable[0].lower() + unavailable[1:]
        await self._lock_members_for_seating(organization_id, [user_id], shared=True)
        if await self._clearance_refusal(organization_id, shift, user_id):
            return "they are not cleared to staff on this date"
        from app.services.shift_eligibility_service import ShiftEligibilityService

        member = await self._read_seating_candidate(
            organization_id, user_id, shared=True
        )
        eligibility = ShiftEligibilityService(self.db)
        # The seat may be on the apparatus and not on the shift itself (see
        # _sync_officer_assignment), which the shift-level answer leaves out.
        # Both are asked of the shift's own day. A shift that is over records
        # who worked it, which a member who has since stopped riding may have.
        if member is not None:
            past_record = await self._shift_is_over(shift, organization_id, locked=True)
            for shift_id in (str(shift.id), None):
                if self._seat_in(
                    await eligibility.get_eligible_positions(
                        member,
                        str(organization_id),
                        shift_id,
                        as_of=shift.shift_date,
                        past_record=past_record,
                        self_service=False,
                    ),
                    position,
                ):
                    return None
        seat = position_label(
            position.value, await department_seat_labels(self.db, organization_id)
        )
        return f"they are not eligible for the {seat} seat"

    async def signup_clearance_refusal(
        self, organization_id: UUID | str, shift: Shift, user_id: Any, position: Any
    ) -> Optional[str]:
        """What a member signing up is told when their clearance is what keeps
        them out of the seat, or None when it is something else."""
        return await self._clearance_refusal(
            organization_id,
            shift,
            user_id,
            training_seat=self.training_seat_on_shift(shift, position) is not None,
            self_service=True,
        )

    async def _holds_day(self, shift: Shift, organization_id: UUID | str) -> date:
        """``holds_day`` for a shift that carries a date."""
        org = await self.db.scalar(
            select(Organization).where(Organization.id == str(organization_id))
        )
        return holds_day(shift, shift.shift_date, org)

    async def _clearance_refusal(
        self,
        organization_id: UUID | str,
        shift: Shift,
        user_id: Any,
        *,
        training_seat: bool = False,
        self_service: bool = False,
    ) -> Optional[str]:
        """Why this member's clearance to staff keeps them out of this seat.

        A community outreach sheet is an event, so only the department's
        choice about events can keep the member off one, and only when they
        sign themselves up. Everything else is a crew seat, or a training
        seat, which a member still in training may usually take. The caller
        holds the member's row lock where a hold placed meanwhile must not be
        missed.
        """
        outreach = getattr(shift, "is_outreach", False) is True
        if not shift.shift_date or (outreach and not self_service):
            return None
        member = await self.db.scalar(
            select(User).where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
            )
        )
        if member is None:
            return None
        clearance = await StaffingClearanceService(self.db).on_day(
            str(organization_id),
            member,
            shift.shift_date,
            holds_on=await self._holds_day(shift, organization_id),
            lock=True,
        )
        if outreach:
            return (
                NOT_CLEARED_EVENTS
                if clearance.stops(ClearanceActivity.EVENTS)
                else None
            )
        stopped = (
            clearance.stops_training_seat
            if training_seat
            else clearance.stops_crew_seat
        )
        if not stopped:
            return None
        return NOT_CLEARED_SELF if self_service else NOT_CLEARED

    async def _leave_or_time_off_refusal(
        self,
        organization_id: UUID | str,
        user_id: Any,
        day: date,
        *,
        allow_on_leave: bool = False,
        name_leave_dates: bool = False,
    ) -> Optional[str]:
        leaves = await MemberLeaveService(self.db).get_active_leaves_for_user(
            str(organization_id), str(user_id), day, day
        )
        if leaves and not allow_on_leave:
            if name_leave_dates:
                return _leave_refusal_with_dates(leaves)
            return "Member is on leave of absence for this date"

        # Approved scheduling time off, checked here and not only where
        # candidates are picked. A trade offer can sit pending for days, and
        # time off approved in the meantime has to block the acceptance too —
        # otherwise the seat moves onto a member the scheduling system already
        # marked unavailable for that date.
        time_off = await self.db.execute(
            select(ShiftTimeOff.id).where(
                ShiftTimeOff.organization_id == str(organization_id),
                ShiftTimeOff.user_id == str(user_id),
                ShiftTimeOff.status == TimeOffStatus.APPROVED,
                ShiftTimeOff.start_date <= day,
                ShiftTimeOff.end_date >= day,
            )
        )
        if time_off.scalar():
            return "Member has approved time off for this date"
        return None

    async def _requalify_drivers_for_shift_change(
        self,
        shift: Shift,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
    ) -> Optional[str]:
        """Reject a shift edit that would strand an unqualified driver.

        Only runs when the edit actually moves ``apparatus_id`` or
        ``shift_date`` — the two inputs the driver check reads. Evaluates
        against the *pending* values by applying them to the shift, checking,
        and rolling the attributes back, so the verdict is about the shift as
        it would be rather than as it is.
        """
        watched = ("apparatus_id", "shift_date")
        changes = {
            key: update_data[key]
            for key in watched
            if key in update_data and update_data[key] != getattr(shift, key, None)
        }
        if not changes:
            return None

        result = await self.db.execute(
            select(ShiftAssignment).where(
                ShiftAssignment.shift_id == str(shift.id),
                ShiftAssignment.organization_id == str(organization_id),
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                ),
            )
        )
        crew = list(result.scalars().all())
        if not crew:
            return None
        driver_seats = await self._driver_seat_values(organization_id)
        drivers = [
            assignment
            for assignment in crew
            if self._is_driver_position(assignment.position, driver_seats)
        ]
        if not drivers:
            return None

        original = {key: getattr(shift, key, None) for key in changes}
        for key, value in changes.items():
            setattr(shift, key, value)
        # The check re-reads the shift through its own session query, so the
        # pending values must be visible to it without being committed.
        self.db.add(shift)
        await self.db.flush()
        try:
            blocked = []
            for assignment in drivers:
                message = await self._check_driver_qualification_message(
                    user_id=str(assignment.user_id),
                    shift_id=str(shift.id),
                    organization_id=str(organization_id),
                    position=assignment.position,
                )
                if message:
                    blocked.append(message)
        finally:
            for key, value in original.items():
                setattr(shift, key, value)
            await self.db.flush()

        if blocked:
            return (
                "This change would leave a driver on the shift who is not "
                "qualified for it: " + " ".join(blocked)
            )
        return None

    async def _refuse_moving_uncleared_crew(
        self,
        shift: Shift,
        organization_id: UUID | str,
        previous_date: Optional[date],
        previous_start: Optional[datetime],
        *,
        was_over: bool,
    ) -> Optional[str]:
        """Refuse a move that would seat a member who is not cleared to staff.

        Marking a member not cleared releases only seats on shifts that have
        not started, so one under way keeps them. Moving that shift to another
        day, or to a start still ahead, would put them on a shift they may not
        take. A member whose leave covers the new day is refused the same way,
        whatever state the shift was in, since nobody can be assigned during
        a leave (owner decision 2026-12-27); correcting the date of a shift
        that has started is not a new assignment, so leave does not stop it.

        Putting a shift that was over back on is refused too, even when only
        its end changes: its crew would be on duty today, so a hold placed
        since it ended counts.

        Called as ``_reclear_crew_for_date_change`` is.
        """
        day = shift.shift_date
        if day is None or shift.is_outreach:
            return None
        start = _as_utc(shift.start_time)
        ahead = start is not None and start > datetime.now(timezone.utc)
        restarted = ahead and start != _as_utc(previous_start)
        # Saving the edit takes the shift's lock, which has to come before its
        # crew's, and lets the check below read the new times.
        await self.db.flush()
        reopened = was_over and not await self._shift_is_over(
            shift, organization_id, locked=True
        )
        if day == previous_date and not restarted and not reopened:
            return None
        # A locking read: a member seated while this waited for the shift's lock
        # is not in this transaction's snapshot. Shared, as seating a member
        # reads their seats, or the two could each wait for the other.
        crew = (
            await self.db.execute(
                select(ShiftAssignment.position, ShiftAssignment.user_id)
                .where(
                    ShiftAssignment.shift_id == str(shift.id),
                    ShiftAssignment.organization_id == str(organization_id),
                    ShiftAssignment.assignment_status.notin_(
                        self.INACTIVE_ASSIGNMENT_STATUSES
                    ),
                )
                .with_for_update(read=True)
            )
        ).all()
        # A shift with no officer seat names its officer without one.
        seats: List[Tuple[Optional[str], str]] = [
            (position, str(user_id)) for position, user_id in crew
        ]
        officer = str(shift.shift_officer_id or "")
        if officer and officer not in {user_id for _, user_id in seats}:
            seats.append((None, officer))
        if not seats:
            return None
        crew_ids = [user_id for _, user_id in seats]
        # Shared, because the reopening check already shares them: asking for
        # more, two shifts with each other's officer on the crew would deadlock.
        # It still makes a member's clearance change wait.
        await self._lock_members_for_seating(organization_id, crew_ids, shared=True)
        clearance = StaffingClearanceService(self.db)
        held_day = await self._holds_day(shift, organization_id) if reopened else day
        stopped = {
            training: await clearance.held_on(
                str(organization_id),
                held_day,
                training_seats=training,
                user_ids=crew_ids,
                lock=True,
            )
            for training in (False, True)
        }
        blocked_ids = {
            user_id
            for position, user_id in seats
            if user_id
            in stopped[self.training_seat_on_shift(shift, position) is not None]
        }
        if ahead or reopened:
            blocked_ids |= await clearance.on_leave(
                str(organization_id), day, crew_ids, lock=True
            )
        if not blocked_ids:
            return None
        blocked = [
            member.full_name
            for member in await self.db.scalars(
                select(User)
                .where(
                    User.id.in_(sorted(blocked_ids)),
                    User.organization_id == str(organization_id),
                )
                .order_by(User.last_name, User.first_name)
            )
        ]
        return list_within_detail_limit(
            "These members are not cleared to staff the shift at its new time: ",
            blocked,
            ". Remove them first, then change the shift.",
        )

    async def _non_riding_officer(
        self, shift: Shift, organization_id: UUID | str
    ) -> Optional[User]:
        """The shift's named officer, if it is still on and they no longer ride.

        A shift that is over records who led it, which a member who has since
        stopped riding may have. Read with a shared lock, because naming them
        on the shift already holds one.
        """
        if not shift.shift_officer_id or await self._shift_is_over(
            shift, organization_id, locked=True
        ):
            return None
        officer = await self._read_seating_candidate(
            organization_id, shift.shift_officer_id, shared=True
        )
        if officer is None or not self._is_off_the_crew(officer):
            return None
        return officer

    async def _refuse_reopening_with_non_riders(
        self, shift: Shift, organization_id: UUID | str
    ) -> Optional[str]:
        """Refuse putting an ended shift back on while it lists a non-rider.

        An officer may record a member who no longer rides on a shift that is
        over. Moving that shift's end into the future would leave the member
        on a live crew, which every other path refuses.

        Called with the edit applied and not yet committed; the caller rolls
        back on a refusal.
        """
        # The UPDATE takes the shift's row, which an assignment also locks, so
        # an entry made meanwhile is committed before the crew is read. The
        # read is a locking one because a plain read would answer from this
        # transaction's older snapshot.
        # The lock is shared, like the officer's: held exclusively, two shifts
        # whose officers are on each other's crew would deadlock.
        await self.db.flush()
        if await self._shift_is_over(shift, organization_id, locked=True):
            return None
        result = await self.db.execute(
            select(User)
            .join(ShiftAssignment, ShiftAssignment.user_id == User.id)
            .where(
                ShiftAssignment.shift_id == str(shift.id),
                ShiftAssignment.organization_id == str(organization_id),
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                ),
            )
            .order_by(User.id)
            .with_for_update(read=True)
            .execution_options(populate_existing=True)
        )
        blocked = {
            str(m.id): m.full_name
            for m in result.scalars().all()
            if self._is_off_the_crew(m)
        }
        # The officer is named on the shift itself, and may hold no crew seat.
        officer = await self._non_riding_officer(shift, organization_id)
        if officer:
            blocked[str(officer.id)] = officer.full_name
        if not blocked:
            return None
        return list_within_detail_limit(
            "This shift is over, and these members on it no longer ride: ",
            sorted(set(blocked.values())),
            (
                ". Remove them first, including as shift officer, then change the time."
                if officer
                else ". Remove them first, then change the time."
            ),
        )

    async def _reclear_crew_for_date_change(
        self,
        shift: Shift,
        organization_id: UUID | str,
        previous_date: Any,
    ) -> Optional[str]:
        """Refuse a date move that would leave an uncleared member in a gated seat.

        Clearance is graded on the shift's date, so a member cleared for it
        when seated can be uncleared on the new one; without this, moving the
        shift was a way round the gate. Only block enforcement refuses. A
        member seated by override is refused too: the override was given for
        the date it was given on, and a manager reseats them with a new one.
        Worded like the seat refusal, so it names no medical screening.

        Called with the edit applied and not yet committed, so it reads the
        new date off the shift and the seats the officer sync left; the caller
        rolls back on a refusal.
        """
        new_date = shift.shift_date
        if new_date is None or new_date == previous_date:
            return None
        enforcement, seats = await load_medical_clearance_rule(self.db, organization_id)
        if enforcement != "block" or not seats:
            return None

        result = await self.db.execute(
            select(ShiftAssignment, User)
            .join(User, User.id == ShiftAssignment.user_id)
            .where(
                ShiftAssignment.shift_id == str(shift.id),
                ShiftAssignment.organization_id == str(organization_id),
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                ),
            )
        )
        gated = [
            (assignment, member)
            for assignment, member in result.all()
            if self.clearance_seat(shift, assignment.position) in seats
        ]
        if not gated:
            return None

        from app.services.medical_screening_service import (
            DUTY_NOT_CLEARED,
            MedicalScreeningService,
        )

        states = await MedicalScreeningService(self.db).duty_clearance(
            str(organization_id),
            sorted({str(assignment.user_id) for assignment, _ in gated}),
            as_of=new_date,
        )
        labels = await department_seat_labels(self.db, organization_id)
        blocked = [
            f"{member.full_name} ("
            f"{position_label(self.clearance_seat(shift, a.position), labels)})"
            for a, member in gated
            if states.get(str(a.user_id)) == DUTY_NOT_CLEARED
        ]
        if not blocked:
            return None
        return list_within_detail_limit(
            "On the new date, these members would not meet a requirement the "
            "department set for their seat: ",
            blocked,
            ". Move or remove them first, then change the date.",
        )

    async def update_shift(
        self,
        shift_id: UUID,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
        updated_by: UUID | str | None = None,
    ) -> Tuple[Optional[Shift], Optional[str]]:
        """Update a shift.

        ``updated_by`` is the member making the edit. It is recorded as who
        seated a newly named shift officer on the crew board.
        """
        try:
            # The shift's row is locked before any of its crew's, on every
            # edit. Seating a member locks in that order too, so two requests
            # on one shift wait for each other instead of deadlocking.
            shift = await self.get_shift_by_id(
                shift_id, organization_id, for_update=True
            )
            if not shift:
                return None, "Shift not found"

            # Before anything reads the values: a null start_time otherwise
            # fails on ``.tzinfo`` below, and a null shift_date at flush, and
            # both reached the client as an unexplained error.
            reject_null_for_required(shift, update_data, skip=self.PROTECTED_FIELDS)

            # ShiftUpdate can reject an inverted interval when both values are
            # present in the request, but a partial update must be compared
            # with the other value already stored on the shift. Only validate
            # when a time is changing so unrelated edits can still repair or
            # annotate legacy shifts that already have an invalid interval.
            if "start_time" in update_data or "end_time" in update_data:
                effective_start = update_data.get("start_time", shift.start_time)
                effective_end = update_data.get("end_time", shift.end_time)

                # MySQL DATETIME values may be naive while ISO request values
                # carry an offset. Stored naive values use the application's
                # UTC convention; normalize both sides before comparison.
                comparison_start = (
                    effective_start
                    if effective_start.tzinfo is not None
                    else effective_start.replace(tzinfo=timezone.utc)
                )
                comparison_end = (
                    effective_end
                    if effective_end is None or effective_end.tzinfo is not None
                    else effective_end.replace(tzinfo=timezone.utc)
                )
                if comparison_end is not None and comparison_end <= comparison_start:
                    return None, "end_time must be after start_time"

            off_its_event = await self._refuse_moving_a_sheet_off_its_event(
                shift, organization_id, update_data
            )
            if off_its_event:
                return None, off_its_event

            # A client-supplied shift_officer_id must belong to the caller's org
            # before it is persisted (and before _sync_officer_assignment mints
            # an apparatus assignment for it), or a foreign user id could be
            # attached to the shift and given crew authority.
            new_officer = update_data.get("shift_officer_id")
            if new_officer:
                officer_error = await self._shift_officer_error(
                    new_officer,
                    organization_id,
                    unchanged=str(new_officer) == str(shift.shift_officer_id or ""),
                )
                if officer_error:
                    return None, officer_error

            # SCH-6: validate a (re)set apparatus_id is in-org (see create_shift).
            new_apparatus = update_data.get("apparatus_id")
            if new_apparatus:
                apparatus_ref = await resolve_apparatus_ref(
                    self.db, new_apparatus, organization_id
                )
                if not apparatus_ref.exists:
                    return None, "Apparatus not found"
                apparatus = apparatus_ref.full or apparatus_ref.basic
                positions = getattr(apparatus, "crew_positions", None) or getattr(
                    apparatus, "positions", None
                )
                if "positions" not in update_data and positions:
                    update_data["positions"] = self.normalize_positions(positions)
                if "min_staffing" not in update_data:
                    apparatus_min_staffing = getattr(apparatus, "min_staffing", None)
                    if apparatus_min_staffing is not None:
                        update_data["min_staffing"] = apparatus_min_staffing

            old_officer_id = shift.shift_officer_id
            old_when = (shift.shift_date, shift.start_time, shift.end_time)
            training_positions = getattr(shift, "training_positions", None)
            # Locked, so a shift another request has just ended counts as over
            # even when this transaction's snapshot still shows it running.
            was_over = not {"shift_date", "start_time", "end_time"}.isdisjoint(
                update_data
            ) and await self._shift_is_over(shift, organization_id, locked=True)
            crew_aboard = (
                await self._crew_aboard(shift, organization_id)
                if training_positions
                else 0
            )
            old_balance = (
                await self._shift_seat_balance(
                    shift, organization_id, training_positions, crew_aboard
                )
                if training_positions
                else None
            )

            # Moving a shift's apparatus or date changes what its drivers are
            # qualified against. Without this, the block is trivially
            # side-stepped: seat a driver while the shift has no apparatus (or
            # on a date an exception covers), then edit the shift onto a
            # restricted unit or an uncovered date, and the unqualified
            # assignment simply stays. Refuse the edit and name who it would
            # strand, rather than silently leaving them there.
            requalify_error = await self._requalify_drivers_for_shift_change(
                shift, organization_id, update_data
            )
            if requalify_error:
                return None, requalify_error

            if "positions" in update_data:
                update_data["positions"] = normalize_stored_positions(
                    update_data["positions"]
                )

            for key, value in update_data.items():
                if key not in self.PROTECTED_FIELDS:
                    setattr(shift, key, value)

            # A trainee's seat was found on the apparatus and crew list the
            # shift had. An edit that leaves no room for it is refused, rather
            # than putting one more person on the rig than it seats.
            if training_positions:
                balance = await self._shift_seat_balance(
                    shift, organization_id, training_positions, crew_aboard
                )
                if balance is not None and balance < min(old_balance or 0, 0):
                    await self.db.rollback()
                    return None, (
                        "The apparatus has no seat left for this shift's trainee. "
                        "Take a crew seat off the shift, or change its training "
                        "seats first."
                    )

            if was_over:
                reopen_error = await self._refuse_reopening_with_non_riders(
                    shift, organization_id
                )
                if reopen_error:
                    await self.db.rollback()
                    return None, reopen_error

            # Auto-assign new shift officer to apparatus "officer" position
            new_officer_id = shift.shift_officer_id
            if new_officer_id and new_officer_id != old_officer_id:
                await self._sync_officer_assignment(
                    shift, new_officer_id, organization_id, updated_by
                )

            # After the officer sync, so the crew is graded in the seats the
            # edit leaves them in: an outgoing officer moved to an ungated seat
            # is not refused for the officer seat they no longer hold.
            reclear_error = await self._reclear_crew_for_date_change(
                shift, organization_id, old_when[0]
            ) or await self._refuse_moving_uncleared_crew(
                shift, organization_id, old_when[0], old_when[1], was_over=was_over
            )
            if reclear_error:
                await self.db.rollback()
                return None, reclear_error

            await self.db.commit()
            await self.db.refresh(shift)
            if (shift.shift_date, shift.start_time, shift.end_time) != old_when:
                # Moved off a time it overlapped: a member in line elsewhere
                # whom this shift was in the way of can now be seated. So can
                # one in this sheet's own line, if it is a sheet, whose other
                # shift it has moved clear of, but only while the sheet sits
                # on its event's time. A sheet with an event can only be
                # edited onto that time (see the refusal above); one tied to
                # no event has no RSVP to get wrong and no line to seat.
                if await self._sheet_is_on_its_events_time(shift, organization_id):
                    await self._promote_sheet_waitlist(shift_id, organization_id)
                await self._promote_nearby_waitlists(
                    shift_id,
                    organization_id,
                    near_dates=[old_when[0], shift.shift_date],
                )
                await self.db.refresh(shift)
            return shift, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def delete_shift(
        self, shift_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Delete a shift.

        Blocks deletion of finalized shifts and shifts that have
        completion reports, since those are the source of truth for
        training requirement tracking.

        Also blocks a shift that has started. Deleting cascades to its
        attendance, calls and swap requests, so a started shift would take
        check-in hours with it. This is the same instant ShiftDetailPanel's
        ``hasStarted`` uses to stop offering Delete; cancelling is the way to
        withdraw a shift that is under way.
        """
        try:
            shift = await self.get_shift_by_id(shift_id, organization_id)
            if not shift:
                return False, "Shift not found"

            start = _as_utc(shift.start_time)
            if start is not None and start <= datetime.now(timezone.utc):
                return False, (
                    "Cannot delete a shift that has started; its attendance "
                    "and calls would be lost."
                )

            if shift.is_finalized:
                return False, (
                    "Cannot delete a finalized shift. "
                    "Finalized shifts are locked because their "
                    "data feeds into training requirement "
                    "tracking."
                )

            report_count = (
                await self.db.execute(
                    select(func.count(ShiftCompletionReport.id)).where(
                        ShiftCompletionReport.shift_id == str(shift_id)
                    )
                )
            ).scalar() or 0
            if report_count > 0:
                return False, (
                    f"Cannot delete shift with "
                    f"{counted(report_count, 'completion report')}. "
                    f"Remove the reports first."
                )

            # Read before the row goes: the lines nearby are found by date,
            # and the crew's notice names the shift.
            shift_date = shift.shift_date
            crew = {
                str(uid)
                for uid in (
                    await self.db.execute(
                        select(ShiftAssignment.user_id).where(
                            ShiftAssignment.shift_id == str(shift_id),
                            ShiftAssignment.assignment_status.notin_(
                                self.INACTIVE_ASSIGNMENT_STATUSES
                            ),
                        )
                    )
                )
                .scalars()
                .all()
                if uid
            }
            notice = await self._crew_cancelled_notice(shift, organization_id)
            await self.db.delete(shift)
            await self.db.commit()
            # A deleted shift is off as surely as a cancelled one.
            await self._tell_crew_cancelled(shift_id, organization_id, crew, notice)
            # Its seats went with it, without passing through the per-seat
            # sync: a member in line elsewhere whom this shift was in the way
            # of can now be seated.
            await self._promote_nearby_waitlists(
                shift_id, organization_id, near_dates=[shift_date]
            )
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, str(e)

    async def _roster_locked_error(
        self, shift: Shift, organization_id: UUID | str, actor: SignupActor
    ) -> Optional[str]:
        """Why this shift's roster can no longer be changed by `actor`, or None.

        The client withdraws confirm, decline, remove, withdraw and the seat
        dropdown once a shift is this far past, but hiding a control is not
        enforcing a rule: every one of those mutations is reachable by a direct
        request, and withdraw deletes an assignment that hours have already
        been recorded against. Same bound, same exemption, so the two agree.

        Only ``scheduling.manage`` is exempt from the deadline, not from
        finalization. An assigner and a member are
        bounded alike here, unlike the signup window where an officer gets the
        grace period to seat a late arrival: correcting a roster that is
        already a record is the administrator's path.
        """
        if shift.is_finalized:
            return "Shift was finalized"
        if actor == SignupActor.MANAGER:
            return None
        deadline = await self._roster_deadline(shift, organization_id)
        if deadline is None or datetime.now(timezone.utc) <= deadline:
            return None
        return (
            "This shift ended too long ago to change its roster. "
            "A scheduling administrator can still correct it."
        )

    async def _roster_deadline(
        self, shift: Shift, organization_id: UUID | str
    ) -> Optional[datetime]:
        """The last instant this shift's roster may still change, or None.

        Governs two rules, which is why it is a deadline rather than a
        predicate: whether signup may be reopened, and whether the assignments
        themselves may still be confirmed, edited or removed.

        Anchored to the shift's *end* rather than its start: the whole point of
        a reopening is to seat somebody while the crew is still out, and an
        overnight shift's start is twelve hours behind its end. The same grace
        period the officer's own signup deadline uses is added to it, so the
        two rules move together when a department changes the setting.

        ``end_time`` is genuinely optional — nullable on the model, ``None`` by
        default on ``ShiftCreate``, and handled explicitly by the overlap query
        — so a shift without one is open-ended, not malformed. It is *not*
        left unbounded, though: returning None here meant an officer could
        reopen signup on an open-ended shift of any age, and a member could
        then self-signup onto it, because ``_signup_window_error`` takes the
        live override as the member's deadline and ``window_checked=True``
        suppresses the day-granular ``reject_past`` fallback. Reproduced at
        ninety days.

        Substituting the start is right; substituting it at *grace scale* was
        the mistake — a sixty-minute cushion would lock an open-ended shift an
        hour after it began with the crew still working. Hence a twelve-hour
        cushion first, matching what ``_checkin_window_error`` already allows
        a shift with no recorded end, and only then the grace period.

        A shift with no readable start stays unbounded: a row this rule cannot
        judge is not one it should lock.
        """
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        return _roster_deadline_from(shift, (org.settings or {}) if org else {})

    async def open_late_signup(
        self,
        shift_id: UUID,
        organization_id: UUID | str,
        minutes: int,
    ) -> Tuple[Optional[Shift], Optional[str]]:
        """Reopen signup on one shift for `minutes` from now.

        A duration resolved against the server's clock, not an instant sent by
        the browser: the enforcement reads the server's clock, so a device four
        minutes fast would otherwise open a window the officer believes is a
        quarter of an hour and is actually eleven minutes.

        Extends only, under the row lock. Two officers each opening a window
        while the crew is short would otherwise let the second, shorter one cut
        the first short — and a member told they had until 19:45 would find the
        seat gone at 19:30.

        Bounded by the shift's own end plus the department's grace period. The
        window used to have no upper bound on the shift's age, so an officer
        looking at a shift three weeks gone was still shown "Reopen for 15 min"
        — and taking it worked: ``create_assignment`` passes
        ``window_checked=True`` for a non-manager, which suppresses the
        day-granular ``reject_past`` fallback precisely so a reopened overnight
        shift admits people, so the reopened window was the only rule left and
        a member could self-signup onto a shift they had never worked and draw
        hours for it. Correcting a roster that old is records work, which is
        the scheduling administrator's path and is not bounded at all.
        """
        try:
            shift = await self.get_shift_by_id(
                shift_id, organization_id, for_update=True
            )
            if not shift:
                return None, "Shift not found"
            if shift.status == ShiftStatus.CANCELLED:
                return None, "Cannot reopen signup on a cancelled shift"
            if shift.is_finalized:
                return None, "Cannot reopen signup on a finalized shift"

            deadline = await self._roster_deadline(shift, organization_id)
            now = datetime.now(timezone.utc)
            if deadline is not None and now > deadline:
                return None, (
                    "This shift ended too long ago to reopen signup on. "
                    "A scheduling administrator can still record who worked it."
                )

            until = now + timedelta(minutes=minutes)
            # Clamped, not merely gated. `minutes` accepts up to 720, and
            # `_signup_window_error` treats the later of the two as
            # authoritative, so a reopening made a second inside the cutoff
            # would otherwise carry the shift twelve hours past it — turning
            # the bound above into a formality anyone could step around by
            # reopening early.
            if deadline is not None and until > deadline:
                until = deadline
            current = _as_utc(shift.late_signup_until)
            if current is None or until > current:
                shift.late_signup_until = until
            await self.db.commit()
            await self.db.refresh(shift)
            return shift, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def close_late_signup(
        self, shift_id: UUID, organization_id: UUID | str
    ) -> Tuple[Optional[Shift], Optional[str]]:
        """Withdraw a late-signup window, returning the shift to the org rule."""
        try:
            shift = await self.get_shift_by_id(
                shift_id, organization_id, for_update=True
            )
            if not shift:
                return None, "Shift not found"
            shift.late_signup_until = None
            await self.db.commit()
            await self.db.refresh(shift)
            return shift, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def _sheet_event_still_on(
        self, shift: Shift, organization_id: UUID | str
    ) -> bool:
        """Whether an outreach sheet's event exists and is not cancelled.

        False for a duty shift, for a sheet whose request has no event yet,
        and for one whose event was cancelled or deleted before the sheet.
        """
        if shift.is_outreach is not True:
            return False
        from app.services.event_staffing_service import sheet_event

        event = await sheet_event(self.db, str(shift.id), str(organization_id))
        return event is not None and not event.is_cancelled

    async def _crew_cancelled_notice(
        self, shift: Shift, organization_id: UUID | str
    ) -> Tuple[str, str, str]:
        """What a shift's crew is told when it is off: bell subject, email
        subject and message."""
        wording = await shift_wording(self.db, shift)
        shift_date_str = _notice_date(shift.shift_date, "the scheduled date")
        if await self._sheet_event_still_on(shift, organization_id):
            # Only the signup sheet went: Scheduling cancels a sheet without
            # touching its event. Saying the event was cancelled would keep
            # its volunteers, and anyone they tell, away from a tour that is
            # going ahead.
            seat = wording.yours(shift_date_str)
            return (
                "Volunteer Seat Cancelled",
                f"Volunteer seat cancelled — {shift_date_str}",
                f"{seat[:1].upper()}{seat[1:]} has been cancelled. "
                f"The event itself is still on the calendar.",
            )
        return (
            f"{wording.noun_title} Cancelled",
            f"{wording.noun_title} cancelled — {shift_date_str}",
            f"{wording.yours_on(shift_date_str)} has been cancelled.",
        )

    async def _tell_crew_cancelled(
        self,
        shift_id: UUID | str,
        organization_id: UUID | str,
        recipient_ids: set[str],
        notice: Tuple[str, str, str],
        reason: Optional[str] = None,
    ) -> None:
        """Send the crew's cancellation notice, in the app and by email."""
        if not recipient_ids:
            return
        subject, email_subject, message = notice
        if reason:
            message += f" Reason: {reason}"
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        await self._send_notification(
            recipient_ids=recipient_ids,
            subject=subject,
            message=message,
            category="shift_cancelled",
            organization_id=organization_id,
            action_url="/scheduling",
            notification_metadata={"shift_id": str(shift_id)},
            send_email=True,
            email_kind=EmailKind.SHIFT_NOTICES,
            email_subject=email_subject,
            org=org,
        )
        await self.db.commit()

    async def cancel_shift(
        self,
        shift_id: UUID | str,
        organization_id: UUID | str,
        cancelled_by_user_id: Optional[str] = None,
        reason: Optional[str] = None,
        *,
        told_by_event: Collection[str] = (),
        standing_down_for_event: bool = False,
    ) -> Tuple[Optional[Shift], Optional[str]]:
        """Cancel a shift without deleting it.

        Preserves the shift record and its history (unlike ``delete_shift``),
        marks all active assignments cancelled, and notifies the assigned
        crew in the app and by email. A finalized shift cannot be cancelled — its data is locked for
        training-requirement tracking.

        ``told_by_event`` is the members an event's own cancellation notice
        is telling in the same operation; they are not told a second time
        here. Only the event cancellation that sends that notice passes it.

        A shift that has attendance is refused (owner decision 2026-12-16,
        SCH2-90). ``standing_down_for_event`` is the exception, for a signup
        sheet whose event or request was cancelled: the event is already
        gone, so a sheet left open would go on taking signups for it, and an
        outreach volunteer's time is credited through the event, not the
        sheet.
        """
        try:
            # Locked, in the order check-in and close-out take it, so a
            # check-in arriving with the cancellation is either seen by the
            # attendance read below or refused by the cancelled status.
            shift = await self.get_shift_by_id(
                shift_id, organization_id, for_update=True
            )
            if not shift:
                return None, "Shift not found"

            if shift.is_finalized:
                return None, "Cannot cancel a finalized shift."

            if shift.status == ShiftStatus.CANCELLED:
                return None, "Shift is already cancelled."

            # Attendance cannot be recorded on a cancelled shift and a
            # cancelled shift cannot be closed out, so hours already recorded
            # would show as pending for good (owner decision 2026-12-16,
            # SCH2-90).
            # A locking read: the route's authorization read has already
            # fixed this transaction's snapshot, so a plain read here would
            # miss a check-in committed since, even with the shift locked.
            #
            # A row with no times and no minutes is the close-out wizard's
            # placeholder for a member who never checked in. It is not
            # attendance, and a shift nobody turned up for can be cancelled.
            attended_ids = (
                (
                    await self.db.execute(
                        select(ShiftAttendance.user_id)
                        .where(
                            ShiftAttendance.shift_id == str(shift_id),
                            or_(
                                ShiftAttendance.checked_in_at.isnot(None),
                                ShiftAttendance.checked_out_at.isnot(None),
                                func.coalesce(ShiftAttendance.duration_minutes, 0) > 0,
                            ),
                        )
                        .with_for_update()
                    )
                )
                .scalars()
                .all()
            )
            if attended_ids and not standing_down_for_event:
                members = (
                    await self.db.execute(
                        select(User.first_name, User.last_name)
                        .where(User.id.in_([str(uid) for uid in attended_ids]))
                        .order_by(User.last_name, User.first_name)
                    )
                ).all()
                names = [
                    " ".join(part for part in (first, last) if part) or "A member"
                    for first, last in members
                ] or ["a member"]
                # Cut to the length the route's sanitizer passes; past it the
                # whole refusal is replaced with a general error.
                return None, list_within_detail_limit(
                    "This shift has attendance recorded for ",
                    names,
                    ". Remove their attendance to cancel it, or close the "
                    "shift out so their hours count.",
                )

            # Collect currently-active assignees so we can notify them and
            # mark their assignments cancelled.
            assign_result = await self.db.execute(
                select(ShiftAssignment).where(
                    ShiftAssignment.shift_id == str(shift_id),
                    ShiftAssignment.assignment_status.notin_(
                        self.INACTIVE_ASSIGNMENT_STATUSES
                    ),
                )
            )
            assignments = assign_result.scalars().all()
            recipient_ids = {str(a.user_id) for a in assignments if a.user_id}
            for a in assignments:
                a.assignment_status = AssignmentStatus.CANCELLED

            shift.status = ShiftStatus.CANCELLED
            shift.cancelled_at = datetime.now(timezone.utc)
            shift.cancelled_by = (
                str(cancelled_by_user_id) if cancelled_by_user_id else None
            )
            shift.cancellation_reason = reason or None

            await self.db.commit()
            await self.db.refresh(shift)

            # After the commit, so a cancellation that fails to save never
            # emails the crew. The bell entry and the email (Shift notices, on
            # unless the member turned it off) go out together: a member who
            # reads only email would otherwise turn up for a shift that is off.
            # A volunteer the event's cancellation notice is telling is not
            # told again as a shift (owner decision, 2026-12-07). Everyone
            # else on the sheet still is: a sheet cancelled from Scheduling
            # leaves its event standing, and an event cancelled without
            # notices tells nobody, so the event existing is no evidence that
            # anybody was told.
            recipient_ids -= {str(user_id) for user_id in told_by_event}
            if recipient_ids:
                notice = await self._crew_cancelled_notice(shift, organization_id)
                await self._tell_crew_cancelled(
                    shift_id, organization_id, recipient_ids, notice, reason
                )
            await self._cancel_swaps_for_vacated_seats(
                organization_id, shift_ids=[shift_id]
            )
            # Every seat on the shift is gone at once, without passing
            # through the per-seat sync: a member in line elsewhere whom this
            # shift was in the way of can now be seated.
            await self._promote_nearby_waitlists(shift_id, organization_id)
            await self._reload_if_expired(shift)
            return shift, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    # ============================================
    # Attendance Management
    # ============================================

    async def add_attendance(
        self,
        shift_id: UUID,
        organization_id: UUID | str,
        attendance_data: Dict[str, Any],
    ) -> Tuple[Optional[ShiftAttendance], Optional[str]]:
        """Add an attendance record to a shift.

        Locks the shift row and then reads for an existing row with a locking
        read, in that order, for the reasons ``member_check_in`` gives:
        ``ShiftAttendance`` has no unique constraint on ``(shift_id,
        user_id)``, and a second row makes the member's own check-out and
        ``get_my_attendance`` raise ``MultipleResultsFound``. Shift before
        attendance is also the order ``finalize_shift`` takes the two locks in.
        """
        try:
            # Before the shift: settling an imported sign-up takes them this way
            # round, and changing time here weighs those sign-ups again.
            await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
            shift = await self.get_shift_by_id(
                shift_id, organization_id, for_update=True
            )
            if not shift:
                return None, "Shift not found"
            locked = self._attendance_locked_error(shift)
            if locked:
                return None, locked
            if shift.status == ShiftStatus.CANCELLED:
                return None, "Cannot record attendance on a cancelled shift."

            att_user_id = attendance_data.get("user_id")
            if att_user_id and not await self._user_in_org(
                att_user_id, organization_id
            ):
                return None, "User not found"

            order_error = self._attendance_order_error(
                attendance_data.get("checked_in_at"),
                attendance_data.get("checked_out_at"),
            )
            if order_error:
                return None, order_error

            if att_user_id:
                existing = (
                    await self.db.execute(
                        select(ShiftAttendance.id)
                        .where(
                            ShiftAttendance.shift_id == str(shift_id),
                            ShiftAttendance.user_id == str(att_user_id),
                        )
                        .with_for_update()
                    )
                ).first()
                if existing:
                    return None, (
                        "This member already has an attendance record on this "
                        "shift. Edit that record instead."
                    )

            attendance = ShiftAttendance(shift_id=shift_id, **attendance_data)

            if attendance.checked_in_at and attendance.checked_out_at:
                delta = attendance.checked_out_at - attendance.checked_in_at
                attendance.duration_minutes = int(delta.total_seconds() / 60)

            self.db.add(attendance)
            await self.db.flush()
            await self._weigh_signups_again(organization_id, [attendance])
            await self.db.commit()
            await self._sync_outreach_credit(shift_id, organization_id)
            await self.db.refresh(attendance)
            return attendance, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def _weigh_signups_again(
        self, organization_id: UUID | str, rows: Iterable[ShiftAttendance]
    ) -> None:
        """Compare imported sign-ups again with attendance an officer has
        entered or changed. The caller commits."""
        signups = ImportedSignupService(self.db)
        for row in rows:
            await signups.record_changed(
                str(organization_id), str(row.id), str(row.user_id)
            )

    @staticmethod
    def _attendance_locked_error(shift: Optional[Shift]) -> Optional[str]:
        """Why a shift's attendance cannot be changed, or None if it can.

        Finalizing snapshots the shift's hours from its attendance and feeds
        training tracking, so the rows behind that snapshot are locked until
        the shift is reopened — as ``delete_shift_call`` locks its calls.
        """
        if shift is not None and shift.is_finalized:
            return (
                "Cannot change attendance on a finalized shift. "
                "Reopen the shift first."
            )
        return None

    @staticmethod
    def _attendance_order_error(
        checked_in_at: Optional[datetime], checked_out_at: Optional[datetime]
    ) -> Optional[str]:
        """Refuse a check-out before the check-in, which stores a negative
        duration that every hours total then subtracts."""
        check_in = _as_utc(checked_in_at)
        check_out = _as_utc(checked_out_at)
        if check_in and check_out and check_out < check_in:
            return "Check-out time cannot be before check-in time."
        return None

    async def get_shift_attendance(
        self, shift_id: UUID, organization_id: UUID | str
    ) -> List[ShiftAttendance]:
        """Get all attendance records for a shift"""
        # Verify shift belongs to org
        shift = await self.get_shift_by_id(shift_id, organization_id)
        if not shift:
            return []

        result = await self.db.execute(
            select(ShiftAttendance)
            .where(ShiftAttendance.shift_id == str(shift_id))
            .order_by(ShiftAttendance.created_at)
        )
        return list(result.scalars().all())

    async def update_attendance(
        self,
        attendance_id: UUID,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
    ) -> Tuple[Optional[ShiftAttendance], Optional[str]]:
        """Update an attendance record.

        Locks the shift, then the attendance row, the order ``add_attendance``
        and ``finalize_shift`` take them in: an edit read unlocked could pass
        the finalized check while a close-out was snapshotting the hours, and
        write into them afterwards.
        """
        try:
            # Before the shift: settling an imported sign-up takes them this way
            # round, and changing time here weighs those sign-ups again.
            await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
            shift_id = (
                await self.db.execute(
                    select(ShiftAttendance.shift_id)
                    .join(Shift, ShiftAttendance.shift_id == Shift.id)
                    .where(ShiftAttendance.id == str(attendance_id))
                    .where(Shift.organization_id == str(organization_id))
                )
            ).scalar_one_or_none()
            if not shift_id:
                return None, "Attendance record not found"

            shift = await self.get_shift_by_id(
                shift_id, organization_id, for_update=True
            )
            attendance = (
                await self.db.execute(
                    select(ShiftAttendance)
                    .where(ShiftAttendance.id == str(attendance_id))
                    .where(ShiftAttendance.shift_id == str(shift_id))
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            ).scalar_one_or_none()
            if not shift or not attendance:
                return None, "Attendance record not found"
            locked = self._attendance_locked_error(shift)
            if locked:
                return None, locked

            # Judged against the pair as it will be stored: an edit to one
            # end is checked against the other end already on the row.
            order_error = self._attendance_order_error(
                update_data.get("checked_in_at", attendance.checked_in_at),
                update_data.get("checked_out_at", attendance.checked_out_at),
            )
            if order_error:
                return None, order_error

            # Whether the stored duration is the one the stored pair yields.
            # Close-out's manual hours sit beside the shift's scheduled start
            # and end, so a pair alone does not prove the figure came from
            # it; every computing path stores the pair's whole minutes, so a
            # figure that differs was entered, not derived. A credit equal to
            # the full scheduled length is indistinguishable from a derived
            # one with no schema change, and is treated as derived.
            computed_from_pair = bool(
                attendance.checked_in_at
                and attendance.checked_out_at
                and attendance.duration_minutes
                == int(
                    (
                        attendance.checked_out_at - attendance.checked_in_at
                    ).total_seconds()
                    / 60
                )
            )
            for key, value in update_data.items():
                if key not in self.PROTECTED_FIELDS:
                    setattr(attendance, key, value)

            if attendance.checked_in_at and attendance.checked_out_at:
                delta = attendance.checked_out_at - attendance.checked_in_at
                attendance.duration_minutes = int(delta.total_seconds() / 60)
            elif computed_from_pair and "duration_minutes" not in update_data:
                # The stored duration came from the pair just broken; kept,
                # it went on counting hours for a record with no check-out.
                # A duration the pair did not produce (entered by hand, or
                # credited at close-out) is left alone, and one sent with the
                # clear is the officer's figure.
                attendance.duration_minutes = None

            await self._weigh_signups_again(organization_id, [attendance])
            await self.db.commit()
            await self._sync_outreach_credit(attendance.shift_id, organization_id)
            await self.db.refresh(attendance)
            return attendance, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def checkin_closed_reason(
        self, shift: Shift, organization_id: UUID | str
    ) -> Optional[str]:
        """Why check-in is closed for this shift, or None if it is open.

        The public form of _checkin_window_error, for callers that want to show
        the state rather than enforce it — the check-in screen disables its
        button and prints this instead of offering an action the API refuses.
        """
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        return self._checkin_window_error(shift, (org.settings or {}) if org else {})

    @staticmethod
    def _checkin_window_error(shift: Shift, settings: Dict[str, Any]) -> Optional[str]:
        """Why this shift is outside its check-in window, or None if it is inside.

        Attendance used to be refused only once an officer had finalised the
        shift, which meant a link to a shift that ended last week still checked
        somebody in — and stamped the arrival at the moment they tapped it. The
        bounds come from the department's checklist-timing settings so a
        department that runs long call-backs can widen them.

        A shift with no recorded times cannot be bounded, so it is allowed
        through: refusing it would block check-in on data this function cannot
        judge.
        """
        timing = _checklist_timing(settings)
        opens_before = timing.get("checkin_opens_hours_before", 2)
        closes_after = timing.get("checkin_closes_hours_after", 12)

        now = datetime.now(timezone.utc)
        start = _as_utc(shift.start_time)
        end = _as_utc(shift.end_time) or start
        if start is None:
            return None

        noun = shift_noun(shift)
        if now < start - timedelta(hours=opens_before):
            when = f"when the {noun} starts"
            if opens_before:
                when = f"{opens_before} hour{'s' if opens_before != 1 else ''} before the {noun} starts"
            return f"This {noun} has not started yet. Check-in opens {when}."

        if end is not None and now > end + timedelta(hours=closes_after):
            return (
                f"This {noun} ended too long ago to check in to. "
                "Ask an officer to record your attendance."
            )
        return None

    async def signup_closed_reason(
        self,
        shift: Shift,
        organization_id: UUID | str,
        actor: SignupActor,
    ) -> Optional[str]:
        """Why signup is closed for this shift and this caller, or None.

        The public form of _signup_window_error, for callers that want to show
        the state rather than enforce it — the shift panel disables its own
        button and prints this instead of offering an action the API refuses,
        which is the same arrangement check-in already uses.
        """
        if actor == SignupActor.MANAGER:
            return None
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        return self._signup_window_error(
            shift, (org.settings or {}) if org else {}, actor
        )

    @staticmethod
    def _signup_window_error(
        shift: Any,
        settings: Dict[str, Any],
        actor: SignupActor,
        *,
        now: Optional[datetime] = None,
    ) -> Optional[str]:
        """Why this shift is outside its signup window for `actor`, or None.

        Signup used to be refused only once the shift's calendar *day* had
        passed, so a member could still claim a seat on a 06:00 shift at 23:00
        that night — seventeen hours after a crew they were never part of went
        out, and every hours and compliance report built on the assignment
        accepted it. The bound is now the shift's own start.

        Three deadlines, because the three actors are doing different things: a
        member commits ahead of the shift, an officer solves a short crew on the
        night, and a scheduling administrator records what happened, which is
        necessarily afterwards. ``late_signup_until`` is an officer's override
        for one shift and lifts the member's deadline too — "allow last-minute
        additions" means letting people put themselves on, not only letting the
        officer type names in.

        Two deliberate pass-throughs:

        * A shift with no recorded start cannot be bounded, so it is allowed
          through rather than refused on data this rule cannot judge — the same
          stance as ``_checkin_window_error``. The day-granular ``reject_past``
          check in ``_validate_assignment_candidate`` still covers it.
        * A cancelled or finalized shift is allowed through so the caller's
          mutability check, which has a better answer than "already started",
          is the one the member reads.
        """
        if actor == SignupActor.MANAGER:
            return None

        start = _as_utc(getattr(shift, "start_time", None))
        if start is None:
            return None
        if getattr(shift, "status", None) == ShiftStatus.CANCELLED or getattr(
            shift, "is_finalized", False
        ):
            return None

        def minutes(key: str, default: int, ceiling: int) -> int:
            return _scheduling_minutes(settings, key, default, ceiling)

        now = now or datetime.now(timezone.utc)
        override = _as_utc(getattr(shift, "late_signup_until", None))
        # Capped here, not only where it is written. `open_late_signup` clamps
        # on the way in, but a clamp is only as good as the rows written after
        # it shipped: an override stored while reopening was still unbounded
        # stays live for up to twelve hours, and this rule takes the later of
        # the two as authoritative — so a member could keep joining a shift
        # months past. Capping at evaluation covers those rows, and any future
        # writer that forgets. Verified against both shapes, with and without
        # an `end_time`.
        roster_deadline = _roster_deadline_from(shift, settings)
        if (
            override is not None
            and roster_deadline is not None
            and override > roster_deadline
        ):
            override = roster_deadline

        if actor == SignupActor.MEMBER:
            lead = minutes(
                "signup_closes_minutes_before",
                DEFAULT_SIGNUP_CLOSES_MINUTES_BEFORE,
                10080,
            )
            deadline = start - timedelta(minutes=lead)
            if override is not None and override > deadline:
                deadline = override
            if now <= deadline:
                return None
            noun = shift_noun(shift)
            if override is not None:
                return (
                    f"Late signup for this {noun} has closed. "
                    "Ask a duty officer to add you."
                )
            if lead and now < start:
                return (
                    f"Signup closed {_minutes_phrase(lead)} before this {noun} "
                    "starts. Ask a duty officer to add you."
                )
            return f"This {noun} has already started. Ask a duty officer to add you."

        grace = minutes(
            "late_signup_grace_minutes", DEFAULT_LATE_SIGNUP_GRACE_MINUTES, 1440
        )
        deadline = start + timedelta(minutes=grace)
        if override is not None and override > deadline:
            deadline = override
        if now <= deadline:
            return None
        return (
            f"This {shift_noun(shift)} started too long ago to add anyone to. "
            "A scheduling admin can still record it."
        )

    async def member_check_in(
        self,
        shift_id: str,
        user_id: str,
        organization_id: UUID | str,
    ) -> Tuple[Optional[ShiftAttendance], Optional[str]]:
        """Member self-service check-in for a shift.

        Locks the shift row (``for_update=True``) for the same reason a seat
        claim does (see ``get_shift_by_id``'s docstring): this method is a
        read-then-write — look for an existing attendance row, then insert
        one if there isn't — and ``ShiftAttendance`` carries no unique
        constraint on ``(shift_id, user_id)``. Two check-ins landing at once
        (a bounced NFC tap, or a station tap racing the member's own phone)
        would otherwise both read "no attendance yet" and both insert a row,
        leaving a duplicate ``member_check_out``/``get_my_attendance`` cannot
        resolve — ``scalar_one_or_none()`` raises ``MultipleResultsFound``
        the moment a second row exists, taking the check-out request down
        with it rather than reporting a domain error.
        """
        shift = await self.get_shift_by_id(shift_id, organization_id, for_update=True)
        if not shift:
            return None, "Shift not found"
        if shift.is_finalized:
            return None, "Shift is already finalized"
        if shift.status == ShiftStatus.CANCELLED:
            return None, "This shift has been cancelled."

        # Optionally restrict check-in to members actually rostered on the
        # shift, so attendance reflects the real crew. Open shifts (self-signup
        # to all members) are exempt.
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        settings = (org.settings or {}) if org else {}

        # Checking in is working the shift, so a suspended member needs the
        # department's shifts switch -- and on an outreach sheet, which is an
        # event as well, the events switch too (as for a seat on one).
        # Check-out stays open: leaving is recorded whatever the switches say.
        member = await self.db.get(User, str(user_id))
        if is_suspended(member):
            policy = SuspensionPolicy.for_org(org)
            allowed = policy.may_work_shifts and (
                policy.may_attend_events
                or getattr(shift, "is_outreach", False) is not True
            )
            if not allowed:
                return None, SUSPENDED_FROM_SHIFTS

        window_error = self._checkin_window_error(shift, settings)
        if window_error:
            return None, window_error

        restrict = bool(
            settings.get("scheduling", {}).get("restrict_checkin_to_assigned", False)
        )
        if restrict and not shift.open_to_all_members:
            assigned = (
                await self.db.execute(
                    select(ShiftAssignment.id)
                    .where(ShiftAssignment.shift_id == str(shift_id))
                    .where(ShiftAssignment.user_id == user_id)
                    .where(
                        ShiftAssignment.assignment_status.notin_(
                            self.INACTIVE_ASSIGNMENT_STATUSES
                        )
                    )
                )
            ).scalar_one_or_none()
            if not assigned:
                return None, "You are not assigned to this shift."

        # A locking read, not a plain SELECT: the shift lock above doesn't by
        # itself refresh this transaction's snapshot for a different table
        # (the exact mechanism `request_to_join_shift`'s seat count comments
        # document) — without `with_for_update()` here, a check-in that
        # queued behind the shift lock would still count the pre-commit
        # snapshot and conclude there is no existing row.
        #
        # populate_existing=True too: NfcTagService._check_in_shift already
        # preloaded this same row (plainly) via get_my_attendance before
        # calling here, on this same session — so it's already in the
        # identity map. Without populate_existing, a concurrent tap that
        # queued behind the shift lock and then committed its own check-in
        # would have this locking read genuinely block, unblock, and read
        # the latest row from the database, but SQLAlchemy would still hand
        # back the earlier cached object with its stale checked_in_at=None,
        # letting `existing.checked_in_at` below pass the "Already checked
        # in" guard and silently overwrite the first tap's timestamp instead
        # of rejecting the second one.
        existing = (
            await self.db.execute(
                select(ShiftAttendance)
                .where(
                    ShiftAttendance.shift_id == str(shift_id),
                    ShiftAttendance.user_id == user_id,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()

        # Imported here: pre_shift_work_service imports this module.
        from app.services.pre_shift_work_service import (
            end_active_session_at_check_in,
        )

        now = datetime.now(timezone.utc)
        if existing:
            if existing.checked_in_at:
                return None, "Already checked in"
            existing.checked_in_at = now
            await end_active_session_at_check_in(self.db, user_id, str(shift_id), now)
            await self.db.commit()
            await self._sync_outreach_credit(shift_id, organization_id)
            await self.db.refresh(existing)
            return existing, None

        attendance = ShiftAttendance(
            shift_id=str(shift_id),
            user_id=user_id,
            checked_in_at=now,
        )
        self.db.add(attendance)
        await end_active_session_at_check_in(self.db, user_id, str(shift_id), now)
        await self.db.commit()
        await self._sync_outreach_credit(shift_id, organization_id)
        await self.db.refresh(attendance)
        return attendance, None

    async def member_check_out(
        self,
        shift_id: str,
        user_id: str,
        organization_id: UUID | str,
    ) -> Tuple[Optional[ShiftAttendance], Optional[str]]:
        """Member self-service check-out for a shift."""
        # Locked, as check-in is: a check-out racing finalize_shift read the
        # shift as open, waited on finalize's lock, then wrote over the
        # check-out time finalize had just closed the row with (pitfall #27).
        shift = await self.get_shift_by_id(shift_id, organization_id, for_update=True)
        if not shift:
            return None, "Shift not found"
        if shift.is_finalized:
            return None, "Shift is already finalized"

        existing = (
            await self.db.execute(
                select(ShiftAttendance)
                .where(
                    ShiftAttendance.shift_id == str(shift_id),
                    ShiftAttendance.user_id == user_id,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()

        if not existing:
            return None, "No check-in found for this shift"
        if not existing.checked_in_at:
            return None, "Must check in before checking out"
        if existing.checked_out_at:
            return None, "Already checked out"

        checked_in_at = _as_utc(existing.checked_in_at) or existing.checked_in_at
        checked_out_at, capped = self_check_out_time(
            checked_in_at, shift.end_time, datetime.now(timezone.utc)
        )
        existing.checked_out_at = checked_out_at
        delta = checked_out_at - checked_in_at
        existing.duration_minutes = max(int(delta.total_seconds() / 60), 0)
        await self.db.commit()
        await self._sync_outreach_credit(shift_id, organization_id)
        await self.db.refresh(existing)
        # Not a column: the endpoint reads it to tell the member their time
        # was counted to an hour past the shift's end.
        existing.check_out_capped = capped
        return existing, None

    async def get_my_attendance(
        self,
        shift_id: str,
        user_id: str,
        organization_id: UUID | str,
    ) -> Optional[ShiftAttendance]:
        """Get a member's attendance record for a shift."""
        shift = await self.get_shift_by_id(shift_id, organization_id)
        if not shift:
            return None
        result = await self.db.execute(
            select(ShiftAttendance).where(
                ShiftAttendance.shift_id == str(shift_id),
                ShiftAttendance.user_id == user_id,
            )
        )
        shift_attendance: Optional[ShiftAttendance] = result.scalar_one_or_none()
        return shift_attendance

    async def remove_attendance(
        self, attendance_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Remove an attendance record"""
        try:
            # Before the shift: settling an imported sign-up takes them this way
            # round, and changing time here weighs those sign-ups again.
            await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
            result = await self.db.execute(
                select(ShiftAttendance)
                .join(Shift, ShiftAttendance.shift_id == Shift.id)
                .where(ShiftAttendance.id == str(attendance_id))
                .where(Shift.organization_id == str(organization_id))
            )
            attendance = result.scalar_one_or_none()
            if not attendance:
                return False, "Attendance record not found"

            # Locked, so a close-out running alongside is either seen here as
            # finalized or waits for this row to go before it totals the hours.
            shift = await self.get_shift_by_id(
                attendance.shift_id, organization_id, for_update=True
            )
            locked = self._attendance_locked_error(shift)
            if locked:
                return False, locked

            shift_id = attendance.shift_id
            await self.db.delete(attendance)
            await ImportedSignupService(self.db).reopen_unbacked(
                str(organization_id), str(attendance_id)
            )
            await self.db.commit()
            await self._sync_outreach_credit(shift_id, organization_id)
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, str(e)

    # ============================================
    # Calendar View Helpers
    # ============================================

    async def get_week_shifts(
        self, organization_id: UUID | str, week_start: date
    ) -> List[Shift]:
        """Get all shifts for a specific week.

        Uncapped: a fixed cap of 500 silently dropped the end of the range
        for a department running enough units, with nothing on screen to say
        so. Seven days of one department's shifts is the bound.
        """
        week_end = week_start + timedelta(days=6)
        shifts, _ = await self.get_shifts(
            organization_id, start_date=week_start, end_date=week_end, limit=None
        )
        return shifts

    async def get_month_shifts(
        self, organization_id: UUID | str, year: int, month: int
    ) -> List[Shift]:
        """Get all shifts for a specific month, uncapped (see get_week_shifts)."""
        start = date(year, month, 1)
        if month == 12:
            end = date(year + 1, 1, 1) - timedelta(days=1)
        else:
            end = date(year, month + 1, 1) - timedelta(days=1)

        shifts, _ = await self.get_shifts(
            organization_id, start_date=start, end_date=end, limit=None
        )
        return shifts

    # ============================================
    # Summary & Reporting
    # ============================================

    async def get_summary(
        self, organization_id: UUID | str, open_to_all_only: bool = False
    ) -> Dict[str, Any]:
        """Get scheduling summary statistics.

        ``open_to_all_only`` counts only shifts flagged ``open_to_all_members``
        — the set every eligible member can see — so a caller confined to
        that view gets figures for it rather than for the whole roster.

        "This week" and "this month" are the department's local periods:
        near a boundary the server's UTC date is the wrong day for a
        department in another timezone.
        """
        from app.utils.org_timezone import resolve_scheduling_timezone

        tz = await resolve_scheduling_timezone(self.db, organization_id)
        today = datetime.now(tz).date()
        # Duty shifts only, in the three counts as in the hours figure beside
        # them: a community outreach signup sheet is staffed from the schedule
        # but is not a shift (owner decision 2026-12-15, SCH2-83).
        scope = [Shift.organization_id == str(organization_id), duty_shifts_only()]
        if open_to_all_only:
            scope.append(Shift.open_to_all_members.is_(True))

        # Total shifts
        total_result = await self.db.execute(select(func.count(Shift.id)).where(*scope))
        total_shifts = total_result.scalar() or 0

        # A cancelled shift did not run, so it is not one of a period's
        # shifts. The all-dates figure above counts what is on record and
        # keeps it.
        ran = Shift.status != ShiftStatus.CANCELLED

        # Shifts this week
        this_week_start = sunday_week_start(today)
        week_end = this_week_start + timedelta(days=6)
        week_result = await self.db.execute(
            select(func.count(Shift.id))
            .where(*scope, ran)
            .where(Shift.shift_date >= this_week_start)
            .where(Shift.shift_date <= week_end)
        )
        shifts_this_week = week_result.scalar() or 0

        # Shifts this month
        first_of_month = today.replace(day=1)
        if first_of_month.month == 12:
            next_month_first = first_of_month.replace(
                year=first_of_month.year + 1, month=1
            )
        else:
            next_month_first = first_of_month.replace(month=first_of_month.month + 1)
        month_result = await self.db.execute(
            select(func.count(Shift.id))
            .where(*scope, ran)
            .where(Shift.shift_date >= first_of_month)
            .where(Shift.shift_date < next_month_first)
        )
        shifts_this_month = month_result.scalar() or 0

        # Total hours this month (from attendance)
        hours_result = await self.db.execute(
            select(func.coalesce(func.sum(ShiftAttendance.duration_minutes), 0))
            .join(Shift, ShiftAttendance.shift_id == Shift.id)
            .where(*scope)
            .where(Shift.shift_date >= first_of_month)
            .where(Shift.shift_date < next_month_first)
        )
        total_minutes = hours_result.scalar() or 0
        from app.services.pre_shift_work_service import approved_pre_work_minutes

        prep_rows = await approved_pre_work_minutes(
            self.db,
            *scope,
            Shift.shift_date >= first_of_month,
            Shift.shift_date < next_month_first,
        )
        total_minutes = int(total_minutes) + int(
            prep_rows[0].minutes if prep_rows else 0
        )
        total_hours = hours_from_minutes(total_minutes)

        # Field names say which of the two measures each figure is. This one
        # object previously mixed them: three counts of *scheduled* Shift rows
        # sat beside a sum of *worked* ShiftAttendance minutes, all under names
        # ("total_shifts", "total_hours_this_month") that gave no hint, so a
        # member comparing this screen to a completion report saw a
        # discrepancy that looked like a bug.
        # What the department has built to schedule from. The administration
        # hub's setup guide ticks its steps off these; they are department-wide
        # regardless of ``open_to_all_only``, which scopes shifts, not setup.
        active_templates = await self.db.scalar(
            select(func.count(ShiftTemplate.id)).where(
                ShiftTemplate.organization_id == str(organization_id),
                ShiftTemplate.is_active.is_(True),
            )
        )
        active_patterns = await self.db.scalar(
            select(func.count(ShiftPattern.id)).where(
                ShiftPattern.organization_id == str(organization_id),
                ShiftPattern.is_active.is_(True),
            )
        )

        return {
            "shifts_scheduled": total_shifts,
            "shifts_scheduled_this_week": shifts_this_week,
            "shifts_scheduled_this_month": shifts_this_month,
            "hours_worked_this_month": total_hours,
            "active_templates": active_templates or 0,
            "active_patterns": active_patterns or 0,
        }

    # ============================================
    # Shift Call Management
    # ============================================

    async def create_shift_call(
        self, organization_id: UUID | str, shift_id: UUID, call_data: Dict[str, Any]
    ) -> Tuple[Optional[ShiftCall], Optional[str]]:
        """Create a new call record for a shift"""
        try:
            # Verify shift belongs to org
            # Locked: close-out counts the calls under this lock, so a call
            # logged alongside it is either counted or refused.
            shift = await self.get_shift_by_id(
                shift_id, organization_id, for_update=True
            )
            if not shift:
                return None, "Shift not found"
            locked = self._call_locked_error(shift)
            if locked:
                return None, locked

            tracking = await CallTrackingService(self.db).get_settings(
                str(organization_id)
            )
            if tracking.get("mode") != CallTrackingMode.DETAILED:
                return None, "Detailed call records are disabled for this organization"

            # responding_members is a client-supplied list of user ids stored
            # straight into JSON — validate in-org before persisting, same
            # discipline as manual_hours/attendance user ids elsewhere in this
            # file. This is a within-org referential-integrity check, not a
            # cross-tenant one: every reader of this column (compute_member_
            # call_counts, ShiftCompletionService's trainee lookup) is scoped
            # to one already-org-validated shift/trainee first, so a foreign
            # id here can never attribute a count to another org's member. It
            # would otherwise let this org's own data reference a nonexistent
            # or foreign id for no reason. One batched query rather than one
            # per id — up to 100 entries per payload.
            if not await self._all_users_in_org(
                call_data.get("responding_members") or [], organization_id
            ):
                return None, "One or more members are not in your organization"

            call = ShiftCall(
                shift_id=shift_id, organization_id=organization_id, **call_data
            )
            self.db.add(call)
            await self.db.commit()
            await self.db.refresh(call)
            return call, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    @staticmethod
    def _call_locked_error(shift: Optional[Shift]) -> Optional[str]:
        """Why a shift's call records cannot be changed, or None if they can.

        Finalizing snapshots the shift's call count onto the shift and each
        attendee, so a call added, edited or removed afterwards would leave
        the snapshot describing calls the record no longer holds.
        """
        if shift is not None and shift.is_finalized:
            return (
                "Cannot change the calls on a finalized shift. "
                "Reopen the shift first."
            )
        return None

    async def get_shift_calls(
        self, shift_id: UUID, organization_id: UUID | str
    ) -> List[ShiftCall]:
        """Get all calls for a shift"""
        # Verify shift belongs to org
        shift = await self.get_shift_by_id(shift_id, organization_id)
        if not shift:
            return []

        result = await self.db.execute(
            select(ShiftCall)
            .where(ShiftCall.shift_id == str(shift_id))
            .where(ShiftCall.organization_id == str(organization_id))
            .order_by(ShiftCall.dispatched_at.asc())
        )
        return list(result.scalars().all())

    async def get_shift_call_by_id(
        self, call_id: UUID, organization_id: UUID | str
    ) -> Optional[ShiftCall]:
        """Get a shift call by ID"""
        result = await self.db.execute(
            select(ShiftCall)
            .where(ShiftCall.id == str(call_id))
            .where(ShiftCall.organization_id == str(organization_id))
        )
        shift_call: Optional[ShiftCall] = result.scalar_one_or_none()
        return shift_call

    async def update_shift_call(
        self, call_id: UUID, organization_id: UUID | str, update_data: Dict[str, Any]
    ) -> Tuple[Optional[ShiftCall], Optional[str]]:
        """Update a shift call record.

        Gated on the same tracking mode as :meth:`create_shift_call`. Without
        it a department that has turned per-incident logging off cannot create
        a row but can still rewrite every row it already holds — the same
        write reached by a different verb.

        Deletion (:meth:`delete_shift_call`) deliberately stays open: rows
        stranded by a mode switch have to remain clearable, and clearing one
        cannot manufacture incident detail the department has opted out of.
        """
        try:
            call = await self.get_shift_call_by_id(call_id, organization_id)
            if not call:
                return None, "Shift call not found"

            shift = await self.get_shift_by_id(
                call.shift_id, organization_id, for_update=True
            )
            locked = self._call_locked_error(shift)
            if locked:
                return None, locked

            tracking = await CallTrackingService(self.db).get_settings(
                str(organization_id)
            )
            if tracking.get("mode") != CallTrackingMode.DETAILED:
                return None, "Detailed call records are disabled for this organization"

            if "responding_members" in update_data:
                if not await self._all_users_in_org(
                    update_data["responding_members"] or [], organization_id
                ):
                    return None, "One or more members are not in your organization"

            apply_updates(call, update_data, skip=self.PROTECTED_FIELDS)

            await self.db.commit()
            await self.db.refresh(call)
            return call, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def delete_shift_call(
        self, call_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Delete a shift call record.

        Refused once the call's shift is finalized: finalizing snapshots the
        shift's call count and feeds training tracking, so the record is
        locked until the shift is reopened, as the update paths are.
        """
        try:
            call = await self.get_shift_call_by_id(call_id, organization_id)
            if not call:
                return False, "Shift call not found"

            shift = await self.get_shift_by_id(
                call.shift_id, organization_id, for_update=True
            )
            locked = self._call_locked_error(shift)
            if locked:
                return False, locked

            await self.db.delete(call)
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, str(e)

    # ============================================
    # Shift Template Management
    # ============================================

    async def create_template(
        self,
        organization_id: UUID | str,
        template_data: Dict[str, Any],
        created_by: UUID | str,
    ) -> Tuple[Optional[ShiftTemplate], Optional[str]]:
        """Create a new shift template"""
        # Validate the client-supplied apparatus in-org, mirroring create_shift:
        # a template's apparatus_id is stamped onto every generated shift, so an
        # unvalidated foreign id would persist a dangling FK and silently drop
        # the min-staffing/checklist wiring on the generated shifts.
        apparatus_id = template_data.get("apparatus_id")
        if apparatus_id and not await apparatus_ref_exists(
            self.db, apparatus_id, organization_id
        ):
            return None, "Apparatus not found"
        if "positions" in template_data:
            template_data["positions"] = normalize_stored_positions(
                template_data["positions"]
            )
        # Not a column — popped before the model is constructed, then written
        # as link rows once the template has an id.
        check_ids = template_data.pop("equipment_check_template_ids", None)

        # Validated BEFORE the template is created, because _crud_create
        # commits. Validating after it meant a bad checklist id returned
        # "Equipment checklist not found" with the template already committed:
        # the officer saw a failure, retried, and left a duplicate row behind
        # on every attempt.
        validated_ids: Optional[List[str]] = None
        if check_ids is not None:
            validated_ids, id_error = await self._validated_check_ids(
                check_ids, organization_id
            )
            if id_error:
                return None, id_error

        # Not routed through _crud_create: that commits the template on its
        # own, and a template referencing checklists is only a valid row once
        # its links exist too. Committing it alone — even briefly — makes it
        # visible to every other request in the org: one could list it, or
        # create a shift against it (stamping the shift's own template_id),
        # before a failed link write is cleaned up. A compensating delete at
        # that point doesn't undo what the other request already did with the
        # row in between — an ON DELETE SET NULL shift.template_id, for one.
        # Flushing instead of committing keeps the template unobservable
        # outside this transaction until both writes are ready to land
        # together, so there is nothing for a concurrent request to see.
        try:
            kwargs: Dict[str, Any] = {
                "organization_id": organization_id,
                **template_data,
            }
            if created_by is not None:
                kwargs["created_by"] = created_by
            template = ShiftTemplate(**kwargs)
            self.db.add(template)
            await self.db.flush()
            if validated_ids is not None:
                await self._replace_equipment_check_links(
                    template, organization_id, validated_ids
                )
            await self.db.commit()
            await self.db.refresh(template)
            return template, None
        except IntegrityError as e:
            await self.db.rollback()
            if validated_ids is not None:
                # Confirm the cause rather than assume it from the exception
                # type alone: a checklist named here is only actually the
                # reason if it no longer validates. Any other integrity
                # failure (e.g., a duplicate-link race, vanishingly unlikely
                # against a template id that didn't exist a moment ago, but
                # not to be misreported if it somehow happens) falls through
                # to the same str(e) handling every other failure here gets.
                still_valid, _ = await self._validated_check_ids(
                    validated_ids, organization_id
                )
                if len(still_valid) != len(validated_ids):
                    return None, "Equipment checklist not found"
            return None, str(e)
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def _validated_check_ids(
        self,
        check_template_ids: List[str],
        organization_id: UUID | str,
    ) -> Tuple[List[str], Optional[str]]:
        """Dedupe *check_template_ids* and verify every one is in the org.

        Returns ``(ids, None)`` in the officer's order, or ``([], message)``.

        Separate from the write below so a caller can check the ids *before*
        it creates anything — the create path commits the template first, so
        validating inside the writer left an orphan row behind whenever an id
        turned out to be bad.

        Every id is a client-supplied foreign key (pitfall #14c). This one is
        not merely a dangling-reference risk: the link decides which checklists
        a crew is shown, so a foreign id would point them at another
        department's.
        """
        wanted: List[str] = []
        for raw in check_template_ids:
            value = str(raw)
            if value not in wanted:
                wanted.append(value)

        if wanted:
            owned = await self.db.execute(
                select(EquipmentCheckTemplate.id).where(
                    EquipmentCheckTemplate.id.in_(wanted),
                    EquipmentCheckTemplate.organization_id == str(organization_id),
                )
            )
            found = {str(row) for row in owned.scalars().all()}
            if any(value not in found for value in wanted):
                return [], "Equipment checklist not found"

        return wanted, None

    async def _replace_equipment_check_links(
        self,
        template: ShiftTemplate,
        organization_id: UUID | str,
        wanted: List[str],
    ) -> None:
        """Make the template's checklist links exactly *wanted*.

        *wanted* must already have been through ``_validated_check_ids`` — this
        writes the rows and does not re-check them.

        The set is replaced rather than merged. An empty list means the officer
        cleared them, which restores apparatus-based resolution — that is a
        real choice, not a no-op.
        """
        # A shift already run keeps the checklists its template named then.
        await EquipmentOccasionService(self.db).record(
            str(organization_id), lookback_days=EDIT_LOOKBACK_DAYS
        )
        existing = await self.db.execute(
            select(ShiftTemplateEquipmentCheck).where(
                ShiftTemplateEquipmentCheck.shift_template_id == str(template.id),
                ShiftTemplateEquipmentCheck.organization_id == str(organization_id),
            )
        )
        by_check_id = {
            str(row.equipment_check_template_id): row
            for row in existing.scalars().all()
        }

        for order, check_id in enumerate(wanted):
            row = by_check_id.pop(check_id, None)
            if row is None:
                self.db.add(
                    ShiftTemplateEquipmentCheck(
                        organization_id=str(organization_id),
                        shift_template_id=str(template.id),
                        equipment_check_template_id=check_id,
                        sort_order=order,
                    )
                )
            elif row.sort_order != order:
                row.sort_order = order

        # Whatever is left was unticked.
        for row in by_check_id.values():
            await self.db.delete(row)
        await self.db.flush()
        # A shift under way can end before the next scheduled recording, which
        # leaves a finished shift alone, so a checklist linked now goes on it.
        await EquipmentOccasionService(self.db).record(
            str(organization_id), lookback_days=EDIT_LOOKBACK_DAYS
        )

    async def get_templates(
        self, organization_id: UUID | str, active_only: bool = True
    ) -> List[ShiftTemplate]:
        """Get all shift templates for an organization"""
        query = select(ShiftTemplate).where(
            ShiftTemplate.organization_id == str(organization_id)
        )
        if active_only:
            query = query.where(ShiftTemplate.is_active.is_(True))

        query = query.order_by(ShiftTemplate.name.asc())
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_template_by_id(
        self, template_id: UUID | str, organization_id: UUID | str
    ) -> Optional[ShiftTemplate]:
        """Get a shift template by ID"""
        result = await self.db.execute(
            select(ShiftTemplate)
            .where(ShiftTemplate.id == str(template_id))
            .where(ShiftTemplate.organization_id == str(organization_id))
        )
        shift_template: Optional[ShiftTemplate] = result.scalar_one_or_none()
        return shift_template

    async def update_template(
        self,
        template_id: UUID,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
    ) -> Tuple[Optional[ShiftTemplate], Optional[str]]:
        """Update a shift template"""
        template = await self.get_template_by_id(template_id, organization_id)
        if not template:
            return None, "Shift template not found"
        apparatus_id = update_data.get("apparatus_id")
        if apparatus_id and not await apparatus_ref_exists(
            self.db, apparatus_id, organization_id
        ):
            return None, "Apparatus not found"
        if "positions" in update_data:
            update_data["positions"] = normalize_stored_positions(
                update_data["positions"]
            )
        # An omitted key means "leave the links alone"; [] means the officer
        # cleared them (CLAUDE.md pitfall #1). Popped either way, because it is
        # not a column and _crud_update is a bare setattr loop.
        check_ids = update_data.pop("equipment_check_template_ids", None)
        if check_ids is not None:
            validated_ids, id_error = await self._validated_check_ids(
                check_ids, organization_id
            )
            if id_error:
                return None, id_error
            await self._replace_equipment_check_links(
                template, organization_id, validated_ids
            )
        return await self._crud_update(template, update_data)

    async def delete_template(
        self, template_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Delete a shift template, or deactivate it while it is in use.

        ``(True, None)`` either way; ``remove_template`` says which happened.
        """
        deleted, error = await self.remove_template(template_id, organization_id)
        return deleted is not None, error

    async def template_in_use(self, template_id: str, organization_id: str) -> bool:
        """True when a shift (any date) or a pattern names this template.

        Deleting it would null ``shifts.template_id`` — the shift's equipment
        checklists come from the template's links, which cascade away, so the
        crew would silently fall back to the apparatus defaults — and would
        null a pattern's ``template_id`` (or leave a dangling id in its
        ``schedule_config``), after which the pattern refuses to generate.
        """
        shift_ref = await self.db.scalar(
            select(Shift.id)
            .where(
                Shift.template_id == template_id,
                Shift.organization_id == organization_id,
            )
            .limit(1)
        )
        if shift_ref is not None:
            return True
        patterns = await self.db.execute(
            select(ShiftPattern.template_id, ShiftPattern.schedule_config).where(
                ShiftPattern.organization_id == organization_id
            )
        )
        for pattern_template_id, config in patterns.all():
            if pattern_template_id == template_id:
                return True
            # schedule_config is free-form JSON (pitfall #19): read defensively.
            if isinstance(config, dict) and template_id in (
                config.get("day_template_id"),
                config.get("night_template_id"),
            ):
                return True
        return False

    async def remove_template(
        self, template_id: UUID | str, organization_id: UUID | str
    ) -> Tuple[Optional[bool], Optional[str]]:
        """Deactivate a template in use (``template_in_use``), else delete it.

        Returns ``(True, None)`` when deleted, ``(False, None)`` when
        deactivated, and ``(None, error)`` on failure. A deactivated template
        leaves the new-shift and pattern pickers but still resolves for the
        shifts and patterns that already name it, checklists included.
        """
        template = await self.get_template_by_id(template_id, organization_id)
        if not template:
            return None, "Shift template not found"
        if await self.template_in_use(str(template.id), str(organization_id)):
            template.is_active = False
            try:
                await self.db.commit()
            except Exception as e:
                await self.db.rollback()
                return None, str(e)
            return False, None
        success, error = await self._crud_delete(template)
        return (True, None) if success else (None, error)

    async def basic_apparatus_in_use(
        self, apparatus_id: str, organization_id: str
    ) -> bool:
        """See :func:`app.utils.apparatus_ref.apparatus_in_use`, which the full
        Apparatus delete asks as well."""
        return await apparatus_in_use(self.db, apparatus_id, organization_id)

    async def remove_basic_apparatus(
        self, apparatus: BasicApparatus, organization_id: str
    ) -> bool:
        """Deactivate a vehicle in use (``basic_apparatus_in_use``), else
        delete it. Commits. Returns True when deleted, False when deactivated.

        A deactivated vehicle leaves the vehicle pickers (they list active
        rows only) but still resolves for the records that name it.
        """
        if await self.basic_apparatus_in_use(str(apparatus.id), organization_id):
            apparatus.is_active = False
            await self.db.commit()
            return False
        await self.db.delete(apparatus)
        await self.db.commit()
        return True

    # ============================================
    # Shift Pattern Management
    # ============================================

    async def _pattern_refs_error(
        self, data: Dict[str, Any], organization_id: UUID | str
    ) -> Optional[str]:
        """Check the client-supplied references a pattern stores (XC-1).

        Validates only the keys present in *data*, so a partial update that
        leaves a reference alone does not re-check it, and a null clears it.
        Generation re-resolves every one of these in-org and drops what it
        cannot find, so a foreign id never reaches a shift — but it was stored
        anyway, and a pattern silently generating without its template or a
        member is the result.
        """
        try:
            if "template_id" in data:
                await assert_in_org(
                    self.db,
                    ShiftTemplate,
                    data["template_id"],
                    organization_id,
                    allow_none=True,
                    label="shift template",
                )
            members = data.get("assigned_members")
            if isinstance(members, list):
                await assert_all_in_org(
                    self.db,
                    User,
                    [m.get("user_id") for m in members if isinstance(m, dict)],
                    organization_id,
                    label="member",
                )
            config = data.get("schedule_config")
            if isinstance(config, dict):
                await assert_all_in_org(
                    self.db,
                    ShiftTemplate,
                    [
                        config.get("day_template_id"),
                        config.get("night_template_id"),
                    ],
                    organization_id,
                    label="shift template",
                )
        except ValueError as exc:
            return str(exc)
        return None

    async def create_pattern(
        self,
        organization_id: UUID | str,
        pattern_data: Dict[str, Any],
        created_by: UUID | str,
    ) -> Tuple[Optional[ShiftPattern], Optional[str]]:
        """Create a new shift pattern"""
        refs_error = await self._pattern_refs_error(pattern_data, organization_id)
        if refs_error:
            return None, refs_error
        return await self._crud_create(
            ShiftPattern, pattern_data, organization_id, created_by
        )

    async def get_patterns(
        self, organization_id: UUID | str, active_only: bool = True
    ) -> List[ShiftPattern]:
        """Get all shift patterns for an organization"""
        query = select(ShiftPattern).where(
            ShiftPattern.organization_id == str(organization_id)
        )
        if active_only:
            query = query.where(ShiftPattern.is_active.is_(True))

        query = query.order_by(ShiftPattern.name.asc())
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_pattern_by_id(
        self, pattern_id: UUID | str, organization_id: UUID | str
    ) -> Optional[ShiftPattern]:
        """Get a shift pattern by ID"""
        result = await self.db.execute(
            select(ShiftPattern)
            .where(ShiftPattern.id == str(pattern_id))
            .where(ShiftPattern.organization_id == str(organization_id))
        )
        shift_pattern: Optional[ShiftPattern] = result.scalar_one_or_none()
        return shift_pattern

    async def update_pattern(
        self, pattern_id: UUID, organization_id: UUID | str, update_data: Dict[str, Any]
    ) -> Tuple[Optional[ShiftPattern], Optional[str]]:
        """Update a shift pattern"""
        pattern = await self.get_pattern_by_id(pattern_id, organization_id)
        if not pattern:
            return None, "Shift pattern not found"
        refs_error = await self._pattern_refs_error(update_data, organization_id)
        if refs_error:
            return None, refs_error
        return await self._crud_update(pattern, update_data)

    async def delete_pattern(
        self, pattern_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Delete a shift pattern"""
        pattern = await self.get_pattern_by_id(pattern_id, organization_id)
        if not pattern:
            return False, "Shift pattern not found"
        return await self._crud_delete(pattern)

    @staticmethod
    def _pattern_template_ids(pattern: ShiftPattern) -> list[str]:
        """Every template a pattern names: its own, plus the day and night
        templates ``schedule_config`` may carry (unvalidated JSON, so read
        defensively)."""
        ids = [str(pattern.template_id)] if pattern.template_id else []
        config = pattern.schedule_config
        if isinstance(config, dict):
            for key in ("day_template_id", "night_template_id"):
                raw = config.get(key)
                if raw and isinstance(raw, (str, UUID)):
                    ids.append(str(raw))
        return ids

    async def inactive_templates_by_pattern(
        self, patterns: Sequence[ShiftPattern], organization_id: UUID | str
    ) -> dict[str, list[str]]:
        """Pattern id -> names of the inactive templates it names.

        A template in use is deactivated rather than deleted
        (``remove_template``). Owner decision (2026-10-22): a pattern naming
        one generates no new shifts until the template is reactivated or the
        pattern is pointed elsewhere. The whole pattern stops, not just the
        day or night half whose template is inactive: a rotation that
        silently produced days without nights would leave a staffing gap
        nobody was told about.

        One query for any number of patterns, so the list endpoint can flag
        each row. Patterns naming no inactive template are absent.
        """
        wanted = {
            template_id
            for pattern in patterns
            for template_id in self._pattern_template_ids(pattern)
        }
        if not wanted:
            return {}
        result = await self.db.execute(
            select(ShiftTemplate.id, ShiftTemplate.name).where(
                ShiftTemplate.id.in_(wanted),
                ShiftTemplate.organization_id == str(organization_id),
                ShiftTemplate.is_active.is_(False),
            )
        )
        inactive = {str(row.id): row.name for row in result.all()}
        if not inactive:
            return {}
        by_pattern: dict[str, list[str]] = {}
        for pattern in patterns:
            names = list(
                dict.fromkeys(
                    inactive[template_id]
                    for template_id in self._pattern_template_ids(pattern)
                    if template_id in inactive
                )
            )
            if names:
                by_pattern[str(pattern.id)] = names
        return by_pattern

    PAUSED_PATTERN_MESSAGE = (
        "This pattern is paused and is not generating shifts. Resume it first."
    )

    @staticmethod
    def inactive_template_message(names: Sequence[str]) -> str:
        """The refusal shown for a pattern held by an inactive template."""
        named = ", ".join(f'"{name}"' for name in names)
        return (
            "Template inactive — this pattern is not generating shifts. "
            f"Reactivate {named} or point the pattern at another template."
        )

    @staticmethod
    def _parse_weekday_shifts(config: Any) -> dict[int, list[str]]:
        """Read ``schedule_config["weekday_shifts"]`` defensively.

        Maps a JS weekday (0=Sun … 6=Sat) to the shift types ("day"/"night")
        that weekday carries. The config is unvalidated JSON, and an exception
        here would abort generation for the whole pattern, so anything
        malformed is dropped rather than raised. Absence returns an empty
        dict, which keeps the plain ``weekdays`` behaviour.
        """
        raw = config.get("weekday_shifts") if isinstance(config, dict) else None
        if not isinstance(raw, dict):
            return {}
        parsed: dict[int, list[str]] = {}
        for key, types in raw.items():
            try:
                weekday = int(key)
            except (TypeError, ValueError):
                continue
            if weekday < 0 or weekday > 6 or not isinstance(types, list):
                continue
            valid = [t for t in ("day", "night") if t in types]
            if valid:
                parsed[weekday] = valid
        return parsed

    async def generate_shifts_from_pattern(
        self,
        pattern_id: UUID | str,
        organization_id: UUID | str,
        start_date: date,
        end_date: date,
        created_by: UUID | str | None,
    ) -> Tuple[List[Shift], Optional[str]]:
        """Generate shifts from a pattern for a given date range"""
        # Driver seats skipped for want of an EVOC certification, reported
        # alongside the generated shifts.
        skipped_drivers: List[str] = []
        # Members the pattern names who could not be seated: not eligible for
        # the seat, the seat already full, or a conflict on that date.
        skipped_seats: List[str] = []
        self.last_generation_warnings = []
        self.last_generation_seat_warnings = []
        try:
            pattern = await self.get_pattern_by_id(pattern_id, organization_id)
            if not pattern:
                return [], "Shift pattern not found"
            if not pattern.is_active:
                return [], self.PAUSED_PATTERN_MESSAGE

            held = await self.inactive_templates_by_pattern([pattern], organization_id)
            if held:
                return [], self.inactive_template_message(held[str(pattern.id)])

            # Load the associated template (required for shift times)
            if not pattern.template_id:
                return (
                    [],
                    "A shift template must be linked to the "
                    "pattern before generating shifts",
                )
            template = await self.get_template_by_id(
                pattern.template_id, organization_id
            )
            if not template:
                return (
                    [],
                    "Linked shift template was not found — it may have been deleted",
                )

            def _parse_times(tmpl: ShiftTemplate) -> tuple[int, int, int, int]:
                """A template's local (start_h, start_m, end_h, end_m)."""
                s_h, s_m = map(int, tmpl.start_time_of_day.split(":"))
                e_h, e_m = map(int, tmpl.end_time_of_day.split(":"))
                return s_h, s_m, e_h, e_m

            # Parse template times safely
            try:
                start_hour, start_minute, end_hour, end_minute = _parse_times(template)
            except (ValueError, AttributeError):
                return [], "Invalid time format in template. Expected HH:MM."

            # Fetch the organization timezone so template local times
            # are stored as proper UTC datetimes.
            org_tz = await resolve_scheduling_timezone(self.db, organization_id)

            config = pattern.schedule_config or {}

            # -----------------------------------------------------------
            # Resolve day/night templates. A weekly pattern's weekday_shifts
            # or a platoon's cycle_pattern can name "day" and "night"
            # entries, and day_template_id / night_template_id in
            # schedule_config pick the template each side is built from —
            # its seats, minimum staffing, apparatus, open-to-all flag,
            # colour and times, and the template link its equipment
            # checklists resolve through. A night side staffed differently
            # from the day side is the reason the two are chosen separately.
            # A side with no template of its own, or one that cannot be
            # found, is built from the main template.
            # -----------------------------------------------------------
            cycle_pattern_cfg = (
                config.get("cycle_pattern") if isinstance(config, dict) else None
            )
            if cycle_pattern_cfg and not isinstance(cycle_pattern_cfg, list):
                cycle_pattern_cfg = None

            side_templates: dict[str, ShiftTemplate] = {}
            side_times: dict[str, tuple[int, int, int, int]] = {}

            weekday_shifts_cfg = self._parse_weekday_shifts(config)

            if weekday_shifts_cfg or (
                cycle_pattern_cfg
                and any(e in ("day", "night") for e in cycle_pattern_cfg)
            ):
                for side in ("day", "night"):
                    raw_side_id = config.get(f"{side}_template_id")
                    if not raw_side_id:
                        continue
                    side_template = await self.get_template_by_id(
                        UUID(str(raw_side_id)), organization_id
                    )
                    if not side_template:
                        continue
                    try:
                        side_times[side] = _parse_times(side_template)
                    except (ValueError, AttributeError):
                        return (
                            [],
                            f"Invalid time format in the {side} shift template. "
                            "Expected HH:MM.",
                        )
                    side_templates[side] = side_template

            # ----------------------------------------------------------------
            # Determine occurrences: which (date, shift type) combinations get
            # a shift, and which members staff each one.
            #
            # Platoon patterns may define multiple platoons in
            # schedule_config["platoons"] (e.g. ["A", "B", "C"]). Each platoon
            # runs the SAME base cycle but offset by a different number of days
            # so exactly one platoon is on duty per day — the standard
            # fire-service A/B/C rotation (24/48, Kelly, 48/96, ...). Members
            # are assigned to a platoon via assigned_members[].platoon, and
            # only that platoon's members staff its on-days.
            #
            # When no platoons are configured (or for daily/weekly/custom
            # patterns) a single track at offset 0 staffs every on-day with
            # all assigned members — the original behavior.
            # ----------------------------------------------------------------
            assigned_members = pattern.assigned_members or []

            # Drop inactive member IDs and IDs that don't belong to this org
            # (stale entries from deleted/removed/transferred users) so
            # generation never creates an invalid assignment.
            if assigned_members:
                member_ids = {
                    m.get("user_id") for m in assigned_members if m.get("user_id")
                }
                if member_ids:
                    valid_result = await self.db.execute(
                        select(User.id)
                        .where(User.id.in_(member_ids))
                        .where(User.organization_id == str(organization_id))
                        .where(User.deleted_at.is_(None))
                        .where(
                            User.status.in_(
                                (
                                    await load_suspension_policy(
                                        self.db, organization_id
                                    )
                                ).shift_statuses()
                            )
                        )
                    )
                    valid_ids = {row[0] for row in valid_result.all()}
                    assigned_members = [
                        m for m in assigned_members if m.get("user_id") in valid_ids
                    ]

            def _days_off() -> int:
                # 0 is an answer ("no days off"), not a blank.
                return 1 if pattern.days_off is None else pattern.days_off

            def _cycle_length() -> int:
                if cycle_pattern_cfg and len(cycle_pattern_cfg) > 0:
                    return len(cycle_pattern_cfg)
                return (pattern.days_on or 1) + _days_off()

            def _entry_types(current: date, offset: int) -> list[str]:
                """Return the shift types a date produces (empty for none).

                Only a weekly pattern with ``weekday_shifts`` can yield more
                than one — a weekend's Saturday carries both a day and a night
                shift. ``offset`` shifts the platoon cycle by N days and only
                applies to PLATOON patterns.
                """
                if pattern.pattern_type == PatternType.DAILY:
                    return ["on"]
                if pattern.pattern_type == PatternType.WEEKLY:
                    # Frontend stores weekdays in JS convention
                    # (0=Sun, …, 6=Sat); convert from Python's 0=Mon.
                    js_weekday = (current.weekday() + 1) % 7
                    if weekday_shifts_cfg:
                        return list(weekday_shifts_cfg.get(js_weekday, []))
                    weekdays = config.get("weekdays", [])
                    return ["on"] if js_weekday in weekdays else []
                if pattern.pattern_type == PatternType.PLATOON:
                    days_since = (current - pattern.start_date).days - offset
                    if cycle_pattern_cfg and len(cycle_pattern_cfg) > 0:
                        entry = cycle_pattern_cfg[days_since % len(cycle_pattern_cfg)]
                        if isinstance(entry, str) and entry != "off":
                            return [entry]
                        return []
                    days_on = pattern.days_on or 1
                    days_off = _days_off()
                    return (
                        ["on"] if (days_since % (days_on + days_off)) < days_on else []
                    )
                if pattern.pattern_type == PatternType.CUSTOM:
                    custom_dates = config.get("dates", [])
                    return ["on"] if current.isoformat() in custom_dates else []
                return []

            # Build the list of tracks: (offset_days, members for that track).
            platoons_cfg = config.get("platoons") if isinstance(config, dict) else None
            if not isinstance(platoons_cfg, list) or not platoons_cfg:
                platoons_cfg = None

            # Live platoon membership is the source of truth: members are
            # assigned to a platoon on their profile (User.platoon), pulled
            # fresh at generation time. Explicit per-pattern crews in
            # assigned_members still override a platoon when present.
            live_platoon_members: dict[str, list] = {}
            if pattern.pattern_type == PatternType.PLATOON and platoons_cfg:
                live_result = await self.db.execute(
                    select(User.id, User.platoon).where(
                        User.organization_id == str(organization_id),
                        User.platoon.isnot(None),
                        User.deleted_at.is_(None),
                        User.status.in_(
                            (
                                await load_suspension_policy(self.db, organization_id)
                            ).shift_statuses()
                        ),
                    )
                )
                for uid, platoon_name in live_result.all():
                    if platoon_name is None:
                        continue
                    # No position: a live platoon member is seated in the
                    # first open seat they are eligible for (see
                    # _seat_generated_member), not forced into "firefighter".
                    live_platoon_members.setdefault(platoon_name, []).append(
                        {"user_id": uid, "platoon": platoon_name}
                    )

            def _members_for(platoon_name: str) -> list:
                explicit = [
                    m
                    for m in assigned_members
                    if (m.get("platoon") or None) == platoon_name
                ]
                if explicit:
                    return explicit
                return live_platoon_members.get(platoon_name, [])

            tracks: list[tuple[int, Optional[str], list]] = []
            if pattern.pattern_type == PatternType.PLATOON and platoons_cfg:
                cycle_len = _cycle_length()
                num_platoons = len(platoons_cfg)
                raw_offsets = config.get("platoon_offsets")
                offsets_cfg = raw_offsets if isinstance(raw_offsets, dict) else {}
                for idx, platoon_name in enumerate(platoons_cfg):
                    raw_offset = offsets_cfg.get(platoon_name)
                    if isinstance(raw_offset, int):
                        offset = raw_offset
                    else:
                        # Evenly space platoons across the cycle so exactly one
                        # is on duty per day (offset_i = i * cycle / count).
                        offset = round(idx * cycle_len / num_platoons)
                    tracks.append((offset, platoon_name, _members_for(platoon_name)))
            else:
                tracks.append((0, None, assigned_members))

            # Members on approved time-off or active leave are skipped on those
            # dates, so the generated roster reflects who can actually work and
            # the freed slot stays open for fill-in / hold-over.
            candidate_ids = list(
                {
                    m.get("user_id")
                    for _offset, _platoon, track_members in tracks
                    for m in track_members
                    if m.get("user_id")
                }
            )
            unavailable_by_user = await self._get_unavailable_dates_by_user(
                organization_id, candidate_ids, start_date, end_date
            )
            member_names: dict[str, str] = {}
            if candidate_ids:
                name_rows = await self.db.execute(
                    select(User).where(
                        User.id.in_(candidate_ids),
                        User.organization_id == str(organization_id),
                    )
                )
                member_names = {
                    str(user.id): user.display_name or "A member"
                    for user in name_rows.scalars().all()
                }

            # occurrences[(date, entry_type)] -> {"platoon", "members"}
            occurrences: dict[tuple[date, str], dict] = {}
            for offset, platoon_name, track_members in tracks:
                current = start_date
                while current <= end_date:
                    iso = current.isoformat()
                    for entry_type in _entry_types(current, offset):
                        occ = occurrences.setdefault(
                            (current, entry_type),
                            {"platoon": platoon_name, "members": []},
                        )
                        # If two platoons collide on the same slot (only
                        # possible with misconfigured platoon_offsets), don't
                        # mislabel the shift with one platoon while staffing it
                        # from both — leave it untagged.
                        if occ["platoon"] != platoon_name:
                            occ["platoon"] = None
                        for member in track_members:
                            uid = member.get("user_id")
                            if not uid:
                                continue
                            if iso in unavailable_by_user.get(uid, ()):
                                continue
                            occ["members"].append((uid, member.get("position")))
                    current += timedelta(days=1)

            def _template_for(stype: str) -> ShiftTemplate:
                """The template an occurrence of ``stype`` is built from."""
                return side_templates.get(stype, template)

            def _times_for(stype: str) -> tuple[int, int, int, int]:
                return side_times.get(
                    stype, (start_hour, start_minute, end_hour, end_minute)
                )

            # Duplicate guard: skip occurrences that already have a shift from
            # one of this pattern's templates starting at the same time (allows
            # multiple shifts per day, e.g. day + night). A generated shift is
            # stamped with the template it was built from, so those are the
            # key: another unit's template at the same hour, or an ad-hoc shift
            # with no template, is not this occurrence and must not suppress
            # it. The main template stays in the set even when both sides have
            # their own: night shifts generated before each side was built
            # from its own template carry the main one, and regenerating must
            # not lay a second shift over them.
            # Cancelled shifts stay in the set — a cancelled occurrence is an
            # officer's decision, not a gap to refill. Tracks created within
            # this run are added to the set too, so two tracks resolving to the
            # same start time don't produce duplicate shifts.
            if occurrences:
                occ_dates = list({d for (d, _etype) in occurrences})
                existing_result = await self.db.execute(
                    select(Shift.shift_date, Shift.start_time)
                    .where(Shift.organization_id == str(organization_id))
                    .where(
                        Shift.template_id.in_(
                            {str(template.id)}
                            | {str(t.id) for t in side_templates.values()}
                        )
                    )
                    .where(Shift.shift_date.in_(occ_dates))
                )
                existing_shifts = {
                    (row[0], row[1].hour, row[1].minute)
                    for row in existing_result.all()
                }
            else:
                existing_shifts = set()

            # The durable guard: every occurrence this pattern has generated
            # since the ledger existed, whatever has happened to its shift
            # since. Deleting a generated shift or moving its start defeats the
            # start-time guard above; it does not remove the ledger row, so the
            # occurrence is not laid down again. The start-time guard stays for
            # shifts generated before the ledger.
            generated_before: set[tuple[date, str]] = set()
            if occurrences:
                ledger = await self.db.execute(
                    select(
                        ShiftPatternOccurrence.occurrence_date,
                        ShiftPatternOccurrence.shift_type,
                    )
                    .where(ShiftPatternOccurrence.pattern_id == str(pattern.id))
                    .where(
                        ShiftPatternOccurrence.organization_id == str(organization_id)
                    )
                    .where(
                        ShiftPatternOccurrence.occurrence_date.between(
                            start_date, end_date
                        )
                    )
                )
                generated_before = {(row[0], row[1]) for row in ledger.all()}

            # Every member at once and in id order. Locked one by one as they
            # are seated, two patterns sharing members could each hold one the
            # other wants.
            await self._lock_members_for_seating(
                organization_id,
                {uid for occ in occurrences.values() for uid, _seat in occ["members"]},
            )

            # Create shifts for each occurrence (date order, day before night)
            created_shifts = []
            for (shift_date_val, entry_type), occ in sorted(
                occurrences.items(), key=lambda kv: (kv[0][0], kv[0][1])
            ):
                if (shift_date_val, entry_type) in generated_before:
                    continue
                members = occ["members"]
                shift_platoon = occ["platoon"]
                shift_template = _template_for(entry_type)
                s_hour, s_minute, e_hour, e_minute = _times_for(entry_type)
                # Build datetimes in the org's local timezone, then
                # convert to UTC for storage so the frontend's
                # timezone-aware formatting produces the correct local time.
                shift_start_local = datetime(
                    shift_date_val.year,
                    shift_date_val.month,
                    shift_date_val.day,
                    s_hour,
                    s_minute,
                    tzinfo=org_tz,
                )
                shift_start = shift_start_local.astimezone(timezone.utc)
                start_key = (shift_date_val, shift_start.hour, shift_start.minute)
                if start_key in existing_shifts:
                    continue
                existing_shifts.add(start_key)
                # An end at or before the start, in wall-clock terms, is the
                # next day's. The rollover is applied to the local date before
                # converting: adding 24 hours in UTC instead ends an overnight
                # shift an hour early or late on the night the clocks change.
                end_date_val = shift_date_val
                if (e_hour, e_minute) <= (s_hour, s_minute):
                    end_date_val = shift_date_val + timedelta(days=1)
                end_date_val += timedelta(days=_extra_tour_days(shift_template))
                shift_end_local = datetime(
                    end_date_val.year,
                    end_date_val.month,
                    end_date_val.day,
                    e_hour,
                    e_minute,
                    tzinfo=org_tz,
                )
                shift_end = shift_end_local.astimezone(timezone.utc)

                shift = Shift(
                    organization_id=organization_id,
                    shift_date=shift_date_val,
                    start_time=shift_start,
                    end_time=shift_end,
                    apparatus_id=getattr(shift_template, "apparatus_id", None),
                    # Recorded, not just copied from: the equipment checklists
                    # this shift carries are resolved through its template.
                    template_id=getattr(shift_template, "id", None),
                    platoon=shift_platoon,
                    color=shift_template.color,
                    # Structured slots, not bare strings: this writer is how
                    # a recurring pattern fills the calendar, so stripping the
                    # required flag here would re-seed the legacy shape after
                    # the migration and quietly promote every optional seat.
                    # The display normalizer flattens an event template's
                    # metadata into seats, which is what a generated shift
                    # wants; the stored-form pass then settles the seat names
                    # so this write path matches every other one.
                    positions=normalize_stored_positions(
                        self.normalize_positions(
                            getattr(shift_template, "positions", None)
                        )
                    )
                    or None,
                    min_staffing=getattr(shift_template, "min_staffing", None),
                    open_to_all_members=bool(
                        getattr(shift_template, "open_to_all_members", False)
                    ),
                    created_by=created_by,
                )
                self.db.add(shift)
                await self.db.flush()  # Get the shift ID without committing
                # Two runs racing over one range collide on the ledger's unique
                # key at commit; the loser rolls back whole and the next run
                # finds the winner's rows.
                self.db.add(
                    ShiftPatternOccurrence(
                        organization_id=str(organization_id),
                        pattern_id=str(pattern.id),
                        occurrence_date=shift_date_val,
                        shift_type=entry_type,
                        shift_id=str(shift.id),
                    )
                )

                # Auto-create assignments for this occurrence's members
                # (skip duplicate users on the same shift).
                seen_users: set[str] = set()
                for member_user_id, position in members:
                    if member_user_id in seen_users:
                        continue
                    seen_users.add(member_user_id)

                    # Pattern generation writes assignments directly rather
                    # than through create_assignment, so the driver block has
                    # to be applied here too — otherwise a recurring pattern
                    # quietly seats an uncertified driver on every occurrence
                    # it generates, which is the opposite of what enforcement
                    # is for. The occurrence is still created; only the driver
                    # seat is left empty, and the skip is reported so the
                    # officer knows to fill it.
                    driver_error = await self._check_driver_qualification_message(
                        user_id=str(member_user_id),
                        shift_id=str(shift.id),
                        organization_id=str(organization_id),
                        position=position,
                    )
                    if driver_error:
                        skipped_drivers.append(
                            f"{shift.shift_date}: driver seat left unfilled "
                            f"({driver_error})"
                        )
                        continue

                    seat, seat_error = await self._seat_generated_member(
                        organization_id, shift, member_user_id, position
                    )
                    if seat is None:
                        name = member_names.get(str(member_user_id), "A member")
                        skipped_seats.append(
                            f"{shift.shift_date}: {name} not seated ({seat_error})"
                        )
                        continue

                    assignment = ShiftAssignment(
                        organization_id=organization_id,
                        shift_id=shift.id,
                        user_id=member_user_id,
                        position=seat,
                        assignment_status=AssignmentStatus.ASSIGNED,
                        assigned_by=created_by,
                    )
                    self.db.add(assignment)
                    # Flushed per seat so the next member's seat-cap count,
                    # duplicate and overlap reads see this one.
                    await self.db.flush()

                created_shifts.append(shift)

            await self.db.commit()
            # Refresh all shifts to get generated defaults
            for shift in created_shifts:
                await self.db.refresh(shift)

            await self.apply_standing_claims(organization_id, created_shifts)

            self.last_generation_warnings = skipped_drivers
            self.last_generation_seat_warnings = skipped_seats
            return created_shifts, None
        except Exception as e:
            await self.db.rollback()
            return [], str(e)

    async def _seat_generated_member(
        self,
        organization_id: UUID | str,
        shift: Shift,
        user_id: Any,
        requested: Any,
    ) -> Tuple[Optional[str], Optional[str]]:
        """The seat a pattern puts ``user_id`` in on ``shift``, or a reason.

        Generation writes assignments directly, so it runs the same candidate
        check an officer's assignment does -- seat, eligibility, the named-seat
        cap, duplicate, overlap, leave, driver -- rather than seating whoever
        the pattern lists in whatever seat it names. A pattern that names a
        seat is held to it. A member it names without one (a live platoon
        member) takes the first of the shift's seats they clear, in the order
        the template lists them; a shift with no named seats takes them as a
        firefighter, as generation always has.
        """
        slots = self.normalize_positions(shift.positions)
        if requested:
            candidates = [requested]
        elif slots:
            candidates = list(
                dict.fromkeys(
                    str(slot.get("position")) for slot in slots if slot.get("position")
                )
            )
        else:
            candidates = ["firefighter"]
        last_error: Optional[str] = None
        for seat in candidates:
            try:
                error = await self._validate_assignment_candidate(
                    organization_id, shift, user_id, seat
                )
            except CodedValueError as exc:
                # A driver block or an unknown seat: this seat is out, and an
                # auto-seated member may still clear the next one.
                error = str(exc)
            if error is None:
                return self.resolve_shift_seat(shift, seat), None
            last_error = error
        if not requested and len(candidates) > 1:
            return None, "no open seat they are eligible for"
        return None, last_error

    # ============================================
    # Shift Assignment Management
    # ============================================

    @staticmethod
    def _is_driver_position(
        position: Any, driver_seats: frozenset[str] = frozenset({"driver"})
    ) -> bool:
        """Whether a position value names a seat that drives the apparatus.

        ``driver_seats`` comes from ``_driver_seat_values``: the built-in
        ``driver`` plus every custom position the department flagged.
        """
        if position is None:
            return False
        value = getattr(position, "value", position)
        return str(value).strip().lower() in driver_seats

    async def _driver_seat_values(self, organization_id: UUID | str) -> frozenset[str]:
        """The seat names the EVOC check applies to in this department.

        Seat names are stored as typed, so a department that calls its wheel
        seat "Engineer" or "Driver/Operator" seated members with no EVOC level
        and no warning (KNOWN_LIMITATIONS, shifts-module review item 8). A
        custom position marked "Drives apparatus" in Scheduling Settings is
        held to the same check as ``driver``, which is always one.
        """
        from app.services.scheduling_module_config_service import (
            SchedulingModuleConfigService,
        )

        # Read once per service instance: generation asks for every seat of
        # every occurrence, and the answer cannot change inside one request.
        cache: Dict[str, frozenset[str]] = self.__dict__.setdefault(
            "_driver_seat_cache", {}
        )
        cached = cache.get(str(organization_id))
        if cached is not None:
            return cached
        settings, _ = await SchedulingModuleConfigService(self.db).get_settings(
            str(organization_id)
        )
        seats = {"driver"}
        for custom in settings.get("custom_positions") or []:
            if not isinstance(custom, dict) or not custom.get("drivesApparatus"):
                continue
            value = str(custom.get("value") or "").strip().lower()
            if value:
                seats.add(value)
        cache[str(organization_id)] = frozenset(seats)
        return cache[str(organization_id)]

    async def _evaluate_driver_seat(
        self,
        user_id: str,
        shift_id: str,
        organization_id: str,
        position: Any,
    ) -> Optional[Dict[str, Any]]:
        """The driver-qualification verdict, or None for a non-driver seat.

        A safety control, not a convenience check: without the EVOC level the
        apparatus requires, the member does not take the wheel. The sanctioned
        override is a chief-approved ``DriverException``, which
        ``evaluate_driver_assignment`` consults — nothing here needs to know
        about it beyond honouring the answer.
        """
        if not self._is_driver_position(
            position, await self._driver_seat_values(organization_id)
        ):
            return None

        # Imported here rather than at module scope: the eligibility service
        # imports scheduling models, and a top-level import closes the cycle.
        from app.services.shift_eligibility_service import ShiftEligibilityService

        return await ShiftEligibilityService(self.db).evaluate_driver_assignment(
            user_id=user_id,
            shift_id=shift_id,
            organization_id=organization_id,
        )

    async def _check_driver_qualification_message(
        self,
        user_id: str,
        shift_id: str,
        organization_id: str,
        position: Any,
    ) -> Optional[str]:
        """The blocking reason, or None if the member may take the seat.

        For callers that must keep going rather than abort — pattern
        generation skips the one driver seat instead of failing the whole
        run.
        """
        outcome = await self._evaluate_driver_seat(
            user_id, shift_id, organization_id, position
        )
        if outcome is None or outcome["allowed"]:
            return None
        reason: Optional[str] = outcome["blocked_reason"]
        return reason

    async def _check_driver_qualification(
        self,
        user_id: str,
        shift_id: str,
        organization_id: str,
        position: Any,
    ) -> Optional[Dict[str, Any]]:
        """Raise when a member may not drive this shift; else return the verdict.

        Raises ``CodedValueError`` rather than returning a message so the
        refusal carries ``LB-SCHED-001`` all the way to the client. The UI
        keys its "request an exception" offer off that code; matching on the
        message text would break the moment the wording changed.

        The verdict is returned on success so callers can surface the
        restrictions an approved exception was granted under — those are the
        whole point of the exception and must reach the officer.
        """
        outcome = await self._evaluate_driver_seat(
            user_id, shift_id, organization_id, position
        )
        if outcome is not None and not outcome["allowed"]:
            raise CodedValueError(
                outcome["blocked_reason"],
                error_code=ErrorCode.SCHED_DRIVER_NOT_QUALIFIED,
            )
        return outcome

    async def _read_seating_candidate(
        self, organization_id: UUID | str, user_id: Any, *, shared: bool = False
    ) -> Optional[User]:
        """The member as committed now, for deciding whether to seat them.

        A locking read: a plain one answers from the snapshot taken before
        this waited for the member's lock, and would miss "No longer rides"
        saved in between. Reading the row again also drops the positions loaded
        with it, and the member may be the caller, whose permissions are asked
        for later in the same request, so they are loaded here.

        ``shared`` is for a caller whose own write already names the member. Its
        foreign key holds a shared lock on them, and two such callers asking
        for the exclusive one deadlock.
        """
        result = await self.db.execute(
            select(User)
            .where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
            )
            .options(selectinload(User.positions))
            .with_for_update(read=shared)
            .execution_options(populate_existing=True)
        )
        member: Optional[User] = result.scalar_one_or_none()
        return member

    NO_LONGER_RIDES = "This member no longer rides, so they cannot be put on a shift"

    @staticmethod
    def _is_off_the_crew(member: User) -> bool:
        """Whether their record says "No longer rides".

        An administrative member keeps the seats their class gives them, unless
        they are Retired: a retired member takes no shifts, whatever their class.
        """
        if is_retired(member):
            return True
        return getattr(
            member, "no_longer_rides", False
        ) is True and not is_administrative(member.member_class, member.membership_type)

    async def _validate_assignment_candidate(
        self,
        organization_id: UUID | str,
        shift: Shift,
        user_id: Any,
        position: Any,
        *,
        exclude_assignment_ids: Optional[set[str]] = None,
        require_mutable: bool = False,
        reject_past: bool = False,
        window_checked: bool = False,
        enforce_position_eligibility: bool = True,
        enforce_capacity: bool = False,
        context: str = "shift",
        seat_override: Optional[bool] = None,
        allow_on_leave: bool = False,
        name_leave_dates: bool = False,
        trainer_waived: bool = False,
        availability_only: bool = False,
        clearance_override: Optional[bool] = None,
        self_service: bool = False,
        clearance_withheld_from: Optional[str] = None,
        roster_record: bool = False,
    ) -> Optional[str]:
        """Validate the live state needed to place a member in a shift seat.

        ``roster_record`` is an officer writing on a roster by hand. Once the
        shift is over they are recording who worked it, so "No longer rides",
        which says who rides now, is not asked.

        ``clearance_withheld_from`` is the id of a caller who may not learn
        another member's medical clearance; see ``_medical_clearance_refusal``.

        ``clearance_override`` is the officer override for a seat the
        department requires medical clearance for, under block enforcement
        (owner decisions, 2026-12-14). It behaves as ``seat_override`` does:
        ``None`` — every member path, swaps, offers, pickups and generation —
        refuses with a message that does not say why; ``False`` raises
        ``CodedValueError`` (``SCHED_SEAT_REQUIREMENT_NOT_MET``) so the screen
        can offer the override; ``True`` seats the member, and
        ``last_assignment_overrode_clearance`` tells the endpoint to audit it.
        ``self_service`` words that refusal to the member themselves.

        ``availability_only`` stops after the checks on the member and the
        shift (mutable, not past, active, not already on it, no overlapping
        shift, leave, approved time off) and before anything about a seat. It
        is for a signup sheet's waiting list (2026-12-12): a member joining it
        is asking for a seat that is, by definition, taken, so the seat checks
        would always refuse; they run when a seat frees and the member is
        actually placed.

        ``trainer_waived`` is the officer's call (owner decision, 2026-12-10).
        While the shift has a training seat for a seat the department has
        named a trainer card for (from the moment it is added, 2026-12-11),
        the real seat is for a designated trainer, and a member cannot put
        themselves in it without the card: not by signup, standing claim,
        swap or pickup. An officer assigning from the roster may still seat a
        qualified member who is not a trainer, and the shift goes on saying a
        trainer is needed.

        ``allow_on_leave`` is for a member signing themselves up for a
        community outreach sheet, which is an event: leave stops a member
        staffing, not attending (owner decision 2026-12-27, replacing
        2026-12-01, which let them take a shift too). Every other path keeps
        the refusal. Approved time off is refused either way.

        ``name_leave_dates`` words that refusal for an officer who staffs every
        shift, with the dates the member is away. Swap and trade paths leave
        it off: another member reads those refusals.

        ``seat_override`` is the officer override for a custom seat nothing in
        the department grants (SCHED-CUSTOM-SEAT owner decision, 2026-11-01).
        ``None`` — every member path, and any caller that does not offer it —
        keeps the eligibility refusal exactly as it was. ``False`` raises
        ``CodedValueError`` (``SCHED_SEAT_NOT_GRANTED``) for such a seat so
        the screen can offer the override; ``True`` waives the eligibility
        check for that seat only. A seat some rank, certification, program or
        open position grants is never overridable: the decision covers seats
        nobody could otherwise fill, not members an officer would rather see in
        a granted one. Capacity, leave, overlap and the EVOC check on a seat
        that drives the apparatus all still apply.

        ``exclude_assignment_ids`` describes rows that the same transaction is
        moving away or exchanging.  This lets swaps reuse exactly the duplicate,
        overlap, leave, eligibility, driver, and seat-capacity checks used by a
        new assignment without temporarily mutating rows to make the checks pass.

        ``enforce_capacity`` caps the crew at ``min_staffing`` on a shift that
        names no positions. Named positions are always capped seat-by-seat
        below; this covers the other shape, where ``min_staffing`` is the only
        statement of how many people the shift holds and nothing was checking
        it. Off by default: an officer adding a fifth body to a four-seat shift
        is doing it deliberately, and refusing that would make the roster lie
        about who is actually turning up. Self-service signup passes it True.
        """
        excluded = {str(value) for value in (exclude_assignment_ids or set())}
        label = context.capitalize()
        if require_mutable:
            if shift.status == ShiftStatus.CANCELLED:
                return f"{label} was cancelled"
            if shift.is_finalized:
                return f"{label} was finalized"
        if (
            reject_past
            and shift.shift_date
            and shift.shift_date < await resolve_org_today(self.db, organization_id)
        ):
            # A *fallback*, not a second opinion. When the caller has already
            # run the instant-based signup window and the shift has a readable
            # start, that window is the precise answer and this day-granular
            # one must not overrule it: a 18:00–06:00 shift's `shift_date`
            # rolls to yesterday at midnight, so an officer reopening signup at
            # 00:30 — exactly when a crew is short and a reopening matters —
            # got a live window that admitted nobody.
            if (
                not window_checked
                or _as_utc(getattr(shift, "start_time", None)) is None
            ):
                return "Cannot sign up for a past shift"
        # A suspended member is seated only where the department allows it. A
        # community outreach signup sheet is an event as well as a shift --
        # its seats become Going RSVPs (sync_volunteer_rsvps) -- so it needs
        # both switches, not either.
        shift_policy = await load_suspension_policy(self.db, organization_id)
        seat_statuses = set(shift_policy.shift_statuses())
        if getattr(shift, "is_outreach", False) is True:
            seat_statuses &= set(shift_policy.event_statuses())
        active_user_result = await self.db.execute(
            select(User.status).where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
                User.status.in_(sorted(seat_statuses, key=lambda st: st.value)),
            )
        )
        seated_status = active_user_result.scalar_one_or_none()
        if not user_id or seated_status is None:
            return "Participating member is no longer active in this organization"
        if str(getattr(seated_status, "value", seated_status)) == (
            UserStatus.SUSPENDED.value
        ):
            # Read the switches again under a share lock on the organization
            # row and hold it to this transaction's commit. Turning a switch
            # off updates that row, so it waits for this seat to commit, and
            # the seat release that follows the save then sees it; a seat
            # validated after the save reads the new switches. Only a
            # suspended candidate pays for the lock.
            locked = SuspensionPolicy.from_settings(
                await self.db.scalar(
                    select(Organization.settings)
                    .where(Organization.id == str(organization_id))
                    .with_for_update(read=True)
                )
            )
            allowed = locked.may_work_shifts and (
                locked.may_attend_events
                or getattr(shift, "is_outreach", False) is not True
            )
            if not allowed:
                return "Participating member is no longer active in this organization"

        active = ShiftAssignment.assignment_status.notin_(
            self.INACTIVE_ASSIGNMENT_STATUSES
        )
        await self._lock_members_for_seating(organization_id, [user_id])
        # A locking read, for the read: a plain one answers from the snapshot
        # taken before this waited for the member's lock, which does not hold
        # the seat the claim ahead of it just saved. Two members with no seats
        # share an index gap here and can deadlock at their inserts; the one
        # refused is told to try again, and a member's own signup is retried.
        held_query = select(ShiftAssignment.shift_id).where(
            ShiftAssignment.user_id == str(user_id),
            ShiftAssignment.organization_id == str(organization_id),
            active,
        )
        if excluded:
            held_query = held_query.where(ShiftAssignment.id.notin_(excluded))
        held = {
            str(value)
            for value in (
                await self.db.execute(held_query.with_for_update(read=True))
            ).scalars()
        }
        if str(shift.id) in held:
            return f"Member is already assigned to the {context}"

        if shift.start_time and held:
            overlap_query = select(Shift.shift_date).where(
                Shift.id.in_(sorted(held)),
                Shift.organization_id == str(organization_id),
                Shift.shift_date.between(
                    shift.shift_date - timedelta(days=1),
                    shift.shift_date + timedelta(days=1),
                ),
            )
            if shift.end_time:
                overlap_query = overlap_query.where(
                    Shift.start_time < shift.end_time,
                    or_(
                        and_(
                            Shift.end_time.is_(None),
                            Shift.shift_date == shift.shift_date,
                        ),
                        Shift.end_time > shift.start_time,
                    ),
                )
            else:
                overlap_query = overlap_query.where(
                    Shift.shift_date == shift.shift_date
                )
            conflicts = list((await self.db.execute(overlap_query)).scalars())
            # A shift created since the snapshot is missing from every plain
            # read. Only such a shift is read under a lock: locking the others
            # would wait on whoever is changing them.
            known = {
                str(value)
                for value in (
                    await self.db.execute(
                        select(Shift.id).where(
                            Shift.id.in_(sorted(held)),
                            Shift.organization_id == str(organization_id),
                        )
                    )
                ).scalars()
            }
            if unseen := held - known:
                conflicts += (
                    await self.db.execute(
                        overlap_query.where(
                            Shift.id.in_(sorted(unseen))
                        ).with_for_update(read=True)
                    )
                ).scalars()
            if conflicts:
                dates = sorted({str(value) for value in conflicts})
                return list_within_detail_limit(
                    "Member has a conflicting shift on ", dates
                )

        if shift.shift_date:
            unavailable = await self._leave_or_time_off_refusal(
                organization_id,
                user_id,
                shift.shift_date,
                allow_on_leave=allow_on_leave,
                name_leave_dates=name_leave_dates,
            )
            if unavailable:
                return unavailable

        if availability_only:
            return None

        # Raises UnknownSeatError for a seat the shift does not have, which
        # every caller carries up as a 422 — one rule for signup, assignment,
        # swaps, offers and pickups alike.
        position_value = (
            self.resolve_shift_seat(shift, position)
            if getattr(position, "value", position)
            else None
        )
        slots = self.normalize_positions(shift.positions)
        # A training seat is capped and granted on its own terms: one member
        # per seat the shift lists in ``training_positions``, and only a
        # member enrolled in the program that leads to the seat. It is never
        # one of the crew's seats, so neither crew cap below applies to it.
        training_base = (
            self.training_seat_on_shift(shift, position_value)
            if position_value
            else None
        )
        training_tokens = self._training_tokens(shift)
        not_cleared = await self._clearance_refusal(
            organization_id,
            shift,
            user_id,
            training_seat=training_base is not None,
            self_service=self_service,
        )
        if not_cleared:
            return not_cleared
        if not trainer_waived and position_value and training_base is None:
            seat_key = str(position_value).casefold()
            reserved = await self._trainer_seats(organization_id, [shift])
            if seat_key in reserved.get(str(shift.id), set()):
                from app.services.shift_eligibility_service import (
                    ShiftEligibilityService,
                )

                if not await ShiftEligibilityService(self.db).holds_trainer_card(
                    str(user_id), str(organization_id), seat_key, shift
                ):
                    seat = position_label(
                        seat_key,
                        await department_seat_labels(self.db, organization_id),
                    )
                    return (
                        f"This {context} has a {seat} training seat, so the "
                        f"{seat} seat is for a designated {seat} trainer. An "
                        f"officer can assign you if no trainer is available"
                    )
        candidate: Optional[User] = None
        past_record = False
        if enforce_position_eligibility:
            candidate = await self._read_seating_candidate(organization_id, user_id)
            past_record = roster_record and await self._shift_is_over(
                shift, organization_id, locked=True
            )
            # Before the custom-seat override below, which covers what a member
            # is qualified for; this member is not on the crew at all.
            if (
                candidate is not None
                and not past_record
                and self._is_off_the_crew(candidate)
            ):
                return self.NO_LONGER_RIDES

        # Headcount cap for a shift with no named seats. Without this a member
        # can keep claiming a shift the calendar already shows as full: the UI
        # reads min_staffing as the seat count, and nothing on the server did.
        if (
            enforce_capacity
            and not slots
            and shift.min_staffing
            and training_base is None
        ):
            filled_query = (
                select(func.count())
                .select_from(ShiftAssignment)
                .where(
                    ShiftAssignment.shift_id == str(shift.id),
                    ShiftAssignment.organization_id == str(organization_id),
                    active,
                )
            )
            # A trainee is an extra body beside the crew, not one of it.
            if training_tokens:
                filled_query = filled_query.where(
                    ShiftAssignment.position.notin_(training_tokens)
                )
            if excluded:
                filled_query = filled_query.where(ShiftAssignment.id.notin_(excluded))
            # FOR UPDATE, not for the locks but for the *read*: under InnoDB's
            # default REPEATABLE READ a plain SELECT answers from the snapshot
            # taken at the transaction's first read, which the endpoint already
            # established before it got here. Holding the shift row lock does
            # not refresh that snapshot, so a plain count still returns the
            # tally from before the member who beat us to the seat committed.
            # A locking read always sees the latest committed version.
            filled_query = filled_query.with_for_update()
            filled = (await self.db.execute(filled_query)).scalar() or 0
            if filled >= shift.min_staffing:
                return f"The last seat on this {context} was just claimed"

        if training_base is not None:
            training_capacity = self._training_seat_capacity(shift, training_base)
            if not training_capacity:
                return f"Position is no longer available on the {context}"
            # Asked here as well as in the eligibility branch below, because
            # that branch is skipped when a reviewer waives qualifications on
            # an exchange (``enforce_position_eligibility=False``). A waiver
            # covers the crew's qualifications; it never puts a member who is
            # not in the program into the program's seat.
            from app.services.shift_eligibility_service import (
                ShiftEligibilityService,
            )

            in_training = await ShiftEligibilityService(
                self.db
            ).get_training_seat_programs(str(user_id), str(organization_id))
            if training_base.casefold() not in in_training:
                return await self._not_in_training_refusal(
                    organization_id, training_base
                )
            trainees_query = (
                select(func.count())
                .select_from(ShiftAssignment)
                .where(
                    ShiftAssignment.shift_id == str(shift.id),
                    ShiftAssignment.organization_id == str(organization_id),
                    ShiftAssignment.position == position_value,
                    active,
                )
            )
            if excluded:
                trainees_query = trainees_query.where(
                    ShiftAssignment.id.notin_(excluded)
                )
            # Locking read — see the note on filled_query above.
            trainees_query = trainees_query.with_for_update()
            trainees = (await self.db.execute(trainees_query)).scalar() or 0
            if trainees >= training_capacity:
                return "Position was filled after this request was submitted"
        elif slots and position_value:
            matching_slots = [
                slot
                for slot in slots
                if str(slot.get("position", "")).lower() == str(position_value).lower()
            ]
            if not matching_slots:
                return f"Position is no longer available on the {context}"
            free_slots = [
                slot
                for slot in self._crew_slots_left(shift)
                if str(slot.get("position", "")).lower() == str(position_value).lower()
            ]
            if not free_slots:
                return f"A trainee is using the {position_value} seat on this {context}"
            matching_slots = free_slots

            occupied_query = (
                select(func.count())
                .select_from(ShiftAssignment)
                .where(
                    ShiftAssignment.shift_id == str(shift.id),
                    ShiftAssignment.organization_id == str(organization_id),
                    ShiftAssignment.position == position_value,
                    active,
                )
            )
            if excluded:
                occupied_query = occupied_query.where(
                    ShiftAssignment.id.notin_(excluded)
                )
            # Locking read — see the note on filled_query above.
            occupied_query = occupied_query.with_for_update()
            occupied = (await self.db.execute(occupied_query)).scalar() or 0
            if occupied >= len(matching_slots):
                return "Position was filled after this request was submitted"

            # A signup sheet's seats carry no administrative mark and need none:
            # the sheet is an event, open to members who do not ride.
            if (
                candidate
                and getattr(shift, "is_outreach", False) is not True
                and is_administrative(
                    getattr(candidate, "member_class", None),
                    getattr(candidate, "membership_type", None),
                )
            ):
                administrative_capacity = sum(
                    slot.get("allow_administrative_members") is True
                    for slot in matching_slots
                )
                administrative_occupied_query = (
                    select(func.count())
                    .select_from(ShiftAssignment)
                    .join(User, User.id == ShiftAssignment.user_id)
                    .where(
                        ShiftAssignment.shift_id == str(shift.id),
                        ShiftAssignment.organization_id == str(organization_id),
                        ShiftAssignment.position == position_value,
                        active,
                        or_(
                            User.member_class == "administrative",
                            and_(
                                User.member_class.is_(None),
                                User.membership_type == "administrative",
                            ),
                        ),
                    )
                    .with_for_update()
                )
                if excluded:
                    administrative_occupied_query = administrative_occupied_query.where(
                        ShiftAssignment.id.notin_(excluded)
                    )
                administrative_occupied = (
                    await self.db.execute(administrative_occupied_query)
                ).scalar() or 0
                if administrative_occupied >= administrative_capacity:
                    return "Administrative access seats were already filled"
        elif training_tokens:
            # A shift that names no seats takes whoever an officer adds, but
            # not into the seat its trainee has on the apparatus.
            balance = await self._shift_seat_balance(
                shift,
                organization_id,
                shift.training_positions,
                await self._crew_aboard(shift, organization_id, excluded) + 1,
            )
            if balance is not None and balance < 0:
                return "Every seat on the apparatus is taken"

        if enforce_position_eligibility:
            from app.services.shift_eligibility_service import (
                ShiftEligibilityService,
            )

            # The active-member check above read this row in the same
            # transaction, so the candidate is always found here.
            if candidate is None:
                return "Participating member is no longer active in this organization"
            eligibility = ShiftEligibilityService(self.db)
            eligible = await eligibility.get_eligible_positions(
                candidate,
                str(organization_id),
                str(shift.id),
                past_record=past_record,
                self_service=self_service,
            )
            # Checked on a shift with no named seats too. There, any built-in
            # seat resolves and the eligibility answer is the member's whole
            # set, so testing only "eligible for something" let a firefighter
            # take the officer seat by standing claim, officer assignment, offer
            # or pickup — the self-signup endpoint was the one path that asked
            # about the seat itself. Same rule as ``_seat_in``.
            refusal: Optional[str] = None
            if not eligible:
                refusal = "Member is no longer eligible for this shift"
            elif position_value and not self._seat_in(eligible, position_value):
                seat = position_label(
                    position_value,
                    await department_seat_labels(self.db, organization_id),
                )
                refusal = f"Member is no longer eligible for the {seat} position"
            if refusal and training_base is not None:
                # Never overridable (owner decision, 2026-12-10): the seat
                # exists for members in the program, and the report and
                # evaluation a training seat draws are filed against it.
                return await self._not_in_training_refusal(
                    organization_id, training_base
                )
            if refusal:
                overridable = (
                    seat_override is not None
                    and bool(position_value)
                    and str(position_value).casefold() not in CANONICAL_POSITIONS
                    and not await eligibility.seat_is_granted(
                        str(organization_id), str(position_value)
                    )
                )
                if not overridable:
                    return refusal
                if not seat_override:
                    seat = position_label(
                        position_value,
                        await department_seat_labels(self.db, organization_id),
                    )
                    raise CodedValueError(
                        f"No rank, certification, training program or open "
                        f"position grants the {seat} seat, so nobody is "
                        f"eligible for it. A scheduling manager can seat this "
                        f"member in it anyway with an override, which is "
                        f"recorded in the audit log.",
                        error_code=ErrorCode.SCHED_SEAT_NOT_GRANTED,
                    )
                self.last_assignment_overrode_seat = True

        if position_value:
            refusal = await self._medical_clearance_refusal(
                organization_id,
                shift,
                user_id,
                position_value,
                clearance_override=clearance_override,
                self_service=self_service,
                clearance_withheld_from=clearance_withheld_from,
            )
            if refusal:
                return refusal

        await self._check_driver_qualification(
            user_id=str(user_id),
            shift_id=str(shift.id),
            organization_id=str(organization_id),
            position=position,
        )
        return None

    async def create_assignment(
        self,
        organization_id: UUID | str,
        shift_id: UUID,
        assignment_data: Dict[str, Any],
        assigned_by: UUID | str,
        self_signup: bool = False,
        actor: Optional[SignupActor] = None,
        seat_override: Optional[bool] = None,
        override_reason: Optional[str] = None,
        allow_on_leave: bool = False,
        from_waitlist: bool = False,
        clearance_override: Optional[bool] = None,
        clearance_withheld_from: Optional[str] = None,
        name_leave_dates: bool = False,
    ) -> Tuple[Optional[ShiftAssignment], Optional[str]]:
        """Create a new shift assignment.

        ``clearance_withheld_from``: see ``_medical_clearance_refusal``.

        ``name_leave_dates`` gives the dates when a leave refuses the
        assignment. Only for a caller who staffs every shift: the officer of
        one shift, or a sheet assigner, is told the member is on leave that
        day and no more (owner decision 2026-12-27).

        ``clearance_override`` is the officer override for a seat that needs
        medical clearance (see ``_validate_assignment_candidate``). Like
        ``seat_override`` it is never offered to a self-signup. Unlike it,
        nothing is written to the assignment's notes, which the whole crew
        reads: the audit event is the only record.

        ``from_waitlist`` marks a member seated from a signup sheet's waiting
        list. It changes only the notice they are sent, which says a seat
        opened and is emailed whatever the department's assignment-email
        setting: they did not tap anything just now, so nothing else tells
        them.

        ``allow_on_leave`` lets a member on a leave of absence take the seat.
        Only the signup endpoint passes it, only for a community outreach
        sheet (owner decision 2026-12-27), and it counts only with
        ``self_signup``: a standing claim seating them automatically, and an
        officer assigning them, both keep the refusal.

        ``seat_override`` is the officer override for an ungranted custom seat
        (see ``_validate_assignment_candidate``). It is never offered to a
        self-signup, whatever the caller passes. When it is used, the
        assignment's notes carry ``SEAT_OVERRIDE_NOTE`` and the officer's
        ``override_reason``, and ``last_assignment_overrode_seat`` tells the
        endpoint to audit it.

        ``self_signup=True`` marks a member self-service signup (vs an officer
        assigning someone). Self-signup is restricted to an open, current shift
        and never confers shift-officer authority (see below); managers keep the
        flexibility to assign to cancelled or past shifts for records.

        ``actor`` decides which signup-window deadline applies. It exists
        because the service cannot see the caller's permissions and
        ``self_signup`` only splits off the member path — the officer path
        still divides into a bounded assigner and an unbounded scheduling
        administrator. It defaults from ``self_signup``, so every existing
        caller keeps the behaviour it has: a member is bounded as a member, and
        anything else is treated as the records path it is today.
        """
        self.last_assignment_overrode_seat = False
        self.last_assignment_overrode_clearance = False
        self.last_assignment_deadlocked = False
        seat_saved = False
        try:
            # Verify shift belongs to org, and lock the row on every path.
            # The headcount cap (min_staffing) is waived for officer-made
            # assignments, but the named-seat cap is not — a seat on a crew is
            # one seat whoever fills it — so every caller reaches a capacity
            # check and every caller needs the serialization. Locking only
            # self-signup left two officers, or an officer racing a member,
            # both counting the last Driver seat as free.
            shift = await self.get_shift_by_id(
                shift_id, organization_id, for_update=True
            )
            if not shift:
                return None, "Shift not found"

            if shift.is_finalized:
                return None, "Shift was finalized"

            # Placed before the candidate checks so the specific "this shift
            # has already started" wins over the generic capacity and
            # eligibility refusals — a member told they are not cleared for a
            # seat goes to an officer about their qualifications, when the real
            # answer is that the shift went out an hour ago. Skipped entirely
            # for the records path, which is also the hot path for backfill.
            effective_actor = actor or (
                SignupActor.MEMBER if self_signup else SignupActor.MANAGER
            )
            if effective_actor != SignupActor.MANAGER:
                window_error = await self.signup_closed_reason(
                    shift, organization_id, effective_actor
                )
                if window_error:
                    return None, window_error

            user_id = assignment_data.get("user_id")

            # Stored in the shift's own spelling, so the assignment lines up
            # with the seat the board renders.
            if assignment_data.get("position"):
                assignment_data["position"] = self.resolve_shift_seat(
                    shift, assignment_data["position"]
                )
                await self._settle_training_seat(
                    shift, assignment_data, user_id, organization_id
                )

            training_error = await self._validate_training_slot_fields(
                assignment_data, organization_id
            )
            if training_error:
                return None, training_error

            validation_error = await self._validate_assignment_candidate(
                organization_id=organization_id,
                shift=shift,
                user_id=user_id,
                position=assignment_data.get("position"),
                # Only the records path may seat someone on a cancelled shift.
                require_mutable=effective_actor != SignupActor.MANAGER,
                reject_past=self_signup,
                window_checked=effective_actor != SignupActor.MANAGER,
                # Eligibility is enforced for officer-made assignments too
                # (#1752): an officer seating a member on a position they are
                # not cleared for is the same risk as the member doing it.
                # Capacity is not — overfilling a crew is a call an officer is
                # allowed to make, and the one they make on a busy night.
                enforce_position_eligibility=True,
                enforce_capacity=self_signup,
                roster_record=effective_actor == SignupActor.MANAGER,
                seat_override=None if self_signup else seat_override,
                # An officer may seat a non-trainer beside a trainee; a member
                # may not seat themselves there.
                trainer_waived=not self_signup,
                # Only a member's own signup for an outreach sheet passes
                # during leave (owner decision 2026-12-27).
                allow_on_leave=self_signup and allow_on_leave,
                name_leave_dates=name_leave_dates and not self_signup,
                clearance_override=None if self_signup else clearance_override,
                self_service=self_signup,
                clearance_withheld_from=(
                    None if self_signup else clearance_withheld_from
                ),
            )
            if validation_error:
                return None, validation_error
            if self.last_assignment_overrode_seat:
                assignment_data["notes"] = self._seat_override_notes(
                    override_reason, assignment_data.get("notes")
                )

            if user_id:
                await self._clear_inactive_assignment(
                    shift_id, user_id, organization_id
                )

            assignment = ShiftAssignment(
                organization_id=organization_id,
                shift_id=shift_id,
                assigned_by=assigned_by,
                **assignment_data,
            )
            self.db.add(assignment)

            # Auto-set shift officer when an officer-position member
            # is assigned/signs up
            # and no shift officer has been designated yet
            officer_positions = {
                ShiftPosition.OFFICER.value,
                ShiftPosition.CAPTAIN.value,
                ShiftPosition.LIEUTENANT.value,
            }
            assigned_position = assignment_data.get("position", "")
            if isinstance(assigned_position, ShiftPosition):
                assigned_position = assigned_position.value
            # Never auto-promote a self-service signup to shift officer — that
            # would grant a member crew-wide authority (manage everyone's
            # assignments/attendance/finalize) simply by signing up for an
            # officer slot on an open_to_all_members shift. Only an officer-made
            # assignment designates the shift officer.
            if (
                not self_signup
                and not shift.shift_officer_id
                and assigned_position in officer_positions
                and user_id
            ):
                shift.shift_officer_id = str(user_id)

            await self.db.commit()
            seat_saved = True
            await self.db.refresh(assignment)

            if user_id:
                await self._notify_shift_assignment(
                    shift_id=str(shift_id),
                    user_id=str(user_id),
                    position=assigned_position or "",
                    organization_id=organization_id,
                    outreach_role=assignment_data.get("outreach_role"),
                    from_waitlist=from_waitlist,
                )
                await self.db.commit()

            await self._sync_outreach_rsvps(shift_id, organization_id)
            await self._reload_if_expired(assignment)
            return assignment, None
        except IntegrityError:
            await self.db.rollback()
            return None, "Member is already assigned to this shift"
        except CodedValueError:
            # A curated business refusal (e.g. the driver qualification
            # block). Re-raise so the endpoint can surface its support code
            # instead of flattening it into an anonymous 400.
            await self.db.rollback()
            raise
        except Exception as e:
            await self.db.rollback()
            # Only while nothing was saved: after the commit above, running
            # the signup again would find the member already seated.
            if not seat_saved and is_deadlock_error(e):
                self.last_assignment_deadlocked = True
                return None, self.SEATING_COLLISION
            return None, str(e)

    #: What a seating path answers when InnoDB picked it as a deadlock's victim.
    SEATING_COLLISION = (
        "Another roster change was being saved at the same moment, so this one "
        "was not. Try again."
    )

    def _seating_failure(self, exc: Exception) -> str:
        return self.SEATING_COLLISION if is_deadlock_error(exc) else str(exc)

    async def _lock_members_for_seating(
        self,
        organization_id: UUID | str,
        user_ids: Iterable[Any],
        *,
        shared: bool = False,
    ) -> None:
        """Hold each member's row until this transaction ends.

        A shift's own lock serializes the claims on that shift, but two claims
        by one member for two overlapping shifts lock different shifts, so
        each passed the overlap check before the other was saved (SCH2-7).
        Taken after any shift lock: inserting a row that names a member takes
        a share lock on that member, so every path holding a shift already
        takes the two in that order. Several members are locked in id order,
        so two exchanges between the same pair cannot deadlock.

        ``shared`` is for naming a shift officer, whose shift already holds a
        shared lock on them, and for checking a crew already seated: see
        ``_read_seating_candidate``. It still makes a clearance change wait,
        since that takes the member's exclusive lock.
        """
        ids = sorted({str(value) for value in user_ids if value})
        if not ids:
            return
        await self.db.execute(
            select(User.id)
            .where(User.id.in_(ids), User.organization_id == str(organization_id))
            .order_by(User.id)
            .with_for_update(read=shared)
        )

    async def _clear_inactive_assignment(
        self, shift_id: UUID | str, user_id: Any, organization_id: UUID | str
    ) -> None:
        """Remove a member's declined or cancelled row so they can be re-seated.

        ``uq_shift_assignment_shift_user`` admits one row per member per shift,
        and a decline, a shift cancellation or approved time off leaves that
        row behind as DECLINED/CANCELLED rather than deleting it. The candidate
        check treats those rows as absent, so the insert that followed hit the
        constraint and a member who had stepped away could never take the
        shift back. The seat they are asking for is a new one: nothing from
        the abandoned row (confirmation, notes, training slot) carries over.

        Only call this after the candidate check has passed, so a refused
        signup leaves the old row in place. A Core DELETE is used rather than
        ``session.delete`` because the unit of work flushes inserts before
        deletes, which would put the new row in before the old one left.
        The caller already holds the shift row lock, so no concurrent signup
        for this shift can interleave.
        """
        await self.db.execute(
            delete(ShiftAssignment)
            .where(ShiftAssignment.shift_id == str(shift_id))
            .where(ShiftAssignment.user_id == str(user_id))
            .where(ShiftAssignment.organization_id == str(organization_id))
            .where(
                ShiftAssignment.assignment_status.in_(self.INACTIVE_ASSIGNMENT_STATUSES)
            )
        )

    async def get_shift_assignments(
        self, shift_id: UUID, organization_id: UUID | str
    ) -> List[ShiftAssignment]:
        """Get all assignments for a shift"""
        # Verify shift belongs to org
        shift = await self.get_shift_by_id(shift_id, organization_id)
        if not shift:
            return []

        result = await self.db.execute(
            select(ShiftAssignment)
            .where(ShiftAssignment.shift_id == str(shift_id))
            .where(ShiftAssignment.organization_id == str(organization_id))
            .order_by(ShiftAssignment.created_at.asc())
        )
        return list(result.scalars().all())

    async def get_user_assignments(
        self,
        user_id: UUID | str,
        organization_id: UUID | str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
    ) -> List[ShiftAssignment]:
        """Get all shift assignments for a user, optionally filtered by date range"""
        query = (
            select(ShiftAssignment)
            .join(Shift, ShiftAssignment.shift_id == Shift.id)
            .where(ShiftAssignment.user_id == str(user_id))
            .where(ShiftAssignment.organization_id == str(organization_id))
        )

        if start_date:
            query = query.where(Shift.shift_date >= start_date)
        if end_date:
            query = query.where(Shift.shift_date <= end_date)

        query = query.order_by(Shift.shift_date.asc(), Shift.start_time.asc())
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_overtime_warnings(
        self,
        user_id: str,
        shift: Shift,
        organization_id: UUID,
    ) -> List[str]:
        """Soft warnings when a member's scheduled hours in a rolling window
        exceed the org's configured limit.

        Reads ``org.settings["scheduling"]``: ``max_hours_per_window`` (the
        cap) and ``hours_window_days`` (window length, default 7). Returns an
        empty list when the org hasn't set a cap — the feature is opt-in.
        These are advisory only and never block an assignment (mirrors the
        EVOC driver-warning pattern). Best-effort: never raises.
        """
        try:
            if not shift.start_time or not shift.shift_date:
                return []
            org = (
                await self.db.execute(
                    select(Organization).where(Organization.id == str(organization_id))
                )
            ).scalar_one_or_none()
            if not org:
                return []
            cfg = (org.settings or {}).get("scheduling", {})
            max_hours = cfg.get("max_hours_per_window")
            try:
                max_hours = float(max_hours) if max_hours is not None else 0.0
            except (TypeError, ValueError):
                return []
            if max_hours <= 0:
                return []
            window_days = cfg.get("hours_window_days", 7)
            try:
                window_days = max(int(window_days), 1)
            except (TypeError, ValueError):
                window_days = 7

            # Trailing window ending at the new shift's date.
            window_start = shift.shift_date - timedelta(days=window_days - 1)
            window_end = shift.shift_date
            rows = (
                await self.db.execute(
                    select(Shift.start_time, Shift.end_time)
                    .join(ShiftAssignment, ShiftAssignment.shift_id == Shift.id)
                    .where(ShiftAssignment.user_id == str(user_id))
                    .where(
                        ShiftAssignment.assignment_status.notin_(
                            self.INACTIVE_ASSIGNMENT_STATUSES
                        )
                    )
                    .where(Shift.organization_id == str(organization_id))
                    .where(Shift.shift_date.between(window_start, window_end))
                )
            ).all()
            total_hours = 0.0
            for st, et in rows:
                if st and et:
                    total_hours += (et - st).total_seconds() / 3600.0
            if total_hours > max_hours:
                return [
                    f"This brings the member's scheduled hours to "
                    f"{round(total_hours, 1)}h within {counted(window_days, 'day')}, "
                    f"over the {round(max_hours, 1)}h limit."
                ]
            return []
        except Exception as e:
            logger.warning("Overtime warning check failed: {}", e)
            return []

    async def get_assignment_by_id(
        self, assignment_id: UUID, organization_id: UUID | str
    ) -> Optional[ShiftAssignment]:
        """Get a shift assignment by ID, scoped to the organization."""
        result = await self.db.execute(
            select(ShiftAssignment)
            .where(ShiftAssignment.id == str(assignment_id))
            .where(ShiftAssignment.organization_id == str(organization_id))
        )
        shift_assignment: Optional[ShiftAssignment] = result.scalar_one_or_none()
        return shift_assignment

    async def update_assignment(
        self,
        assignment_id: UUID,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
        actor: SignupActor = SignupActor.MANAGER,
        seat_override: Optional[bool] = None,
        override_reason: Optional[str] = None,
        clearance_override: Optional[bool] = None,
        clearance_withheld_from: Optional[str] = None,
    ) -> Tuple[Optional[ShiftAssignment], Optional[str]]:
        """Update a shift assignment.

        ``seat_override`` / ``override_reason`` as on ``create_assignment``:
        an edit moving a member into an ungranted custom seat may be made by
        override, recorded on the assignment's notes and audited.
        ``clearance_override`` as on ``create_assignment``.
        """
        self.last_assignment_overrode_seat = False
        self.last_assignment_overrode_clearance = False
        try:
            result = await self.db.execute(
                select(ShiftAssignment)
                .where(ShiftAssignment.id == str(assignment_id))
                .where(ShiftAssignment.organization_id == str(organization_id))
            )
            assignment = result.scalar_one_or_none()
            if not assignment:
                return None, "Shift assignment not found"

            shift = await self.get_shift_by_id(
                assignment.shift_id, organization_id, for_update=True
            )
            if shift is None:
                return None, "Shift not found"
            if locked := await self._roster_locked_error(shift, organization_id, actor):
                return None, locked

            training_error = await self._validate_training_slot_fields(
                update_data, organization_id
            )
            if training_error:
                return None, training_error

            # Confirmation is a member's own affirmation that they will work the
            # shift, so it must go through the self-only confirm flow
            # (confirm_assignment). Block a manager from force-confirming on a
            # member's behalf via a general update. Other status transitions
            # (decline, cancel, no-show) remain manageable here.
            requested_status = update_data.get("assignment_status")
            if requested_status is not None:
                requested_value = (
                    requested_status.value
                    if isinstance(requested_status, AssignmentStatus)
                    else requested_status
                )
                if (
                    requested_value == AssignmentStatus.CONFIRMED.value
                    and assignment.assignment_status != AssignmentStatus.CONFIRMED
                ):
                    return (
                        None,
                        "Confirmation must be done by the member; "
                        "it cannot be set on their behalf.",
                    )

            # A seat change is held to the seats the shift has, by the same
            # rule a new assignment is. A null seat is not a change: the column
            # is NOT NULL, so it is refused below like any other required field
            # rather than acknowledged and ignored.
            if update_data.get("position") is not None:
                update_data["position"] = self.resolve_shift_seat(
                    shift, update_data["position"]
                )
                await self._settle_training_seat(
                    shift,
                    update_data,
                    assignment.user_id,
                    organization_id,
                    previous_position=assignment.position,
                )
            elif {"is_training", "training_program_id"} & update_data.keys():
                # An edit of the training fields alone is held to the same
                # rule as a seat change: a member who stays in a training seat
                # stays in its training slot, against their own enrollment
                # (SCH2-66). Close-out's trainee report and the swap rules
                # read these fields.
                settled: Dict[str, Any] = {"position": assignment.position}
                await self._settle_training_seat(
                    shift, settled, assignment.user_id, organization_id
                )
                for key in ("is_training", "training_program_id"):
                    if key in settled:
                        update_data[key] = settled[key]

            reject_null_for_required(
                assignment, update_data, skip=self.PROTECTED_FIELDS
            )

            # A seat change, or bringing a declined/cancelled row back onto the
            # roster, places the member in a seat as surely as a new assignment
            # does, so it is held to the same candidate check: eligibility for
            # the seat, the named-seat cap, leave, time off and overlap. Only
            # the driver rule used to be re-applied here, which left "assign as
            # firefighter, PATCH to officer" open for every other rule, and a
            # declined row revived while somebody else held its seat.
            await self._validate_assignment_edit(
                assignment,
                shift,
                organization_id,
                update_data,
                actor,
                seat_override,
                clearance_override=clearance_override,
                clearance_withheld_from=clearance_withheld_from,
            )
            if self.last_assignment_overrode_seat:
                update_data["notes"] = self._seat_override_notes(
                    override_reason,
                    (
                        update_data["notes"]
                        if "notes" in update_data
                        else assignment.notes
                    ),
                )

            # Re-check qualification when an edit moves someone into the
            # driver seat. Without this, an officer blocked at create time
            # could assign the member as a firefighter and PATCH the position
            # to driver — the same unqualified driver, one request later.
            driver_verdict: Optional[Dict[str, Any]] = None
            if "position" in update_data and self._is_driver_position(
                update_data.get("position"),
                await self._driver_seat_values(organization_id),
            ):
                driver_verdict = await self._check_driver_qualification(
                    user_id=str(assignment.user_id),
                    shift_id=str(assignment.shift_id),
                    organization_id=str(organization_id),
                    position=update_data.get("position"),
                )

            old_status = assignment.assignment_status
            position = assignment.position
            old_seat = (str(assignment.shift_id), str(assignment.user_id))

            for key, value in update_data.items():
                if key not in self.PROTECTED_FIELDS:
                    setattr(assignment, key, value)

            # A decline, a cancellation or a reassignment all take the seat
            # away from the member who held it, and any swap offering it.
            seat_vacated = old_status not in self.INACTIVE_ASSIGNMENT_STATUSES and (
                assignment.assignment_status in self.INACTIVE_ASSIGNMENT_STATUSES
                or (str(assignment.shift_id), str(assignment.user_id)) != old_seat
            )

            await self.db.commit()
            await self.db.refresh(assignment)
            if seat_vacated:
                await self._cancel_swaps_for_vacated_seats(organization_id, [old_seat])
                await self._reload_if_expired(assignment)
            new_seat = (str(assignment.shift_id), str(assignment.user_id))
            if old_status != assignment.assignment_status or new_seat != old_seat:
                if not await self._resync_evaluation_credit(
                    organization_id, {old_seat, new_seat}
                ):
                    await self.db.refresh(assignment)

            # Fire decline notification if status changed to declined
            new_status = assignment.assignment_status
            if (
                old_status != AssignmentStatus.DECLINED
                and new_status == AssignmentStatus.DECLINED
            ):
                await self._notify_shift_decline(
                    shift_id=assignment.shift_id,
                    user_id=assignment.user_id,
                    position=str(position or ""),
                    organization_id=organization_id,
                    action="declined",
                )

            # The crew-board position editor seats drivers through this path.
            # An approved exception carries operating restrictions ("no
            # emergency response"), and an officer who never sees them is
            # relying on a control that did not reach them.
            self.last_assignment_warnings = (driver_verdict or {}).get("warnings") or []

            await self._sync_outreach_rsvps(assignment.shift_id, organization_id)
            return assignment, None
        except CodedValueError:
            # A curated business refusal (e.g. the driver qualification
            # block). Re-raise so the endpoint can surface its support code
            # instead of flattening it into an anonymous 400.
            await self.db.rollback()
            raise
        except Exception as e:
            await self.db.rollback()
            return None, self._seating_failure(e)

    async def _validate_assignment_edit(
        self,
        assignment: ShiftAssignment,
        shift: Shift,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
        actor: SignupActor,
        seat_override: Optional[bool] = None,
        *,
        clearance_override: Optional[bool] = None,
        clearance_withheld_from: Optional[str] = None,
    ) -> None:
        """Run the candidate check for an edit that places the member in a seat.

        Raises ValueError with the refusal, which ``update_assignment`` returns
        as its error. An edit that leaves the row inactive, or changes only its
        notes or training fields, places nobody and is not checked.
        """
        requested = update_data.get("assignment_status", assignment.assignment_status)
        new_status = AssignmentStatus(getattr(requested, "value", requested))
        if new_status in self.INACTIVE_ASSIGNMENT_STATUSES:
            return
        reactivated = assignment.assignment_status in self.INACTIVE_ASSIGNMENT_STATUSES
        new_position = update_data.get("position")
        seat_changed = bool(new_position) and (
            str(new_position).lower() != str(assignment.position or "").lower()
        )
        if not (reactivated or seat_changed):
            return
        error = await self._validate_assignment_candidate(
            organization_id=organization_id,
            shift=shift,
            user_id=assignment.user_id,
            position=new_position or assignment.position,
            exclude_assignment_ids={str(assignment.id)},
            # The records path can still correct a cancelled roster.
            require_mutable=actor != SignupActor.MANAGER,
            enforce_position_eligibility=True,
            roster_record=actor == SignupActor.MANAGER,
            seat_override=seat_override,
            # An edit from the roster is the officer's, as an assignment is.
            trainer_waived=True,
            clearance_override=clearance_override,
            clearance_withheld_from=clearance_withheld_from,
        )
        if error:
            raise ValueError(error)

    @classmethod
    def clearance_seat(cls, shift: Shift, position: Any) -> str:
        """The seat whose medical clearance ``position`` is held to, casefolded.

        A training seat answers for the seat it trains for (owner decision,
        2026-12-15, SCH2-73); every other seat for itself.
        """
        seat = cls.training_seat_on_shift(shift, position) or getattr(
            position, "value", position
        )
        return str(seat or "").strip().casefold()

    async def clearance_gated_seats(
        self,
        user_id: Any,
        organization_id: UUID | str,
        shifts: Sequence[Any],
        eligible: Mapping[str, Sequence[str]],
    ) -> Dict[str, Set[str]]:
        """shift id -> seats in ``eligible`` this member is not cleared to take.

        What the member's own signup picker takes out of its offer (owner
        decision, 2026-12-15, SCH2-74), so they are not shown a seat whose
        only outcome is the refusal in ``_medical_clearance_refusal``. Asked
        of the caller about themselves only; empty unless the department
        blocks on clearance.
        """
        enforcement, marked = await load_medical_clearance_rule(
            self.db, organization_id
        )
        if enforcement != "block" or not marked:
            return {}
        asked: Dict[str, Set[str]] = {}
        dates: Dict[str, Any] = {}
        for shift in shifts:
            seats = {
                str(seat).casefold()
                for seat in eligible.get(str(shift.id)) or ()
                if self.clearance_seat(shift, seat) in marked
            }
            if seats:
                asked[str(shift.id)] = seats
                dates[str(shift.id)] = shift.shift_date
        if not asked:
            return {}

        from app.services.medical_screening_service import (
            DUTY_NOT_CLEARED,
            MedicalScreeningService,
        )

        screening = MedicalScreeningService(self.db)
        # Clearance is graded on each shift's own date, as signup grades it.
        uncleared = set()
        for day in set(dates.values()):
            states = await screening.duty_clearance(
                str(organization_id), [str(user_id)], as_of=day
            )
            if states.get(str(user_id)) == DUTY_NOT_CLEARED:
                uncleared.add(day)
        return {
            shift_id: seats
            for shift_id, seats in asked.items()
            if dates[shift_id] in uncleared
        }

    async def _medical_clearance_refusal(
        self,
        organization_id: UUID | str,
        shift: Shift,
        user_id: Any,
        position_value: Any,
        *,
        clearance_override: Optional[bool],
        self_service: bool,
        clearance_withheld_from: Optional[str] = None,
    ) -> Optional[str]:
        """Refuse a seat the member is not medically cleared to take, under block.

        The seat must be one the department marked, or a training seat for one
        (owner decision, 2026-12-15), and enforcement must be on. Clearance is graded on the shift's date by the requirements
        marked required for duty, grace periods included, so the same answer
        the member's own physicals page gives decides it. A member no such
        requirement applies to has nothing to meet and is seated (owner
        decision, 2026-12-14). Warn seats anyone: what it warns about is shown
        only to the medical screening people, by the clearance endpoint.

        No refusal here names medical screening. It reaches schedulers who may
        not see members' medical status, so it says only that the member does
        not meet the seat's requirement.

        Wording alone does not hide it from someone who asks on purpose: an
        assigner could seat any member, see whether it is refused, and remove
        them. So a caller who may not see clearance (``clearance_withheld_from``,
        set by the endpoint for anyone without ``scheduling.manage`` or
        ``medical_screening.view``) is refused every gated seat for another
        member, before clearance is read, and learns nothing about who would
        have passed (owner decision, 2026-12-14).
        """
        enforcement, seats = await load_medical_clearance_rule(self.db, organization_id)
        seat_key = self.clearance_seat(shift, position_value)
        if enforcement != "block" or seat_key not in seats:
            return None
        if clearance_withheld_from is not None and str(user_id) != str(
            clearance_withheld_from
        ):
            seat = position_label(
                seat_key, await department_seat_labels(self.db, organization_id)
            )
            return (
                f"Only a scheduling manager can seat another member in the "
                f"{seat} seat."
            )

        from app.services.medical_screening_service import (
            DUTY_NOT_CLEARED,
            MedicalScreeningService,
        )

        states = await MedicalScreeningService(self.db).duty_clearance(
            str(organization_id), [str(user_id)], as_of=shift.shift_date
        )
        if states.get(str(user_id)) != DUTY_NOT_CLEARED:
            return None
        if clearance_override:
            self.last_assignment_overrode_clearance = True
            return None
        seat = position_label(
            seat_key, await department_seat_labels(self.db, organization_id)
        )
        if self_service:
            return (
                f"You do not currently meet a requirement the department set "
                f"for the {seat} seat, so you cannot take it. An officer can "
                f"tell you what is needed."
            )
        if clearance_override is False:
            raise CodedValueError(
                f"This member does not currently meet a requirement the "
                f"department set for the {seat} seat. A scheduling manager can "
                f"seat them anyway with an override and a reason, which is "
                f"recorded in the audit log.",
                error_code=ErrorCode.SCHED_SEAT_REQUIREMENT_NOT_MET,
            )
        return (
            f"This member does not currently meet a requirement the department "
            f"set for the {seat} seat."
        )

    async def _not_in_training_refusal(
        self, organization_id: UUID | str, training_base: str
    ) -> str:
        """Why a member outside the program cannot take its training seat."""
        seat = position_label(
            training_base,
            await department_seat_labels(self.db, organization_id),
        )
        return (
            f"Member is not enrolled in an active training program "
            f"for the {seat} seat, so they cannot take its training seat"
        )

    async def _settle_training_seat(
        self,
        shift: Shift,
        data: Dict[str, Any],
        user_id: Any,
        organization_id: UUID | str,
        previous_position: Any = None,
    ) -> None:
        """Make an assignment's training fields agree with the seat it names.

        A member in a training seat is in a training slot by definition, so
        ``is_training`` is set here rather than left to each caller: the
        trainee-report requirement at closeout, and the swap and trade rules,
        all read that flag. The program is filled in from the member's own
        active enrollment in the program for this seat, whatever program the
        caller named: finalization drafts the trainee's report against the
        stored program, and a member enrolled in two programs would otherwise
        have a driver-training shift filed against their officer enrollment
        because the wrong one was picked on the form.

        Leaving a training seat for one of the crew's ends the training slot,
        unless the same edit says otherwise.
        """
        position = data.get("position")
        if not position:
            return
        base = self.training_seat_on_shift(shift, position)
        if base is None:
            if (
                previous_position is not None
                and self.training_seat_on_shift(shift, previous_position) is not None
                and "is_training" not in data
            ):
                data["is_training"] = False
                data.setdefault("training_program_id", None)
                data.setdefault("training_evaluator_id", None)
            return
        data["is_training"] = True
        if user_id:
            # Imported here: the eligibility service imports this module.
            from app.services.shift_eligibility_service import (
                ShiftEligibilityService,
            )

            programs = await ShiftEligibilityService(
                self.db
            ).get_training_seat_programs(str(user_id), str(organization_id))
            program_id = programs.get(base.casefold())
            if program_id:
                data["training_program_id"] = program_id

    async def _trainer_seats(
        self, organization_id: UUID | str, shifts: Sequence[Any]
    ) -> Dict[str, Set[str]]:
        """shift id -> the seats (casefolded) that are a designated trainer's.

        A seat is a trainer's from the moment the shift has a training seat
        for it, trainee or no trainee (owner decision, 2026-12-11; it used to
        wait for a trainee to sign up), and only where the department has
        named a trainer card for that seat. Read from the shift itself, so a
        caller that holds the shift's row lock decides on what is committed.

        A shift with no training seat costs no query.
        """
        listed: Dict[str, Set[str]] = {}
        for shift in shifts:
            seats = {
                seat["position"].casefold()
                for seat in normalize_training_positions(
                    getattr(shift, "training_positions", None)
                )
                if self.training_seat_on_shift(
                    shift, training_seat_token(seat["position"])
                )
                is not None
            }
            if seats:
                listed[str(shift.id)] = seats
        if not listed:
            return {}
        cards = await load_trainer_cards(self.db, organization_id)
        governed = {
            shift_id: {seat for seat in seats if seat in cards}
            for shift_id, seats in listed.items()
        }
        return {shift_id: seats for shift_id, seats in governed.items() if seats}

    async def training_trainer_status(
        self, organization_id: UUID | str, shifts: Sequence[Any]
    ) -> Dict[str, Dict[str, Optional[str]]]:
        """shift id -> seat -> the trainer in it, for seats that are a trainer's.

        A seat appears while the shift has a training seat for it and the
        department has named its trainer card (``_trainer_seats``). Its value
        is the user id of the designated trainer in the real seat, or None
        when that seat is empty or held by a member without the trainer card:
        the "trainer needed" state the roster flags. Where several members
        hold the seat, the first seated trainer is the one named.
        """
        with_trainees = await self._trainer_seats(organization_id, shifts)
        if not with_trainees:
            return {}
        # Imported here: the eligibility service imports this module.
        from app.services.shift_eligibility_service import ShiftEligibilityService

        eligibility = ShiftEligibilityService(self.db)
        by_id = {str(shift.id): shift for shift in shifts}
        rows = await self.db.execute(
            select(
                ShiftAssignment.shift_id,
                ShiftAssignment.user_id,
                ShiftAssignment.position,
            )
            .where(
                ShiftAssignment.shift_id.in_(list(with_trainees)),
                ShiftAssignment.organization_id == str(organization_id),
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                ),
            )
            .order_by(ShiftAssignment.created_at)
        )
        status: Dict[str, Dict[str, Optional[str]]] = {
            shift_id: {seat: None for seat in seats}
            for shift_id, seats in with_trainees.items()
        }
        for shift_id, user_id, position in rows.all():
            seat = str(getattr(position, "value", position) or "").casefold()
            seats = status.get(str(shift_id), {})
            if seat not in seats or seats[seat] is not None or not user_id:
                continue
            if await eligibility.holds_trainer_card(
                str(user_id), str(organization_id), seat, by_id[str(shift_id)]
            ):
                seats[seat] = str(user_id)
        return status

    async def trainer_gated_seats(
        self, user_id: Any, organization_id: UUID | str, shifts: Sequence[Any]
    ) -> Dict[str, Set[str]]:
        """shift id -> seats this member cannot claim for want of the trainer card.

        What a signup picker takes out of its offer, so the member is not
        shown a button whose only outcome is the refusal in
        ``_validate_assignment_candidate``.
        """
        with_trainees = await self._trainer_seats(organization_id, shifts)
        if not with_trainees:
            return {}
        from app.services.shift_eligibility_service import ShiftEligibilityService

        eligibility = ShiftEligibilityService(self.db)
        by_id = {str(shift.id): shift for shift in shifts}
        gated: Dict[str, Set[str]] = {}
        for shift_id, seats in with_trainees.items():
            for seat in seats:
                if not await eligibility.holds_trainer_card(
                    str(user_id), str(organization_id), seat, by_id[shift_id]
                ):
                    gated.setdefault(shift_id, set()).add(seat)
        return gated

    async def _trainable_seat(
        self, shift: Shift, organization_id: UUID | str, position: Any
    ) -> str:
        """The seat a training seat may be opened for, or ``UnknownSeatError``.

        A built-in seat, one the shift carries, or one the department has
        defined — the same vocabulary a standing claim is held to. A training
        token is refused: there is no training seat for a training seat.
        """
        crew_seats = [
            slot.get("position") for slot in self.normalize_positions(shift.positions)
        ]
        seat = resolve_department_seat(
            position,
            [*crew_seats, *await self.department_seat_names(organization_id)],
        )
        if training_seat_base(seat) is not None or (
            len(training_seat_token(seat)) > SEAT_NAME_MAX_LENGTH
        ):
            raise UnknownSeatError(
                f"'{seat}' cannot have a training seat. Choose one of the "
                "shift's own seats, such as Driver/Operator or Officer."
            )
        return seat

    async def _trainee_counts(
        self,
        shift: Shift,
        organization_id: UUID | str,
        exclude_assignment_id: Optional[str] = None,
    ) -> Dict[str, int]:
        """Training-seat token (casefolded) -> members seated in it.

        A locking read, for the reason given in
        ``_validate_assignment_candidate``: the caller holds the shift row
        lock, and a plain SELECT would still answer from a snapshot taken
        before a concurrent signup committed.
        """
        tokens = self._training_tokens(shift)
        if not tokens:
            return {}
        query = (
            select(ShiftAssignment.id, ShiftAssignment.position)
            .where(
                ShiftAssignment.shift_id == str(shift.id),
                ShiftAssignment.organization_id == str(organization_id),
                ShiftAssignment.position.in_(tokens),
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                ),
            )
            .with_for_update()
        )
        counts: Dict[str, int] = {}
        for assignment_id, position in (await self.db.execute(query)).all():
            if exclude_assignment_id and str(assignment_id) == exclude_assignment_id:
                continue
            key = str(getattr(position, "value", position)).casefold()
            counts[key] = counts.get(key, 0) + 1
        return counts

    async def _fitted_training_seats(
        self,
        shift: Shift,
        organization_id: UUID | str,
        positions: List[Any],
        leaving: Optional[Set[str]] = None,
    ) -> Tuple[List[Dict[str, str]], Optional[str]]:
        """The training seats asked for, as they are stored, or a refusal.

        Each one has to have a seat on the apparatus: a spare one, or the crew
        seat it names in ``in_place_of``. The seat being trained for is never
        the last of its name to be given up, because the qualified member the
        trainee rides beside sits in it. ``leaving`` are assignments about to
        move out of the crew, so not counted in it.
        """
        requested = normalize_training_positions(positions)
        if len(requested) > MAX_TRAINING_SEATS:
            return (
                [],
                f"A shift can carry at most {MAX_TRAINING_SEATS} training seats",
            )
        slots = self.normalize_positions(shift.positions)
        seats: List[Dict[str, str]] = []
        for entry in requested:
            seat = {
                "position": await self._trainable_seat(
                    shift, organization_id, entry["position"]
                )
            }
            if entry.get("in_place_of"):
                seat["in_place_of"] = entry["in_place_of"]
            seats.append(seat)
        labels = await department_seat_labels(self.db, organization_id)

        for seat, used in zip(seats, given_up_seats(seats, slots)):
            asked = seat.get("in_place_of")
            if asked and used is None:
                return (
                    [],
                    f"The shift has no {position_label(asked, labels)} seat "
                    "left for the trainee to use",
                )
        left = {
            str(slot.get("position") or "").casefold()
            for slot in crew_slots_left(slots, seats)
        }
        crew = {str(slot.get("position") or "").casefold() for slot in slots}
        for seat in seats:
            name = seat["position"].casefold()
            if name in crew and name not in left:
                label = position_label(seat["position"], labels)
                return (
                    [],
                    f"The {label} seat is for the qualified member beside the "
                    "trainee. Choose another seat for the trainee to use.",
                )

        balance = await self._shift_seat_balance(
            shift,
            organization_id,
            seats,
            (0 if slots else await self._crew_aboard(shift, organization_id, leaving)),
        )
        # Taking a training seat off is always allowed: it never adds a rider.
        fewer = len(seats) < len(
            normalize_training_positions(getattr(shift, "training_positions", None))
        )
        if seats and not fewer and balance is not None and balance < 0:
            on_spares = sum(name is None for name in given_up_seats(seats, slots))
            if slots and balance + on_spares < 0:
                # The crew alone overfills the apparatus, so no choice of
                # crew seat would help.
                return (
                    [],
                    "This shift has more crew seats than the apparatus has seats. "
                    "Take a crew seat off the shift, or correct the apparatus's "
                    "seating capacity, before adding a trainee.",
                )
            if not slots:
                return (
                    [],
                    "Every seat on the apparatus is needed for the crew, so there "
                    "is none for a trainee. Lower the shift's minimum staffing or "
                    "take a member off the shift first.",
                )
            return (
                [],
                "The apparatus has no spare seat for a trainee. Choose which crew "
                "seat the trainee uses.",
            )
        return seats, None

    async def _crew_aboard(
        self,
        shift: Shift,
        organization_id: UUID | str,
        excluded: Optional[Set[str]] = None,
    ) -> int:
        """Members on the shift in a crew seat. A locking read (Pitfall #27)."""
        if not shift.id:
            return 0
        rows = await self.db.execute(
            select(ShiftAssignment.id, ShiftAssignment.position)
            .where(
                ShiftAssignment.shift_id == str(shift.id),
                ShiftAssignment.organization_id == str(organization_id),
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                ),
            )
            .with_for_update()
        )
        return sum(
            str(assignment_id) not in (excluded or set())
            and self.training_seat_on_shift(shift, position) is None
            for assignment_id, position in rows.all()
        )

    async def _free_given_up_seats(
        self,
        shift: Shift,
        organization_id: UUID | str,
        seats: List[Dict[str, str]],
        remove_assignment_id: Optional[UUID | str],
        labels: Mapping[str, str],
    ) -> Tuple[Optional[ShiftAssignment], Optional[str]]:
        """The member who has to leave a given-up seat, or a refusal.

        ``(None, None)`` when every seat the trainees use is already empty.
        A locking read, for the reason given in ``_trainee_counts``.
        """
        slots = self.normalize_positions(shift.positions)
        given_up = {
            name.casefold(): name for name in given_up_seats(seats, slots) if name
        }
        if not given_up:
            return None, None
        left: Dict[str, int] = {}
        for slot in crew_slots_left(slots, seats):
            name = str(slot.get("position") or "").casefold()
            left[name] = left.get(name, 0) + 1
        rows = await self.db.execute(
            select(ShiftAssignment)
            .where(
                ShiftAssignment.shift_id == str(shift.id),
                ShiftAssignment.organization_id == str(organization_id),
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                ),
            )
            .with_for_update()
        )
        holders: Dict[str, List[ShiftAssignment]] = {}
        for row in rows.scalars().all():
            name = str(getattr(row.position, "value", row.position) or "").casefold()
            holders.setdefault(name, []).append(row)

        removed: Optional[ShiftAssignment] = None
        for name, seat in given_up.items():
            over = len(holders.get(name, [])) - left.get(name, 0)
            if over <= 0:
                continue
            leaver = next(
                (
                    row
                    for row in holders[name]
                    if str(row.id) == str(remove_assignment_id)
                ),
                None,
            )
            if over > 1 or leaver is None or removed is not None:
                return None, (
                    f"Every {position_label(seat, labels)} seat is taken. Choose "
                    "the member who gives up their seat to the trainee."
                )
            removed = leaver
        return removed, None

    async def set_training_seats(
        self,
        shift_id: UUID | str,
        organization_id: UUID | str,
        positions: List[Any],
        actor: SignupActor = SignupActor.MANAGER,
        remove_assignment_id: Optional[UUID | str] = None,
        removed_by: UUID | str | None = None,
    ) -> Tuple[Optional[Shift], Optional[str]]:
        """Set which training seats a shift carries — what makes it a training shift.

        ``positions`` is the whole list, one entry per training seat, naming
        the seat each trains for; an empty list makes it an ordinary shift
        again. A training seat somebody is sitting in cannot be taken away:
        the request is refused and names the seat, rather than leaving a
        member assigned to a seat the shift no longer has.

        A trainee takes up a seat on the apparatus (owner decision,
        2026-12-22). An entry uses a spare one, or names in ``in_place_of``
        the crew seat the trainee rides in instead. When everybody's seat is
        taken, ``remove_assignment_id`` is the member who gives theirs up: they
        come off the shift in this same transaction and are told, as with any
        other removal by ``removed_by``. A member is never taken off a seat
        that was free.

        Locks the shift row, as every seat-cap decision does (Pitfall #27): a
        candidate signing up for the seat being removed must be serialized
        against the removal.
        """
        try:
            shift = await self.get_shift_by_id(
                shift_id, organization_id, for_update=True
            )
            if not shift:
                return None, "Shift not found"
            if shift.status == ShiftStatus.CANCELLED:
                return None, "Shift was cancelled"
            if locked := await self._roster_locked_error(shift, organization_id, actor):
                return None, locked
            if getattr(shift, "is_outreach", False):
                return (
                    None,
                    "A community outreach signup sheet has no crew seats to "
                    "train for",
                )

            seats, refusal = await self._fitted_training_seats(
                shift, organization_id, positions
            )
            if refusal:
                return None, refusal

            capacity: Dict[str, int] = {}
            for seat in seats:
                token = training_seat_token(seat["position"]).casefold()
                capacity[token] = capacity.get(token, 0) + 1
            labels = await department_seat_labels(self.db, organization_id)
            for token, held in (
                await self._trainee_counts(shift, organization_id)
            ).items():
                if held > capacity.get(token, 0):
                    return (
                        None,
                        f"The {position_label(token, labels)} seat is taken. "
                        f"Move or remove the member in it before taking the "
                        f"seat off the shift.",
                    )

            removed, refusal = await self._free_given_up_seats(
                shift, organization_id, seats, remove_assignment_id, labels
            )
            if refusal:
                return None, refusal
            leaving = (
                (str(removed.user_id), str(removed.position or ""))
                if removed is not None
                else None
            )
            if removed is not None:
                await self.db.delete(removed)

            # A fresh list, never the stored one edited in place (Pitfall #12).
            shift.training_positions = seats or None
            await self.db.commit()
            if leaving:
                await self._after_seat_removed(
                    shift_id, organization_id, *leaving, removed_by
                )
            await self.db.refresh(shift)
            return shift, None
        except CodedValueError:
            await self.db.rollback()
            raise
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def move_to_training_seat(
        self,
        assignment_id: UUID,
        organization_id: UUID | str,
        position: Any,
        actor: SignupActor = SignupActor.MANAGER,
    ) -> Tuple[Optional[ShiftAssignment], Optional[str]]:
        """Move a seated member into the training seat for ``position``.

        The one-step conversion of a shift that is already filled (owner
        decision, 2026-12-10): if the shift has no free training seat for
        ``position`` one is added, and the member's existing assignment is
        moved into it. The assignment row is kept — its confirmation, notes
        and history stay — and the crew seat the member leaves reads as open
        again, because nothing holds it.

        The seat is added and the member moved in one transaction. The move is
        ``update_assignment``'s, so the member is held to everything a new
        assignment to that seat would be (enrollment in the program above
        all); when it is refused the rollback takes the added seat with it,
        and the shift is left exactly as it was.
        """
        try:
            assignment = await self.get_assignment_by_id(assignment_id, organization_id)
            if not assignment:
                return None, "Shift assignment not found"
            shift = await self.get_shift_by_id(
                assignment.shift_id, organization_id, for_update=True
            )
            if shift is None:
                return None, "Shift not found"
            # Asked before a seat is added, not left to update_assignment: its
            # refusal returns without a rollback, which would leave the seat
            # added below flushed into the transaction (SCH2-67).
            if locked := await self._roster_locked_error(shift, organization_id, actor):
                return None, locked
            if getattr(shift, "is_outreach", False):
                return (
                    None,
                    "A community outreach signup sheet has no crew seats to "
                    "train for",
                )
            if assignment.assignment_status in self.INACTIVE_ASSIGNMENT_STATUSES:
                return None, "Member is no longer on this shift"

            seat = await self._trainable_seat(shift, organization_id, position)
            token = training_seat_token(seat)
            current = str(getattr(assignment.position, "value", assignment.position))
            if current.casefold() == token.casefold():
                return None, "Member is already in that training seat"

            trainees = await self._trainee_counts(
                shift, organization_id, exclude_assignment_id=str(assignment.id)
            )
            if trainees.get(token.casefold(), 0) >= self._training_seat_capacity(
                shift, seat
            ):
                seats = normalize_training_positions(
                    getattr(shift, "training_positions", None)
                )
                if len(seats) >= MAX_TRAINING_SEATS:
                    return (
                        None,
                        f"A shift can carry at most {MAX_TRAINING_SEATS} "
                        f"training seats",
                    )
                # A spare seat is used first. On a full apparatus the trainee
                # stays in the seat they are already riding in, which stops
                # being one of the crew's.
                fitted, refusal = await self._fitted_training_seats(
                    shift,
                    organization_id,
                    [*seats, {"position": seat}],
                    leaving={str(assignment.id)},
                )
                if refusal:
                    fitted, own_seat_refusal = await self._fitted_training_seats(
                        shift,
                        organization_id,
                        [*seats, {"position": seat, "in_place_of": current}],
                    )
                    if own_seat_refusal:
                        return None, refusal
                shift.training_positions = fitted
                # Written before update_assignment re-reads the locked row:
                # that read refreshes the object from the database, and an
                # unflushed change would be overwritten by it.
                await self.db.flush()
        except CodedValueError:
            await self.db.rollback()
            raise
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

        return await self.update_assignment(
            assignment_id, organization_id, {"position": token}, actor=actor
        )

    #: Prefixed to an assignment's notes when an officer seats a member in a
    #: custom seat nothing grants. The roster shows it; the audit log has the
    #: rest.
    SEAT_OVERRIDE_NOTE = "[Seated with officer override]"

    @classmethod
    def _seat_override_notes(
        cls, reason: Optional[str], existing: Optional[str]
    ) -> str:
        """The notes an overridden seating is saved with: marker, reason, notes."""
        parts = [cls.SEAT_OVERRIDE_NOTE]
        if reason and reason.strip():
            parts.append(reason.strip())
        if existing and str(existing).strip():
            parts.append(str(existing).strip())
        return " ".join(parts)

    async def _resync_shift_evaluation_credit(
        self, shift_id: UUID | str, organization_id: UUID | str
    ) -> None:
        """Re-sync evaluation credit for a whole shift after its close-out
        state changed, without failing the change.

        Runs after ``finalize_shift`` and ``reopen_shift`` have committed. An
        error here used to reach their ``except`` and be returned as the
        close-out or the reopen failing, although it was saved (the shape
        ``_resync_evaluation_credit`` guards for one seat). Rolled back,
        logged and recorded for the ``evaluation_credit_retry`` task instead;
        the caller refreshes the shift it holds.
        """
        from app.services.shift_evaluation_service import ShiftEvaluationService

        try:
            await ShiftEvaluationService(self.db).sync_credit_for_shift(
                shift_id, organization_id
            )
        except Exception as e:
            await self.db.rollback()
            logger.warning(
                "Could not re-sync evaluation credit for shift {}: {}", shift_id, e
            )
            await record_resync_failure(
                self.db, organization_id, "shift_id", [shift_id]
            )

    async def _resync_evaluation_credit(
        self, organization_id: UUID | str, seats: set
    ) -> bool:
        """A member's evaluation on a shift credits only while they hold a seat
        they worked (ShiftEvaluationService._still_on_crew): re-sync it when
        the seat changes, is marked No-show, or goes.

        Returns False when the re-sync failed and the session was rolled
        back, which expires every row the caller still holds.
        """
        # Imported here: the evaluation service imports this module.
        from app.services.shift_evaluation_service import ShiftEvaluationService

        # Runs after the seat change has committed, like the other follow-ups
        # here. A failure must not be returned as that change's error, or skip
        # the notice and the waiting-list sync that come after it.
        try:
            evaluations = ShiftEvaluationService(self.db)
            for shift_id, user_id in seats:
                await evaluations.sync_credit_for_shift_member(
                    shift_id, user_id, organization_id
                )
        except Exception as e:
            await self.db.rollback()
            logger.warning(
                "Could not re-sync evaluation credit after a seat change: {}", e
            )
            await record_resync_failure(
                self.db, organization_id, "shift_id", {shift for shift, _ in seats}
            )
            return False
        return True

    async def _after_seat_removed(
        self,
        shift_id: UUID | str,
        organization_id: UUID | str,
        user_id: str,
        position: str,
        removed_by: UUID | str | None = None,
    ) -> None:
        """What follows once a member's removal from a shift has committed.

        ``removed_by`` is the signed-in member who did it. The notices say
        "withdrew" for a member giving up their own seat; anybody else taken
        off by an officer is told so themselves.
        """
        await self._cancel_swaps_for_vacated_seats(
            organization_id, [(shift_id, user_id)]
        )
        await self._resync_evaluation_credit(
            organization_id, {(str(shift_id), user_id)}
        )
        await self._notify_shift_decline(
            shift_id=str(shift_id),
            user_id=user_id,
            position=position,
            organization_id=organization_id,
            action=(
                "withdrew"
                if removed_by and str(removed_by) == str(user_id)
                else "removed"
            ),
        )
        if removed_by and str(removed_by) != str(user_id):
            await self._notify_member_removed(
                str(shift_id), user_id, position, organization_id
            )
        await self._sync_outreach_rsvps(
            shift_id, organization_id, removed_user_ids=[user_id]
        )

    async def delete_assignment(
        self,
        assignment_id: UUID,
        organization_id: UUID | str,
        actor: SignupActor = SignupActor.MANAGER,
        removed_by: UUID | str | None = None,
    ) -> Tuple[bool, Optional[str]]:
        """Delete a shift assignment.

        ``removed_by`` is the signed-in member doing it, which decides what
        the notices say: a member giving up their own seat, or somebody else
        taking them off, whom they are then told about. Left out by the sweep
        that releases a departed member's seats.
        """
        try:
            result = await self.db.execute(
                select(ShiftAssignment)
                .where(ShiftAssignment.id == str(assignment_id))
                .where(ShiftAssignment.organization_id == str(organization_id))
            )
            assignment = result.scalar_one_or_none()
            if not assignment:
                return False, "Shift assignment not found"

            signups = ImportedSignupService(self.db)
            matched = await signups.hold_role(str(organization_id), str(assignment_id))
            shift = await self.get_shift_by_id(
                assignment.shift_id, organization_id, for_update=True
            )
            if shift is None:
                return False, "Shift not found"
            if locked := await self._roster_locked_error(shift, organization_id, actor):
                return False, locked

            # Capture info before deletion for notification
            shift_id = assignment.shift_id
            user_id = assignment.user_id
            position = str(assignment.position or "")

            # Imported time that checked them in for this role no longer does.
            for row in matched:
                await signups.unback(row)
            await self.db.delete(assignment)
            await self.db.commit()
            await self._after_seat_removed(
                shift_id, organization_id, str(user_id), position, removed_by
            )
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, str(e)

    async def confirm_assignment(
        self,
        assignment_id: UUID,
        user_id: UUID | str,
        organization_id: UUID | str,
        actor: SignupActor = SignupActor.MANAGER,
    ) -> Tuple[Optional[ShiftAssignment], Optional[str]]:
        """Confirm a shift assignment (by the assigned user).

        organization_id is required and always filtered so a confirmation can
        never cross tenants even if the caller passes a foreign assignment id.
        """
        try:
            query = (
                select(ShiftAssignment)
                .where(ShiftAssignment.id == str(assignment_id))
                .where(ShiftAssignment.user_id == str(user_id))
                .where(ShiftAssignment.organization_id == str(organization_id))
            )
            result = await self.db.execute(query)
            assignment = result.scalar_one_or_none()
            if not assignment:
                return None, "Shift assignment not found or not assigned to you"

            shift = await self.get_shift_by_id(
                assignment.shift_id, organization_id, for_update=True
            )
            if shift is None:
                return None, "Shift not found"
            if locked := await self._roster_locked_error(shift, organization_id, actor):
                return None, locked

            # Confirming affirms a seat the member still holds. From a declined
            # or cancelled row it would put them back on the roster past every
            # check a new seat meets — the seat may have been refilled, the
            # shift cancelled, or time off approved — so a stale Confirm tap is
            # refused rather than honoured. Re-confirming is a no-op.
            if assignment.assignment_status not in (
                AssignmentStatus.ASSIGNED,
                AssignmentStatus.PENDING,
                AssignmentStatus.CONFIRMED,
            ):
                return None, "This assignment is no longer active to confirm"
            if shift.status == ShiftStatus.CANCELLED:
                return None, "Shift was cancelled"
            if assignment.assignment_status == AssignmentStatus.CONFIRMED:
                return assignment, None

            assignment.assignment_status = AssignmentStatus.CONFIRMED
            assignment.confirmed_at = datetime.now(timezone.utc)

            await self.db.commit()
            await self.db.refresh(assignment)

            org_id = organization_id or assignment.organization_id
            if org_id:
                await self._notify_shift_confirmed(
                    assignment=assignment,
                    organization_id=org_id,
                )
                await self.db.commit()

            return assignment, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def decline_assignment(
        self,
        assignment_id: UUID,
        user_id: UUID | str,
        organization_id: UUID | str,
        actor: SignupActor = SignupActor.MANAGER,
    ) -> Tuple[Optional[ShiftAssignment], Optional[str]]:
        """Decline a shift assignment (by the assigned user).

        The mirror of :meth:`confirm_assignment` and self-scoped for the same
        reason: declining is the member's own answer to being rostered, so the
        row is resolved by ``user_id`` as well as id and a foreign assignment
        id can never cross tenants. The general ``update_assignment`` path
        stays officer-only — it is how an officer records a decline on
        somebody's behalf, and it carries edits a member has no business
        making.
        """
        try:
            query = (
                select(ShiftAssignment)
                .where(ShiftAssignment.id == str(assignment_id))
                .where(ShiftAssignment.user_id == str(user_id))
                .where(ShiftAssignment.organization_id == str(organization_id))
            )
            result = await self.db.execute(query)
            assignment = result.scalar_one_or_none()
            if not assignment:
                return None, "Shift assignment not found or not assigned to you"

            # The guards confirm_assignment has. A decline turned a recorded
            # no-show, a cancelled seat, or a seat on a cancelled or finalized
            # shift into DECLINED, and told the officer a seat had opened.
            if assignment.assignment_status == AssignmentStatus.DECLINED:
                return assignment, None
            if assignment.assignment_status not in (
                AssignmentStatus.ASSIGNED,
                AssignmentStatus.PENDING,
                AssignmentStatus.CONFIRMED,
            ):
                return None, "This assignment is no longer active to decline"
            shift = await self.get_shift_by_id(
                assignment.shift_id, organization_id, for_update=True
            )
            if shift is None:
                return None, "Shift not found"
            if shift.status == ShiftStatus.CANCELLED:
                return None, "Shift was cancelled"
            if locked := await self._roster_locked_error(shift, organization_id, actor):
                return None, locked

            already_declined = assignment.assignment_status == AssignmentStatus.DECLINED
            position = assignment.position

            assignment.assignment_status = AssignmentStatus.DECLINED
            # A member who confirmed and then declined must not keep the
            # confirmation timestamp: it records an affirmation they have
            # withdrawn, and the close-out roster reads it.
            assignment.confirmed_at = None

            await self.db.commit()
            await self.db.refresh(assignment)
            # Read once: a follow-up below that fails rolls back, which
            # expires the assignment (see _reload_if_expired).
            shift_id, member_id = assignment.shift_id, assignment.user_id
            await self._cancel_swaps_for_vacated_seats(
                organization_id, [(shift_id, member_id)]
            )

            # Only on the transition, so a repeated tap — or a retry after a
            # dropped response — does not tell the officer twice that this seat
            # opened up. update_assignment guards the same notification the
            # same way.
            if not already_declined:
                await self._notify_shift_decline(
                    shift_id=shift_id,
                    user_id=member_id,
                    position=str(position or ""),
                    organization_id=organization_id,
                    action="declined",
                )

            await self._sync_outreach_rsvps(shift_id, organization_id)
            await self._reload_if_expired(assignment)
            return assignment, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def _sync_outreach_after_swap(
        self,
        organization_id: UUID | str,
        vacated: Sequence[Tuple[Any, Any]],
        joined_shift_ids: Sequence[Any] = (),
    ) -> None:
        """Settle outreach RSVPs after a swap has committed.

        A swap trades a seat by rewriting its ``user_id`` (or ``shift_id``),
        so the member who gave it up has no row left on that shift for the
        sync to read: ``vacated`` names them, ``(shift_id, user_id)`` per seat
        given up. ``joined_shift_ids`` are shifts a member arrived on that
        nobody left. Every shift is synced once; non-outreach shifts are
        skipped inside ``_sync_outreach_rsvps``.
        """
        removed: Dict[str, List[str]] = {}
        for shift_id, user_id in vacated:
            if shift_id:
                users = removed.setdefault(str(shift_id), [])
                if user_id:
                    users.append(str(user_id))
        for shift_id in joined_shift_ids:
            if shift_id:
                removed.setdefault(str(shift_id), [])
        for shift_id, users in removed.items():
            await self._sync_outreach_rsvps(
                shift_id, organization_id, removed_user_ids=users
            )

    async def _sync_outreach_rsvps(
        self,
        shift_id: UUID | str,
        organization_id: UUID | str,
        removed_user_ids: Sequence[str] = (),
    ) -> None:
        """Keep an outreach event's RSVPs in step with its signup sheet.

        Owner decision, 2026-11-20: a member who takes a seat on an outreach
        sheet is going to the event; one who gives it up is not. Called after
        every seat change has committed, from the one place each kind of
        change passes through, so no path is missed. Only outreach sheets are
        looked at, and a failure here never undoes the seat change it follows.
        """
        try:
            is_outreach = await self.db.scalar(
                select(Shift.is_outreach).where(
                    Shift.id == str(shift_id),
                    Shift.organization_id == str(organization_id),
                )
            )
            if not is_outreach:
                # Nothing of its own to sync, but giving up a duty shift can
                # be what lets a member in line elsewhere be seated.
                await self._promote_nearby_waitlists(shift_id, organization_id)
                return
            from app.services.event_staffing_service import (
                promote_after_sync,
                sync_volunteer_rsvps,
            )

            freed_event_id = await sync_volunteer_rsvps(
                self.db, str(shift_id), str(organization_id), removed_user_ids
            )
            await self.db.commit()
            await promote_after_sync(self.db, freed_event_id, str(organization_id))
        except Exception as e:
            await self.db.rollback()
            logger.warning(
                "Could not sync volunteer RSVPs for shift {}: {}", shift_id, e
            )
        await self._promote_sheet_waitlist(shift_id, organization_id)
        await self._promote_nearby_waitlists(shift_id, organization_id)

    async def _refuse_moving_a_sheet_off_its_event(
        self, shift: Shift, organization_id: UUID | str, update_data: Dict[str, Any]
    ) -> Optional[str]:
        """Why this edit may not change when a signup sheet is, or None.

        Owner decision, 2026-12-12: a sheet and the event it staffs are kept
        at the same time. Every check a seat passes, the overlap check above
        all, is made against the sheet's time, and the seat is then recorded
        as an RSVP to the event. Moved apart, a member free at the sheet's
        time was signed up, assigned or seated from the waiting list for an
        event that is when they are not. Changing the event (or the request's
        confirmed date) moves the sheet with it, so that is where the time is
        changed. An edit that leaves the time alone is not looked at, and one
        that puts a sheet back on its event's time is allowed, which is how a
        sheet that already drifted is repaired.
        """
        if getattr(shift, "is_outreach", False) is not True:
            return None
        new_date = update_data.get("shift_date", shift.shift_date)
        new_start = _as_utc(update_data.get("start_time", shift.start_time))
        new_end = _as_utc(update_data.get("end_time", shift.end_time))
        if (
            new_date == shift.shift_date
            and new_start == _as_utc(shift.start_time)
            and new_end == _as_utc(shift.end_time)
        ):
            return None
        from app.services.event_request_service import sheet_owner_times

        owner = await sheet_owner_times(self.db, str(shift.id), str(organization_id))
        if owner is None:
            return None
        noun, start, end = owner
        # The date too: the overlap, leave and time-off checks a seat passes
        # are windowed on ``shift_date``, so a sheet on its event's times but
        # another day's date is checked against the wrong day.
        from app.services.event_request_service import outreach_timezone

        org = await self.db.scalar(
            select(Organization).where(Organization.id == str(organization_id))
        )
        event_day = start.astimezone(outreach_timezone(org)).date()
        if new_start == start and new_end == end and new_date == event_day:
            return None
        return (
            f"This signup sheet follows its {noun}. Change the date and time "
            f"on the {noun} and the sheet moves with it."
        )

    async def _sheet_is_on_its_events_time(
        self, shift: Shift, organization_id: UUID | str
    ) -> bool:
        """Whether a signup sheet is on the time the event it staffs gives it."""
        if not shift.is_outreach:
            return False
        from app.services.event_staffing_service import sheet_event

        event = await sheet_event(self.db, str(shift.id), str(organization_id))
        if event is None:
            return False
        from app.utils.volunteer_setup import owner_setup_minutes, volunteer_arrival

        # A sheet starts when its volunteers arrive to set up, which is the
        # event's start less its setup time.
        return volunteer_arrival(
            event.start_datetime, owner_setup_minutes(event)
        ) == _as_utc(shift.start_time)

    async def _promote_nearby_waitlists(
        self,
        shift_id: UUID | str,
        organization_id: UUID | str,
        near_dates: Optional[Sequence[Any]] = None,
    ) -> None:
        """Try the lines of signup sheets a seat change elsewhere may unblock.

        A member in line who holds an overlapping shift when their seat frees
        is passed over and keeps their place. When they give that shift up,
        nothing has changed on the sheet itself, so its line would stand
        beside an open seat until some unrelated change. Every seat change
        therefore also tries the lines of sheets within a day of the shift
        that changed, the window the overlap rule itself looks at. Promotion
        runs its usual checks; a sheet with no open seat seats nobody.

        ``near_dates`` names the dates to look around when the shift's own
        row cannot say: it was deleted, or it was moved and the date it left
        matters as much as the one it reached.
        """
        if getattr(self, "_promoting_sheet_waitlist", False):
            return
        try:
            from app.models.training import ShiftWaitlistEntry

            dates = [d for d in (near_dates or []) if d is not None]
            if near_dates is None:
                shift_date = await self.db.scalar(
                    select(Shift.shift_date).where(
                        Shift.id == str(shift_id),
                        Shift.organization_id == str(organization_id),
                    )
                )
                dates = [shift_date] if shift_date is not None else []
            if not dates:
                return
            nearby = (
                (
                    await self.db.execute(
                        select(Shift.id)
                        .join(
                            ShiftWaitlistEntry,
                            ShiftWaitlistEntry.shift_id == Shift.id,
                        )
                        .where(
                            Shift.organization_id == str(organization_id),
                            ShiftWaitlistEntry.organization_id == str(organization_id),
                            Shift.id != str(shift_id),
                            or_(
                                *(
                                    Shift.shift_date.between(
                                        day - timedelta(days=1),
                                        day + timedelta(days=1),
                                    )
                                    for day in dates
                                )
                            ),
                        )
                        .distinct()
                    )
                )
                .scalars()
                .all()
            )
        except Exception as e:
            await self.db.rollback()
            logger.warning(
                "Could not look for waiting lists near shift {}: {}", shift_id, e
            )
            return
        for sheet_id in nearby:
            await self._promote_sheet_waitlist(sheet_id, organization_id)

    async def _promote_sheet_waitlist(
        self, shift_id: UUID | str, organization_id: UUID | str
    ) -> None:
        """Seat waiting members in seats a committed change freed.

        Owner decision, 2026-12-12. Reached from ``_sync_outreach_rsvps``, the
        one place every seat change on a signup sheet passes through once it
        has committed, so no way of freeing a seat is missed. Seating a member
        is itself a seat change and comes back here; the flag lets the pass
        already running carry on instead of starting another inside it. A
        failure never undoes the seat change it follows.
        """
        if getattr(self, "_promoting_sheet_waitlist", False):
            return
        self._promoting_sheet_waitlist = True
        # Seating a member runs create_assignment on this same service, which
        # resets what the assignment that led here reported about itself. The
        # endpoint still has to read that (a seat or clearance override is
        # audited from it), so it is put back whatever the promotion did.
        overrode_seat = self.last_assignment_overrode_seat
        deadlocked = self.last_assignment_deadlocked
        overrode_clearance = self.last_assignment_overrode_clearance
        warnings = self.last_assignment_warnings
        try:
            from app.services.sheet_waitlist_service import promote_waitlist

            await promote_waitlist(self, str(shift_id), str(organization_id))
        except Exception as e:
            await self.db.rollback()
            logger.warning(
                "Could not seat the waiting list for shift {}: {}", shift_id, e
            )
        finally:
            self._promoting_sheet_waitlist = False
            self.last_assignment_overrode_seat = overrode_seat
            self.last_assignment_deadlocked = deadlocked
            self.last_assignment_overrode_clearance = overrode_clearance
            self.last_assignment_warnings = warnings

    async def _sync_outreach_credit(
        self, shift_id: UUID | str, organization_id: UUID | str
    ) -> None:
        """Carry an outreach sheet's attendance onto the event it staffs.

        Owner decision, 2026-11-24: time worked on an outreach sheet is
        community outreach, credited through the event, and not shift hours.
        Called after each attendance change has committed. Only outreach
        sheets are looked at, and a failure here never undoes the attendance
        change it follows: the next change, the event's own finalize and the
        officer-run catch-up all run the same compare-and-correct.
        """
        try:
            from app.services.outreach_sheet_credit import sync_sheet_attendance

            await sync_sheet_attendance(self.db, str(shift_id), str(organization_id))
            await self.db.commit()
        except Exception as e:
            logger.warning(
                "Could not credit outreach attendance for shift {}: {}", shift_id, e
            )
            try:
                await self.db.rollback()
            except Exception:
                logger.exception("Rollback after that failure also failed")

    # ============================================
    # Shift Decline / Drop Notifications
    # ============================================

    async def _notify_shift_decline(
        self,
        shift_id: str,
        user_id: str,
        position: str,
        organization_id: UUID | str,
        action: str = "declined",
    ) -> None:
        """Send in-app (and optionally email) notifications when a
        member declines, gives up or is removed from a shift.

        ``action`` is ``declined``, ``withdrew`` or ``removed``.

        Reads ``org.settings["scheduling"]`` to decide who to notify
        and whether to send email.  Failures are logged but never
        propagated.
        """
        try:
            org_result = await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
            org = org_result.scalar_one_or_none()
            if not org:
                return

            sched_cfg = (org.settings or {}).get("scheduling", {})
            if not sched_cfg.get("notify_on_decline", True):
                return

            shift_result = await self.db.execute(
                select(Shift).where(Shift.id == str(shift_id))
            )
            shift = shift_result.scalar_one_or_none()
            if not shift:
                return

            user_result = await self.db.execute(
                select(User).where(User.id == str(user_id))
            )
            declined_user = user_result.scalar_one_or_none()
            user_name = "Unknown"
            if declined_user:
                user_name = declined_user.display_name or "Unknown"

            recipient_ids: set[str] = set()

            if sched_cfg.get("notify_shift_officer", True):
                if shift.shift_officer_id:
                    recipient_ids.add(str(shift.shift_officer_id))

            # An absent key means the schema's default, which is what the
            # settings screen shows a department that never saved it.
            notify_roles = sched_cfg.get(
                "notify_roles", SchedulingNotificationSettings().notify_roles
            )
            if isinstance(notify_roles, list):
                recipient_ids |= await current_holder_ids(
                    self.db, organization_id, notify_roles
                )

            recipient_ids.discard(str(user_id))
            if not recipient_ids:
                return

            shift_date_str = _notice_date(shift.shift_date, "unknown date")
            position_label = _position_label(
                position, await department_seat_labels(self.db, organization_id)
            )
            wording = await shift_wording(self.db, shift)
            # Reads before "the ... position" in the bell and the email alike.
            phrase = {
                "removed": "was removed from",
                "withdrew": "gave up",
            }.get(action, action)
            message = (
                f"{user_name} {phrase} the {position_label} position "
                f"on {wording.dated(shift_date_str)}. "
                f"This position is now open."
            )

            from app.models.email_template import EmailTemplateType
            from app.services.email_template_service import (
                DEFAULT_SHIFT_DECLINE_HTML,
                DEFAULT_SHIFT_DECLINE_SUBJECT,
                DEFAULT_SHIFT_DECLINE_TEXT,
            )

            wants_email = sched_cfg.get("send_email", False)

            await self._send_notification(
                recipient_ids=recipient_ids,
                subject=f"{wording.noun_title} Coverage Needed",
                message=message,
                category="shift_decline",
                organization_id=organization_id,
                action_url=f"/scheduling?shift={shift_id}",
                send_email=wants_email,
                email_kind=EmailKind.SCHEDULING_DUTIES,
                email_cc=sched_cfg.get("cc_emails", []),
                email_template_type="shift_decline",
                email_template=EmailTemplateType.SHIFT_DECLINE,
                email_context={
                    "member_name": user_name,
                    "action": phrase,
                    "position": position_label,
                    "shift_date": shift_date_str,
                    "shift_url": f"{self._frontend_url()}/scheduling?shift={shift_id}",
                    **wording.template_context(),
                },
                email_defaults=(
                    DEFAULT_SHIFT_DECLINE_SUBJECT,
                    DEFAULT_SHIFT_DECLINE_HTML,
                    DEFAULT_SHIFT_DECLINE_TEXT,
                ),
                org=org,
            )

        except Exception as e:
            logger.warning("Shift decline notification failed: {}", e)

    async def _waitlist_seat_email_allowed(
        self,
        user_id: str,
        shift_id: str,
        organization_id: UUID | str,
    ) -> bool:
        """Whether a seat from the waiting list may be emailed to this member.

        Owner decision, 2026-12-12. The email is sent whatever the
        department's assignment-email setting says, so nothing else bounds how
        often it goes out: a seat given up and taken again, round after round,
        would email the same address each time. A member is emailed about a
        given sheet once in ``WAITLIST_SEAT_EMAIL_WINDOW``, and at most
        ``WAITLIST_SEAT_EMAIL_CAP`` times across all sheets in that window.
        Past either limit the seat is still theirs and the in-app notice still
        says so; only the email is withheld.

        Counted from the in-app notices already written, one per promotion
        whether or not it was emailed, so a member who has email switched off
        and one who has it on are counted alike and the limit needs no table
        of its own. Called before this promotion's notice is written.
        """
        since = datetime.now(timezone.utc) - WAITLIST_SEAT_EMAIL_WINDOW
        rows = await self.db.execute(
            select(NotificationLog.notification_metadata).where(
                NotificationLog.organization_id == str(organization_id),
                NotificationLog.recipient_id == str(user_id),
                NotificationLog.channel == "in_app",
                NotificationLog.category == "shift_assignment",
                NotificationLog.subject == WAITLIST_SEAT_SUBJECT,
                NotificationLog.sent_at >= since,
            )
        )
        earlier = [metadata or {} for (metadata,) in rows.all()]
        if len(earlier) >= WAITLIST_SEAT_EMAIL_CAP:
            return False
        return all(
            str(metadata.get("shift_id")) != str(shift_id) for metadata in earlier
        )

    async def _notify_member_removed(
        self,
        shift_id: str,
        user_id: str,
        position: str,
        organization_id: UUID | str,
    ) -> None:
        """Tell a member an officer has taken them off a shift.

        On the settings the assignment notice reads: a department that tells
        members they were assigned leaves them believing it otherwise.
        """
        try:
            org = (
                await self.db.execute(
                    select(Organization).where(Organization.id == str(organization_id))
                )
            ).scalar_one_or_none()
            shift = await self.get_shift_by_id(shift_id, organization_id)
            if org is None or shift is None:
                return
            assign_cfg = (org.settings or {}).get("scheduling_assignment", {})
            end = _as_utc(shift.end_time or shift.start_time)
            # A correction to a shift already over is record keeping, not
            # news about where the member has to be.
            if not assign_cfg.get("notify_on_assignment", True) or (
                end is not None and end < datetime.now(timezone.utc)
            ):
                return
            label = _position_label(
                position, await department_seat_labels(self.db, organization_id)
            )
            wording = await shift_wording(self.db, shift)
            when = wording.dated(_notice_date(shift.shift_date, "unknown date"))
            await self._send_notification(
                recipient_ids={str(user_id)},
                subject=f"Removed From {wording.noun_title}",
                message=(
                    f"You have been taken off the {label} position on {when}. "
                    f"You are no longer expected."
                ),
                category="shift_assignment",
                organization_id=organization_id,
                action_url=f"/scheduling?shift={shift_id}",
                notification_metadata={"shift_id": str(shift_id)},
                send_email=assign_cfg.get("send_email", False),
                email_kind=EmailKind.SHIFT_NOTICES,
                org=org,
            )
            await self.db.commit()
        except Exception as e:
            logger.warning("Shift removal notice failed: {}", e)

    async def _notify_shift_assignment(
        self,
        shift_id: str,
        user_id: str,
        position: str,
        organization_id: UUID | str,
        outreach_role: Optional[str] = None,
        from_waitlist: bool = False,
    ) -> None:
        """Send in-app (and optionally email) notification when a
        member is assigned to a shift.

        ``from_waitlist``: the member was seated from a signup sheet's waiting
        list. The notice says so, and is sent and emailed even where the
        department has assignment notices or their email switched off: those
        settings are about telling a member what they or an officer just did,
        and nobody did this in front of them. Their own email preference
        (``EmailKind.SHIFT_NOTICES``) still decides, and the email is rate
        limited per member (``_waitlist_seat_email_allowed``); the in-app
        notice is not.

        Reads ``org.settings["scheduling_assignment"]`` to decide
        whether to notify and whether to send email.  Failures are
        logged but never propagated.
        """
        try:
            org_result = await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
            org = org_result.scalar_one_or_none()
            if not org:
                return

            assign_cfg = (org.settings or {}).get("scheduling_assignment", {})
            if not from_waitlist and not assign_cfg.get("notify_on_assignment", True):
                return

            shift_result = await self.db.execute(
                select(Shift).where(Shift.id == str(shift_id))
            )
            shift = shift_result.scalar_one_or_none()
            if not shift:
                return

            shift_date_str = _notice_date(shift.shift_date, "unknown date")
            # On an outreach signup sheet the seat is a plain `volunteer` and
            # the job the member actually chose lives on outreach_role. Telling
            # them they are "assigned to the Volunteer position" loses the one
            # thing they picked.
            if outreach_role:
                from app.services.event_request_service import outreach_role_label

                position_label = outreach_role_label(org, outreach_role)
            else:
                position_label = _position_label(
                    position, await department_seat_labels(self.db, organization_id)
                )

            from app.services.scheduled_tasks import resolve_check_templates

            org_tz = ZoneInfo(org.timezone if org.timezone else "America/New_York")

            wording = await shift_wording(self.db, shift)
            if from_waitlist:
                lead_in = (
                    f"A seat opened up, so you are off the waiting list and "
                    f"signed up as {position_label} for "
                    f"{wording.dated(shift_date_str)}"
                )
            elif wording.is_outreach:
                lead_in = (
                    f"You are signed up as {position_label} for "
                    f"{wording.dated(shift_date_str)}"
                )
            else:
                lead_in = (
                    f"You have been assigned to the {position_label} position "
                    f"on {wording.dated(shift_date_str)}"
                )
            message = f"{lead_in}."
            if shift.start_time:
                local_start = shift.start_time.astimezone(org_tz)
                message = f"{lead_in} (starts {local_start.strftime('%H:%M')})."

            checklist_names: list[str] = []
            # A shift whose template names checklists has them whether or not
            # an apparatus is assigned, so the guard admits either.
            if shift.apparatus_id or getattr(shift, "template_id", None):
                templates = await resolve_check_templates(
                    self.db,
                    str(organization_id),
                    str(shift.apparatus_id) if shift.apparatus_id else None,
                    "start_of_shift",
                    shift_template_id=(
                        str(shift.template_id)
                        if getattr(shift, "template_id", None)
                        else None
                    ),
                )
                checklist_names = [t.name for t in templates]

            if checklist_names:
                checklist_list = ", ".join(checklist_names)
                message += f" Equipment checklists to complete: " f"{checklist_list}."

            notif_metadata: dict = {"shift_id": str(shift_id)}
            if shift.start_time:
                notif_metadata["shift_start_time"] = shift.start_time.isoformat()

            from app.models.email_template import EmailTemplateType
            from app.services.email_template_service import (
                DEFAULT_SHIFT_ASSIGNMENT_HTML,
                DEFAULT_SHIFT_ASSIGNMENT_SUBJECT,
                DEFAULT_SHIFT_ASSIGNMENT_TEXT,
            )

            if from_waitlist:
                wants_email = await self._waitlist_seat_email_allowed(
                    user_id, shift_id, organization_id
                )
            else:
                wants_email = assign_cfg.get("send_email", False)

            await self._send_notification(
                recipient_ids={str(user_id)},
                subject=(
                    WAITLIST_SEAT_SUBJECT
                    if from_waitlist
                    else f"New {wording.noun_title} Assignment"
                ),
                message=message,
                category="shift_assignment",
                organization_id=organization_id,
                action_url=f"/scheduling?shift={shift_id}",
                notification_metadata=notif_metadata,
                send_email=wants_email,
                email_kind=EmailKind.SHIFT_NOTICES,
                email_cc=assign_cfg.get("cc_emails", []),
                email_template_type="shift_assignment",
                # A seat from the waiting list is emailed as the message
                # above, in the plain shell: the department's assignment
                # template says the member was assigned, not that a seat
                # opened for them.
                email_template=(
                    None if from_waitlist else EmailTemplateType.SHIFT_ASSIGNMENT
                ),
                email_context={
                    "recipient_name": await self._member_display_name(user_id),
                    "position": position_label,
                    "shift_date": shift_date_str,
                    "shift_start": (
                        shift.start_time.astimezone(org_tz).strftime("%H:%M")
                        if shift.start_time
                        else "See the schedule"
                    ),
                    # <h2>, not <p><strong>: .content h2 is the shell's
                    # section heading, and an injected chunk that opts out of
                    # it does not look like part of the same email.
                    "checklist_html": (
                        "<h2>Equipment checklists</h2>"
                        "<ul>"
                        + "".join(
                            f"<li>{_html.escape(n)}</li>" for n in checklist_names
                        )
                        + "</ul>"
                        if checklist_names
                        else ""
                    ),
                    "checklist_text": (
                        "Equipment checklists to complete: "
                        + ", ".join(checklist_names)
                        if checklist_names
                        else ""
                    ),
                    "shift_url": f"{self._frontend_url()}/scheduling?shift={shift_id}",
                    **wording.template_context(),
                },
                email_defaults=(
                    None
                    if from_waitlist
                    else (
                        DEFAULT_SHIFT_ASSIGNMENT_SUBJECT,
                        DEFAULT_SHIFT_ASSIGNMENT_HTML,
                        DEFAULT_SHIFT_ASSIGNMENT_TEXT,
                    )
                ),
                org=org,
            )

        except Exception as e:
            logger.warning("Shift assignment notification failed: {}", e)

    async def _notify_swap_request(
        self,
        swap_request: ShiftSwapRequest,
        organization_id: UUID | str,
    ) -> None:
        """Notify the target user (or shift officer) about a new swap request."""
        try:
            req_result = await self.db.execute(
                select(User).where(User.id == str(swap_request.requesting_user_id))
            )
            req_user = req_result.scalar_one_or_none()
            req_name = "A member"
            if req_user:
                req_name = req_user.display_name or "A member"

            shift_result = await self.db.execute(
                select(Shift).where(Shift.id == str(swap_request.offering_shift_id))
            )
            offering_shift = shift_result.scalar_one_or_none()
            shift_date_str = _notice_date(
                offering_shift.shift_date if offering_shift else None, "unknown date"
            )

            recipient_ids: set[str] = set()

            if swap_request.target_user_id:
                recipient_ids.add(str(swap_request.target_user_id))
            elif offering_shift and offering_shift.shift_officer_id:
                recipient_ids.add(str(offering_shift.shift_officer_id))

            recipient_ids.discard(str(swap_request.requesting_user_id))
            if not recipient_ids:
                return

            # An open swap is completed by a member picking it up, not by the
            # shift officer's review, so asking them to "review and respond"
            # would send them to an Approve that is not offered (W33-4).
            wording = await shift_wording(self.db, offering_shift)
            action_url = f"/scheduling?shift={swap_request.offering_shift_id}"
            if self._is_open_swap(swap_request):
                message = (
                    f"{req_name} has asked for cover for "
                    f"{wording.dated(shift_date_str)}. "
                    f"Members cleared for the seat can pick it up from "
                    f"their Requests tab; it stays theirs until one does."
                )
            elif swap_request.target_user_id and swap_request.requesting_shift_id:
                wanted = await self.get_shift_by_id(
                    swap_request.requesting_shift_id, organization_id
                )
                wanted_date = _notice_date(
                    wanted.shift_date if wanted else None, "unknown date"
                )
                message = (
                    f"{req_name} asks to exchange {wording.dated(shift_date_str)} "
                    f"for yours on {wanted_date}. Accept or decline it on "
                    f"your Requests tab. If you accept, an officer decides; "
                    f"if you decline, the request is closed."
                )
                action_url = SWAP_REQUESTS_URL
            else:
                message = (
                    f"{req_name} has requested a {wording.swap} "
                    f"for {wording.dated(shift_date_str)}. "
                    f"Please review and respond."
                )

            await self._send_notification(
                recipient_ids=recipient_ids,
                subject=f"{wording.swap_title} Request",
                message=message,
                category="shift_swap",
                organization_id=organization_id,
                action_url=action_url,
            )

        except Exception as e:
            logger.warning("Swap request notification failed: {}", e)

    async def _notify_exchange_accepted(
        self, swap_request: ShiftSwapRequest, organization_id: UUID | str
    ) -> None:
        """Both members agree to an exchange: ask the officers to decide it,
        and tell the member who proposed it.

        The officers are the ones a dropped seat is reported to: the shift's
        own officer and the department's coverage positions."""
        try:
            participants = {
                str(swap_request.requesting_user_id),
                str(swap_request.target_user_id),
            }
            names = await self._get_user_name_map(sorted(participants))
            requester = names.get(str(swap_request.requesting_user_id)) or "A member"
            colleague = names.get(str(swap_request.target_user_id)) or "a colleague"
            offered = await self.get_shift_by_id(
                swap_request.offering_shift_id, organization_id
            )
            wanted = (
                await self.get_shift_by_id(
                    swap_request.requesting_shift_id, organization_id
                )
                if swap_request.requesting_shift_id
                else None
            )
            wording = await shift_wording(self.db, offered)
            offered_date = _notice_date(
                offered.shift_date if offered else None, "unknown date"
            )
            wanted_date = _notice_date(
                wanted.shift_date if wanted else None, "unknown date"
            )

            org = (
                await self.db.execute(
                    select(Organization).where(Organization.id == str(organization_id))
                )
            ).scalar_one_or_none()
            sched_cfg = ((org.settings if org else None) or {}).get("scheduling", {})
            officers = {
                str(shift.shift_officer_id)
                for shift in (offered, wanted)
                if shift is not None and shift.shift_officer_id
            }
            roles = sched_cfg.get(
                "notify_roles", SchedulingNotificationSettings().notify_roles
            )
            if isinstance(roles, list):
                officers |= await current_holder_ids(self.db, organization_id, roles)
            officers -= participants

            if officers:
                await self._send_notification(
                    recipient_ids=officers,
                    subject=f"{wording.swap_title} Request",
                    message=(
                        f"{requester} and {colleague} have agreed to exchange "
                        f"{wording.dated(offered_date)} and {wanted_date}. "
                        f"Approve or deny it on the Requests tab."
                    ),
                    category="shift_swap",
                    organization_id=organization_id,
                    action_url=SWAP_REQUESTS_URL,
                )
            await self._send_notification(
                recipient_ids={str(swap_request.requesting_user_id)},
                subject=f"{colleague} accepted your {wording.swap}",
                message=(
                    f"{colleague} agreed to exchange {wording.dated(offered_date)} "
                    f"for {wanted_date}. An officer decides it next; both "
                    f"rosters stay as they are until then."
                ),
                category="shift_swap",
                organization_id=organization_id,
                action_url=SWAP_REQUESTS_URL,
            )
        except Exception as e:
            logger.warning("Accepted exchange notification failed: {}", e)

    async def _notify_swap_reviewed(
        self,
        swap_request: ShiftSwapRequest,
        organization_id: UUID | str,
        status: SwapRequestStatus,
    ) -> None:
        """Notify the requesting user about swap approval/denial."""
        try:
            status_label = (
                "approved" if status == SwapRequestStatus.APPROVED else "denied"
            )

            shift_result = await self.db.execute(
                select(Shift).where(Shift.id == str(swap_request.offering_shift_id))
            )
            offering_shift = shift_result.scalar_one_or_none()
            shift_date_str = _notice_date(
                offering_shift.shift_date if offering_shift else None, "unknown date"
            )

            wording = await shift_wording(self.db, offering_shift)
            message = (
                f"Your {wording.swap} request for "
                f"{wording.dated(shift_date_str)} has been {status_label}."
            )

            await self._send_notification(
                recipient_ids={str(swap_request.requesting_user_id)},
                subject=f"Swap Request {status_label.title()}",
                message=message,
                category="shift_swap",
                organization_id=organization_id,
                action_url=f"/scheduling?shift={swap_request.offering_shift_id}",
            )

            # An approved offer or exchange changes the target's roster too,
            # and they did not ask an officer for anything — without this they
            # learn about the new shift from the schedule, if at all.
            if status == SwapRequestStatus.APPROVED and swap_request.target_user_id:
                await self._send_notification(
                    recipient_ids={str(swap_request.target_user_id)},
                    subject=f"{wording.swap_title} Approved",
                    message=(
                        f"A duty officer approved a {wording.swap} involving you "
                        f"for {wording.dated(shift_date_str)}. Check My Shifts for "
                        f"your updated schedule."
                    ),
                    category="shift_swap",
                    organization_id=organization_id,
                    action_url=f"/scheduling?shift={swap_request.offering_shift_id}",
                )

        except Exception as e:
            logger.warning("Swap review notification failed: {}", e)

    async def _notify_shift_confirmed(
        self,
        assignment: ShiftAssignment,
        organization_id: UUID | str,
    ) -> None:
        """Notify the shift officer when a member confirms their assignment."""
        try:
            shift_result = await self.db.execute(
                select(Shift).where(Shift.id == str(assignment.shift_id))
            )
            shift = shift_result.scalar_one_or_none()
            if not shift or not shift.shift_officer_id:
                return

            if str(shift.shift_officer_id) == str(assignment.user_id):
                return

            user_result = await self.db.execute(
                select(User).where(User.id == str(assignment.user_id))
            )
            user = user_result.scalar_one_or_none()
            user_name = "A member"
            if user:
                user_name = user.display_name or "A member"

            shift_date_str = _notice_date(shift.shift_date, "unknown date")
            position_label = _position_label(
                assignment.position,
                await department_seat_labels(self.db, assignment.organization_id),
            )

            wording = await shift_wording(self.db, shift)
            message = (
                f"{user_name} has confirmed the "
                f"{position_label} position "
                f"on {wording.dated(shift_date_str)}."
            )

            await self._send_notification(
                recipient_ids={str(shift.shift_officer_id)},
                subject=f"{wording.noun_title} Assignment Confirmed",
                message=message,
                category="shift_confirmation",
                organization_id=organization_id,
                action_url=f"/scheduling?shift={assignment.shift_id}",
            )

        except Exception as e:
            logger.warning("Shift confirmation notification failed: {}", e)

    async def _notify_time_off_reviewed(
        self,
        time_off: ShiftTimeOff,
        organization_id: UUID | str,
        status: TimeOffStatus,
    ) -> None:
        """Notify the member about their time-off request decision."""
        try:
            if not time_off.user_id:
                return

            status_label = "approved" if status == TimeOffStatus.APPROVED else "denied"

            start_str = _notice_date(time_off.start_date, "unknown")
            end_str = _notice_date(time_off.end_date, "unknown")

            message = (
                f"Your time-off request for "
                f"{start_str} to {end_str} "
                f"has been {status_label}."
            )

            await self._send_notification(
                recipient_ids={str(time_off.user_id)},
                subject=f"Time-Off Request {status_label.title()}",
                message=message,
                category="time_off",
                organization_id=organization_id,
                action_url="/scheduling",
            )

        except Exception as e:
            logger.warning("Time-off review notification failed: {}", e)

    # ============================================
    # Shift Swap Request Management
    # ============================================

    async def _shift_is_over(
        self, shift: Shift, organization_id: UUID | str, *, locked: bool = False
    ) -> bool:
        """Whether a shift has ended, as the open-shift list judges it.

        ``locked`` is for a caller that holds the shift's row: a plain read
        answers from the transaction's snapshot, which predates the lock, and
        would miss an extension committed while this request waited for it.
        """
        settings = (
            await self.db.execute(
                select(Organization.settings).where(
                    Organization.id == str(organization_id)
                )
            )
        ).scalar_one_or_none()
        query = select(Shift.id).where(
            Shift.id == str(shift.id),
            shift_not_over_criteria(settings or {}, datetime.now(timezone.utc)),
        )
        if locked:
            query = query.with_for_update()
        still_on = await self.db.execute(query)
        return still_on.first() is None

    async def create_swap_request(
        self,
        organization_id: UUID | str,
        requesting_user_id: UUID | str,
        swap_data: Dict[str, Any],
    ) -> Tuple[Optional[ShiftSwapRequest], Optional[str]]:
        """Create a new shift swap request.

        The caller-supplied shift/user IDs are untrusted, so each is validated
        against the caller's organization before persisting. Without this a
        member could reference shifts they are not on, or IDs from another
        organization, and have them enter the swap review queue (IDOR).
        """
        try:
            offering_shift_id = swap_data.get("offering_shift_id")
            requesting_shift_id = swap_data.get("requesting_shift_id")
            target_user_id = swap_data.get("target_user_id")

            # The offering shift must exist in the caller's org and the
            # requester must actually hold an assignment on it.
            if not offering_shift_id:
                return None, "Offering shift not found"
            offering_shift = await self.get_shift_by_id(
                offering_shift_id, organization_id
            )
            if not offering_shift:
                return None, "Offering shift not found"

            # A declined or cancelled row is not a seat to offer.
            if (
                await self._active_assignment(
                    organization_id, offering_shift_id, requesting_user_id
                )
                is None
            ):
                return None, "You are not assigned to the offering shift"
            if offering_shift.is_finalized or await self._shift_is_over(
                offering_shift, organization_id
            ):
                return None, "That shift has ended, so its seat cannot be offered"

            # Optional targets must also be in the caller's org, and must be a
            # seat the requester could actually move into: a cancelled shift
            # will not run, and one they are already on cannot be swapped into.
            # Both used to reach the officer's queue as a request no approval
            # could carry out.
            if requesting_shift_id:
                requesting_shift = await self.get_shift_by_id(
                    requesting_shift_id, organization_id
                )
                if not requesting_shift:
                    return None, "Requested shift not found"
                if requesting_shift.status == ShiftStatus.CANCELLED:
                    return None, "The requested shift was cancelled"
                if await self._active_assignment(
                    organization_id, requesting_shift_id, requesting_user_id
                ):
                    return None, "You are already assigned to the requested shift"

            if target_user_id:
                target_user = await self.db.execute(
                    select(User.id)
                    .where(User.id == str(target_user_id))
                    .where(User.organization_id == str(organization_id))
                )
                if target_user.scalar_one_or_none() is None:
                    return None, "Target user not found"

            # A one-way offer to a named colleague is accepted by that colleague
            # alone (respond_to_swap_offer), and accepting is bounded by the
            # member signup deadline. Refused here once that deadline has
            # passed, or the offerer is told it went out and the colleague
            # meets a refusal neither of them can do anything about.
            if target_user_id and not requesting_shift_id:
                if await self.signup_closed_reason(
                    offering_shift, organization_id, SignupActor.MEMBER
                ):
                    return None, (
                        "Signups for this "
                        f"{'event' if offering_shift.is_outreach else 'shift'} "
                        "have closed, so a colleague could no longer accept it. "
                        "Ask a duty officer to reassign your seat."
                    )

            # A two-way exchange is refused here, not left to fail at review:
            # a member must not be able to put an exchange with someone who
            # cannot work their seat in front of the duty officer at all.
            if requesting_shift_id and target_user_id:
                exchange_error = await self._exchange_request_error(
                    organization_id,
                    requesting_user_id,
                    offering_shift,
                    target_user_id,
                    requesting_shift_id,
                )
                if exchange_error:
                    return None, exchange_error

            swap_request = ShiftSwapRequest(
                organization_id=organization_id,
                requesting_user_id=requesting_user_id,
                **swap_data,
            )
            self.db.add(swap_request)
            await self.db.commit()
            await self.db.refresh(swap_request)

            await self._notify_swap_request(
                swap_request=swap_request,
                organization_id=organization_id,
            )
            await self.db.commit()

            if self._is_open_swap(swap_request):
                request_id = str(swap_request.id)
                try:
                    await self.notify_members_of_open_swap(request_id, organization_id)
                except Exception as e:
                    # The request stands whatever the bell does: it is already
                    # committed, and the Requests tab lists it either way.
                    logger.warning(
                        "Open swap notice failed for request {}: {}", request_id, e
                    )
                    await self.db.rollback()
                await self.db.refresh(swap_request)

            return swap_request, None
        except UnknownSeatError:
            await self.db.rollback()
            raise
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def _active_assignment(
        self, organization_id: UUID | str, shift_id: Any, user_id: Any
    ) -> Optional[ShiftAssignment]:
        result = await self.db.execute(
            select(ShiftAssignment).where(
                ShiftAssignment.shift_id == str(shift_id),
                ShiftAssignment.user_id == str(user_id),
                ShiftAssignment.organization_id == str(organization_id),
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                ),
            )
        )
        shift_assignment: Optional[ShiftAssignment] = result.scalars().first()
        return shift_assignment

    async def _qualified_for_seat(
        self, organization_id: UUID | str, user_id: Any, shift: Shift, position: Any
    ) -> bool:
        """Whether a member may work a specific seat, by the signup rule.

        Exchanges deliberately reuse ``get_eligible_positions`` — rank grants,
        qualifications, completed training, EVOC and the department's open
        positions — rather than a ladder of their own. A position a captain's
        rank grants (driver, firefighter, …) is what "that position or higher"
        means here, and a second definition would let a trade allow what
        signup refuses, or the reverse.
        """
        from app.services.shift_eligibility_service import ShiftEligibilityService

        member = (
            await self.db.execute(
                select(User).where(
                    User.id == str(user_id),
                    User.organization_id == str(organization_id),
                )
            )
        ).scalar_one_or_none()
        if member is None:
            return False
        eligible = await ShiftEligibilityService(self.db).get_eligible_positions(
            member, str(organization_id), str(shift.id)
        )
        return self._seat_in(eligible, position)

    @staticmethod
    def _seat_in(eligible: List[str], position: Any) -> bool:
        # A seat with no position is judged the way the candidate check judges
        # a shift with no named seats: any eligibility at all will do.
        position_value = getattr(position, "value", position)
        if not position_value:
            return bool(eligible)
        return str(position_value).lower() in {str(v).lower() for v in eligible}

    #: How far ahead the exchange picker looks, and how many seats it lists.
    #: A trade is arranged weeks out, not months, and the list is read by a
    #: person on a phone.
    EXCHANGE_HORIZON_DAYS = 90
    EXCHANGE_CANDIDATE_LIMIT = 200

    async def get_exchange_candidates(
        self, organization_id: UUID | str, shift_id: UUID, user_id: UUID | str
    ) -> Optional[List[Dict[str, Any]]]:
        """Seats ``user_id`` could exchange their seat on ``shift_id`` for.

        Returns None when the caller holds no active seat on the shift. Lists
        only pairs that pass ``_exchange_qualification_error`` — the caller
        cleared for the other seat, its holder cleared for the caller's — on
        upcoming, open shifts the caller is not already on, held by members
        not already on the caller's shift. Leave, overlap and capacity are
        left to approval, which re-checks everything against live state.
        """
        from app.services.shift_eligibility_service import ShiftEligibilityService

        offering_shift = await self.get_shift_by_id(shift_id, organization_id)
        if offering_shift is None:
            return None
        mine = await self._active_assignment(organization_id, shift_id, user_id)
        if mine is None:
            return None
        if mine.is_training:
            return []
        caller = (
            await self.db.execute(
                select(User).where(
                    User.id == str(user_id),
                    User.organization_id == str(organization_id),
                )
            )
        ).scalar_one_or_none()
        if caller is None:
            return []

        active = ShiftAssignment.assignment_status.notin_(
            self.INACTIVE_ASSIGNMENT_STATUSES
        )
        callers_shifts = select(ShiftAssignment.shift_id).where(
            ShiftAssignment.user_id == str(user_id),
            ShiftAssignment.organization_id == str(organization_id),
            active,
        )
        on_offering_shift = select(ShiftAssignment.user_id).where(
            ShiftAssignment.shift_id == str(shift_id),
            ShiftAssignment.organization_id == str(organization_id),
            active,
        )
        today = await resolve_org_today(self.db, organization_id)
        rows = (
            await self.db.execute(
                select(ShiftAssignment, Shift, User)
                .join(Shift, ShiftAssignment.shift_id == Shift.id)
                .join(User, ShiftAssignment.user_id == User.id)
                .where(
                    ShiftAssignment.organization_id == str(organization_id),
                    Shift.organization_id == str(organization_id),
                    User.organization_id == str(organization_id),
                    active,
                    ShiftAssignment.is_training.is_(False),
                    ShiftAssignment.user_id.notin_(on_offering_shift),
                    Shift.id.notin_(callers_shifts),
                    Shift.status != ShiftStatus.CANCELLED,
                    Shift.is_finalized.is_(False),
                    Shift.shift_date >= today,
                    Shift.shift_date
                    <= today + timedelta(days=self.EXCHANGE_HORIZON_DAYS),
                )
                .order_by(Shift.shift_date, Shift.start_time, User.last_name)
            )
        ).all()
        if not rows:
            return []

        eligibility = ShiftEligibilityService(self.db)
        caller_eligible = await eligibility.get_eligible_positions_bulk(
            caller,
            str(organization_id),
            sorted({str(shift.id) for _, shift, _ in rows}),
        )
        holder_eligible: Dict[str, List[str]] = {}
        results: List[Dict[str, Any]] = []
        for seat, shift, holder in rows:
            if not self._seat_in(caller_eligible.get(str(shift.id), []), seat.position):
                continue
            if str(holder.id) not in holder_eligible:
                holder_eligible[str(holder.id)] = (
                    await eligibility.get_eligible_positions(
                        holder, str(organization_id), str(offering_shift.id)
                    )
                )
            if not self._seat_in(holder_eligible[str(holder.id)], mine.position):
                continue
            results.append(
                {
                    "shift_id": str(shift.id),
                    "shift_date": shift.shift_date,
                    "start_time": shift.start_time,
                    "user_id": str(holder.id),
                    "user_name": holder.full_name,
                    "position": getattr(seat.position, "value", seat.position),
                }
            )
            if len(results) >= self.EXCHANGE_CANDIDATE_LIMIT:
                break
        return results

    async def _exchange_qualification_error(
        self,
        organization_id: UUID | str,
        requester_id: Any,
        offered_seat: ShiftAssignment,
        offering_shift: Shift,
        target_id: Any,
        target_seat: ShiftAssignment,
        requested_shift: Shift,
        *,
        for_reviewer: bool = False,
    ) -> Optional[str]:
        """Why two members cannot trade seats, or None when both qualify.

        Seats stay with their shifts: each member works the *other's* seat
        afterwards, so each must be cleared for the seat they take. A driver
        and an officer exchange only if the driver is also cleared as officer.
        ``for_reviewer`` words the refusal for the duty officer rather than
        for the member asking.

        Each seat must also still be one its shift has: a seat removed from
        the shift since it was filled raises ``UnknownSeatError`` (a 422),
        which no qualification override can waive.
        """
        self.resolve_shift_seat(offering_shift, offered_seat.position)
        self.resolve_shift_seat(requested_shift, target_seat.position)
        labels = await department_seat_labels(self.db, organization_id)
        if not await self._qualified_for_seat(
            organization_id, target_id, offering_shift, offered_seat.position
        ):
            seat = position_label(offered_seat.position, labels) or "offered"
            if for_reviewer:
                return (
                    f"The member asked to exchange is not qualified for the "
                    f"{seat} seat they would take"
                )
            return f"The member you asked is not qualified for your {seat} seat"
        if not await self._qualified_for_seat(
            organization_id, requester_id, requested_shift, target_seat.position
        ):
            seat = position_label(target_seat.position, labels) or "requested"
            if for_reviewer:
                return (
                    f"The requesting member is not qualified for the {seat} "
                    f"seat they would take"
                )
            return f"You are not qualified for their {seat} seat"
        return None

    async def _exchange_request_error(
        self,
        organization_id: UUID | str,
        requester_id: Any,
        offering_shift: Shift,
        target_id: Any,
        requested_shift_id: Any,
    ) -> Optional[str]:
        if str(target_id) == str(requester_id):
            return "You cannot exchange a shift with yourself"
        if str(requested_shift_id) == str(offering_shift.id):
            return "Choose a different shift to exchange for"
        requested_shift = await self.get_shift_by_id(
            requested_shift_id, organization_id
        )
        if requested_shift is None:
            return "Requested shift not found"
        offered_seat = await self._active_assignment(
            organization_id, offering_shift.id, requester_id
        )
        if offered_seat is None:
            return "You are not assigned to the offering shift"
        target_seat = await self._active_assignment(
            organization_id, requested_shift.id, target_id
        )
        if target_seat is None:
            return "That member is not on the shift you asked to exchange for"
        # Same refusal as handing a seat over: a training seat carries the
        # trainee's program and evaluator, which an exchange cannot move.
        if offered_seat.is_training or target_seat.is_training:
            return "A training seat cannot be exchanged"
        return await self._exchange_qualification_error(
            organization_id,
            requester_id,
            offered_seat,
            offering_shift,
            target_id,
            target_seat,
            requested_shift,
        )

    async def get_swap_requests(
        self,
        organization_id: UUID | str,
        status: Optional[SwapRequestStatus] = None,
        user_id: UUID | str | None = None,
        skip: int = 0,
        limit: int = 50,
        *,
        viewer_id: UUID | str | None = None,
        scope: Optional[BoundShiftScope] = None,
    ) -> Tuple[List[ShiftSwapRequest], int]:
        """Get swap requests with optional filtering and pagination.

        Without ``user_id`` this is the officers' list, which an exchange
        joins only once its named colleague has accepted it; one they declined
        first, or that ended unanswered, never does. ``viewer_id``
        keeps the officer's own exchanges on it either way.
        """
        query = select(ShiftSwapRequest).where(
            ShiftSwapRequest.organization_id == str(organization_id)
        )

        if status:
            query = query.where(ShiftSwapRequest.status == status)
        if user_id:
            query = query.where(
                or_(
                    ShiftSwapRequest.requesting_user_id == user_id,
                    ShiftSwapRequest.target_user_id == user_id,
                )
            )
        else:
            reached_officers = ~ShiftSwapRequest.kept_between_members
            query = query.where(
                or_(
                    reached_officers,
                    ShiftSwapRequest.requesting_user_id == str(viewer_id),
                    ShiftSwapRequest.target_user_id == str(viewer_id),
                )
                if viewer_id
                else reached_officers
            )

        if scope is not None:
            query = query.where(scope.swap_criterion())

        # Count
        count_query = select(func.count()).select_from(query.subquery())
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        # Paginated results
        query = (
            query.order_by(
                case(
                    (ShiftSwapRequest.status == SwapRequestStatus.PENDING, 0), else_=1
                ),
                ShiftSwapRequest.created_at.desc(),
                ShiftSwapRequest.id.desc(),
            )
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(query)
        swap_requests = list(result.scalars().all())

        return swap_requests, total

    async def get_swap_requests_for_user(
        self,
        organization_id: UUID | str,
        user_id: UUID | str,
        status: Optional[SwapRequestStatus] = None,
        skip: int = 0,
        limit: int = 50,
        scope: Optional[BoundShiftScope] = None,
    ) -> Tuple[List[ShiftSwapRequest], int]:
        """Get only swaps in which ``user_id`` is a participant.

        Member-facing callers should use this method rather than accepting an
        optional client filter on the organization-wide query.
        """
        return await self.get_swap_requests(
            organization_id,
            status=status,
            user_id=user_id,
            skip=skip,
            limit=limit,
            scope=scope,
        )

    async def get_swap_request_by_id(
        self,
        request_id: UUID,
        organization_id: UUID | str,
        *,
        for_update: bool = False,
    ) -> Optional[ShiftSwapRequest]:
        """Get a swap request by ID"""
        query = (
            select(ShiftSwapRequest)
            .where(ShiftSwapRequest.id == str(request_id))
            .where(ShiftSwapRequest.organization_id == str(organization_id))
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        shift_swap_request: Optional[ShiftSwapRequest] = result.scalar_one_or_none()
        return shift_swap_request

    async def get_swap_request_for_officer(
        self, request_id: UUID, organization_id: UUID | str, viewer_id: UUID | str
    ) -> Optional[ShiftSwapRequest]:
        """One request as the officers' list shows it: an exchange that never
        reached them is found only by a member who is in it."""
        swap_request = await self.get_swap_request_by_id(request_id, organization_id)
        if (
            swap_request is not None
            and swap_request.kept_between_members
            and str(viewer_id)
            not in (
                str(swap_request.requesting_user_id),
                str(swap_request.target_user_id),
            )
        ):
            return None
        return swap_request

    async def get_swap_request_for_user_by_id(
        self, request_id: UUID, organization_id: UUID | str, user_id: UUID | str
    ) -> Optional[ShiftSwapRequest]:
        """Get a swap only when ``user_id`` is its requester or target."""
        result = await self.db.execute(
            select(ShiftSwapRequest)
            .where(ShiftSwapRequest.id == str(request_id))
            .where(ShiftSwapRequest.organization_id == str(organization_id))
            .where(
                or_(
                    ShiftSwapRequest.requesting_user_id == str(user_id),
                    ShiftSwapRequest.target_user_id == str(user_id),
                )
            )
        )
        shift_swap_request: Optional[ShiftSwapRequest] = result.scalar_one_or_none()
        return shift_swap_request

    async def review_swap_request(
        self,
        request_id: UUID,
        organization_id: UUID | str,
        reviewer_id: UUID | str,
        status: SwapRequestStatus,
        reviewer_notes: Optional[str] = None,
        override_qualification: bool = False,
    ) -> Tuple[Optional[ShiftSwapRequest], Optional[str]]:
        """Review a swap against current state under row-level locks.

        An exchange whose members are not both cleared for the seat they would
        take raises ``CodedValueError`` (``SCHED_EXCHANGE_NOT_QUALIFIED``) so
        the screen can offer the override. ``override_qualification`` waives
        only that position check; every other live-state check — leave,
        overlap, capacity, and the EVOC driver block — still applies.

        In a two-person exchange, positions are seats belonging to their shifts,
        so only the two ``user_id`` values change.  In a one-way move, the
        assignment itself moves and its position stays with the member. In a
        one-way targeted offer — a target member and no requested shift — the
        offered seat is handed to the target, exactly as if they had accepted
        it themselves. This is a manager-review workflow, so neither
        participant may perform the review.
        """

        async def reject(message: str) -> Tuple[Optional[ShiftSwapRequest], str]:
            # SELECT ... FOR UPDATE locks live until transaction end.
            await self.db.rollback()
            return None, message

        try:
            request_result = await self.db.execute(
                select(ShiftSwapRequest)
                .where(
                    ShiftSwapRequest.id == str(request_id),
                    ShiftSwapRequest.organization_id == str(organization_id),
                )
                .with_for_update()
            )
            swap_request = request_result.scalar_one_or_none()
            if not swap_request:
                return await reject("Swap request not found")

            if swap_request.status != SwapRequestStatus.PENDING:
                return await reject("Swap request is no longer pending")

            # Seats the approval takes away from the members who held them.
            vacated: List[Tuple[Any, Any]] = []
            waive_eligibility = False

            # Enforce separation of duties before mutating either the request
            # or its assignments. A colleague's own acceptance is
            # respond_to_swap_offer, and stays distinct from this approval.
            if str(reviewer_id) == str(swap_request.requesting_user_id):
                return await reject("Requesters cannot review their own swap requests")
            if swap_request.target_user_id and str(reviewer_id) == str(
                swap_request.target_user_id
            ):
                return await reject(
                    "Target participants cannot officer-review swap requests"
                )
            if swap_request.awaiting_target:
                return await reject(
                    "The member named in this exchange has not accepted it yet. "
                    "It can be approved or denied once they do."
                )

            if status == SwapRequestStatus.APPROVED:
                participant_ids = {
                    str(swap_request.requesting_user_id),
                    *(
                        [str(swap_request.target_user_id)]
                        if swap_request.target_user_id
                        else []
                    ),
                }
                shift_ids = {
                    str(swap_request.offering_shift_id),
                    *(
                        [str(swap_request.requesting_shift_id)]
                        if swap_request.requesting_shift_id
                        else []
                    ),
                }
                shifts_result = await self.db.execute(
                    select(Shift)
                    .where(
                        Shift.id.in_(sorted(shift_ids)),
                        Shift.organization_id == str(organization_id),
                    )
                    .order_by(Shift.id)
                    .with_for_update()
                )
                shifts = {str(item.id): item for item in shifts_result.scalars().all()}
                # Shifts, then members, the order every other seating path
                # takes; both members at once, before either is checked.
                await self._lock_members_for_seating(organization_id, participant_ids)
                offering_shift = shifts.get(str(swap_request.offering_shift_id))
                requested_shift = (
                    shifts.get(str(swap_request.requesting_shift_id))
                    if swap_request.requesting_shift_id
                    else None
                )
                if not offering_shift:
                    return await reject("Offering shift no longer exists")
                if swap_request.requesting_shift_id and not requested_shift:
                    return await reject("Requested shift no longer exists")
                if offering_shift.status == ShiftStatus.CANCELLED:
                    return await reject("Offering shift was cancelled")
                if offering_shift.is_finalized:
                    return await reject("Offering shift was finalized")

                assignments_result = await self.db.execute(
                    select(ShiftAssignment)
                    .where(
                        ShiftAssignment.shift_id.in_(sorted(shift_ids)),
                        ShiftAssignment.organization_id == str(organization_id),
                    )
                    .order_by(ShiftAssignment.id)
                    .with_for_update()
                )
                assignments = assignments_result.scalars().all()
                req_assignment = next(
                    (
                        item
                        for item in assignments
                        if str(item.shift_id) == str(swap_request.offering_shift_id)
                        and str(item.user_id) == str(swap_request.requesting_user_id)
                        and item.assignment_status
                        not in self.INACTIVE_ASSIGNMENT_STATUSES
                    ),
                    None,
                )
                if not req_assignment:
                    return await reject(
                        "Offering assignment was removed after this request was submitted",
                    )

                target_assign = (
                    next(
                        (
                            item
                            for item in assignments
                            if str(item.shift_id)
                            == str(swap_request.requesting_shift_id)
                            and str(item.user_id) == str(swap_request.target_user_id)
                            and item.assignment_status
                            not in self.INACTIVE_ASSIGNMENT_STATUSES
                        ),
                        None,
                    )
                    if swap_request.target_user_id
                    else None
                )
                # A target with no requested shift is an offer of the seat,
                # not an exchange: nothing is traded back, so there is no
                # target assignment to find.
                is_handover = bool(
                    swap_request.target_user_id and not swap_request.requesting_shift_id
                )
                if (
                    swap_request.target_user_id
                    and not is_handover
                    and not target_assign
                ):
                    return await reject(
                        "Requested assignment was removed after this request was submitted",
                    )
                # Same refusal as the member's own accept: a training seat
                # carries the trainee's program and evaluator, and handing it
                # over files that training against someone who may not be in
                # the program. The officer can reassign it from the roster,
                # where the training fields are edited deliberately.
                if is_handover and req_assignment.is_training:
                    return await reject(
                        "A training seat cannot be handed over by approving an "
                        "offer. Reassign it from the shift roster instead."
                    )

                waive_eligibility = False
                if target_assign and requested_shift:
                    qualification_error = await self._exchange_qualification_error(
                        organization_id,
                        swap_request.requesting_user_id,
                        req_assignment,
                        offering_shift,
                        swap_request.target_user_id,
                        target_assign,
                        requested_shift,
                        for_reviewer=True,
                    )
                    if qualification_error and not override_qualification:
                        raise CodedValueError(
                            qualification_error,
                            error_code=ErrorCode.SCHED_EXCHANGE_NOT_QUALIFIED,
                        )
                    waive_eligibility = bool(qualification_error)

                moving_ids = {str(req_assignment.id)}
                if target_assign:
                    moving_ids.add(str(target_assign.id))
                candidates = []
                if is_handover:
                    candidates.append(
                        (
                            offering_shift,
                            swap_request.target_user_id,
                            req_assignment.position,
                            "offering shift",
                        )
                    )
                elif requested_shift:
                    candidates.append(
                        (
                            requested_shift,
                            swap_request.requesting_user_id,
                            (
                                target_assign.position
                                if target_assign
                                else req_assignment.position
                            ),
                            "requested shift",
                        )
                    )
                else:
                    # An open swap is completed by the member who picks it up
                    # (``pick_up_open_swap``), not by approval: there is nobody
                    # to move the seat to, and approving one used to tell the
                    # member "Swap Request Approved" while they were still on
                    # the roster (W33-4). Denying it is still the officer's.
                    return await reject(
                        "An open swap is completed when an eligible member "
                        "picks it up — approving it would move nothing. Deny "
                        "it, or assign cover from the shift roster."
                    )
                if target_assign:
                    candidates.append(
                        (
                            offering_shift,
                            swap_request.target_user_id,
                            req_assignment.position,
                            "offering shift",
                        )
                    )
                for candidate_shift, user_id, position, context in candidates:
                    if waive_eligibility:
                        # Waiving qualifications skips the check that would
                        # refuse this, and it does not put someone back on
                        # the crew.
                        member = await self._read_seating_candidate(
                            organization_id, user_id
                        )
                        if member is not None and self._is_off_the_crew(member):
                            return await reject(self.NO_LONGER_RIDES)
                    error = await self._validate_assignment_candidate(
                        organization_id=organization_id,
                        shift=candidate_shift,
                        user_id=user_id,
                        position=position,
                        exclude_assignment_ids=moving_ids,
                        require_mutable=True,
                        reject_past=True,
                        enforce_position_eligibility=not waive_eligibility,
                        # The reviewer's qualification override is the one
                        # officer decision on this path.
                        trainer_waived=override_qualification,
                        context=context,
                    )
                    if error:
                        return await reject(error)

                # A member arriving on a shift where they hold a declined or
                # cancelled row would hit the one-row-per-member key when the
                # seat is rewritten to them; that row goes first, as
                # create_assignment does (both members on an exchange).
                if target_assign and swap_request.target_user_id:
                    await self._clear_inactive_assignment(
                        swap_request.offering_shift_id,
                        swap_request.target_user_id,
                        organization_id,
                    )
                    # An exchange always names the shift asked for in return;
                    # target_assign was found on it.
                    if swap_request.requesting_shift_id:
                        await self._clear_inactive_assignment(
                            swap_request.requesting_shift_id,
                            swap_request.requesting_user_id,
                            organization_id,
                        )
                    req_assignment.user_id = swap_request.target_user_id
                    target_assign.user_id = swap_request.requesting_user_id
                    self._clear_confirmation(req_assignment)
                    self._clear_confirmation(target_assign)
                    vacated = [
                        (
                            swap_request.offering_shift_id,
                            swap_request.requesting_user_id,
                        ),
                        (
                            swap_request.requesting_shift_id,
                            swap_request.target_user_id,
                        ),
                    ]
                elif is_handover and swap_request.target_user_id:
                    await self._clear_inactive_assignment(
                        swap_request.offering_shift_id,
                        swap_request.target_user_id,
                        organization_id,
                    )
                    req_assignment.user_id = swap_request.target_user_id
                    self._clear_confirmation(req_assignment)
                    vacated = [
                        (
                            swap_request.offering_shift_id,
                            swap_request.requesting_user_id,
                        )
                    ]
                elif requested_shift and swap_request.requesting_shift_id:
                    await self._clear_inactive_assignment(
                        swap_request.requesting_shift_id,
                        swap_request.requesting_user_id,
                        organization_id,
                    )
                    req_assignment.shift_id = swap_request.requesting_shift_id
                    # The same member, but it was the other shift they
                    # confirmed.
                    self._clear_confirmation(req_assignment)
                    vacated = [
                        (
                            swap_request.offering_shift_id,
                            swap_request.requesting_user_id,
                        )
                    ]

            # Deliberately last: no request becomes approved until all live-state
            # validation and assignment mutations have succeeded.
            swap_request.status = status
            swap_request.reviewed_by = str(reviewer_id)
            swap_request.reviewed_at = datetime.now(timezone.utc)
            swap_request.reviewer_notes = reviewer_notes
            # Recorded on the request itself, where anyone reading the
            # Requests tab later sees it; the endpoint also writes an audit
            # event. Only when the override was actually needed.
            if waive_eligibility:
                swap_request.reviewer_notes = (
                    f"{self.QUALIFICATION_OVERRIDE_NOTE} {reviewer_notes or ''}"
                ).strip()
            self.last_review_overrode_qualification = waive_eligibility
            await self.db.commit()
            await self.db.refresh(swap_request)

            await self._notify_swap_reviewed(
                swap_request=swap_request,
                organization_id=organization_id,
                status=status,
            )
            await self.db.commit()
            # Read before the follow-ups: each guards its own failure by
            # rolling back, which expires the request (SCH2-88).
            reviewed_id = swap_request.id
            joined_shift_id = swap_request.requesting_shift_id
            # The members who just moved no longer hold the seats any of their
            # other pending requests offer.
            await self._cancel_swaps_for_vacated_seats(
                organization_id, vacated, exclude_request_id=reviewed_id
            )
            # A one-way move also lands the member on the requested shift,
            # which ``vacated`` (seats given up) does not name.
            await self._sync_outreach_after_swap(
                organization_id,
                vacated,
                joined_shift_ids=(
                    [joined_shift_id] if status == SwapRequestStatus.APPROVED else []
                ),
            )
            await self._reload_if_expired(swap_request)

            return swap_request, None
        except CodedValueError:
            await self.db.rollback()
            raise
        except Exception as e:
            await self.db.rollback()
            return None, self._seating_failure(e)

    @staticmethod
    def _clear_confirmation(assignment: ShiftAssignment) -> None:
        """A seat that moved is unconfirmed until its new holder confirms it
        (owner decision 2026-12-15, SCH2-13): the confirmation on it was the
        previous holder's."""
        if assignment.assignment_status == AssignmentStatus.CONFIRMED:
            assignment.assignment_status = AssignmentStatus.ASSIGNED
        assignment.confirmed_at = None

    async def respond_to_swap_offer(
        self,
        request_id: UUID,
        organization_id: UUID | str,
        responder_id: UUID | str,
        accept: bool,
        note: Optional[str] = None,
    ) -> Tuple[Optional[ShiftSwapRequest], Optional[str]]:
        """The member an offer was made to accepts or declines it themselves.

        Deliberately distinct from ``review_swap_request``, which is the
        manager workflow and refuses participants by design. For a **one-way
        targeted offer** — a member handing their own seat to a named
        colleague, with no shift coming back — accepting completes it, and
        grants no authority anybody lacked: it is exactly equivalent to the
        offerer withdrawing and the accepter signing up, both of which are
        already unprivileged self-service. A two-way exchange moves two
        rosters, so accepting one moves nobody: it sends the request on to
        the manager review, and declining closes it (owner decision
        2026-12-16, SCH2-87).

        A duty officer can also complete an offer of this shape through
        ``review_swap_request``, which hands the seat over the same way; this
        path is how the member it was offered to answers without waiting for
        one.
        """

        async def reject(message: str) -> Tuple[Optional[ShiftSwapRequest], str]:
            # SELECT ... FOR UPDATE locks live until the transaction ends.
            await self.db.rollback()
            return None, message

        try:
            request_result = await self.db.execute(
                select(ShiftSwapRequest)
                .where(
                    ShiftSwapRequest.id == str(request_id),
                    ShiftSwapRequest.organization_id == str(organization_id),
                )
                .with_for_update()
            )
            swap_request = request_result.scalar_one_or_none()
            if not swap_request:
                return await reject("Swap request not found")
            if not swap_request.target_user_id or str(
                swap_request.target_user_id
            ) != str(responder_id):
                return await reject("This offer was not made to you")
            if swap_request.status != SwapRequestStatus.PENDING:
                return await reject("This offer is no longer open")
            if swap_request.requesting_shift_id and accept:
                if swap_request.target_accepted_at is not None:
                    return await reject("You already accepted this exchange")
                offered = await self.get_shift_by_id(
                    swap_request.offering_shift_id, organization_id
                )
                wanted = await self.get_shift_by_id(
                    swap_request.requesting_shift_id, organization_id
                )
                if (
                    offered is None
                    or wanted is None
                    or ShiftStatus.CANCELLED in (offered.status, wanted.status)
                    or await self._exchange_request_error(
                        organization_id,
                        swap_request.requesting_user_id,
                        offered,
                        responder_id,
                        swap_request.requesting_shift_id,
                    )
                ):
                    return await reject(
                        "This exchange can no longer go ahead: one of the "
                        "seats has changed since it was asked for. Decline it "
                        "to close it."
                    )
                swap_request.target_accepted_at = datetime.now(timezone.utc)
                await self.db.commit()
                await self.db.refresh(swap_request)
                await self._notify_exchange_accepted(swap_request, organization_id)
                await self.db.commit()
                await self._reload_if_expired(swap_request)
                return swap_request, None

            if not accept:
                swap_request.status = SwapRequestStatus.DENIED
                swap_request.reviewed_by = str(responder_id)
                swap_request.reviewed_at = datetime.now(timezone.utc)
                swap_request.reviewer_notes = note or "Declined by the member offered."
                await self.db.commit()
                await self.db.refresh(swap_request)
                await self._notify_offer_answered(
                    swap_request, organization_id, accepted=False
                )
                await self.db.commit()
                return swap_request, None

            shift_result = await self.db.execute(
                select(Shift)
                .where(
                    Shift.id == str(swap_request.offering_shift_id),
                    Shift.organization_id == str(organization_id),
                )
                .with_for_update()
            )
            offering_shift = shift_result.scalar_one_or_none()
            if not offering_shift:
                return await reject("That shift no longer exists")

            # Accepting an offer is, as the docstring above says, exactly
            # equivalent to the offerer withdrawing and the accepter signing
            # up. So it is bounded by the same member deadline: without this,
            # a targeted offer is a way to be seated on a shift that already
            # ran, which is the hole the signup window exists to close. The
            # offerer keeps the seat, which is the truthful record — they are
            # who the roster committed.
            window_error = await self.signup_closed_reason(
                offering_shift, organization_id, SignupActor.MEMBER
            )
            if window_error:
                return await reject(window_error)

            assignment_result = await self.db.execute(
                select(ShiftAssignment)
                .where(
                    ShiftAssignment.shift_id == str(swap_request.offering_shift_id),
                    ShiftAssignment.organization_id == str(organization_id),
                    ShiftAssignment.user_id == str(swap_request.requesting_user_id),
                    ShiftAssignment.assignment_status.notin_(
                        self.INACTIVE_ASSIGNMENT_STATUSES
                    ),
                )
                .with_for_update()
            )
            offered_assignment = assignment_result.scalar_one_or_none()
            if not offered_assignment:
                return await reject(
                    "The member who offered this shift is no longer on it"
                )

            # The seat being handed over is excluded from the duplicate and
            # capacity checks: it is being vacated in the same transaction, so
            # counting it would refuse every acceptance on a full crew — which
            # is every crew a member is likely to be offered a seat on.
            error = await self._validate_assignment_candidate(
                organization_id=organization_id,
                shift=offering_shift,
                user_id=swap_request.target_user_id,
                position=offered_assignment.position,
                exclude_assignment_ids={str(offered_assignment.id)},
                require_mutable=True,
                reject_past=True,
                # The member window ran above, so the day-granular check is
                # only the fallback for a shift it could not judge.
                window_checked=True,
                enforce_position_eligibility=True,
                enforce_capacity=True,
                # The member taking the seat reads the refusal.
                self_service=True,
            )
            if error:
                return await reject(error)

            # A training seat carries the trainee's program and the
            # evaluating officer, and shift finalization drafts a completion
            # report from them. Moving only ``user_id`` would file another
            # member's training — against a program they may not be enrolled
            # in, reviewed by an evaluator who never agreed to it. Neither the
            # candidate list nor this path can establish that the recipient
            # belongs in that program, so the offer is refused rather than
            # guessed at.
            if offered_assignment.is_training:
                return await reject(
                    "A training seat cannot be handed over directly. "
                    "Ask a duty officer to reassign it."
                )

            # The recipient's declined or cancelled row on this shift would
            # collide with the seat being rewritten to them.
            await self._clear_inactive_assignment(
                swap_request.offering_shift_id,
                swap_request.target_user_id,
                organization_id,
            )
            offered_assignment.user_id = swap_request.target_user_id
            self._clear_confirmation(offered_assignment)
            swap_request.status = SwapRequestStatus.APPROVED
            swap_request.reviewed_by = str(responder_id)
            swap_request.reviewed_at = datetime.now(timezone.utc)
            swap_request.reviewer_notes = note or "Accepted by the member offered."
            await self.db.commit()
            await self.db.refresh(swap_request)

            await self._notify_offer_answered(
                swap_request, organization_id, accepted=True
            )
            await self.db.commit()
            handed_over = [
                (swap_request.offering_shift_id, swap_request.requesting_user_id)
            ]
            await self._cancel_swaps_for_vacated_seats(
                organization_id, handed_over, exclude_request_id=swap_request.id
            )
            await self._sync_outreach_after_swap(organization_id, handed_over)
            await self._reload_if_expired(swap_request)
            return swap_request, None
        except UnknownSeatError:
            # Not flattened like the other curated refusals: the endpoint
            # answers a seat the shift does not have with a 422 on every path.
            await self.db.rollback()
            raise
        except CodedValueError as exc:
            await self.db.rollback()
            return None, str(exc)
        except Exception as e:
            await self.db.rollback()
            return None, self._seating_failure(e)

    async def _notify_offer_answered(
        self,
        swap_request: ShiftSwapRequest,
        organization_id: UUID | str,
        accepted: bool,
    ) -> None:
        """Tell the offerer what happened to the seat they offered.

        They are the one whose roster just changed — or pointedly did not —
        and until they are told, the honest answer to "am I working Thursday"
        is that they do not know. Failures are logged, never raised: the seat
        has already moved, and losing that to an unsent notice would be worse
        than the notice going missing.
        """
        from app.models.notification import NotificationChannel

        try:
            shift = (
                await self.db.execute(
                    select(Shift).where(Shift.id == str(swap_request.offering_shift_id))
                )
            ).scalar_one_or_none()
            when = (
                shift.shift_date.strftime("%b %d, %Y")
                if shift and shift.shift_date
                else "the shift"
            )
            names = await self._get_user_name_map([str(swap_request.target_user_id)])
            who = names.get(str(swap_request.target_user_id)) or "The member you asked"

            wording = await shift_wording(self.db, shift)
            subject = (
                f"{who} took {wording.yours(when)}"
                if accepted
                else f"{who} turned down {wording.yours(when)}"
            )
            message = (
                f"{who} accepted your offer, so {when} is off your roster."
                if accepted
                else (
                    f"{who} declined your offer for {when}. The {wording.held} "
                    f"is still yours — you can offer it to someone else or "
                    f"release it to the open list."
                )
            )
            self.db.add(
                NotificationLog(
                    id=generate_uuid(),
                    organization_id=str(organization_id),
                    recipient_id=str(swap_request.requesting_user_id),
                    channel=NotificationChannel.IN_APP,
                    category="shift_swap_answered",
                    subject=subject,
                    message=message,
                    action_url="/scheduling?tab=requests",
                    notification_metadata={
                        "shift_id": str(swap_request.offering_shift_id),
                        "swap_request_id": str(swap_request.id),
                        "accepted": accepted,
                    },
                    delivered=True,
                )
            )
            await self._email_swap_expiry(
                organization_id,
                str(swap_request.requesting_user_id),
                subject,
                message,
            )
        except Exception as exc:
            logger.warning(
                "Swap-offer answer notice for {} could not be sent: {}",
                swap_request.requesting_user_id,
                exc,
            )

    #: Prefixed to the reviewer's notes when an officer approves an exchange
    #: whose members are not both qualified for the seats they take.
    QUALIFICATION_OVERRIDE_NOTE = "[Approved with qualification override]"

    #: Recorded on an open swap a member picked up. Shown on the Requests tab.
    OPEN_SWAP_PICKED_UP_NOTE = "Picked up by a member cleared for the seat."

    #: How many open swaps the pickup list shows. Same horizon as the
    #: exchange picker: the list is read by a person on a phone.
    OPEN_SWAP_LIMIT = 100

    @staticmethod
    def _is_open_swap(swap_request: ShiftSwapRequest) -> bool:
        """No member named and no shift asked for in return."""
        return not swap_request.target_user_id and not swap_request.requesting_shift_id

    async def _listable_open_swaps(self, organization_id: UUID | str) -> Any:
        """``(request, shift, offered seat)`` for every open swap on offer.

        The half of the pickup list that does not depend on who is looking:
        pending, open, a non-training seat still held by its offerer, on an
        upcoming shift that is neither cancelled nor finalized. Shared by the
        list (``get_open_swaps_for_member``) and the bell fan-out
        (``notify_members_of_open_swap``) so a member is never told about a
        swap their Requests tab then does not show (Pitfall #29).
        """
        today = await resolve_org_today(self.db, organization_id)
        return (
            select(ShiftSwapRequest, Shift, ShiftAssignment)
            .join(Shift, Shift.id == ShiftSwapRequest.offering_shift_id)
            .join(
                ShiftAssignment,
                and_(
                    ShiftAssignment.shift_id == ShiftSwapRequest.offering_shift_id,
                    ShiftAssignment.user_id == ShiftSwapRequest.requesting_user_id,
                ),
            )
            .where(
                ShiftSwapRequest.organization_id == str(organization_id),
                Shift.organization_id == str(organization_id),
                ShiftAssignment.organization_id == str(organization_id),
                ShiftSwapRequest.status == SwapRequestStatus.PENDING,
                ShiftSwapRequest.target_user_id.is_(None),
                ShiftSwapRequest.requesting_shift_id.is_(None),
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                ),
                ShiftAssignment.is_training.is_(False),
                Shift.status != ShiftStatus.CANCELLED,
                Shift.is_finalized.is_(False),
                Shift.shift_date >= today,
                Shift.shift_date <= today + timedelta(days=self.EXCHANGE_HORIZON_DAYS),
            )
        )

    #: Category of the bell entry an open swap puts in front of eligible
    #: members.
    OPEN_SWAP_NOTICE_CATEGORY = "open_shift_swap"

    async def notify_members_of_open_swap(
        self, swap_request_id: UUID | str, organization_id: UUID | str
    ) -> int:
        """Put a bell entry in front of every member who could pick it up.

        Owner decision 2026-11-01 (W33-4, "Bell entry only"): **in-app only —
        no email, no SMS, no push.** This departs from Pitfall #18's
        email-first rule on purpose: an open swap goes to most of the roster,
        often several a week, and the owner chose less noise over reach,
        accepting that a member who never opens the app can miss one. The
        entries are written straight to ``notification_logs``, the path that
        fans out to nothing else (web push hangs off ``NotificationsService``,
        which this does not use).

        "Could pick it up" is the pickup list's own rule, not a second one
        (Pitfall #29): the swap must be listable (``_listable_open_swaps``),
        and the member must be a current member of this organization, not the
        offerer, not already on the shift, and cleared for the seat by
        ``get_eligible_positions_bulk`` + ``_seat_in`` — exactly what decides
        whether ``get_open_swaps_for_member`` shows it to them.

        Safe to run twice (Pitfall #36). The key is the *seat* — offering
        shift, offerer — and the recipient, held unique on
        ``open_swap_notices``. A retried or double-tapped "Ask for cover"
        creates a second request for the same seat, so a key on the request
        id would tell everyone twice; this one tells each member once. The
        ledger row and the bell entry are written in one transaction, so a
        crash leaves both or neither. Returns how many members were told.
        """
        from sqlalchemy.exc import IntegrityError

        from app.models.shift_swap_notice import OpenSwapNotice
        from app.services.shift_eligibility_service import ShiftEligibilityService

        listed = await self._listable_open_swaps(organization_id)
        row = (
            await self.db.execute(
                listed.where(ShiftSwapRequest.id == str(swap_request_id))
            )
        ).first()
        if row is None:
            return 0
        swap_request, shift, seat = row
        # Plain strings from here on: a rollback below expires the ORM rows.
        offerer_id = str(swap_request.requesting_user_id)
        shift_id = str(shift.id)
        request_id = str(swap_request.id)

        on_shift = select(ShiftAssignment.user_id).where(
            ShiftAssignment.shift_id == shift_id,
            ShiftAssignment.organization_id == str(organization_id),
            ShiftAssignment.assignment_status.notin_(self.INACTIVE_ASSIGNMENT_STATUSES),
        )
        already_told = select(OpenSwapNotice.recipient_id).where(
            OpenSwapNotice.offering_shift_id == shift_id,
            OpenSwapNotice.offered_by_id == offerer_id,
        )
        candidates = (
            (
                await self.db.execute(
                    select(User).where(
                        User.organization_id == str(organization_id),
                        # The pickup list's statuses: a suspended member the
                        # department lets work shifts may pick one up, so is
                        # told of it too -- on an outreach sheet only where
                        # they may attend events as well.
                        User.status.in_(
                            self._swap_statuses(
                                await load_suspension_policy(self.db, organization_id),
                                bool(shift.is_outreach),
                            )
                        ),
                        User.deleted_at.is_(None),
                        User.id != offerer_id,
                        User.id.notin_(on_shift),
                        User.id.notin_(already_told),
                    )
                )
            )
            .scalars()
            .all()
        )
        eligibility = ShiftEligibilityService(self.db)
        recipients: List[str] = []
        for member in candidates:
            eligible = await eligibility.get_eligible_positions_bulk(
                member, str(organization_id), [shift_id]
            )
            if self._seat_in(eligible.get(shift_id, []), seat.position):
                recipients.append(str(member.id))
        if recipients and shift.shift_date is not None:
            # Not a member on leave that day: they are not asked to take
            # shifts, and a pickup during leave is refused (owner decision
            # 2026-12-01).
            away = await MemberLeaveService(self.db).get_active_leaves_for_users(
                str(organization_id), recipients, shift.shift_date, shift.shift_date
            )
            recipients = [rid for rid in recipients if rid not in away]
        if not recipients:
            return 0

        names = await self._get_user_name_map([offerer_id])
        offerer = names.get(offerer_id) or "A member"
        date_str = _notice_date(shift.shift_date, "an upcoming")
        wording = await shift_wording(self.db, shift)
        message = (
            f"{offerer} is looking for cover on {wording.dated(date_str)}, in a "
            "seat you are cleared for. Pick it up from your Requests tab."
        )
        action_url = "/scheduling?tab=requests"

        def write(ids: List[str]) -> None:
            for rid in ids:
                self.db.add(
                    OpenSwapNotice(
                        id=generate_uuid(),
                        organization_id=str(organization_id),
                        offering_shift_id=shift_id,
                        offered_by_id=offerer_id,
                        recipient_id=rid,
                        swap_request_id=request_id,
                    )
                )
                self.db.add(
                    NotificationLog(
                        id=generate_uuid(),
                        organization_id=str(organization_id),
                        recipient_id=rid,
                        channel="in_app",
                        category=self.OPEN_SWAP_NOTICE_CATEGORY,
                        subject=f"Open {wording.held} you can pick up",
                        message=message,
                        action_url=action_url,
                        notification_metadata={
                            "swap_request_id": request_id,
                            "shift_id": shift_id,
                        },
                        delivered=True,
                    )
                )

        write(recipients)
        try:
            await self.db.commit()
        except IntegrityError:
            # Another fan-out for the same seat committed first. Drop what it
            # already told and send the rest, once.
            await self.db.rollback()
            told = set(
                (
                    await self.db.execute(
                        select(OpenSwapNotice.recipient_id).where(
                            OpenSwapNotice.offering_shift_id == shift_id,
                            OpenSwapNotice.offered_by_id == offerer_id,
                        )
                    )
                )
                .scalars()
                .all()
            )
            recipients = [r for r in recipients if r not in told]
            if not recipients:
                return 0
            write(recipients)
            await self.db.commit()
        return len(recipients)

    @staticmethod
    def _swap_statuses(
        policy: SuspensionPolicy, outreach: bool
    ) -> Tuple[UserStatus, ...]:
        """Who may pick up an open swap, by account status. An outreach seat is
        an event RSVP too, so a suspended member needs both switches for it,
        as assignment validation requires."""
        if outreach and not policy.may_attend_events:
            return SuspensionPolicy().shift_statuses()
        return policy.shift_statuses()

    async def get_open_swaps_for_member(
        self, organization_id: UUID | str, user_id: UUID | str
    ) -> List[Dict[str, Any]]:
        """Pending open swaps ``user_id`` is cleared to pick up (W33-4).

        The eligibility rule is the exchange picker's, deliberately: the
        seat's position judged by ``get_eligible_positions`` (rank grants,
        qualifications, completed training, EVOC, open positions) through
        ``_seat_in``. A second definition here would offer a seat the pickup
        then refuses, or hide one it would allow (Pitfall #29).

        Lists only upcoming, open, non-training seats on shifts the member is
        not already on. Leave, overlap and capacity are left to the pickup,
        which re-checks everything against live state under locks.
        """
        member = (
            await self.db.execute(
                select(User).where(
                    User.id == str(user_id),
                    User.organization_id == str(organization_id),
                )
            )
        ).scalar_one_or_none()
        if member is None:
            return []

        active = ShiftAssignment.assignment_status.notin_(
            self.INACTIVE_ASSIGNMENT_STATUSES
        )
        members_shifts = select(ShiftAssignment.shift_id).where(
            ShiftAssignment.user_id == str(user_id),
            ShiftAssignment.organization_id == str(organization_id),
            active,
        )
        listed = await self._listable_open_swaps(organization_id)
        rows = (
            await self.db.execute(
                listed.where(
                    ShiftSwapRequest.requesting_user_id != str(user_id),
                    Shift.id.notin_(members_shifts),
                ).order_by(Shift.shift_date, Shift.start_time, ShiftSwapRequest.id)
            )
        ).all()
        if not rows:
            return []

        from app.services.shift_eligibility_service import ShiftEligibilityService

        eligible = await ShiftEligibilityService(self.db).get_eligible_positions_bulk(
            member,
            str(organization_id),
            sorted({str(shift.id) for _, shift, _ in rows}),
        )
        names = await self._get_user_name_map(
            sorted({str(req.requesting_user_id) for req, _, _ in rows})
        )
        apparatus = await self._get_apparatus_map(
            organization_id,
            sorted(
                {str(shift.apparatus_id) for _, shift, _ in rows if shift.apparatus_id}
            ),
        )
        policy = (
            await load_suspension_policy(self.db, organization_id)
            if is_suspended(member)
            else None
        )
        results: List[Dict[str, Any]] = []
        for req, shift, seat in rows:
            # Counted after eligibility: a page of offers the member cannot
            # take must not hide the later ones they can.
            if len(results) >= self.OPEN_SWAP_LIMIT:
                break
            if not self._seat_in(eligible.get(str(shift.id), []), seat.position):
                continue
            if policy is not None and member.status not in self._swap_statuses(
                policy, bool(shift.is_outreach)
            ):
                continue
            unit = (
                apparatus.get(str(shift.apparatus_id)) if shift.apparatus_id else None
            )
            results.append(
                {
                    "swap_request_id": str(req.id),
                    "shift_id": str(shift.id),
                    "shift_date": shift.shift_date,
                    "start_time": shift.start_time,
                    "end_time": shift.end_time,
                    "position": getattr(seat.position, "value", seat.position),
                    "requesting_user_name": names.get(str(req.requesting_user_id)),
                    "apparatus_label": unit.label if unit else None,
                    "reason": req.reason,
                }
            )
        return results

    async def pick_up_open_swap(
        self,
        request_id: UUID,
        organization_id: UUID | str,
        member_id: UUID | str,
    ) -> Tuple[Optional[ShiftSwapRequest], Optional[str]]:
        """An eligible member takes an open swap; the seat moves to them.

        The open-swap counterpart of ``respond_to_swap_offer``, and bounded the
        same way: it is the offerer withdrawing and the picker signing up, in
        one step, so it takes the member signup window, and the seat is placed
        through ``_validate_assignment_candidate`` with position eligibility
        and capacity enforced — the duplicate, overlap, leave, eligibility,
        EVOC and seat-cap checks a signup gets. Nothing here bypasses either.

        Locks request, then shift, then the offered seat — the order
        ``respond_to_swap_offer`` and ``review_swap_request`` take — so two
        members picking up the same swap serialize on the request row and the
        second finds it no longer pending.
        """

        async def reject(message: str) -> Tuple[Optional[ShiftSwapRequest], str]:
            await self.db.rollback()
            return None, message

        try:
            swap_request = (
                await self.db.execute(
                    select(ShiftSwapRequest)
                    .where(
                        ShiftSwapRequest.id == str(request_id),
                        ShiftSwapRequest.organization_id == str(organization_id),
                    )
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if not swap_request:
                return await reject("Swap request not found")
            if not self._is_open_swap(swap_request):
                return await reject("This swap is not open for anyone to pick up")
            if swap_request.status != SwapRequestStatus.PENDING:
                return await reject("This swap has already been picked up or closed")
            if str(swap_request.requesting_user_id) == str(member_id):
                return await reject("You cannot pick up your own shift")

            offering_shift = (
                await self.db.execute(
                    select(Shift)
                    .where(
                        Shift.id == str(swap_request.offering_shift_id),
                        Shift.organization_id == str(organization_id),
                    )
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if not offering_shift:
                return await reject("That shift no longer exists")
            if offering_shift.status == ShiftStatus.CANCELLED:
                return await reject("That shift was cancelled")
            if offering_shift.is_finalized:
                return await reject("That shift was finalized")

            window_error = await self.signup_closed_reason(
                offering_shift, organization_id, SignupActor.MEMBER
            )
            if window_error:
                return await reject(window_error)

            offered_assignment = (
                await self.db.execute(
                    select(ShiftAssignment)
                    .where(
                        ShiftAssignment.shift_id == str(swap_request.offering_shift_id),
                        ShiftAssignment.organization_id == str(organization_id),
                        ShiftAssignment.user_id == str(swap_request.requesting_user_id),
                        ShiftAssignment.assignment_status.notin_(
                            self.INACTIVE_ASSIGNMENT_STATUSES
                        ),
                    )
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if not offered_assignment:
                return await reject(
                    "The member who offered this shift is no longer on it"
                )
            # Same refusal as a targeted offer: a training seat carries the
            # trainee's program and evaluator, which a pickup cannot move.
            if offered_assignment.is_training:
                return await reject(
                    "A training seat cannot be picked up. Ask a duty officer "
                    "to reassign it."
                )

            # The vacating seat is excluded from the duplicate and capacity
            # checks: it moves in this transaction, so counting it would
            # refuse every pickup on a full crew.
            error = await self._validate_assignment_candidate(
                organization_id=organization_id,
                shift=offering_shift,
                user_id=member_id,
                position=offered_assignment.position,
                exclude_assignment_ids={str(offered_assignment.id)},
                require_mutable=True,
                reject_past=True,
                window_checked=True,
                enforce_position_eligibility=True,
                enforce_capacity=True,
                # The member taking the seat reads the refusal.
                self_service=True,
            )
            if error:
                return await reject(error)

            # A member who once declined this shift still holds that row, and
            # rewriting the seat to them hit the one-row-per-member key: the
            # pick-up answered "an unexpected error occurred".
            await self._clear_inactive_assignment(
                swap_request.offering_shift_id, member_id, organization_id
            )
            offered_assignment.user_id = str(member_id)
            self._clear_confirmation(offered_assignment)
            # Recorded as the target so the request reads, afterwards, as the
            # handover it became: the Requests tab names who took it, and the
            # offerer's notice below names them too.
            swap_request.target_user_id = str(member_id)
            swap_request.status = SwapRequestStatus.APPROVED
            swap_request.reviewed_by = str(member_id)
            swap_request.reviewed_at = datetime.now(timezone.utc)
            swap_request.reviewer_notes = self.OPEN_SWAP_PICKED_UP_NOTE
            await self.db.commit()
            await self.db.refresh(swap_request)

            await self._notify_offer_answered(
                swap_request, organization_id, accepted=True
            )
            await self.db.commit()
            handed_over = [
                (swap_request.offering_shift_id, swap_request.requesting_user_id)
            ]
            await self._cancel_swaps_for_vacated_seats(
                organization_id, handed_over, exclude_request_id=swap_request.id
            )
            await self._sync_outreach_after_swap(organization_id, handed_over)
            await self._reload_if_expired(swap_request)
            return swap_request, None
        except UnknownSeatError:
            # Not flattened like the other curated refusals: the endpoint
            # answers a seat the shift does not have with a 422 on every path.
            await self.db.rollback()
            raise
        except CodedValueError as exc:
            await self.db.rollback()
            return None, str(exc)
        except Exception as e:
            await self.db.rollback()
            return None, self._seating_failure(e)

    #: Recorded on a swap withdrawn because its seat went away. Shown on the
    #: Requests tab, so it names the cause rather than the mechanism.
    SWAP_VACATED_NOTE = (
        "Cancelled automatically: a member it involved is no longer on the shift."
    )

    async def _cancel_swaps_for_vacated_seats(
        self,
        organization_id: UUID | str,
        seats: Optional[List[Tuple[Any, Any]]] = None,
        *,
        shift_ids: Optional[List[Any]] = None,
        exclude_request_id: Optional[Any] = None,
    ) -> List[ShiftSwapRequest]:
        """Cancel pending swaps whose seat a member no longer holds.

        A swap names seats by (shift, member) rather than by assignment id, so
        removing an assignment never touches the request that offers it. Left
        pending, the request sits in the review queue until an officer
        approves it and is refused with "assignment was removed" — the member
        who left is long gone and the reviewer is the one who finds out.

        ``seats`` are (shift_id, user_id) pairs just vacated: the offerer's
        seat on the offering shift, or, on a two-way exchange, the target's
        seat on the requested shift. ``shift_ids`` cancels every pending swap
        touching a shift that can no longer be worked at all.

        Call it **after** the removal has committed, as its own transaction.
        ``review_swap_request`` locks the swap row first and the assignments
        after it; doing this inside the removal would take those locks in the
        opposite order and deadlock against a concurrent review. Running
        second is safe because review re-checks the assignment under lock, so
        a request approved in between is refused rather than applied.
        Failures are logged, never raised: the removal itself has already
        succeeded, and a leftover request is still refused at review.
        """
        conditions = []
        for shift_id, user_id in seats or []:
            if not shift_id or not user_id:
                continue
            conditions.append(
                and_(
                    ShiftSwapRequest.offering_shift_id == str(shift_id),
                    ShiftSwapRequest.requesting_user_id == str(user_id),
                )
            )
            conditions.append(
                and_(
                    ShiftSwapRequest.requesting_shift_id == str(shift_id),
                    ShiftSwapRequest.target_user_id == str(user_id),
                )
            )
        ids = [str(value) for value in (shift_ids or []) if value]
        if ids:
            conditions.append(ShiftSwapRequest.offering_shift_id.in_(ids))
            conditions.append(ShiftSwapRequest.requesting_shift_id.in_(ids))
        if not conditions:
            return []

        try:
            stale = await self._lock_and_cancel_swaps(
                organization_id, conditions, exclude_request_id
            )
            await self.db.commit()
        except Exception as exc:
            await self.db.rollback()
            logger.warning(
                "Pending swaps for a vacated seat were not cancelled: {}", exc
            )
            return []
        await self._notify_swaps_cancelled(organization_id, stale)
        return stale

    async def _lock_and_cancel_swaps(
        self,
        organization_id: UUID | str,
        conditions: List[Any],
        exclude_request_id: Optional[Any],
    ) -> List[ShiftSwapRequest]:
        query = (
            select(ShiftSwapRequest)
            .where(ShiftSwapRequest.organization_id == str(organization_id))
            .where(ShiftSwapRequest.status == SwapRequestStatus.PENDING)
            .where(or_(*conditions))
            .order_by(ShiftSwapRequest.id)
            .with_for_update()
        )
        if exclude_request_id is not None:
            query = query.where(ShiftSwapRequest.id != str(exclude_request_id))
        result = await self.db.execute(query)
        stale = list(result.scalars().all())

        now = datetime.now(timezone.utc)
        for swap_request in stale:
            swap_request.status = SwapRequestStatus.CANCELLED
            swap_request.reviewed_at = now
            swap_request.reviewer_notes = self.SWAP_VACATED_NOTE
        return stale

    async def _notify_swaps_cancelled(
        self,
        organization_id: UUID | str,
        cancelled: List[ShiftSwapRequest],
    ) -> None:
        """Tell both parties that a swap was withdrawn with its seat.

        The requester may not be the member who left — an officer removed
        them, or the target stepped off the shift they were trading back — and
        a member offered a seat is otherwise left waiting on an offer that no
        longer exists. Email-first, like the expiry notice. Failures are
        logged, never raised: the removal has already committed.
        """
        if not cancelled:
            return
        from app.models.notification import NotificationChannel

        shift_ids = sorted({str(sr.offering_shift_id) for sr in cancelled})
        # Whole rows, not just the dates: an outreach sheet's notice names
        # its event, which is resolved from the row.
        shift_rows = await self.db.execute(
            select(Shift).where(
                Shift.id.in_(shift_ids),
                Shift.organization_id == str(organization_id),
            )
        )
        shifts_by_id = {str(row.id): row for row in shift_rows.scalars().all()}
        wordings = {
            shift_id: await shift_wording(self.db, row)
            for shift_id, row in shifts_by_id.items()
        }

        for swap_request in cancelled:
            sheet_id = str(swap_request.offering_shift_id)
            row = shifts_by_id.get(sheet_id)
            wording = wordings.get(sheet_id)
            shift_date = row.shift_date if row is not None else None
            if wording is not None and shift_date:
                shift_label = wording.dated(shift_date.strftime("%b %d, %Y"))
            elif wording is not None and wording.is_outreach:
                shift_label = str(wording.title)
            else:
                shift_label = "a shift"
            noun = wording.noun if wording is not None else "shift"
            swap_title = wording.swap_title if wording is not None else "Shift Swap"
            subject = f"{swap_title[0]}{swap_title[1:].lower()} request cancelled"
            message = (
                f"The swap request for {shift_label} was cancelled because a "
                f"member it involved is no longer on the {noun}. No action is "
                f"needed."
            )
            recipients = {str(swap_request.requesting_user_id)}
            if swap_request.target_user_id:
                recipients.add(str(swap_request.target_user_id))
            for recipient_id in sorted(recipients):
                try:
                    self.db.add(
                        NotificationLog(
                            id=generate_uuid(),
                            organization_id=str(organization_id),
                            recipient_id=recipient_id,
                            channel=NotificationChannel.IN_APP,
                            category="shift_swap_cancelled",
                            subject=subject,
                            message=message,
                            action_url="/scheduling?tab=requests",
                            notification_metadata={
                                "shift_id": str(swap_request.offering_shift_id),
                                "swap_request_id": str(swap_request.id),
                            },
                            delivered=True,
                        )
                    )
                    await self._email_swap_expiry(
                        organization_id, recipient_id, subject, message
                    )
                except Exception as exc:
                    logger.warning(
                        "Swap cancellation notice for {} could not be sent: {}",
                        recipient_id,
                        exc,
                    )
        try:
            await self.db.commit()
        except Exception as exc:
            await self.db.rollback()
            logger.warning("Swap cancellation notices could not be saved: {}", exc)

    async def cancel_swap_request(
        self, request_id: UUID, organization_id: UUID | str, user_id: UUID | str
    ) -> Tuple[Optional[ShiftSwapRequest], Optional[str]]:
        """Cancel a swap request (only by the requesting user)"""
        try:
            # Locked, and read again from the database: a review, an answer
            # to the offer or a pick-up may be deciding the same request, and
            # each of those locks this row first. An unlocked read let the
            # cancel write CANCELLED over an approval whose seat had already
            # moved (pitfall #27).
            swap_request = await self.get_swap_request_by_id(
                request_id, organization_id, for_update=True
            )
            if not swap_request:
                return None, "Swap request not found"

            if str(swap_request.requesting_user_id) != str(user_id):
                return None, "Only the requesting user can cancel this swap request"

            if swap_request.status != SwapRequestStatus.PENDING:
                return None, "Swap request is no longer pending"

            swap_request.status = SwapRequestStatus.CANCELLED

            await self.db.commit()
            await self.db.refresh(swap_request)
            return swap_request, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def expire_stale_swap_offers(
        self,
        organization_id: UUID,
        today: Optional[date] = None,
    ) -> int:
        """Close out offers nobody accepted before the shift came round.

        An offer holds the seat with the member who made it: they stay on the
        roster until someone accepts. Left pending, that arrangement quietly
        survives the shift itself — the offerer believes they are covered, the
        duty officer sees a name that will not turn up, and nobody is told.

        The cutoff is the day before the shift, which is the last point at
        which the department can still fill the seat a different way. Both
        parties and the duty officer are notified, because the whole value of
        expiring the offer is that somebody now knows.
        """
        if today is None:
            today = await resolve_org_today(self.db, organization_id)
        cutoff = today + timedelta(days=1)
        result = await self.db.execute(
            select(ShiftSwapRequest, Shift)
            .join(Shift, ShiftSwapRequest.offering_shift_id == Shift.id)
            .where(ShiftSwapRequest.organization_id == str(organization_id))
            .where(ShiftSwapRequest.status == SwapRequestStatus.PENDING)
            .where(Shift.shift_date <= cutoff)
            # Locked, request then shift as every other swap path takes them:
            # a pick-up committing between a plain read and this write had its
            # APPROVED overwritten with "Expired automatically", and both
            # members were told the seat was still the offerer's.
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        rows = result.all()
        if not rows:
            return 0

        for swap_request, shift in rows:
            swap_request.status = SwapRequestStatus.CANCELLED
            swap_request.reviewer_notes = (
                "Expired automatically — nobody accepted before the shift."
            )
            await self._notify_swap_expired(organization_id, swap_request, shift)

        await self.db.commit()
        return len(rows)

    async def _notify_swap_expired(
        self,
        organization_id: UUID,
        swap_request: ShiftSwapRequest,
        shift: Shift,
    ) -> None:
        """Tell the offerer, the member they asked, and the duty officer.

        An exchange its colleague never accepted had not reached an officer,
        so the duty officer is not told of that one.

        Email-first, per the notification policy: the in-app entry is an
        addition to the mail, never a substitute for it. Failures here are
        logged rather than raised — an unsent notice must not roll back the
        expiry itself, which is the part that keeps the roster honest.
        """
        from app.models.notification import NotificationChannel

        shift_date_str = (
            shift.shift_date.strftime("%b %d, %Y") if shift.shift_date else "the shift"
        )
        wording = await shift_wording(self.db, shift)
        yours = wording.yours(shift_date_str)
        offer = wording.offer
        recipients: List[Tuple[str, str, str]] = []
        # Also what the member below is told, so a shift with no officer must
        # not promise that one heard about it.
        tell_officer = bool(
            shift.shift_officer_id and not swap_request.kept_between_members
        )

        if swap_request.requesting_user_id:
            recipients.append(
                (
                    str(swap_request.requesting_user_id),
                    f"{yours[0].upper()}{yours[1:]} is still yours",
                    (
                        f"Nobody accepted your offer to cover {shift_date_str}, "
                        f"so the {wording.held} stays on your roster."
                        + (
                            " The duty officer has been notified."
                            if tell_officer
                            else ""
                        )
                    ),
                )
            )
        if swap_request.target_user_id:
            recipients.append(
                (
                    str(swap_request.target_user_id),
                    f"{offer[0].upper()}{offer[1:]} for {shift_date_str} expired",
                    (
                        f"The offer to cover {wording.dated(shift_date_str)} "
                        f"expired before you responded. No action is needed."
                    ),
                )
            )
        if tell_officer:
            recipients.append(
                (
                    str(shift.shift_officer_id),
                    f"Unaccepted {offer} for {shift_date_str}",
                    (
                        f"A member's offer to give up their seat on "
                        f"{shift_date_str} expired unaccepted. They remain on "
                        f"the roster."
                    ),
                )
            )

        seen: set[str] = set()
        for recipient_id, subject, message in recipients:
            if recipient_id in seen:
                continue
            seen.add(recipient_id)
            try:
                self.db.add(
                    NotificationLog(
                        id=generate_uuid(),
                        organization_id=str(organization_id),
                        recipient_id=recipient_id,
                        channel=NotificationChannel.IN_APP,
                        category="shift_swap_expired",
                        subject=subject,
                        message=message,
                        action_url="/scheduling?tab=requests",
                        notification_metadata={
                            "shift_id": str(shift.id),
                            "swap_request_id": str(swap_request.id),
                        },
                        delivered=True,
                    )
                )
                await self._email_swap_expiry(
                    organization_id, recipient_id, subject, message
                )
            except Exception as exc:
                logger.warning(
                    "Swap expiry notice for {} could not be sent: {}",
                    recipient_id,
                    exc,
                )

    async def _email_swap_expiry(
        self,
        organization_id: UUID | str,
        recipient_id: str,
        subject: str,
        message: str,
    ) -> None:
        """The channel of record for a swap that ended without a review.

        Shared by the expiry sweep and the vacated-seat cancellation: both
        close a request nobody acted on, and both owe its parties an email.
        """
        import html as _html

        from app.core.config import settings
        from app.services.email_service import EmailService, wrap_email_body

        user = (
            await self.db.execute(select(User).where(User.id == recipient_id))
        ).scalar_one_or_none()
        if not user or not user.email:
            return

        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        if not org:
            return
        if not member_receives_email(
            user.notification_preferences,
            EmailKind.SHIFT_NOTICES,
            department_required_kinds(org),
        ):
            return

        url = f"{settings.FRONTEND_URL}/scheduling?tab=requests"
        html_body = wrap_email_body(
            org,
            subject,
            f"<p>Hello {_html.escape(user.preferred_name or user.first_name or '')},</p>"
            f"<p>{_html.escape(message)}</p>"
            f'<p style="text-align: center;">'
            f'<a href="{_html.escape(url)}" class="button" role="link">'
            f"Open scheduling</a></p>",
        )
        await EmailService(organization=org).send_email(
            to_emails=[user.email],
            subject=subject,
            html_body=html_body,
            text_body=f"{message}\n\nOpen scheduling: {url}\n",
            db=self.db,
        )

    # ============================================
    # Time-Off Management
    # ============================================

    async def create_time_off(
        self,
        organization_id: UUID | str,
        user_id: UUID | str,
        time_off_data: Dict[str, Any],
    ) -> Tuple[Optional[ShiftTimeOff], Optional[str]]:
        """Create a new time-off request"""
        try:
            time_off = ShiftTimeOff(
                organization_id=organization_id, user_id=user_id, **time_off_data
            )
            self.db.add(time_off)
            await self.db.commit()
            await self.db.refresh(time_off)
        except Exception as e:
            await self.db.rollback()
            return None, str(e)
        # After the commit and outside its try: the request stands whether or
        # not the notice goes out (``_send_notification`` never raises).
        await self._notify_supervisor_of_time_off(time_off, organization_id)
        await self._reload_if_expired(time_off)
        return time_off, None

    async def _notify_supervisor_of_time_off(
        self, time_off: ShiftTimeOff, organization_id: UUID | str
    ) -> None:
        """Tell the requester's supervisor a request is waiting on them.

        Owner decision 2026-11-01 (approvals route to the supervisor): the
        member's supervisor today may approve or deny it, alongside every
        holder of ``scheduling.manage``, who review it as before. Email is the
        channel of record (pitfall #18), with the bell entry beside it. No
        supervisor today means no notice, exactly as before the relationship.
        A notice that fails is logged and never undoes the request.
        """
        try:
            await self._send_supervisor_time_off_notice(time_off, organization_id)
        except Exception as e:
            logger.warning("Time-off supervisor notice failed: {}", e)
            await self.db.rollback()

    async def _send_supervisor_time_off_notice(
        self, time_off: ShiftTimeOff, organization_id: UUID | str
    ) -> None:
        if not time_off.user_id:
            return
        supervisor_id = await MemberSupervisorService(self.db).current_supervisor_id(
            str(organization_id), str(time_off.user_id)
        )
        if supervisor_id is None:
            return
        name_map = await self._get_user_name_map([str(time_off.user_id)])
        name = name_map.get(str(time_off.user_id)) or "A member you supervise"
        start_str = _notice_date(time_off.start_date, "unknown")
        end_str = _notice_date(time_off.end_date, "unknown")
        message = (
            f"{name} has asked for time off from {start_str} to {end_str}. "
            "As their supervisor you can approve or deny it."
        )
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        await self._send_notification(
            recipient_ids={supervisor_id},
            subject="Time-off request from your crew",
            message=message,
            category="time_off",
            organization_id=organization_id,
            action_url="/scheduling?tab=requests",
            notification_metadata={"time_off_id": str(time_off.id)},
            send_email=True,
            email_kind=EmailKind.SHIFT_NOTICES,
            email_subject=f"Time-off request — {name}",
            org=org,
        )
        await self.db.commit()

    async def time_off_ids_reviewable_as_supervisor(
        self,
        organization_id: UUID | str,
        reviewer_id: UUID | str,
        time_off_requests: Sequence[ShiftTimeOff],
    ) -> Set[str]:
        """The pending requests ``reviewer_id`` may decide as the requester's
        supervisor today, so a screen can offer approve/deny on exactly those.
        """
        if not any(t.status == TimeOffStatus.PENDING for t in time_off_requests):
            return set()
        crew = set(
            await MemberSupervisorService(self.db).current_crew_ids(
                str(organization_id), str(reviewer_id)
            )
        )
        return {
            str(t.id)
            for t in time_off_requests
            if t.status == TimeOffStatus.PENDING and str(t.user_id) in crew
        }

    async def get_time_off_requests(
        self,
        organization_id: UUID | str,
        status: Optional[TimeOffStatus] = None,
        user_id: UUID | str | None = None,
        skip: int = 0,
        limit: int = 50,
        supervised_ids: Sequence[UUID | str] = (),
        scope: Optional[BoundShiftScope] = None,
    ) -> Tuple[List[ShiftTimeOff], int]:
        """Get time-off requests with optional filtering and pagination.

        ``supervised_ids`` adds, to ``user_id``'s own requests, the pending
        ones of those members: what a supervisor may decide, and no more, so
        the count matches the rows (owner decision 2026-12-15, SCH2-9).
        """
        query = select(ShiftTimeOff).where(
            ShiftTimeOff.organization_id == str(organization_id)
        )

        if status:
            query = query.where(ShiftTimeOff.status == status)
        scopes = []
        if user_id:
            scopes.append(ShiftTimeOff.user_id == str(user_id))
        if supervised_ids:
            scopes.append(
                and_(
                    ShiftTimeOff.user_id.in_([str(u) for u in supervised_ids]),
                    ShiftTimeOff.status == TimeOffStatus.PENDING,
                )
            )
        if scopes:
            query = query.where(or_(*scopes))

        if scope is not None:
            query = query.where(scope.time_off_criterion())

        # Count
        count_query = select(func.count()).select_from(query.subquery())
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        # Paginated results
        query = (
            query.order_by(
                case((ShiftTimeOff.status == TimeOffStatus.PENDING, 0), else_=1),
                ShiftTimeOff.created_at.desc(),
                ShiftTimeOff.id.desc(),
            )
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(query)
        time_off_requests = list(result.scalars().all())

        return time_off_requests, total

    async def get_time_off_requests_for_user(
        self,
        organization_id: UUID | str,
        user_id: UUID | str,
        status: Optional[TimeOffStatus] = None,
        skip: int = 0,
        limit: int = 50,
        scope: Optional[BoundShiftScope] = None,
    ) -> Tuple[List[ShiftTimeOff], int]:
        """Get only ``user_id``'s time-off requests for member-facing reads."""
        return await self.get_time_off_requests(
            organization_id,
            status=status,
            user_id=user_id,
            skip=skip,
            limit=limit,
            scope=scope,
        )

    async def get_time_off_by_id(
        self,
        time_off_id: UUID,
        organization_id: UUID | str,
        *,
        for_update: bool = False,
    ) -> Optional[ShiftTimeOff]:
        """Get a time-off request by ID"""
        query = (
            select(ShiftTimeOff)
            .where(ShiftTimeOff.id == str(time_off_id))
            .where(ShiftTimeOff.organization_id == str(organization_id))
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        shift_time_off: Optional[ShiftTimeOff] = result.scalar_one_or_none()
        return shift_time_off

    async def get_time_off_for_user_by_id(
        self, time_off_id: UUID, organization_id: UUID | str, user_id: UUID | str
    ) -> Optional[ShiftTimeOff]:
        """Get a time-off request only when it belongs to ``user_id``."""
        result = await self.db.execute(
            select(ShiftTimeOff)
            .where(ShiftTimeOff.id == str(time_off_id))
            .where(ShiftTimeOff.organization_id == str(organization_id))
            .where(ShiftTimeOff.user_id == str(user_id))
        )
        shift_time_off: Optional[ShiftTimeOff] = result.scalar_one_or_none()
        return shift_time_off

    async def review_time_off(
        self,
        time_off_id: UUID,
        organization_id: UUID | str,
        reviewer_id: UUID | str,
        status: TimeOffStatus,
        reviewer_notes: Optional[str] = None,
        *,
        as_supervisor: bool = False,
    ) -> Tuple[Optional[ShiftTimeOff], Optional[str]]:
        """Review (approve/deny) a time-off request.

        When approved, automatically cancels any conflicting shift assignments
        for the member within the time-off date range.

        ``as_supervisor`` is set when the reviewer does not hold
        ``scheduling.manage``: they may decide the request only as the
        requester's supervisor, re-checked here under the request's row lock
        at the moment of the decision (pitfall #14b), and refused with
        :data:`NOT_REQUESTERS_SUPERVISOR` otherwise.
        """
        try:
            # Locked: a scheduling officer and the supervisor may now both
            # decide the same request, and the pending check below is a
            # read-then-write (pitfall #27).
            time_off = await self.get_time_off_by_id(
                time_off_id, organization_id, for_update=True
            )
            if not time_off:
                return None, "Time-off request not found"

            if as_supervisor:
                if not time_off.user_id or not (
                    await MemberSupervisorService(self.db).is_current_supervisor(
                        str(organization_id), str(reviewer_id), str(time_off.user_id)
                    )
                ):
                    return None, NOT_REQUESTERS_SUPERVISOR

            if time_off.status != TimeOffStatus.PENDING:
                return None, "Time-off request is no longer pending"

            # Check before changing fields or cancelling assignments so a
            # rejected self-review leaves the request completely pending.
            if str(reviewer_id) == str(time_off.user_id):
                return None, "Requesters cannot review their own time-off requests"

            time_off.status = status
            time_off.approved_by = str(reviewer_id)
            time_off.approved_at = datetime.now(timezone.utc)
            time_off.reviewer_notes = reviewer_notes

            # When approving, cancel conflicting shift assignments
            cancelled: List[Tuple[str, str, str]] = []
            if status == TimeOffStatus.APPROVED and time_off.user_id:
                cancelled = await self._cancel_conflicting_assignments(
                    organization_id=organization_id,
                    user_id=time_off.user_id,
                    start_date=time_off.start_date,
                    end_date=time_off.end_date,
                )
                cancelled_count = len(cancelled)
                if cancelled_count > 0:
                    conflict_note = (
                        f" ({cancelled_count} conflicting assignment"
                        f"{'s' if cancelled_count != 1 else ''} auto-cancelled)"
                    )
                    time_off.reviewer_notes = (
                        time_off.reviewer_notes or ""
                    ) + conflict_note

            await self.db.commit()
            await self.db.refresh(time_off)

            await self._notify_time_off_reviewed(
                time_off=time_off,
                organization_id=organization_id,
                status=status,
            )
            # Each shift's officer hears of the empty seat, as they do when the
            # member gives it up (owner decision 2026-12-23).
            for shift_id, member_id, position in cancelled:
                await self._notify_shift_decline(
                    shift_id=shift_id,
                    user_id=member_id,
                    position=position,
                    organization_id=organization_id,
                    action="has approved time off and no longer holds",
                )
            await self.db.commit()
            vacated_seats = [(shift_id, member) for shift_id, member, _ in cancelled]
            await self._cancel_swaps_for_vacated_seats(organization_id, vacated_seats)
            # A seat cancelled here is a seat freed on a signup sheet like any
            # other: the member is no longer going, and whoever is waiting for
            # the role is next (2026-12-12).
            await self._sync_outreach_after_swap(organization_id, vacated_seats)
            await self._reload_if_expired(time_off)

            return time_off, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def _cancel_conflicting_assignments(
        self,
        organization_id: UUID | str,
        user_id: str,
        start_date,
        end_date,
    ) -> List[Tuple[str, str, str]]:
        """Cancel shift assignments that overlap with an approved time-off range.

        Returns the (shift_id, user_id, position) of each seat cancelled, so
        the caller can tell the shift's officer and withdraw the swaps
        offering it once it has committed.

        Only shifts that have not started (owner decision 2026-12-15). Time
        off can be requested for dates already past, and approved partway
        through a shift: cancelling those seats dropped the member from a
        roster they had worked or were working. Before today's date is ruled
        out separately, as ``cancel_member_assignments_in_range`` does.
        """
        effective_start = max(
            start_date, await resolve_org_today(self.db, organization_id)
        )
        if end_date < effective_start:
            return []
        result = await self.db.execute(
            select(ShiftAssignment)
            .join(Shift, ShiftAssignment.shift_id == Shift.id)
            .where(ShiftAssignment.user_id == str(user_id))
            .where(Shift.organization_id == str(organization_id))
            .where(Shift.shift_date >= effective_start)
            .where(Shift.shift_date <= end_date)
            .where(Shift.start_time > datetime.now(timezone.utc))
            # A finalized shift was worked and its hours credited: time off
            # approved for those dates afterwards must not cancel the seat,
            # which dropped it from the hours and coverage figures while its
            # attendance stayed.
            .where(Shift.is_finalized.is_(False))
            .where(
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                )
            )
        )
        conflicting = result.scalars().all()
        for assignment in conflicting:
            assignment.assignment_status = AssignmentStatus.CANCELLED
        return [
            (str(a.shift_id), str(a.user_id), str(a.position or ""))
            for a in conflicting
        ]

    async def cancel_time_off(
        self, time_off_id: UUID, organization_id: UUID | str, user_id: UUID | str
    ) -> Tuple[Optional[ShiftTimeOff], Optional[str]]:
        """Cancel a time-off request (only by the requesting user)"""
        try:
            # Locked as review_time_off locks it: an approval cancels the
            # member's seats, and a cancel that read the request before that
            # committed wrote CANCELLED over it, leaving the seats gone for
            # time off nobody has.
            time_off = await self.get_time_off_by_id(
                time_off_id, organization_id, for_update=True
            )
            if not time_off:
                return None, "Time-off request not found"

            if str(time_off.user_id) != str(user_id):
                return None, "Only the requesting user can cancel this time-off request"

            if time_off.status != TimeOffStatus.PENDING:
                return None, "Time-off request is no longer pending"

            time_off.status = TimeOffStatus.CANCELLED

            await self.db.commit()
            await self.db.refresh(time_off)
            return time_off, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def _get_unavailable_dates_by_user(
        self,
        organization_id: UUID | str,
        user_ids: List[str],
        start_date: date,
        end_date: date,
    ) -> Dict[str, set]:
        """Return ``{user_id: {iso_date, ...}}`` of dates each user cannot work
        within the range, combining approved time-off and active leaves of
        absence.

        This is the single source of "who is unavailable when", used both by
        the availability report and by shift generation so a member on leave or
        approved time-off is never auto-assigned — keeping generated platoon
        rosters representative of who can actually work.
        """
        user_unavailable: Dict[str, set] = {}
        if not user_ids:
            return user_unavailable

        timeoff_result = await self.db.execute(
            select(ShiftTimeOff).where(
                ShiftTimeOff.organization_id == str(organization_id),
                ShiftTimeOff.status == TimeOffStatus.APPROVED,
                ShiftTimeOff.start_date <= end_date,
                ShiftTimeOff.end_date >= start_date,
                ShiftTimeOff.user_id.in_(user_ids),
            )
        )
        for rec in timeoff_result.scalars().all():
            bucket = user_unavailable.setdefault(str(rec.user_id), set())
            d = max(rec.start_date, start_date)
            end_d = min(rec.end_date, end_date)
            while d <= end_d:
                bucket.add(d.isoformat())
                d += timedelta(days=1)

        leave_result = await self.db.execute(
            select(MemberLeaveOfAbsence).where(
                MemberLeaveOfAbsence.organization_id == str(organization_id),
                MemberLeaveOfAbsence.active.is_(True),
                MemberLeaveOfAbsence.start_date <= end_date,
                or_(
                    MemberLeaveOfAbsence.end_date >= start_date,
                    MemberLeaveOfAbsence.end_date.is_(None),
                ),
                MemberLeaveOfAbsence.user_id.in_(user_ids),
            )
        )
        for leave in leave_result.scalars().all():
            bucket = user_unavailable.setdefault(str(leave.user_id), set())
            d = max(leave.start_date, start_date)
            end_d = min(leave.end_date, end_date) if leave.end_date else end_date
            while d <= end_d:
                bucket.add(d.isoformat())
                d += timedelta(days=1)

        return user_unavailable

    async def get_platoon_roster_for_shift(self, shift: Shift) -> List[Dict]:
        """Return the duty-platoon roster for a shift.

        For each active member of the shift's platoon, reports whether they are
        ``assigned`` to this shift, ``on_leave`` (an active leave of absence on
        the shift date), ``time_off`` (approved scheduling time off that day),
        ``not_cleared`` (a hold keeps them out of a crew seat that day),
        or ``available`` (in the platoon but not assigned — a candidate to fill
        in or be held over). Returns an empty list for shifts not tied to a
        platoon.

        Leave and time off are told apart (owner decision 2026-12-01): an
        officer reads them differently. An assigned member on leave (a seat
        held from before the leave was edited) reads ``assigned`` here;
        the crew roster marks them (``on_leave`` on the assignment).
        """
        if not shift.platoon:
            return []

        org_id = shift.organization_id

        # Active members of this platoon.
        member_result = await self.db.execute(
            select(
                User.id,
                User.first_name,
                User.last_name,
                User.preferred_name,
                User.email,
            ).where(
                User.organization_id == str(org_id),
                User.platoon == shift.platoon,
                User.deleted_at.is_(None),
                User.status.in_(
                    (await load_suspension_policy(self.db, org_id)).shift_statuses()
                ),
            )
        )
        members = member_result.all()
        if not members:
            return []

        member_ids = [str(m.id) for m in members]

        # Who is actively assigned to this shift.
        assigned_result = await self.db.execute(
            select(ShiftAssignment.user_id).where(
                ShiftAssignment.shift_id == str(shift.id),
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                ),
            )
        )
        assigned_ids = {str(uid) for (uid,) in assigned_result.all()}

        # Who is on leave, and who has approved time off, on the shift date.
        on_leave = set(
            await MemberLeaveService(self.db).get_active_leaves_for_users(
                str(org_id), member_ids, shift.shift_date, shift.shift_date
            )
        )
        time_off = {
            str(uid)
            for (uid,) in (
                await self.db.execute(
                    select(ShiftTimeOff.user_id).where(
                        ShiftTimeOff.organization_id == str(org_id),
                        ShiftTimeOff.user_id.in_(member_ids),
                        ShiftTimeOff.status == TimeOffStatus.APPROVED,
                        ShiftTimeOff.start_date <= shift.shift_date,
                        ShiftTimeOff.end_date >= shift.shift_date,
                    )
                )
            ).all()
        }

        # Only that they are not cleared: whoever reads the roster may not be
        # someone who may see why.
        not_cleared = (
            await StaffingClearanceService(self.db).held_on(
                str(org_id),
                await self._holds_day(shift, org_id),
                training_seats=False,
                user_ids=member_ids,
            )
            if not shift.is_outreach
            else set()
        )

        roster = []
        for m in members:
            uid = str(m.id)
            if uid in assigned_ids:
                status = "assigned"
            elif uid in on_leave:
                status = "on_leave"
            elif uid in not_cleared:
                status = "not_cleared"
            elif uid in time_off:
                status = "time_off"
            else:
                status = "available"
            name = format_display_name(m.first_name, m.last_name, m.preferred_name)
            roster.append(
                {
                    "user_id": uid,
                    "user_name": name or m.email or uid,
                    "status": status,
                }
            )
        # Surface assigned first, then available, then away; alpha within.
        order = {
            "assigned": 0,
            "available": 1,
            "not_cleared": 2,
            "on_leave": 3,
            "time_off": 4,
        }
        roster.sort(key=lambda r: (order.get(r["status"], 4), r["user_name"]))
        return roster

    async def cancel_member_assignments_in_range(
        self,
        organization_id: UUID | str,
        user_id: str,
        start_date: date,
        end_date: Optional[date] = None,
    ) -> int:
        """Cancel a member's active shift assignments from ``start_date``
        onward (through ``end_date`` if given), never touching shifts before
        today so historical/attended shifts are preserved.

        Called when a member is placed on leave so their generated shifts free
        up as open spots for fill-in or hold-over. Commits when it changes
        anything. Returns the number of assignments cancelled.
        """
        return len(
            await self._cancel_member_seats(
                organization_id, user_id, start_date, end_date
            )
        )

    async def release_seats_for_leave(
        self,
        organization_id: UUID | str,
        user_id: str,
        ranges: Sequence[Tuple[date, Optional[date]]],
    ) -> int:
        """Free the member's seats on ``ranges`` of their leave and tell them.

        The caller passes only the days the leave newly covers: a seat the
        member already held during the leave, one they signed up for
        themselves included, is not in them and stays (owner decision
        2026-12-16).
        """
        released: List[date] = []
        for start, end in ranges:
            released += await self._cancel_member_seats(
                organization_id, user_id, start, end
            )
        if released:
            await self._notify_seats_released_for_leave(
                organization_id, user_id, sorted(released)
            )
        return len(released)

    async def _notify_seats_released_for_leave(
        self, organization_id: UUID | str, user_id: str, days: List[date]
    ) -> None:
        many = len(days) != 1
        listed = ", ".join(_notice_date(day, "") for day in days)
        org = await self.db.get(Organization, str(organization_id))
        await self._send_notification(
            recipient_ids={str(user_id)},
            subject=(
                "You were taken off shifts during your leave"
                if many
                else "You were taken off a shift during your leave"
            ),
            message=(
                "Your leave of absence now covers "
                + (
                    "these days, so you were taken off your shifts on them: "
                    if many
                    else "this day, so you were taken off your shift on it: "
                )
                + f"{listed}. You can sign up for shifts before or after your leave."
            ),
            category="time_off",
            organization_id=organization_id,
            action_url="/scheduling",
            send_email=True,
            email_template_type="leave_shifts_released",
            org=org,
            # Required: a member is never taken off a shift without being
            # told (owner decision 2026-12-27).
            email_kind=EmailKind.STAFFING_CLEARANCE,
        )
        await self.db.commit()

    async def release_training_seats(
        self,
        organization_id: UUID | str,
        user_id: str,
        target_position: Optional[str],
        program_name: str,
    ) -> int:
        """Free a member's future training seats when their enrollment ends.

        Owner decision 2026-12-16 (SCH2-70): a training seat rests on an
        active enrollment, so it goes with it, and each shift's officer is
        told. Only the seats ``target_position`` trains for are touched, and
        none while another active program still trains the member for them. A
        shift under way or closed out keeps its roster. Returns the number of
        seats freed; commits when there are any.
        """
        from app.services.shift_eligibility_service import (
            TRAINING_POSITION_MAP,
            ShiftEligibilityService,
        )

        if not target_position:
            return 0
        seat = str(
            TRAINING_POSITION_MAP.get(target_position, target_position) or ""
        ).casefold()
        still_training = await ShiftEligibilityService(
            self.db
        ).get_training_seat_programs(str(user_id), str(organization_id))
        if not seat or seat in still_training:
            return 0

        rows = await self.db.execute(
            select(ShiftAssignment, Shift)
            .join(Shift, ShiftAssignment.shift_id == Shift.id)
            .where(ShiftAssignment.user_id == str(user_id))
            .where(Shift.organization_id == str(organization_id))
            .where(Shift.start_time > datetime.now(timezone.utc))
            .where(Shift.is_finalized.is_not(True))
            .where(
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                )
            )
            .order_by(Shift.start_time)
        )
        released = [
            (assignment, shift)
            for assignment, shift in rows.all()
            if (
                self.training_seat_on_shift(shift, assignment.position) or ""
            ).casefold()
            == seat
        ]
        if not released:
            return 0

        position = str(released[0][0].position)
        shifts = [
            (str(shift.id), shift.shift_date, shift.shift_officer_id)
            for _, shift in released
        ]
        for assignment, _ in released:
            assignment.assignment_status = AssignmentStatus.CANCELLED
        await self.db.commit()
        vacated = [(shift_id, str(user_id)) for shift_id, _, _ in shifts]
        await self._cancel_swaps_for_vacated_seats(organization_id, vacated)
        await self._sync_outreach_after_swap(organization_id, vacated)
        await self._notify_training_seats_released(
            organization_id, str(user_id), position, program_name, shifts
        )
        return len(shifts)

    async def _notify_training_seats_released(
        self,
        organization_id: UUID | str,
        user_id: str,
        position: str,
        program_name: str,
        shifts: List[Tuple[str, date, Optional[str]]],
    ) -> None:
        """One notice to the member, and one to each officer naming their
        shifts. A shift with no officer named goes to the department's
        coverage roles, as a declined seat does."""
        org = await self.db.get(Organization, str(organization_id))
        member = await self.db.get(User, user_id)
        if org is None or member is None:
            return
        seat = _position_label(
            position, await department_seat_labels(self.db, organization_id)
        )

        def listed(days: List[date]) -> str:
            return ", ".join(_notice_date(day, "") for day in days)

        await self._send_notification(
            recipient_ids={user_id},
            subject="You were taken off a training seat",
            message=(
                f"Your enrollment in {program_name} is no longer active, so you "
                f"were taken off the {seat} seat on: "
                f"{listed([day for _, day, _ in shifts])}."
            ),
            category="shift_decline",
            organization_id=organization_id,
            action_url="/scheduling",
            send_email=True,
            email_template_type="training_seats_released",
            org=org,
            email_kind=EmailKind.SHIFT_NOTICES,
        )

        by_recipient: Dict[str, List[Tuple[str, date]]] = {}
        coverage: Optional[set[str]] = None
        for shift_id, day, officer_id in shifts:
            if officer_id:
                recipients = {str(officer_id)}
            else:
                if coverage is None:
                    roles = (org.settings or {}).get("scheduling", {}).get(
                        "notify_roles"
                    ) or SchedulingNotificationSettings().notify_roles
                    coverage = await current_holder_ids(self.db, organization_id, roles)
                recipients = coverage
            for recipient in recipients - {user_id}:
                by_recipient.setdefault(recipient, []).append((shift_id, day))

        name = member.display_name or "A trainee"
        for recipient, theirs in by_recipient.items():
            await self._send_notification(
                recipient_ids={recipient},
                subject="A trainee was taken off a training seat",
                message=(
                    f"{name}'s enrollment in {program_name} is no longer active, "
                    f"so they were taken off the {seat} seat on: "
                    f"{listed([day for _, day in theirs])}."
                ),
                category="shift_decline",
                organization_id=organization_id,
                action_url=f"/scheduling?shift={theirs[0][0]}",
                send_email=True,
                email_template_type="training_seats_released",
                org=org,
                email_kind=EmailKind.SCHEDULING_DUTIES,
            )
        await self.db.commit()

    async def _cancel_member_seats(
        self,
        organization_id: UUID | str,
        user_id: str,
        start_date: date,
        end_date: Optional[date],
    ) -> List[date]:
        """:meth:`cancel_member_assignments_in_range`, returning the dates of
        the shifts whose seats were cancelled."""
        effective_start = max(
            start_date, await resolve_org_today(self.db, organization_id)
        )
        if end_date is not None and end_date < effective_start:
            return []

        query = (
            select(ShiftAssignment, Shift.shift_date)
            .join(Shift, ShiftAssignment.shift_id == Shift.id)
            .where(ShiftAssignment.user_id == str(user_id))
            .where(Shift.organization_id == str(organization_id))
            .where(Shift.shift_date >= effective_start)
            # As for time off (SCH2-6): a shift under way keeps its roster.
            .where(Shift.start_time > datetime.now(timezone.utc))
            .where(
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                )
            )
        )
        if end_date is not None:
            query = query.where(Shift.shift_date <= end_date)

        rows = (await self.db.execute(query)).all()
        conflicting = [assignment for assignment, _ in rows]
        days = [shift_date for _, shift_date in rows]
        for assignment in conflicting:
            assignment.assignment_status = AssignmentStatus.CANCELLED
        if conflicting:
            vacated_seats = [(str(a.shift_id), str(a.user_id)) for a in conflicting]
            await self.db.commit()
            await self._cancel_swaps_for_vacated_seats(organization_id, vacated_seats)
            # As in review_time_off: a seat a leave cancels on a signup sheet
            # is freed for whoever is waiting (2026-12-12).
            await self._sync_outreach_after_swap(organization_id, vacated_seats)
        return days + await self._unname_officer(
            organization_id, user_id, effective_start, end_date
        )

    async def _unname_officer(
        self,
        organization_id: UUID | str,
        user_id: str,
        start_date: date,
        end_date: Optional[date],
    ) -> List[date]:
        """Stop naming a member as officer of shifts ahead in these dates.

        Cancelling a seat takes the officer's name off its shift, so this
        finds only shifts that name an officer without seating them. Returns
        the dates of those shifts, and commits when there are any.
        """
        query = (
            select(Shift)
            .where(
                Shift.organization_id == str(organization_id),
                Shift.shift_officer_id == str(user_id),
                Shift.shift_date >= start_date,
                Shift.start_time > datetime.now(timezone.utc),
                Shift.status != ShiftStatus.CANCELLED,
            )
            .order_by(Shift.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if end_date is not None:
            query = query.where(Shift.shift_date <= end_date)
        shifts = list((await self.db.scalars(query)).all())
        days = [shift.shift_date for shift in shifts]
        for shift in shifts:
            shift.shift_officer_id = None
        if shifts:
            await self.db.commit()
        return days

    async def get_availability_summary(
        self,
        organization_id: UUID | str,
        start_date: date,
        end_date: date,
    ) -> List[Dict]:
        """Build per-member availability summaries for a date range.

        For each active member, computes:
        - total_shifts_assigned: how many shifts they're assigned to
        - time_off_days: approved time-off days in the range
        - unavailable_dates: specific dates with time-off
        - available_dates: dates in range without time-off
        """
        total_days = (end_date - start_date).days + 1
        all_dates = {
            (start_date + timedelta(days=i)).isoformat() for i in range(total_days)
        }

        # Active org members
        user_result = await self.db.execute(
            select(
                User.id,
                User.first_name,
                User.last_name,
                User.preferred_name,
                User.email,
            ).where(
                User.organization_id == str(organization_id),
                User.is_active,
            )
        )
        users = user_result.all()

        if not users:
            return []

        user_ids = [str(u.id) for u in users]

        # Shift assignments per user
        assign_result = await self.db.execute(
            select(
                ShiftAssignment.user_id,
                func.count(ShiftAssignment.id).label("cnt"),
            )
            .join(Shift, ShiftAssignment.shift_id == Shift.id)
            .where(
                Shift.organization_id == str(organization_id),
                Shift.shift_date >= start_date,
                Shift.shift_date <= end_date,
                ShiftAssignment.user_id.in_(user_ids),
                ShiftAssignment.assignment_status.in_(
                    [
                        AssignmentStatus.ASSIGNED,
                        AssignmentStatus.CONFIRMED,
                    ]
                ),
            )
            .group_by(ShiftAssignment.user_id)
        )
        assignment_counts: Dict[str, int] = {
            str(row.user_id): row.cnt for row in assign_result.all()
        }

        user_unavailable = await self._get_unavailable_dates_by_user(
            organization_id, user_ids, start_date, end_date
        )

        summaries = []
        for u in users:
            uid = str(u.id)
            name = format_display_name(u.first_name, u.last_name, u.preferred_name)
            unavail = user_unavailable.get(uid, set())
            avail = all_dates - unavail
            summaries.append(
                {
                    "user_id": uid,
                    "user_name": name or u.email or uid,
                    "email": u.email,
                    "total_shifts_assigned": assignment_counts.get(uid, 0),
                    "time_off_days": len(unavail),
                    "available_dates": sorted(avail),
                    "unavailable_dates": sorted(unavail),
                }
            )

        summaries.sort(key=lambda x: x["user_name"])
        return summaries

    async def get_unavailable_user_ids(
        self,
        organization_id: UUID | str,
        shift_id: UUID,
    ) -> List[str]:
        """Return user IDs that cannot be assigned to the given shift.

        A member is unavailable if they:
        - are already actively assigned to this shift, or
        - have an active leave of absence covering the shift date, or
        - have approved time-off covering the shift date, or
        - are not cleared to staff that day, unless the shift is a community
          outreach sheet, which is an event.
        """
        shift = await self.get_shift_by_id(shift_id, organization_id)
        if not shift:
            return []

        unavailable: set[str] = set()

        # 1. Already assigned (non-cancelled, non-declined)
        result = await self.db.execute(
            select(ShiftAssignment.user_id).where(
                ShiftAssignment.shift_id == str(shift_id),
                ShiftAssignment.user_id.isnot(None),
                ShiftAssignment.assignment_status.in_(
                    [
                        AssignmentStatus.ASSIGNED,
                        AssignmentStatus.CONFIRMED,
                    ]
                ),
            )
        )
        for row in result.scalars().all():
            if row:
                unavailable.add(str(row))

        if shift.shift_date:
            # 2. On leave of absence
            leave_result = await self.db.execute(
                select(MemberLeaveOfAbsence.user_id).where(
                    MemberLeaveOfAbsence.organization_id == str(organization_id),
                    MemberLeaveOfAbsence.active.is_(True),
                    MemberLeaveOfAbsence.start_date <= shift.shift_date,
                    or_(
                        MemberLeaveOfAbsence.end_date >= shift.shift_date,
                        MemberLeaveOfAbsence.end_date.is_(None),
                    ),
                )
            )
            for uid in leave_result.scalars().all():
                if uid:
                    unavailable.add(str(uid))

            # 3. Not cleared to staff
            if not shift.is_outreach:
                unavailable |= await StaffingClearanceService(self.db).held_on(
                    str(organization_id),
                    await self._holds_day(shift, organization_id),
                    training_seats=bool(self._training_tokens(shift)),
                )

            # 4. Approved time-off
            timeoff_result = await self.db.execute(
                select(ShiftTimeOff.user_id).where(
                    ShiftTimeOff.organization_id == str(organization_id),
                    ShiftTimeOff.status == TimeOffStatus.APPROVED,
                    ShiftTimeOff.start_date <= shift.shift_date,
                    ShiftTimeOff.end_date >= shift.shift_date,
                )
            )
            for uid in timeoff_result.scalars().all():
                if uid:
                    unavailable.add(str(uid))

        return sorted(unavailable)

    async def get_training_seat_only_user_ids(
        self, organization_id: UUID | str, shift_id: UUID
    ) -> List[str]:
        """Members who may take this shift's training seats but no crew seat.

        ``get_unavailable_user_ids`` leaves them in when the shift has a
        training seat, so the picker needs to know which seats to offer them.
        """
        shift = await self.get_shift_by_id(shift_id, organization_id)
        if (
            not shift
            or not shift.shift_date
            or shift.is_outreach
            or not self._training_tokens(shift)
        ):
            return []
        clearance = StaffingClearanceService(self.db)
        day = await self._holds_day(shift, organization_id)
        crew, training = [
            await clearance.held_on(
                str(organization_id), day, training_seats=training_seats
            )
            for training_seats in (False, True)
        ]
        return sorted(crew - training)

    async def get_leave_requested_user_ids(
        self, organization_id: UUID | str, shift_id: UUID
    ) -> List[str]:
        """Members with a leave request still undecided that covers the shift.

        Not unavailable: the request may be denied, so they stay assignable,
        and the scheduler is told so they do not learn of the clash only when
        an approval drops the assignment. A request with no end date covers
        every day from its start.
        """
        shift = await self.get_shift_by_id(shift_id, organization_id)
        if not shift or not shift.shift_date:
            return []
        result = await self.db.execute(
            select(LeaveRequest.user_id)
            .where(
                LeaveRequest.organization_id == str(organization_id),
                LeaveRequest.status == LeaveRequestStatus.PENDING,
                LeaveRequest.start_date <= shift.shift_date,
                or_(
                    LeaveRequest.end_date >= shift.shift_date,
                    LeaveRequest.end_date.is_(None),
                ),
            )
            .distinct()
        )
        return sorted(str(uid) for uid in result.scalars().all() if uid)

    async def get_trade_candidates(
        self,
        organization_id: UUID | str,
        shift_id: UUID,
        offering_user_id: UUID | str,
        position: str,
    ) -> List[Dict[str, Any]]:
        """Members who could take over ``offering_user_id``'s seat on a shift.

        Three exclusions, all of them about not sending an offer that cannot
        be accepted:

        * already on this shift, on leave, or on approved time off — the seat
          would be double-booked or refused (``get_unavailable_user_ids``);
        * not cleared for the seat's position — the signup endpoint would
          reject the acceptance with a 403 anyway;
        * already rostered on a shift that overlaps or abuts this one — a
          department that runs 12-hour shifts does not want an accepted trade
          to silently produce a 24-hour tour.

        Each candidate carries the month's shift count and whether they owe
        the offerer a trade, so the picker can rank by who is least loaded
        rather than alphabetically.
        """
        shift = await self.get_shift_by_id(shift_id, organization_id)
        if not shift:
            return []

        from app.services.shift_eligibility_service import ShiftEligibilityService

        # Members who are not cleared too: the per-shift filter below keeps them
        # off a crew, and offers the outreach or training seats they may take.
        roster = await ShiftEligibilityService(self.db).get_position_roster(
            str(organization_id), position, include_not_cleared=True
        )
        members = {str(m["user_id"]): m for m in roster.get("members", [])}
        # An open-to-all shift is open to members the roster has no reason to
        # list — that is what open to all means — so every current member is a
        # candidate there, and the per-shift filter below decides. So is a
        # seat opened to administrative members, whom the roster never lists.
        opened_to_administrative = any(
            isinstance(slot, dict)
            and slot.get("allow_administrative_members") is True
            and self._seat_in([str(slot.get("position") or "")], position)
            for slot in (getattr(shift, "positions", None) or [])
        )
        if getattr(shift, "open_to_all_members", False) or opened_to_administrative:
            members.update(
                {
                    uid: entry
                    for uid, entry in (
                        await self._current_member_entries(organization_id)
                    ).items()
                    if uid not in members
                }
            )
        candidates = {
            uid: m for uid, m in members.items() if uid != str(offering_user_id)
        }
        if not candidates:
            return []

        for uid in await self.get_unavailable_user_ids(organization_id, shift_id):
            candidates.pop(str(uid), None)
        if not candidates:
            return []

        # Abutting counts as a conflict, not just overlapping: a night shift
        # that starts the minute the day shift ends is exactly the back-to-back
        # tour this is meant to catch. An hour of slack on each side absorbs
        # the small gaps departments leave between tours.
        margin = timedelta(hours=1)
        busy_result = await self.db.execute(
            select(ShiftAssignment.user_id)
            .join(Shift, ShiftAssignment.shift_id == Shift.id)
            .where(ShiftAssignment.organization_id == str(organization_id))
            .where(ShiftAssignment.shift_id != str(shift_id))
            .where(
                ShiftAssignment.assignment_status.in_(
                    [AssignmentStatus.ASSIGNED, AssignmentStatus.CONFIRMED]
                )
            )
            .where(Shift.status != ShiftStatus.CANCELLED)
            .where(Shift.start_time < (shift.end_time or shift.start_time) + margin)
            .where(
                func.coalesce(Shift.end_time, Shift.start_time)
                > shift.start_time - margin
            )
        )
        for uid in busy_result.scalars().all():
            candidates.pop(str(uid), None)
        if not candidates:
            return []

        # The roster answers "who holds this position today, department-wide".
        # Acceptance asks the shift itself — qualifications as of its date, the
        # administrative-class rule, a case-insensitive seat match — so a
        # member the roster lists can still be refused. Filtered here by the
        # same per-shift rule acceptance applies, so the picker offers only
        # members who could actually take the seat.
        eligibility = ShiftEligibilityService(self.db)
        user_rows = await self.db.execute(
            select(User).where(
                User.id.in_(list(candidates.keys())),
                User.organization_id == str(organization_id),
            )
        )
        cleared = set()
        for candidate_user in user_rows.scalars().all():
            eligible = await eligibility.get_eligible_positions(
                candidate_user, str(organization_id), str(shift.id)
            )
            if self._seat_in(eligible, position):
                cleared.add(str(candidate_user.id))
        candidates = {uid: m for uid, m in candidates.items() if uid in cleared}
        if not candidates:
            return []

        user_ids = list(candidates.keys())

        # Shift load for the month the offered shift falls in — the figure the
        # picker shows next to each name.
        month_start = shift.shift_date.replace(day=1)
        month_end = date(
            month_start.year + (1 if month_start.month == 12 else 0),
            1 if month_start.month == 12 else month_start.month + 1,
            1,
        ) - timedelta(days=1)
        load_result = await self.db.execute(
            select(ShiftAssignment.user_id, func.count(ShiftAssignment.id))
            .join(Shift, ShiftAssignment.shift_id == Shift.id)
            .where(ShiftAssignment.organization_id == str(organization_id))
            .where(ShiftAssignment.user_id.in_(user_ids))
            .where(
                ShiftAssignment.assignment_status.in_(
                    [AssignmentStatus.ASSIGNED, AssignmentStatus.CONFIRMED]
                )
            )
            .where(Shift.shift_date >= month_start)
            .where(Shift.shift_date <= month_end)
            .group_by(ShiftAssignment.user_id)
        )
        month_load = {str(row[0]): row[1] for row in load_result.all()}

        # "Owes you a trade": the offerer previously took a seat this member
        # gave up, via an approved swap the member initiated.
        owed_result = await self.db.execute(
            select(ShiftSwapRequest.requesting_user_id).where(
                ShiftSwapRequest.organization_id == str(organization_id),
                ShiftSwapRequest.target_user_id == str(offering_user_id),
                ShiftSwapRequest.requesting_user_id.in_(user_ids),
                ShiftSwapRequest.status == SwapRequestStatus.APPROVED,
            )
        )
        owes_trade = {str(uid) for uid in owed_result.scalars().all() if uid}

        results = [
            {
                "user_id": uid,
                "user_name": member.get("user_name"),
                "rank": member.get("rank"),
                "rank_display_name": member.get("rank_display_name"),
                "position": position,
                "shifts_this_month": month_load.get(uid, 0),
                "owes_trade": uid in owes_trade,
            }
            for uid, member in candidates.items()
        ]
        # Least-loaded first: the point of the list is spreading the work, and
        # a name near the top is the one most likely to be picked.
        results.sort(key=lambda m: (m["shifts_this_month"], m["user_name"] or ""))
        return results

    async def _current_member_entries(
        self, organization_id: UUID | str
    ) -> Dict[str, Dict[str, Any]]:
        """Every current member, shaped like a position-roster entry."""
        from app.models.operational_rank import OperationalRank

        users = (
            (
                await self.db.execute(
                    select(User).where(
                        User.organization_id == str(organization_id),
                        User.deleted_at.is_(None),
                        User.deleted_at.is_(None),
                        User.status.in_(
                            (
                                await load_suspension_policy(self.db, organization_id)
                            ).shift_statuses()
                        ),
                    )
                )
            )
            .scalars()
            .all()
        )
        rank_names = dict(
            (
                await self.db.execute(
                    select(
                        OperationalRank.rank_code, OperationalRank.display_name
                    ).where(
                        OperationalRank.organization_id == str(organization_id),
                    )
                )
            ).all()
        )
        return {
            str(user.id): {
                "user_id": str(user.id),
                "user_name": user.display_name,
                "rank": user.rank,
                "rank_display_name": rank_names.get(user.rank or ""),
            }
            for user in users
        }

    # ============================================
    # Reporting
    # ============================================

    async def get_member_hours_report(
        self, organization_id: UUID | str, start_date: date, end_date: date
    ) -> List[Dict]:
        """Per-member hours for a date range, worked and scheduled.

        Hours come from attendance (``ShiftAttendance.duration_minutes``,
        derived from check-in/check-out) on finalized shifts, because an
        assignment is a plan and not a measurement: a shift can run short or
        long, and a member can be rostered for one they never work. Requiring
        finalization keeps member-controlled, pending attendance out of a
        report used for credit and payroll conversations.

        The scheduled totals stay alongside rather than being dropped, so the
        difference between plan and actual is visible in the report instead of
        being something a reader has to know to ask about. Where the two
        disagree, worked is the authoritative one.

        A member who worked a shift they were not assigned to appears too —
        the two aggregates are merged on user, not joined.
        """
        scheduled_minutes = func.timestampdiff(
            text("MINUTE"), Shift.start_time, Shift.end_time
        )

        # Both queries constrain the joined user to the org as well as the
        # assignment/attendance row: those tables carry a user_id that could
        # reference a foreign user, and this report exposes email + name.
        scheduled_result = await self.db.execute(
            select(
                ShiftAssignment.user_id,
                User.email,
                User.first_name,
                User.last_name,
                func.count(ShiftAssignment.id).label("shift_count"),
                func.coalesce(func.sum(scheduled_minutes), 0).label("minutes"),
            )
            .join(Shift, ShiftAssignment.shift_id == Shift.id)
            .where(duty_shifts_only())
            .join(User, ShiftAssignment.user_id == User.id)
            .where(ShiftAssignment.organization_id == str(organization_id))
            .where(User.organization_id == str(organization_id))
            .where(Shift.shift_date >= start_date)
            .where(Shift.shift_date <= end_date)
            # The plan is the seats a member still holds on shifts that still
            # run. A declined or cancelled seat, or any seat on a cancelled
            # shift, was never planned work, and counting it inflated
            # "scheduled" against "worked". A no-show stays: it was planned,
            # and the gap to worked is exactly what this column exists to show.
            .where(
                ShiftAssignment.assignment_status.notin_(
                    self.INACTIVE_ASSIGNMENT_STATUSES
                )
            )
            .where(Shift.status != ShiftStatus.CANCELLED)
            .group_by(
                ShiftAssignment.user_id,
                User.email,
                User.first_name,
                User.last_name,
            )
        )

        worked_result = await self.db.execute(
            select(
                ShiftAttendance.user_id,
                User.email,
                User.first_name,
                User.last_name,
                func.count(ShiftAttendance.id).label("shift_count"),
                func.coalesce(func.sum(ShiftAttendance.duration_minutes), 0).label(
                    "minutes"
                ),
            )
            .join(Shift, ShiftAttendance.shift_id == Shift.id)
            .where(duty_shifts_only())
            .join(User, ShiftAttendance.user_id == User.id)
            .where(Shift.organization_id == str(organization_id))
            .where(User.organization_id == str(organization_id))
            .where(Shift.is_finalized.is_(True))
            .where(Shift.shift_date >= start_date)
            .where(Shift.shift_date <= end_date)
            .group_by(
                ShiftAttendance.user_id,
                User.email,
                User.first_name,
                User.last_name,
            )
        )

        members: Dict[str, Dict] = {}

        def _entry(row) -> Dict:
            return members.setdefault(
                row.user_id,
                {
                    "user_id": row.user_id,
                    "email": row.email,
                    "first_name": row.first_name or "",
                    "last_name": row.last_name or "",
                    "shifts_attended": 0,
                    "worked_minutes": 0,
                    "worked_hours": 0.0,
                    "pre_shift_minutes": 0,
                    "pre_shift_hours": 0.0,
                    "shifts_scheduled": 0,
                    "scheduled_minutes": 0,
                    "scheduled_hours": 0.0,
                    "external_shifts": 0,
                    "external_minutes": 0,
                    "external_hours": 0.0,
                },
            )

        for row in scheduled_result.all():
            entry = _entry(row)
            entry["shifts_scheduled"] = row.shift_count
            entry["scheduled_minutes"] = int(row.minutes or 0)
            entry["scheduled_hours"] = hours_from_minutes(row.minutes or 0)

        for row in worked_result.all():
            entry = _entry(row)
            entry["shifts_attended"] = row.shift_count
            entry["worked_minutes"] = int(row.minutes or 0)
            entry["worked_hours"] = hours_from_minutes(row.minutes or 0)

        # Approved pre-shift work is worked time on that shift, so it joins
        # worked rather than standing as a fourth figure; it adds minutes and
        # never a shift. Reported alongside too, so the report can say how
        # much of worked was prep.
        from app.services.pre_shift_work_service import (
            approved_pre_work_minutes_by_user,
        )

        prep = await approved_pre_work_minutes_by_user(
            self.db, organization_id, start_date, end_date, finalized_only=True
        )
        missing_prep = [uid for uid in prep if uid not in members]
        if missing_prep:
            prep_users = await self.db.execute(
                select(
                    User.id.label("user_id"),
                    User.email,
                    User.first_name,
                    User.last_name,
                )
                .where(User.id.in_(missing_prep))
                .where(User.organization_id == str(organization_id))
            )
            for prep_user in prep_users.all():
                _entry(prep_user)
        for uid, prep_minutes in prep.items():
            prep_entry = members.get(uid)
            if prep_entry is None:
                continue
            prep_entry["pre_shift_minutes"] = prep_minutes
            prep_entry["pre_shift_hours"] = hours_from_minutes(prep_minutes)
            prep_entry["worked_minutes"] += prep_minutes
            prep_entry["worked_hours"] = hours_from_minutes(
                prep_entry["worked_minutes"]
            )

        # Hours worked on another jurisdiction's apparatus, reported beside
        # worked rather than inside it: worked is attendance on this
        # department's own shifts, and a reader comparing it with scheduled
        # needs it to stay that.
        external = await ExternalShiftHoursService(self.db).counted_totals_by_user(
            str(organization_id), start_date, end_date
        )
        missing = [uid for uid in external if uid not in members]
        if missing:
            user_rows = await self.db.execute(
                select(
                    User.id.label("user_id"),
                    User.email,
                    User.first_name,
                    User.last_name,
                )
                .where(User.id.in_(missing))
                .where(User.organization_id == str(organization_id))
            )
            for external_user in user_rows.all():
                _entry(external_user)
        for uid, totals in external.items():
            external_entry = members.get(uid)
            if external_entry is None:
                continue
            external_entry["external_shifts"] = totals["shift_count"]
            external_entry["external_minutes"] = totals["minutes"]
            external_entry["external_hours"] = hours_from_minutes(totals["minutes"])

        # Ordered by the figure the report is about.
        return sorted(
            members.values(),
            key=lambda m: (
                m["worked_hours"] + m["external_hours"],
                m["scheduled_hours"],
            ),
            reverse=True,
        )

    @staticmethod
    def _empty_month_totals(year: int, month: int) -> Dict[str, Any]:
        """A month with nothing in it, so every month of the year is present.

        A year view that omits the quiet months makes a gap look like missing
        data rather than like a month the member did not work.
        """
        return {
            "year": year,
            "month": month,
            "shifts": 0,
            "hours": 0.0,
            "calls": 0,
            "pending_shifts": 0,
            "pending_hours": 0.0,
            "external_shifts": 0,
            "external_hours": 0.0,
            "external_calls": 0,
            "on_call_shifts": 0,
            "on_call_hours": 0.0,
        }

    async def get_member_month_totals(
        self,
        user_id: UUID | str,
        organization_id: UUID | str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
    ) -> Dict[Tuple[int, int], Dict[str, Any]]:
        """One member's worked hours and call credit, bucketed by month.

        Keyed ``(year, month)`` rather than by month alone so a caller can
        span a year boundary in one query: "last month" in January is
        December of the previous year, and a member checking the month that
        just ended should not have to change a year selector to find it.

        Either bound may be omitted for an open-ended span. Both omitted is
        the member's whole career, which the database still returns as one
        aggregated row per month worked — that is what backs the all-time
        figure without a second, differently-shaped query that could round
        its hours to a total disagreeing with the months beside it.

        **Credited and pending are separate figures, never summed.** Hours
        become credit when an officer finalizes the shift — the same rule
        :meth:`get_member_hours_report` applies, so a member's own screen and
        the department's report cannot disagree — and ``call_count`` is only
        snapshotted at finalization, so an unfinalized shift has hours the
        member can see are not counted yet and no call credit to show at all.

        **External hours are a third figure beside the other two.** Shifts a
        member logged on another jurisdiction's apparatus count from the
        moment they are logged, but they are reported as ``external_*`` rather
        than folded into ``hours`` so the department's own shift record stays
        what it says it is.

        **On-call hours are a part of the credited hours, never added to
        them.** ``on_call_*`` reports how much of ``hours`` / ``shifts`` was on
        recall shifts (``Shift.duty_type == on_call``), so a screen can say "of
        which 40 on call" without a second definition of what counts.

        Scoped through ``Shift.organization_id``: ``shift_attendance`` carries
        no org column of its own, and the shift is the row that has one.
        """
        year_col = func.year(Shift.shift_date)
        month_col = func.month(Shift.shift_date)

        query = (
            select(
                year_col.label("year"),
                month_col.label("month"),
                Shift.is_finalized.label("finalized"),
                Shift.duty_type.label("duty_type"),
                func.count(ShiftAttendance.id).label("shift_count"),
                func.coalesce(func.sum(ShiftAttendance.duration_minutes), 0).label(
                    "minutes"
                ),
                func.coalesce(func.sum(ShiftAttendance.call_count), 0).label("calls"),
            )
            .join(Shift, ShiftAttendance.shift_id == Shift.id)
            .where(duty_shifts_only())
            .where(ShiftAttendance.user_id == str(user_id))
            .where(Shift.organization_id == str(organization_id))
        )
        if start_date is not None:
            query = query.where(Shift.shift_date >= start_date)
        if end_date is not None:
            query = query.where(Shift.shift_date <= end_date)

        result = await self.db.execute(
            query.group_by(year_col, month_col, Shift.is_finalized, Shift.duty_type)
        )

        # Approved pre-shift work adds minutes to the month of its shift, on
        # the same credited/pending side as the shift itself: it becomes
        # credit when the shift is finalized, like the attendance beside it.
        from app.services.pre_shift_work_service import approved_pre_work_minutes

        prep_filters: List[Any] = [
            ShiftPreWorkSession.user_id == str(user_id),
            Shift.organization_id == str(organization_id),
        ]
        if start_date is not None:
            prep_filters.append(Shift.shift_date >= start_date)
        if end_date is not None:
            prep_filters.append(Shift.shift_date <= end_date)
        # Raw minutes are summed per month first and turned into hours once,
        # so splitting the query by duty type cannot change a month's hours
        # by a rounding increment.
        raw: Dict[Tuple[int, int], Dict[str, int]] = {}

        def _raw(key: Tuple[int, int]) -> Dict[str, int]:
            return raw.setdefault(
                key,
                {
                    "shifts": 0,
                    "minutes": 0,
                    "calls": 0,
                    "pending_shifts": 0,
                    "pending_minutes": 0,
                    "on_call_shifts": 0,
                    "on_call_minutes": 0,
                },
            )

        for row in result.all():
            totals = _raw((int(row.year), int(row.month)))
            minutes = int(row.minutes or 0)
            if row.finalized:
                totals["shifts"] += int(row.shift_count or 0)
                totals["minutes"] += minutes
                totals["calls"] += int(row.calls or 0)
                if row.duty_type == ShiftDutyType.ON_CALL.value:
                    totals["on_call_shifts"] += int(row.shift_count or 0)
                    totals["on_call_minutes"] += minutes
            else:
                totals["pending_shifts"] += int(row.shift_count or 0)
                totals["pending_minutes"] += minutes
        # Includes prep on a shift the member has no attendance row for yet
        # (they prepped, then an officer has still to record the shift).
        for row in await approved_pre_work_minutes(
            self.db,
            *prep_filters,
            group_by=[
                year_col.label("year"),
                month_col.label("month"),
                Shift.is_finalized.label("finalized"),
                Shift.duty_type.label("duty_type"),
            ],
        ):
            totals = _raw((int(row.year), int(row.month)))
            minutes = int(row.minutes or 0)
            if row.finalized:
                totals["minutes"] += minutes
                if row.duty_type == ShiftDutyType.ON_CALL.value:
                    totals["on_call_minutes"] += minutes
            else:
                totals["pending_minutes"] += minutes

        buckets: Dict[Tuple[int, int], Dict[str, Any]] = {}
        for key, totals in raw.items():
            entry = buckets.setdefault(key, self._empty_month_totals(*key))
            entry["shifts"] = totals["shifts"]
            entry["hours"] = hours_from_minutes(totals["minutes"])
            entry["calls"] = totals["calls"]
            entry["pending_shifts"] = totals["pending_shifts"]
            entry["pending_hours"] = hours_from_minutes(totals["pending_minutes"])
            entry["on_call_shifts"] = totals["on_call_shifts"]
            entry["on_call_hours"] = hours_from_minutes(totals["on_call_minutes"])

        external = await ExternalShiftHoursService(self.db).counted_totals_by_month(
            str(organization_id), str(user_id), start_date, end_date
        )
        for key, totals in external.items():
            entry = buckets.setdefault(key, self._empty_month_totals(*key))
            entry["external_shifts"] = totals["shift_count"]
            entry["external_hours"] = hours_from_minutes(totals["minutes"])
            entry["external_calls"] = totals.get("calls", 0)
        return buckets

    async def get_member_position_totals(
        self, user_id: UUID | str, organization_id: UUID | str
    ) -> Dict[int, Dict[Optional[str], Dict[str, int]]]:
        """A member's credited department shifts by year and the position
        they held: raw ``shifts``, ``minutes`` and ``calls``.

        The same credit :meth:`get_member_month_totals` counts, cut by seat
        instead of month: see :meth:`_credited_seat_totals`.
        """
        cells = await self._credited_seat_totals(
            organization_id,
            by_year=True,
            attendance_filters=[ShiftAttendance.user_id == str(user_id)],
            pre_work_filters=[ShiftPreWorkSession.user_id == str(user_id)],
            seat_filters=[ShiftAssignment.user_id == str(user_id)],
        )
        return {int(year): by_seat for year, by_seat in cells.items()}

    async def get_department_position_totals(
        self,
        organization_id: UUID | str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
    ) -> Dict[str, Dict[Optional[str], Dict[str, int]]]:
        """Every member's credited department shifts in a period, by the
        position held: ``{user_id: {position: {shifts, minutes, calls}}}``.

        The department's view of what each member's own hours screen shows
        (Reports → Hours by Position), from the same query, so the two cannot
        disagree. Shifts are matched on ``shift_date``, the department-local
        day the shift starts; either bound may be left open.
        """
        dated: List[Any] = []
        if start_date:
            dated.append(Shift.shift_date >= start_date)
        if end_date:
            dated.append(Shift.shift_date <= end_date)
        cells = await self._credited_seat_totals(
            organization_id,
            by_year=False,
            attendance_filters=dated,
            pre_work_filters=dated,
            seat_filters=[],
        )
        return {str(user): by_seat for user, by_seat in cells.items()}

    async def get_seat_hours(
        self,
        organization_id: UUID | str,
        position: str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
    ) -> List[Dict[str, Any]]:
        """Every member's credited department shifts in one seat over a
        period, most hours first: the roster's Time in seat filter.

        A projection of :meth:`get_department_position_totals`, the query
        behind Hours by Position, so the roster and the report cannot
        disagree (CLAUDE.md pitfall 29). Seats compare after
        ``canonical_position``, case-folded, so a legacy ``EMT`` row counts
        toward the ``ems`` seat; minutes are summed across those spellings
        and turned into hours once.
        """

        wanted = seat_key(position)
        if wanted is None:
            return []
        totals = await self.get_department_position_totals(
            organization_id, start_date, end_date
        )
        # Only this department's members, as Hours by Position lists them: a
        # shift on its roster worked by someone from elsewhere is not theirs
        # to report (pitfall 14).
        members: Set[str] = set()
        if totals:
            members = {
                str(uid)
                for uid in (
                    await self.db.execute(
                        select(User.id)
                        .where(User.organization_id == str(organization_id))
                        .where(User.id.in_(list(totals)))
                    )
                ).scalars()
            }
        rows: List[Dict[str, Any]] = []
        for user_id, by_seat in totals.items():
            if user_id not in members:
                continue
            raw = {"shifts": 0, "minutes": 0, "calls": 0}
            for seat, cell in by_seat.items():
                if seat_key(seat) == wanted:
                    for name in raw:
                        raw[name] += cell[name]
            if raw["shifts"] or raw["minutes"]:
                rows.append(
                    {
                        "user_id": user_id,
                        "shifts": raw["shifts"],
                        "hours": hours_from_minutes(raw["minutes"]),
                        "calls": raw["calls"],
                    }
                )
        rows.sort(key=lambda r: (-r["hours"], -r["shifts"], r["user_id"]))
        return rows

    async def _credited_seat_totals(
        self,
        organization_id: UUID | str,
        *,
        by_year: bool,
        attendance_filters: List[Any],
        pre_work_filters: List[Any],
        seat_filters: List[Any],
    ) -> Dict[Any, Dict[Optional[str], Dict[str, int]]]:
        """Credited shifts and minutes keyed by year (``by_year``) or by
        member, then by the seat held.

        Credit is what :meth:`get_member_month_totals` counts: finalized
        shifts only, attendance plus approved pre-shift work, scoped through
        ``Shift.organization_id``. The seat is the member's own assignment on
        that shift, None when no seat was recorded; a member seated twice on
        one shift is read once, so a shift is never counted twice.

        The seat is :func:`member_seat_on_shift`, the one definition every
        reader that cuts shift credit by seat shares.
        """
        seats = member_seat_on_shift(*seat_filters)
        seat = seats.c.position
        year_col = func.year(Shift.shift_date)
        found: Dict[Any, Dict[Optional[str], Dict[str, int]]] = {}

        def _cell(key: Any, position: Any) -> Dict[str, int]:
            value = getattr(position, "value", position)
            seat_key = str(value) if value else None
            return found.setdefault(key, {}).setdefault(
                seat_key, {"shifts": 0, "minutes": 0, "calls": 0}
            )

        attended_key = year_col if by_year else ShiftAttendance.user_id
        attended = await self.db.execute(
            select(
                attended_key.label("key"),
                seat.label("position"),
                func.count(ShiftAttendance.id).label("shifts"),
                func.coalesce(func.sum(ShiftAttendance.duration_minutes), 0).label(
                    "minutes"
                ),
                func.coalesce(func.sum(ShiftAttendance.call_count), 0).label("calls"),
            )
            .join(Shift, ShiftAttendance.shift_id == Shift.id)
            .where(duty_shifts_only())
            .outerjoin(
                seats,
                and_(
                    seats.c.shift_id == Shift.id,
                    seats.c.user_id == ShiftAttendance.user_id,
                ),
            )
            .where(*attendance_filters)
            .where(Shift.organization_id == str(organization_id))
            .where(Shift.is_finalized.is_(True))
            .group_by(attended_key, seat)
        )
        for row in attended.all():
            cell = _cell(row.key, row.position)
            cell["shifts"] += int(row.shifts or 0)
            cell["minutes"] += int(row.minutes or 0)
            cell["calls"] += int(row.calls or 0)

        from app.services.pre_shift_work_service import approved_pre_work_minutes

        pre_work_key = year_col if by_year else ShiftPreWorkSession.user_id
        for row in await approved_pre_work_minutes(
            self.db,
            *pre_work_filters,
            Shift.organization_id == str(organization_id),
            Shift.is_finalized.is_(True),
            group_by=[pre_work_key.label("key"), seat.label("position")],
            outer_joins=[
                (
                    seats,
                    and_(
                        seats.c.shift_id == Shift.id,
                        seats.c.user_id == ShiftPreWorkSession.user_id,
                    ),
                )
            ],
        ):
            _cell(row.key, row.position)["minutes"] += int(row.minutes or 0)
        return found

    @staticmethod
    def _position_rows(
        cells: List[Dict[Optional[str], Dict[str, int]]],
    ) -> List[Dict[str, Any]]:
        """Fold raw per-position figures into rows, most hours first. Hours
        are taken from the summed minutes once, never from rounded parts."""
        merged: Dict[Optional[str], Dict[str, int]] = {}
        for by_seat in cells:
            for position, raw in by_seat.items():
                into = merged.setdefault(
                    position, {"shifts": 0, "minutes": 0, "calls": 0}
                )
                for field_name in into:
                    into[field_name] += raw[field_name]
        rows: List[Dict[str, Any]] = [
            {
                "position": position,
                "shifts": raw["shifts"],
                "hours": hours_from_minutes(raw["minutes"]),
                "calls": raw["calls"],
            }
            for position, raw in merged.items()
            if raw["shifts"] or raw["minutes"]
        ]
        # Unrecorded seats last, whatever their hours.
        rows.sort(
            key=lambda r: (r["position"] is None, -r["hours"], r["position"] or "")
        )
        return rows

    async def get_my_hours_history(
        self,
        user_id: UUID | str,
        organization_id: UUID | str,
        year: Optional[int] = None,
    ) -> Dict[str, Any]:
        """A member's own year of shift hours and calls, month by month.

        ``current_month`` and ``previous_month`` are resolved against the
        department's local date, and are reported whatever year is being
        viewed: in January the month that just ended is in the previous year,
        and it is still the figure the member came to check.

        One unbounded bucket query answers all of it. Every figure here — the
        selected year, the month that just ended, the earliest year the picker
        offers, the all-time totals — is a slice of the same per-month
        aggregate, so a narrower query per figure would cost more round trips
        and risk the slices disagreeing over rounding.

        ``previous_month`` is no longer read by the member's own screen. It
        stays in the response because removing it is a breaking change to the
        endpoint contract with nothing gained.
        """
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        today = datetime.now(tz).date()
        selected_year = int(year) if year else today.year

        months_by_key = await self.get_member_month_totals(user_id, organization_id)
        by_year = await self.get_member_position_totals(user_id, organization_id)

        months = [
            months_by_key.get((selected_year, m))
            or self._empty_month_totals(selected_year, m)
            for m in range(1, 13)
        ]

        current_key = (today.year, today.month)
        first_of_month = today.replace(day=1)
        previous_end = first_of_month - timedelta(days=1)
        previous_key = (previous_end.year, previous_end.month)

        def _bucket(key: Tuple[int, int]) -> Dict[str, Any]:
            return months_by_key.get(key) or self._empty_month_totals(*key)

        def _fold(buckets: List[Dict[str, Any]]) -> Dict[str, Any]:
            """Total a set of months the way the screen displays them.

            Hours fold through :func:`sum_hours_to_quarter` over the already
            rounded monthly figures, never over raw minutes: a total rounded
            from the raw sum can differ from the parts printed beside it by an
            increment, and the all-time card sits next to the year total that
            is one of its own parts.
            """
            return {
                "shifts": sum(b["shifts"] for b in buckets),
                "hours": sum_hours_to_quarter([b["hours"] for b in buckets]),
                "calls": sum(b["calls"] for b in buckets),
                "pending_shifts": sum(b["pending_shifts"] for b in buckets),
                "pending_hours": sum_hours_to_quarter(
                    [b["pending_hours"] for b in buckets]
                ),
                "external_shifts": sum(b["external_shifts"] for b in buckets),
                "external_hours": sum_hours_to_quarter(
                    [b["external_hours"] for b in buckets]
                ),
                "external_calls": sum(b["external_calls"] for b in buckets),
                "on_call_shifts": sum(b["on_call_shifts"] for b in buckets),
                "on_call_hours": sum_hours_to_quarter(
                    [b["on_call_hours"] for b in buckets]
                ),
            }

        # Any attendance at all, credited or not — the picker offers a year the
        # member worked even while every shift in it is still awaiting
        # close-out. External entries count too: a year the member only rode
        # with a neighbouring department is still a year they can look at.
        earliest_year = min((k[0] for k in months_by_key), default=None)

        def _year(y: int) -> Dict[str, Any]:
            year_months = [_bucket((y, m)) for m in range(1, 13)]
            return {"year": y, "totals": _fold(year_months), "months": year_months}

        return {
            "year": selected_year,
            "earliest_year": earliest_year,
            "timezone": str(tz),
            "months": months,
            "totals": _fold(months),
            "all_time": _fold(list(months_by_key.values())),
            "current_month": _bucket(current_key),
            "previous_month": _bucket(previous_key),
            "years": [
                _year(y)
                for y in sorted(
                    {k[0] for k in months_by_key}
                    | await self._external_entry_years(user_id, organization_id),
                    reverse=True,
                )
            ],
            "department_label": await self._department_label(organization_id),
            "history": [months_by_key[key] for key in sorted(months_by_key)],
            "positions": self._position_rows([by_year.get(selected_year, {})]),
            "all_time_positions": self._position_rows(list(by_year.values())),
        }

    async def _external_entry_years(
        self, user_id: UUID | str, organization_id: UUID | str
    ) -> set[int]:
        """Years holding any outside entry of the member's, in any status.

        The totals only see counted entries, but the member manages pending
        and rejected ones from the same list, so a year that holds nothing
        else must still have a heading to find them under.
        """
        year_col = func.year(ExternalShiftHours.shift_date)
        rows = await self.db.execute(
            select(year_col)
            .where(ExternalShiftHours.organization_id == str(organization_id))
            .where(ExternalShiftHours.user_id == str(user_id))
            .group_by(year_col)
        )
        return {int(y) for (y,) in rows.all() if y is not None}

    async def _department_label(self, organization_id: UUID | str) -> Optional[str]:
        """The department's short name, or its full name when none is set."""
        row = (
            await self.db.execute(
                select(Organization.short_name, Organization.name).where(
                    Organization.id == str(organization_id)
                )
            )
        ).one_or_none()
        if row is None:
            return None
        short_name, name = row
        return short_name or name

    async def get_member_shift_history(
        self,
        user_id: UUID | str,
        organization_id: UUID | str,
        year: int,
        external_limit: int = 500,
    ) -> Dict[str, Any]:
        """A member's shifts in one calendar year, one row per shift.

        The department's own shifts are the ones :meth:`get_member_month_totals`
        counts — every attendance row, plus a shift where the member has only
        approved pre-shift work — and each row's hours are that shift's share
        of the same minutes: attendance plus approved pre-shift work. Rows are
        not re-summed into the month totals; the screen takes those from the
        hours history, so a row rounded to a quarter hour can never move a
        total.

        External entries come from :class:`ExternalShiftHoursService` in every
        status, because the member manages them from this list.

        Scoped through ``Shift.organization_id`` (``shift_attendance`` carries
        no org column); assignments, templates and apparatus are each looked
        up within the same organization.
        """
        from app.services.pre_shift_work_service import approved_pre_work_minutes

        start = date(year, 1, 1)
        end = date(year, 12, 31)
        uid = str(user_id)
        org_id = str(organization_id)

        attendance_rows = (
            await self.db.execute(
                select(ShiftAttendance, Shift)
                .join(Shift, ShiftAttendance.shift_id == Shift.id)
                .where(ShiftAttendance.user_id == uid)
                .where(Shift.organization_id == org_id)
                .where(Shift.shift_date >= start)
                .where(Shift.shift_date <= end)
            )
        ).all()

        prep_by_shift = {
            str(row.shift_id): int(row.minutes or 0)
            for row in await approved_pre_work_minutes(
                self.db,
                ShiftPreWorkSession.user_id == uid,
                Shift.organization_id == org_id,
                Shift.shift_date >= start,
                Shift.shift_date <= end,
                group_by=[Shift.id.label("shift_id")],
            )
        }

        # A shift can carry more than one attendance row for the member (a
        # second check-in after a check-out). Each row is a shift in the month
        # totals, so each is a row here too; prep minutes go on the first.
        entries: List[Tuple[Shift, int, Optional[int]]] = []
        seen: set[str] = set()
        for attendance, shift in attendance_rows:
            minutes = int(attendance.duration_minutes or 0)
            if shift.id not in seen:
                minutes += prep_by_shift.get(str(shift.id), 0)
                seen.add(shift.id)
            entries.append((shift, minutes, attendance.call_count))

        prep_only_ids = [sid for sid in prep_by_shift if sid not in seen]
        if prep_only_ids:
            for shift in (
                await self.db.execute(
                    select(Shift)
                    .where(Shift.id.in_(prep_only_ids))
                    .where(Shift.organization_id == org_id)
                )
            ).scalars():
                entries.append((shift, prep_by_shift[str(shift.id)], None))

        shift_ids = list({shift.id for shift, _, _ in entries})
        positions: Dict[str, Optional[str]] = {}
        if shift_ids:
            for row in (
                await self.db.execute(
                    select(ShiftAssignment.shift_id, ShiftAssignment.position)
                    .where(ShiftAssignment.user_id == uid)
                    .where(ShiftAssignment.organization_id == org_id)
                    .where(ShiftAssignment.shift_id.in_(shift_ids))
                )
            ).all():
                positions[str(row.shift_id)] = (
                    getattr(row.position, "value", row.position) or None
                )

        template_ids = list({s.template_id for s, _, _ in entries if s.template_id})
        templates: Dict[str, str] = {}
        if template_ids:
            for row in (
                await self.db.execute(
                    select(ShiftTemplate.id, ShiftTemplate.name)
                    .where(ShiftTemplate.id.in_(template_ids))
                    .where(ShiftTemplate.organization_id == org_id)
                )
            ).all():
                templates[str(row.id)] = row.name

        apparatus = await self._get_apparatus_map(
            org_id, list({s.apparatus_id for s, _, _ in entries if s.apparatus_id})
        )

        department_shifts = []
        for shift, minutes, calls in entries:
            unit = apparatus.get(shift.apparatus_id) if shift.apparatus_id else None
            credited = bool(shift.is_finalized)
            department_shifts.append(
                {
                    "shift_id": shift.id,
                    "shift_date": shift.shift_date,
                    "start_time": shift.start_time,
                    "end_time": shift.end_time,
                    "hours": hours_from_minutes(minutes),
                    "calls": int(calls or 0) if credited else None,
                    "credited": credited,
                    "on_call": shift.duty_type == ShiftDutyType.ON_CALL.value,
                    "unit": (unit.label or None) if unit else None,
                    "template_name": templates.get(str(shift.template_id or "")),
                    "position": positions.get(str(shift.id)),
                }
            )
        department_shifts.sort(
            key=lambda e: (e["shift_date"], e["start_time"]), reverse=True
        )

        external, external_total = await ExternalShiftHoursService(
            self.db
        ).list_entries(
            org_id,
            user_id=uid,
            start_date=start,
            end_date=end,
            limit=external_limit,
        )

        return {
            "year": year,
            "department_shifts": department_shifts,
            "external_shifts": external,
            "external_total": external_total,
        }

    async def get_shift_coverage_report(
        self, organization_id: UUID | str, start_date: date, end_date: date
    ) -> List[Dict]:
        """Get shift coverage report for each date in range"""
        # Fetch all shifts in the range in one query. A cancelled shift is not
        # coverage the department owes: cancel_shift cancels every seat on it,
        # so counting it reported every cancellation as an understaffed shift.
        shift_result = await self.db.execute(
            select(Shift)
            .where(Shift.organization_id == str(organization_id))
            .where(Shift.shift_date >= start_date)
            .where(Shift.shift_date <= end_date)
            .where(Shift.status != ShiftStatus.CANCELLED)
            # Coverage is duty staffing: an outreach signup sheet's open
            # seats are not an understaffed shift (owner decision 2026-12-15,
            # SCH2-10).
            .where(duty_shifts_only())
            .order_by(Shift.shift_date.asc())
        )
        all_shifts = shift_result.scalars().all()

        # Collect all shift IDs for a single assignment query
        shift_ids = [s.id for s in all_shifts]

        # Fetch all assignments for these shifts in one query
        assignments_by_shift: Dict[str, list] = {}
        if shift_ids:
            assign_result = await self.db.execute(
                select(ShiftAssignment)
                .where(ShiftAssignment.shift_id.in_(shift_ids))
                .where(ShiftAssignment.organization_id == str(organization_id))
            )
            for a in assign_result.scalars().all():
                assignments_by_shift.setdefault(a.shift_id, []).append(a)
        filling = await self.trainee_crew_seats(
            organization_id,
            all_shifts,
            [
                a
                for rows in assignments_by_shift.values()
                for a in rows
                if a.assignment_status
                in (AssignmentStatus.ASSIGNED, AssignmentStatus.CONFIRMED)
            ],
        )

        # Build apparatus min_staffing lookup for shifts that have an apparatus_id
        apparatus_ids = list({s.apparatus_id for s in all_shifts if s.apparatus_id})
        # Resolved across both apparatus tables — a shift's apparatus_id may name
        # either, and an id that fails to resolve silently drops the
        # understaffing badge for that shift. See utils/apparatus_ref.
        apparatus_min_staffing: Dict[str, int] = {
            key: value.min_staffing
            for key, value in (
                await resolve_apparatus_display_map(
                    self.db, apparatus_ids, organization_id
                )
            ).items()
            if value.min_staffing is not None
        }

        # Group shifts by date
        shifts_by_date: Dict[date, list] = {}
        for s in all_shifts:
            shifts_by_date.setdefault(s.shift_date, []).append(s)

        report = []
        current = start_date
        while current <= end_date:
            day_shifts = shifts_by_date.get(current, [])

            total_assigned = 0
            total_confirmed = 0
            understaffed_shifts = 0

            for shift in day_shifts:
                all_assignments = assignments_by_shift.get(shift.id, [])
                # Only count active assignments (assigned/confirmed)
                active = [
                    a
                    for a in all_assignments
                    if a.assignment_status
                    in (
                        AssignmentStatus.ASSIGNED,
                        AssignmentStatus.CONFIRMED,
                    )
                ]
                assigned_count = len(active)
                confirmed_count = sum(
                    1
                    for a in active
                    if a.assignment_status == AssignmentStatus.CONFIRMED
                )
                total_assigned += assigned_count
                total_confirmed += confirmed_count

                # Check staffing: use required positions when available,
                # otherwise fall back to min_staffing headcount.
                slots = self.normalize_positions(shift.positions)
                required_slots = [s for s in slots if s.get("required", True)]
                if required_slots:
                    # Count how many required positions are filled
                    active_pos = [
                        filling.get(str(a.id))
                        or str(getattr(a.position, "value", a.position))
                        for a in active
                    ]
                    unfilled = 0
                    pos_pool = list(active_pos)
                    for slot in required_slots:
                        slot_name = slot["position"].lower()
                        matched = False
                        for idx, ap in enumerate(pos_pool):
                            if ap.lower() == slot_name:
                                pos_pool.pop(idx)
                                matched = True
                                break
                        if not matched:
                            unfilled += 1
                    is_understaffed = unfilled > 0
                else:
                    # The same headcount filter_shifts_with_open_positions uses
                    # for the open-shifts list and the widget: the shift's own
                    # minimum, then its apparatus's, then one. Reading the
                    # apparatus first called a four-seat shift with one member
                    # covered here while those screens showed three seats open.
                    min_staff = shift.min_staffing
                    if min_staff is None and shift.apparatus_id:
                        min_staff = apparatus_min_staffing.get(shift.apparatus_id)
                    if min_staff is None:
                        min_staff = 1
                    # A trainee who fills no crew seat is not counted in the crew.
                    trainee_seats = {
                        token.casefold() for token in self._training_tokens(shift)
                    }
                    crew_count = sum(
                        str(a.id) in filling
                        or str(getattr(a.position, "value", a.position)).casefold()
                        not in trainee_seats
                        for a in active
                    )
                    is_understaffed = crew_count < min_staff
                if is_understaffed:
                    understaffed_shifts += 1

            report.append(
                {
                    "date": current.isoformat(),
                    "total_shifts": len(day_shifts),
                    "total_assigned": total_assigned,
                    "total_confirmed": total_confirmed,
                    "understaffed_shifts": understaffed_shifts,
                }
            )

            current += timedelta(days=1)

        return report

    async def get_call_volume_report(
        self,
        organization_id: UUID | str,
        start_date: date,
        end_date: date,
        group_by: str = "day",
    ) -> Dict[str, Any]:
        """Call volume by period, with each period's type breakdown and average
        response, plus the average over every call in the range.

        The overall figure is per call (owner decision 2026-12-15, SCH2-11):
        averaging the periods' averages weighed a day with one slow call the
        same as a day with forty.
        """
        # Get all calls with their shift dates in a single joined query
        result = await self.db.execute(
            select(ShiftCall, Shift.shift_date)
            .join(Shift, ShiftCall.shift_id == Shift.id)
            .where(ShiftCall.organization_id == str(organization_id))
            .where(Shift.shift_date >= start_date)
            .where(Shift.shift_date <= end_date)
            .order_by(Shift.shift_date.asc())
        )

        call_data = [(row[1], row[0]) for row in result.all()]

        # Group by period
        groups: Dict[str, list] = {}
        for shift_date_val, call in call_data:
            if group_by == "week":
                key = sunday_week_start(shift_date_val).isoformat()
            elif group_by == "month":
                key = f"{shift_date_val.year}-{shift_date_val.month:02d}"
            else:  # day
                key = shift_date_val.isoformat()

            if key not in groups:
                groups[key] = []
            groups[key].append(call)

        def average(seconds: List[float]) -> Optional[float]:
            return round(sum(seconds) / len(seconds), 1) if seconds else None

        periods = []
        all_response_times: List[float] = []
        for period, period_calls in sorted(groups.items()):
            type_counts: Dict[str, int] = {}
            response_times: List[float] = []

            for call in period_calls:
                call_type = call.incident_type or "unknown"
                type_counts[call_type] = type_counts.get(call_type, 0) + 1

                # Compute response time from dispatched_at to on_scene_at
                if call.dispatched_at and call.on_scene_at:
                    delta = (call.on_scene_at - call.dispatched_at).total_seconds()
                    if delta > 0:
                        response_times.append(delta)

            all_response_times += response_times
            periods.append(
                {
                    "period": period,
                    "total_calls": len(period_calls),
                    "by_type": type_counts,
                    "avg_response_seconds": average(response_times),
                }
            )

        return {
            "periods": periods,
            "avg_response_seconds": average(all_response_times),
        }

    async def get_my_shifts(
        self,
        user_id: UUID | str,
        organization_id: UUID | str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        skip: int = 0,
        limit: int = 50,
    ) -> Tuple[List[Dict], int]:
        """Get all shifts where a user has an assignment or attendance record"""
        # Build subquery for shifts with active assignments or attendance for
        # this user.  Exclude declined, cancelled, and no-show assignments so
        # the dashboard "My Upcoming Shifts" only shows shifts the user is
        # actively on.
        active_statuses = [
            AssignmentStatus.ASSIGNED,
            AssignmentStatus.CONFIRMED,
            AssignmentStatus.PENDING,
        ]
        assignment_shift_ids = (
            select(ShiftAssignment.shift_id)
            .where(ShiftAssignment.user_id == str(user_id))
            .where(ShiftAssignment.organization_id == str(organization_id))
            .where(ShiftAssignment.assignment_status.in_(active_statuses))
        )
        attendance_shift_ids = select(ShiftAttendance.shift_id).where(
            ShiftAttendance.user_id == str(user_id)
        )

        query = (
            select(Shift)
            .where(Shift.organization_id == str(organization_id))
            .where(
                or_(
                    Shift.id.in_(assignment_shift_ids),
                    Shift.id.in_(attendance_shift_ids),
                )
            )
        )

        if start_date:
            query = query.where(Shift.shift_date >= start_date)
        if end_date:
            query = query.where(Shift.shift_date <= end_date)

        # Count
        count_query = select(func.count()).select_from(query.subquery())
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        # Paginated results. The id breaks ties between shifts sharing a
        # date and start time, so a page boundary never repeats or skips one.
        query = (
            query.order_by(
                Shift.shift_date.asc(), Shift.start_time.asc(), Shift.id.asc()
            )
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(query)
        shifts = result.scalars().all()

        # Batch-load user-specific assignments and attendance for all shifts
        shift_id_list = [s.id for s in shifts]
        user_assignments: Dict[str, Any] = {}
        user_attendances: Dict[str, Any] = {}
        if shift_id_list:
            assign_result = await self.db.execute(
                select(ShiftAssignment)
                .where(ShiftAssignment.shift_id.in_(shift_id_list))
                .where(ShiftAssignment.user_id == str(user_id))
            )
            for a in assign_result.scalars().all():
                user_assignments[a.shift_id] = a

            att_result = await self.db.execute(
                select(ShiftAttendance)
                .where(ShiftAttendance.shift_id.in_(shift_id_list))
                .where(ShiftAttendance.user_id == str(user_id))
            )
            for att_row in att_result.scalars().all():
                user_attendances[att_row.shift_id] = att_row

        # Batch-load apparatus and officer enrichment data
        apparatus_ids = list({s.apparatus_id for s in shifts if s.apparatus_id})
        apparatus_map = await self._get_apparatus_map(organization_id, apparatus_ids)
        officer_ids = list({s.shift_officer_id for s in shifts if s.shift_officer_id})
        user_name_map = await self._get_user_name_map(officer_ids)

        # Enrich with user-specific data
        shift_list = []
        for shift in shifts:
            assignment = user_assignments.get(shift.id)
            attendance = user_attendances.get(shift.id)

            shift_dict = {
                "id": shift.id,
                "organization_id": shift.organization_id,
                "shift_date": (
                    shift.shift_date.isoformat() if shift.shift_date else None
                ),
                "start_time": (
                    shift.start_time.isoformat() if shift.start_time else None
                ),
                "end_time": (shift.end_time.isoformat() if shift.end_time else None),
                "notes": shift.notes,
                "apparatus_id": shift.apparatus_id,
                "shift_officer_id": shift.shift_officer_id,
                "positions": shift.positions,
                "color": shift.color,
                "created_at": (
                    shift.created_at.isoformat() if shift.created_at else None
                ),
                "updated_at": (
                    shift.updated_at.isoformat() if shift.updated_at else None
                ),
                "assignment": (
                    {
                        "id": assignment.id,
                        "position": (
                            getattr(assignment.position, "value", assignment.position)
                            or None
                        ),
                        "status": (
                            assignment.assignment_status.value
                            if assignment.assignment_status
                            else None
                        ),
                        "confirmed_at": (
                            assignment.confirmed_at.isoformat()
                            if assignment.confirmed_at
                            else None
                        ),
                    }
                    if assignment
                    else None
                ),
                "attendance": (
                    {
                        "id": attendance.id,
                        "checked_in_at": (
                            attendance.checked_in_at.isoformat()
                            if attendance.checked_in_at
                            else None
                        ),
                        "checked_out_at": (
                            attendance.checked_out_at.isoformat()
                            if attendance.checked_out_at
                            else None
                        ),
                        "duration_minutes": attendance.duration_minutes,
                    }
                    if attendance
                    else None
                ),
            }
            self._enrich_shift_dict(shift_dict, apparatus_map, user_name_map)
            shift_list.append(shift_dict)

        return shift_list, total

    # ============================================
    # Shift Compliance
    # ============================================

    async def _credited_shift_hours(
        self,
        organization_id: str,
        start: date,
        end: date,
        user_ids: Sequence[str],
        seat: Optional[str] = None,
    ) -> Dict[str, List[CreditedHours]]:
        """Each member's credited shift hours by date, for HOURS grading.

        The hours ``get_shift_compliance`` sums for its hours column, dated so
        the shared grader can window and prorate them: finalized attendance
        on this department's shifts, counted external shifts, and approved
        pre-shift work on finalized shifts. Minutes are kept raw, so a
        shortfall is never rounded away.

        With ``seat``, only shifts the member held that seat on count, read
        through :func:`member_seat_on_shift`; external shifts carry no seat
        of ours and drop out (owner decisions, 2026-11-26).
        """
        from app.services.pre_shift_work_service import approved_pre_work_minutes

        if not user_ids:
            return {}
        ids = [str(u) for u in user_ids]
        minutes: Dict[str, Dict[date, int]] = {}

        def _add(user_id: Any, when: date, value: Any) -> None:
            per_day = minutes.setdefault(str(user_id), {})
            per_day[when] = per_day.get(when, 0) + int(value or 0)

        seats = member_seat_on_shift(ShiftAssignment.user_id.in_(ids))
        attendance_query = (
            select(
                ShiftAttendance.user_id,
                Shift.shift_date,
                func.coalesce(func.sum(ShiftAttendance.duration_minutes), 0),
            )
            .join(Shift, ShiftAttendance.shift_id == Shift.id)
            .where(duty_shifts_only())
            .where(Shift.organization_id == organization_id)
            .where(Shift.shift_date >= start)
            .where(Shift.shift_date <= end)
            .where(Shift.is_finalized.is_(True))
            .where(ShiftAttendance.user_id.in_(ids))
            .group_by(ShiftAttendance.user_id, Shift.shift_date)
        )
        pre_work_filters: List[Any] = [
            Shift.organization_id == organization_id,
            Shift.shift_date >= start,
            Shift.shift_date <= end,
            Shift.is_finalized.is_(True),
            ShiftPreWorkSession.user_id.in_(ids),
        ]
        pre_work_joins: List[Tuple[Any, Any]] = []
        if seat:
            attendance_query = attendance_query.join(
                seats,
                and_(
                    seats.c.shift_id == Shift.id,
                    seats.c.user_id == ShiftAttendance.user_id,
                ),
            ).where(seat_matches(seats.c.position, seat))
            pre_work_joins.append(
                (
                    seats,
                    and_(
                        seats.c.shift_id == Shift.id,
                        seats.c.user_id == ShiftPreWorkSession.user_id,
                    ),
                )
            )
            pre_work_filters.append(seat_matches(seats.c.position, seat))

        for user_id, when, value in (await self.db.execute(attendance_query)).all():
            _add(user_id, when, value)

        for row in await approved_pre_work_minutes(
            self.db,
            *pre_work_filters,
            group_by=[ShiftPreWorkSession.user_id, Shift.shift_date],
            outer_joins=pre_work_joins,
        ):
            _add(row[0], row[1], row.minutes)

        if not seat:
            external = await ExternalShiftHoursService(
                self.db
            ).counted_minutes_by_user_and_date(organization_id, start, end, ids)
            for user_id, per_day in external.items():
                for when, value in per_day.items():
                    _add(user_id, when, value)

        return {
            user_id: [
                CreditedHours(completion_date=when, hours_completed=value / 60.0)
                for when, value in sorted(per_day.items())
            ]
            for user_id, per_day in minutes.items()
        }

    async def get_shift_compliance(
        self, organization_id: UUID | str, reference_date: Optional[date] = None
    ) -> List[Dict]:
        """
        Compute shift/hours compliance for all members against active
        shift-credited TrainingRequirements of type SHIFTS or HOURS.

        Only requirements marked ``shift_credited`` are graded here. Shift
        attendance is not training, so an HOURS requirement the department
        has not opted in stays with the training screens, which grade it from
        training records — grading it here as well put two answers to one
        question on two screens (W37-2).

        A SHIFTS requirement is graded by the shared compliance grader
        (``evaluate_member_requirement_detail``) from the shared count of
        shifts worked (``load_credited_shift_dates``): finalized attendance
        plus counted external shifts, over the requirement's own compliance
        window and cut-off, with training waivers applied. That is the figure
        the compliance matrix, My Training and the annual report show for the
        same member (shifts-three-sources). Its ``period_start`` /
        ``period_end`` are that window, and are ``None`` where the window is
        open (a one-time requirement counts every shift on record).

        A shift-credited HOURS requirement goes through the same grader, with
        the member's credited shift hours (``_credited_shift_hours``) in place
        of training records: the same window, cut-off, catch-up rule and
        training waivers, so a waived month is excused here exactly as on the
        member's training screens. Its hours count finalized shifts only, as
        the SHIFTS rows do. It used its own rolling-only, leave-only
        adjustment before, which ignored training waivers (pitfall 29).

        Returns a list of requirement compliance summaries, each containing
        per-member progress data.
        """
        if reference_date is None:
            reference_date = await resolve_org_today(self.db, organization_id)

        # 1. Get active shift/hours requirements for this org
        req_result = await self.db.execute(
            select(TrainingRequirement)
            .where(TrainingRequirement.organization_id == str(organization_id))
            .where(TrainingRequirement.active.is_(True))
            .where(TrainingRequirement.shift_credited.is_(True))
            .where(
                TrainingRequirement.requirement_type.in_(
                    [
                        RequirementType.SHIFTS.value,
                        RequirementType.HOURS.value,
                    ]
                )
            )
            .order_by(TrainingRequirement.name)
        )
        requirements = req_result.scalars().all()

        if not requirements:
            return []

        # 2. Get all active users with their positions. Compliance profiles
        # and requirement scoping both read them; positions is a lazy
        # relationship, so reading it unloaded on an AsyncSession raises
        # MissingGreenlet.
        user_result = await self.db.execute(
            select(User)
            .options(selectinload(User.positions))
            .where(User.organization_id == str(organization_id))
            .where(User.is_active)
            .order_by(User.last_name, User.first_name)
        )
        all_users = user_result.scalars().all()

        # Which of these requirements grade each member: their compliance
        # profile's list, then type, rank, position and join date, as the
        # compliance matrix resolves it (owner decision 2026-11-20, CLAUDE.md
        # pitfall 29). Each row here is one requirement's met or unmet, with
        # no member standing, so the profile narrows who is listed and its
        # thresholds do not apply.
        grading = await load_compliance_grading(self.db, str(organization_id))
        graded_ids: Dict[str, set] = {
            str(u.id): {
                str(r.id)
                for r in grading.for_member(u, list(requirements)).requirements
            }
            for u in all_users
        }

        # Every row is graded by the shared grader, on the same cut-off and
        # waivers the training screens use (CLAUDE.md pitfall 29): SHIFTS from
        # the shared count of shifts worked, HOURS from the same credited
        # hours this report has always summed.
        include_current_month = grading.include_current_month
        shifts_by_user: Dict[str, List[date]] = {}
        if any(counts_shift_attendance(r) for r in requirements):
            shifts_by_user = await load_credited_shift_dates(
                self.db,
                str(organization_id),
                [u.id for u in all_users],
                requirements,
                reference_date,
                include_current_month,
            )
        waivers_by_user = await fetch_org_waivers(self.db, str(organization_id))

        # 3. For each requirement, compute compliance
        compliance_data: List[Dict[str, Any]] = []

        for req in requirements:
            is_shifts = req.requirement_type == RequirementType.SHIFTS.value
            req_as_of = requirement_as_of(req, reference_date, include_current_month)
            # The grader's last counted day: a rolling window's credit runs to
            # it, so the hours loaded below must reach it too.
            open_start, open_end = completion_window(
                req,
                req_as_of,
                counted_through(
                    reference_date, req_as_of, grading.count_excluded_month
                ),
            )
            # The attendance and external queries below need concrete bounds;
            # an open end of the window reads every shift on that side.
            period_start = open_start or date.min
            period_end = open_end or date.max

            # Determine required value
            required_value: float
            if is_shifts:
                required_value = req.required_shifts or 0
            else:
                required_value = req.required_hours or 0

            # Who this requirement grades: the member's compliance profile,
            # then the shared applicability check every training screen uses
            # (CLAUDE.md pitfall 29), resolved once per member above. This
            # report matched required_roles against the rank before the
            # graders did (CMP4-5), and honours required_membership_types,
            # so a requirement grades the same members here as on the
            # compliance matrix.
            applicable_users = [
                user for user in all_users if str(req.id) in graded_ids[str(user.id)]
            ]

            if not applicable_users:
                compliance_data.append(
                    {
                        "requirement_id": req.id,
                        "requirement_name": req.name,
                        "requirement_type": req.requirement_type,
                        "required_value": required_value,
                        "frequency": req.frequency,
                        "period_start": open_start.isoformat() if open_start else None,
                        "period_end": open_end.isoformat() if open_end else None,
                        "members": [],
                        "total_members": 0,
                        "compliant_count": 0,
                        "non_compliant_count": 0,
                        "compliance_rate": 0,
                    }
                )
                continue

            # Batch-query attendance for all applicable users in the period.
            # Finalized shifts only, as the shared count of shifts worked and
            # My Hours credit them: pending, member-controlled attendance is
            # not credit until an officer closes the shift out.
            user_ids = [u.id for u in applicable_users]
            # A requirement limited to one seat counts, and shows, only the
            # shifts held in that seat; outside-agency time carries no seat of
            # ours (owner decisions, 2026-11-26).
            seat = req.credited_seat or None
            att_query = (
                select(
                    ShiftAttendance.user_id,
                    func.count(ShiftAttendance.id).label("shift_count"),
                    func.coalesce(func.sum(ShiftAttendance.duration_minutes), 0).label(
                        "total_minutes"
                    ),
                )
                .join(Shift, ShiftAttendance.shift_id == Shift.id)
                .where(duty_shifts_only())
                .where(Shift.organization_id == str(organization_id))
                .where(Shift.shift_date >= period_start)
                .where(Shift.shift_date <= period_end)
                .where(Shift.is_finalized.is_(True))
                .where(ShiftAttendance.user_id.in_(user_ids))
                .group_by(ShiftAttendance.user_id)
            )
            if seat:
                seated = member_seat_on_shift(
                    ShiftAssignment.user_id.in_([str(u) for u in user_ids])
                )
                att_query = att_query.join(
                    seated,
                    and_(
                        seated.c.shift_id == Shift.id,
                        seated.c.user_id == ShiftAttendance.user_id,
                    ),
                ).where(seat_matches(seated.c.position, seat))
            att_result = await self.db.execute(att_query)
            attendance_map: Dict[str, Dict] = {}
            for row in att_result.all():
                attendance_map[row.user_id] = {
                    "shift_count": row.shift_count,
                    "total_minutes": row.total_minutes,
                    "total_hours": hours_from_minutes(row.total_minutes),
                }

            # Approved pre-shift work adds hours under the same finalized rule
            # as the attendance above, and never a shift.
            from app.services.pre_shift_work_service import (
                approved_pre_work_minutes,
                approved_pre_work_minutes_by_user,
            )

            prep_map: Dict[str, int] = {}
            external_map: Dict[str, Dict[str, int]] = {}
            if seat:
                prep_map = {
                    str(row[0]): int(row.minutes or 0)
                    for row in await approved_pre_work_minutes(
                        self.db,
                        Shift.organization_id == str(organization_id),
                        Shift.shift_date >= period_start,
                        Shift.shift_date <= period_end,
                        Shift.is_finalized.is_(True),
                        ShiftPreWorkSession.user_id.in_([str(u) for u in user_ids]),
                        seat_matches(seated.c.position, seat),
                        group_by=[ShiftPreWorkSession.user_id],
                        outer_joins=[
                            (
                                seated,
                                and_(
                                    seated.c.shift_id == Shift.id,
                                    seated.c.user_id == ShiftPreWorkSession.user_id,
                                ),
                            )
                        ],
                    )
                }
            else:
                prep_map = await approved_pre_work_minutes_by_user(
                    self.db,
                    organization_id,
                    period_start,
                    period_end,
                    finalized_only=True,
                    user_ids=[str(u) for u in user_ids],
                )
                # Shifts worked on another jurisdiction's apparatus count
                # toward the requirement the same way a shift here does: one
                # entry is one shift, and its minutes are hours on duty.
                external_map = await ExternalShiftHoursService(
                    self.db
                ).counted_totals_by_user(
                    str(organization_id), period_start, period_end, user_ids
                )

            # The same hours again, dated, for the grader: a waived month or
            # a freshness cut-off needs to know when they fell.
            hours_by_user: Dict[str, List[CreditedHours]] = {}
            if not is_shifts:
                hours_by_user = await self._credited_shift_hours(
                    str(organization_id), period_start, period_end, user_ids, seat
                )

            # Build member compliance list
            members = []
            compliant_count = 0
            graded_count = 0

            for user in applicable_users:
                att = attendance_map.get(
                    user.id, {"shift_count": 0, "total_minutes": 0, "total_hours": 0.0}
                )
                ext = external_map.get(user.id, {"shift_count": 0, "minutes": 0})
                shift_count = int(att["shift_count"] or 0) + ext["shift_count"]
                total_minutes = (
                    int(att["total_minutes"] or 0)
                    + ext["minutes"]
                    + prep_map.get(str(user.id), 0)
                )
                total_hours = hours_from_minutes(total_minutes)

                ev = evaluate_member_requirement_detail(
                    req,
                    [],
                    reference_date,
                    waivers=waivers_by_user.get(str(user.id), []),
                    org_include_current_month=include_current_month,
                    count_excluded_month=grading.count_excluded_month,
                    join_date=member_join_date(user),
                    shift_dates=shifts_by_user.get(str(user.id), []),
                    credited_hours=(
                        None if is_shifts else hours_by_user.get(str(user.id), [])
                    ),
                )
                raw_value = float(ev.progress_current or 0)
                member_required = ev.progress_required or 0
                leave_months = ev.waived_months
                is_compliant = ev.status == TrainingStatus.COMPLETED.value
                deadline = (
                    date.fromisoformat(ev.catch_up_deadline)
                    if ev.catch_up_deadline
                    else None
                )
                completed_value: float
                if is_shifts:
                    completed_value = raw_value
                    shift_count = int(raw_value)
                else:
                    # Shown at quarter-hour precision, and graded on that
                    # figure (owner decision 2026-12-12), so the percentage
                    # is of it too.
                    completed_value = hours_from_minutes(round(raw_value * 60))
                # A compliant row reads 100 whatever the arithmetic says: the
                # grader passes recorded hours that meet a prorated target
                # even when the quarter-hour figure shown falls just short
                # (meets_required_hours), and the percentage must not sit
                # below 100 beside that grade.
                if is_compliant:
                    percentage = 100.0
                elif member_required > 0:
                    percentage = round(completed_value / member_required * 100, 1)
                else:
                    percentage = 0.0
                if deadline is None:
                    graded_count += 1
                    if is_compliant:
                        compliant_count += 1

                members.append(
                    {
                        "user_id": user.id,
                        "first_name": user.first_name,
                        "last_name": user.last_name,
                        "full_name": user.full_name,
                        "rank": user.rank,
                        "completed_value": completed_value,
                        "required_value": member_required,
                        "leave_months": leave_months,
                        "percentage": min(percentage, 100),
                        "compliant": is_compliant,
                        "shift_count": shift_count,
                        "total_hours": total_hours,
                        "external_shift_count": ext["shift_count"],
                        "external_hours": hours_from_minutes(ext["minutes"]),
                        "catch_up_deadline": deadline.isoformat() if deadline else None,
                    }
                )

            total_members = graded_count
            non_compliant = total_members - compliant_count
            compliance_rate = round(
                (compliant_count / total_members * 100) if total_members > 0 else 0, 1
            )

            compliance_data.append(
                {
                    "requirement_id": req.id,
                    "requirement_name": req.name,
                    "requirement_type": req.requirement_type,
                    "required_value": required_value,
                    "frequency": req.frequency,
                    "period_start": open_start.isoformat() if open_start else None,
                    "period_end": open_end.isoformat() if open_end else None,
                    "members": members,
                    "total_members": total_members,
                    "compliant_count": compliant_count,
                    "non_compliant_count": non_compliant,
                    "compliance_rate": compliance_rate,
                }
            )

        return compliance_data

    # ============================================
    # Shift Finalization
    # ============================================

    async def _count_incomplete_end_checks(
        self, shift_id: UUID, organization_id: UUID | str
    ) -> int:
        """Count end-of-shift equipment checks that are missing or incomplete."""
        from app.services.equipment_check_service import EquipmentCheckService

        svc = EquipmentCheckService(self.db)
        summaries = await svc.get_shift_check_status(
            str(shift_id), str(organization_id)
        )
        return sum(
            1
            for s in summaries
            if s.get("check_timing") == "end_of_shift" and not s.get("is_completed")
        )

    @staticmethod
    def trainee_reports_required(org: Any) -> bool:
        """Whether this department requires trainee reports before close-out.

        The Shift Reports setting "Require officer shift completion report"
        (``shift_reports.post_shift_validation.require_officer_report``). The
        screen shows that box only while post-shift validation is on, so a
        stored value behind validation turned off does not enforce anything.
        """
        settings = (getattr(org, "settings", None) or {}) if org else {}
        psv = (settings.get("shift_reports") or {}).get("post_shift_validation") or {}
        return bool(psv.get("enabled", True)) and bool(
            psv.get("require_officer_report", False)
        )

    async def missing_trainee_reports(
        self, shift_id: UUID | str, organization_id: UUID | str
    ) -> List[Tuple[str, str]]:
        """Members in a training seat on this shift with no report filed for it.

        Owner decision 2026-10-29: when the department requires reports, each
        member seated in a training slot needs a shift completion report for
        this shift before it can be closed out. A shift with no training seats
        needs none. Returned as ``(user_id, name)``, ordered by name.
        """
        seated = (
            await self.db.execute(
                select(ShiftAssignment.user_id, User)
                .join(User, User.id == ShiftAssignment.user_id)
                .where(
                    ShiftAssignment.shift_id == str(shift_id),
                    ShiftAssignment.is_training.is_(True),
                    ShiftAssignment.assignment_status.in_(
                        self.WORKING_ASSIGNMENT_STATUSES
                    ),
                    User.organization_id == str(organization_id),
                )
            )
        ).all()
        if not seated:
            return []
        reported = set(
            (
                await self.db.execute(
                    select(ShiftCompletionReport.trainee_id).where(
                        ShiftCompletionReport.shift_id == str(shift_id),
                        ShiftCompletionReport.organization_id == str(organization_id),
                    )
                )
            )
            .scalars()
            .all()
        )
        missing = {
            str(user_id): (user.display_name or "A member")
            for user_id, user in seated
            if str(user_id) not in {str(r) for r in reported}
        }
        return sorted(missing.items(), key=lambda item: (item[1], item[0]))

    async def finalize_shift(
        self,
        shift_id: UUID,
        organization_id: UUID | str,
        finalized_by_user_id: str,
        manual_hours: Optional[List[Dict[str, Any]]] = None,
        override_incomplete_checks: bool = False,
        pass_down_notes: Optional[str] = None,
        reported_call_count: Optional[int] = None,
        reported_call_types: Optional[Dict[str, int]] = None,
        member_call_counts_in: Optional[Dict[str, int]] = None,
        attach_call_ids: Optional[List[str]] = None,
        override_missing_reports: bool = False,
    ) -> Tuple[Optional[Shift], Optional[str]]:
        """Mark a shift as finalized after officer review.

        Validates that the shift has ended before allowing finalization.
        Snapshots call_count and total_hours onto the shift record so
        the values are preserved even if attendance records change later.

        ``manual_hours`` is an optional list of
        ``{"user_id": str, "hours": float}`` dicts that create attendance
        records for members who did not check in/out.

        Call volume comes from one of two places depending on the org's
        ``call_tracking.mode``. In ``detailed`` mode it is derived from the
        per-incident ``ShiftCall`` rows, as it always has been. In
        ``count_only`` mode the officer reports a number at close-out and it is
        recorded as PII-free ``OrgCall``/``OrgCallResponse`` rows, which then
        become the source of truth for the snapshot — so re-finalizing cannot
        wipe a typed number back to zero the way a bare
        ``COUNT(ShiftCall)`` would.

        When the org enables ``require_end_of_shift_checks``, finalization is
        rejected while any end-of-shift equipment check is outstanding, unless
        ``override_incomplete_checks`` is set (the caller audit-logs the
        override). ``pass_down_notes`` records the crew handoff.

        When the department requires trainee reports, finalization is also
        rejected while a member in a training seat has no shift completion
        report for this shift, unless ``override_missing_reports`` is set (only
        a scheduling admin may, and the caller audit-logs it).
        """
        self.last_finalize_waived_checks = False
        self.last_finalize_waived_reports = False
        try:
            # Before the shift: settling an imported sign-up takes them this way
            # round, and changing time here weighs those sign-ups again.
            await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
            # for_update=True for lock-ordering consistency with
            # member_check_in, not because finalization itself has a
            # capacity race: that method now locks the shift row before
            # touching ShiftAttendance, and this method locks ShiftAttendance
            # rows first (via the auto-close-open-attendance flush below)
            # before updating the shift row itself at commit. Two methods
            # taking the same two locks in opposite orders is a textbook
            # InnoDB deadlock — a check-in landing while an officer finalizes
            # the same shift could have either transaction aborted with a
            # deadlock error. Locking the shift here first makes both
            # methods agree on shift-then-attendance ordering.
            shift = await self.get_shift_by_id(
                shift_id, organization_id, for_update=True
            )
            if not shift:
                return None, "Shift not found"

            if shift.is_finalized:
                return None, "Shift is already finalized"

            # A cancelled shift did not run; finalizing it would snapshot and
            # credit hours for it.
            if shift.status == ShiftStatus.CANCELLED:
                return None, "Cannot finalize a cancelled shift"

            now = datetime.now(timezone.utc)
            if shift.end_time and shift.end_time > now:
                return None, "Cannot finalize a shift that has not ended"

            # One org fetch serves both the equipment-check enforcement below
            # and the call-tracking mode further down. Reading it twice was a
            # redundant round-trip on a path that already does several.
            org = (
                await self.db.execute(
                    select(Organization).where(Organization.id == str(organization_id))
                )
            ).scalar_one_or_none()
            # Imported here rather than at module scope, matching the sibling
            # call site above: a top-level import closes the cycle.
            from app.services.shift_eligibility_service import (
                ShiftEligibilityService,
            )

            eligibility = ShiftEligibilityService(self.db)
            count_only = (
                eligibility.get_call_tracking_settings(org).get("mode")
                == CallTrackingMode.COUNT_ONLY
                if org
                else False
            )

            # Refuse the close-out call figures rather than ignoring them.
            # Outside count-only tracking the snapshot below is
            # COUNT(ShiftCall), so a number an officer typed used to vanish
            # behind a 200 with nothing on screen saying which value won —
            # the worst shape for a figure that ends up in a grant
            # application. Checked before anything is written so the refusal
            # leaves no half-applied finalize behind.
            if not count_only and (
                reported_call_count is not None
                or reported_call_types
                or attach_call_ids
                or member_call_counts_in
            ):
                return None, (
                    "This organization does not record a call count at close-out"
                )

            # Enforce end-of-shift equipment checks when the org requires it.
            # Each gate below is worked out even under its override, so the
            # audit log can tell an override that waived something from a
            # ticked box on a close-out that needed none.
            require_checks = bool(
                ((org.settings or {}) if org else {})
                .get("scheduling", {})
                .get("require_end_of_shift_checks", False)
            )
            if require_checks:
                outstanding = await self._count_incomplete_end_checks(
                    shift_id, organization_id
                )
                if outstanding > 0:
                    if not override_incomplete_checks:
                        return None, (
                            f"{counted(outstanding, 'end-of-shift equipment check is', 'end-of-shift equipment checks are')} "
                            "incomplete. Complete the checks, or finalize with "
                            "an override."
                        )
                    self.last_finalize_waived_checks = True

            if self.trainee_reports_required(org):
                missing = await self.missing_trainee_reports(shift_id, organization_id)
                if missing:
                    if not override_missing_reports:
                        return None, list_within_detail_limit(
                            "A shift completion report is still needed for: ",
                            [name for _, name in missing],
                            suffix=". File it, or ask a scheduling admin to "
                            "close out with an override.",
                        )
                    self.last_finalize_waived_reports = True

            # Shift evaluations are required whenever a program's form (or a
            # required general form) calls for one, whatever the report
            # setting says: attaching a form is the department's opt-in, and a
            # department that has attached none sees no change. The same
            # admin override, with its audited reason, closes out without them.
            from app.services.shift_evaluation_service import (
                ShiftEvaluationService,
            )

            # store=False: committing here would release the lock on the
            # shift mid-close-out. The evaluations it checked are set on
            # the shift and stored by this close-out's own commit.
            missing_evaluations = await ShiftEvaluationService(
                self.db
            ).missing_required(shift_id, organization_id, store=False)
            if missing_evaluations:
                if not override_missing_reports:
                    return None, list_within_detail_limit(
                        "A shift evaluation is still needed for: ",
                        [label for _, label in missing_evaluations],
                        suffix=". Fill it in from the shift report, or ask a "
                        "scheduling admin to close out with an override.",
                    )
                self.last_finalize_waived_reports = True

            # Create attendance records for manually-entered hours
            #
            # Locking read: the shift row above is now locked (for_update),
            # but that alone does not refresh this transaction's REPEATABLE
            # READ snapshot for a *different* table. _authorize_shift_management
            # ran a plain shift query first (the earliest read in this
            # transaction), which is what establishes that snapshot -- a
            # concurrent check-in's attendance row committed after that point
            # but before this locking wait resolved would otherwise be
            # invisible here, same as Pitfall #27's second half.
            entered: List[ShiftAttendance] = []
            if manual_hours:
                existing = await self.db.execute(
                    select(ShiftAttendance.user_id)
                    .where(ShiftAttendance.shift_id == str(shift_id))
                    .with_for_update()
                )
                existing_user_ids = {row[0] for row in existing.all()}
                for entry in manual_hours:
                    uid = str(entry["user_id"])
                    if uid in existing_user_ids:
                        continue
                    # SCH-6: the manual-hours user_id is client-supplied — don't
                    # credit (and create an attendance row for) a user outside the
                    # caller's org on this org's shift. hours is already bounded
                    # (0 < hours <= 48) at the schema layer.
                    if not await self._user_in_org(uid, organization_id):
                        return None, "One or more members are not in your organization"
                    att = ShiftAttendance(
                        id=generate_uuid(),
                        shift_id=str(shift_id),
                        user_id=uid,
                        duration_minutes=round(entry["hours"] * 60),
                        checked_in_at=shift.start_time,
                        checked_out_at=shift.end_time,
                    )
                    self.db.add(att)
                    entered.append(att)
                await self.db.flush()

            # Auto-close open attendance (checked in, never checked out).
            # Same locking-read requirement as the manual_hours query above:
            # the transaction's snapshot predates the shift lock, so this
            # must be a current read to see a concurrent check-in that
            # committed while finalize_shift was waiting on the shift lock.
            open_att_result = await self.db.execute(
                select(ShiftAttendance)
                .where(
                    ShiftAttendance.shift_id == str(shift_id),
                    ShiftAttendance.checked_in_at.isnot(None),
                    ShiftAttendance.checked_out_at.is_(None),
                )
                .with_for_update()
            )
            for open_att in open_att_result.scalars().all():
                open_att.checked_out_at = shift.end_time or now
                if open_att.checked_in_at:
                    delta = open_att.checked_out_at - open_att.checked_in_at
                    open_att.duration_minutes = max(int(delta.total_seconds() / 60), 0)
                entered.append(open_att)
            await self.db.flush()
            await self._weigh_signups_again(organization_id, entered)

            # A row left with no times and no hours records nobody working:
            # its times were cleared at close-out. Kept, it would count as a
            # shift worked and be credited with the shift's calls.
            await self.db.execute(
                delete(ShiftAttendance).where(
                    ShiftAttendance.shift_id == str(shift_id),
                    ShiftAttendance.checked_in_at.is_(None),
                    ShiftAttendance.checked_out_at.is_(None),
                    func.coalesce(ShiftAttendance.duration_minutes, 0) == 0,
                    ShiftAttendance.call_count.is_(None),
                )
            )

            # Snapshot call count. Which source is authoritative depends on
            # how the department tracks calls — see the docstring.
            call_service = CallTrackingService(self.db)

            if count_only:
                # SCH-13 round 4 (Codex review of PR #2437): attach_response's
                # insert of an OrgCallResponse takes an implicit lock on the
                # referenced OrgCall row before record_shift_calls's own
                # organization lock below is ever requested — call-then-
                # organization, the reverse of the settings-side deletion
                # guard's organization-then-call order (Pitfall #27). When
                # this pass will do both, lock the organization first so
                # every path in this file agrees on one lock order.
                will_lock_types = reported_call_count is not None and any(
                    int(v) > 0 for v in (reported_call_types or {}).values()
                )
                if attach_call_ids and will_lock_types:
                    await call_service.get_settings(
                        str(organization_id), for_update=True
                    )

                # Attach to calls another unit already logged *before*
                # recording our own, so a shared call is counted toward the
                # total instead of being duplicated alongside it.
                for call_id in attach_call_ids or []:
                    ok, attach_err = await call_service.attach_response(
                        str(call_id), shift, str(organization_id)
                    )
                    if not ok:
                        return None, attach_err

                if reported_call_count is not None:
                    _, call_err = await call_service.record_shift_calls(
                        shift=shift,
                        organization_id=str(organization_id),
                        total_calls=reported_call_count,
                        type_counts=reported_call_types,
                        recorded_by=finalized_by_user_id,
                    )
                    if call_err:
                        return None, call_err

                shift.call_count = await call_service.shift_response_count(
                    str(shift_id)
                )
            else:
                call_result = await self.db.execute(
                    select(func.count(ShiftCall.id)).where(
                        ShiftCall.shift_id == str(shift_id)
                    )
                )
                shift.call_count = call_result.scalar() or 0

            # Snapshot total hours from attendance duration. Locking read for
            # the same reason as the open-attendance query above: this
            # transaction's snapshot predates the shift lock, so a plain read
            # here could still miss a row committed by a request that raced
            # this one and lost.
            hours_result = await self.db.execute(
                select(func.coalesce(func.sum(ShiftAttendance.duration_minutes), 0))
                .where(ShiftAttendance.shift_id == str(shift_id))
                .with_for_update()
            )
            total_min = hours_result.scalar() or 0
            # Pre-shift work an officer already approved belongs to this
            # shift's hours; pending sessions join later, at their approval.
            from app.services.pre_shift_work_service import PreShiftWorkService

            total_min = int(total_min) + await PreShiftWorkService(
                self.db
            ).approved_minutes_for_shift(str(shift_id))
            # Not put on the quarter: this is a stored snapshot, and the
            # quarter-hour rule is a reporting rule. Kept to the hundredth so
            # that rule gives the snapshot the figure it gives the minutes: a
            # tenth turned 22 minutes (0.37) into 0.4, which reports as 0.5
            # beside attendance rows reporting 0.25.
            shift.total_hours = (
                round(float(total_min) / 60.0, 2) if total_min > 0 else 0.0
            )

            # Snapshot per-member call counts onto attendance records.
            #
            # Member credit is its own quantity, never the shift's number
            # restated: a member who came on at 0300 was not on the 2200 call.
            # It is equally never summed back into a department total — with a
            # four-person crew that multiplies every call by four.
            #
            # Locking read, same reason as the two queries above: this is the
            # final snapshot written onto each attendance row, so it must see
            # every row actually on the shift, not this transaction's
            # pre-lock snapshot.
            att_result = await self.db.execute(
                select(ShiftAttendance)
                .where(ShiftAttendance.shift_id == str(shift_id))
                .with_for_update()
            )
            attendance_rows = att_result.scalars().all()

            if count_only:
                # No per-incident rows exist to attribute from, so everyone on
                # the shift is credited with the apparatus's calls unless the
                # officer adjusted them down for a late arrival or early out.
                overrides = member_call_counts_in or {}
                for att in attendance_rows:
                    override = overrides.get(str(att.user_id))
                    att.call_count = (
                        min(int(override), shift.call_count)
                        if override is not None
                        else shift.call_count
                    )
            else:
                member_call_counts = await self.compute_member_call_counts(shift_id)
                for att in attendance_rows:
                    att.call_count = member_call_counts.get(str(att.user_id), 0)

            shift.is_finalized = True
            shift.finalized_at = now
            shift.finalized_by = finalized_by_user_id
            # The wizard is done; a reopened shift starts it over.
            shift.closeout_step = None
            if pass_down_notes is not None:
                shift.pass_down_notes = pass_down_notes.strip() or None

            # Auto-create draft shift completion reports for trainees
            # (members with active program enrollments) on this shift
            draft_authors: Counter[str] = Counter()
            await self._create_draft_reports_for_trainees(
                shift=shift,
                organization_id=organization_id,
                finalized_by_user_id=finalized_by_user_id,
                authors=draft_authors,
            )

            await self.db.commit()
            await self._sync_outreach_credit(shift_id, organization_id)
            await self.db.refresh(shift)

            # Under report review, an evaluation of a member with no report of
            # their own becomes visible, and credits, at close-out.
            await self._resync_shift_evaluation_credit(shift_id, organization_id)
            await self.db.refresh(shift)

            # Finalizing is the action the post-shift validation prompt asks
            # for — archive it here so every finalize path clears it, not
            # just the REST endpoint.
            await NotificationsService(self.db).archive_related_notifications(
                organization_id,
                "shift_validation",
                "shift_id",
                shift_id,
            )

            # Each draft is told to whoever has to complete it: a training
            # seat's evaluator or the shift officer, not always the finalizer.
            for author_id, draft_count in draft_authors.items():
                await self._send_finalization_notification(
                    shift=shift,
                    organization_id=organization_id,
                    officer_id=author_id,
                    draft_count=draft_count,
                )

            return shift, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    # ============================================
    # Resumable close-out
    # ============================================

    @staticmethod
    def _closeout_shown_checkout(att: ShiftAttendance) -> Optional[datetime]:
        """The check-out the close-out wizard is shown for a row.

        The wizard works hours out from the two times. A row can hold hours
        its pair does not yield: the checklist close-out stores hours an
        officer typed beside the shift's scheduled start and end, and a
        history import stores stated hours beside the source's own times.
        Handed the stored pair, the wizard showed 12 hours for a member
        credited 8. It is sent the end that yields the credit instead, by the
        same test update_attendance uses to tell a stated figure from a
        derived one. save_closeout_attendance leaves a row alone when this
        value comes back unchanged, so showing it never overwrites the
        stored end.
        """
        minutes = int(att.duration_minutes or 0)
        if (
            minutes
            and att.checked_in_at
            and att.checked_out_at
            and minutes
            != int((att.checked_out_at - att.checked_in_at).total_seconds() / 60)
        ):
            return att.checked_in_at + timedelta(minutes=minutes)
        return att.checked_out_at

    async def get_closeout_state(
        self, shift_id: UUID, organization_id: UUID | str
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """Everything the close-out wizard needs, in one round trip.

        Serves the resume point alongside the current saved values, so a phone
        that locked on step 2 reopens where it was rather than at step 1.
        """
        shift = await self.get_shift_by_id(shift_id, organization_id)
        if not shift:
            return None, "Shift not found"

        call_service = CallTrackingService(self.db)
        tracking = await call_service.get_settings(str(organization_id))

        att_rows = (
            (
                await self.db.execute(
                    select(ShiftAttendance).where(
                        ShiftAttendance.shift_id == str(shift_id)
                    )
                )
            )
            .scalars()
            .all()
        )
        # Assigned members who never checked in have no attendance row, so a
        # list built from attendance alone leaves them off the close-out
        # entirely — no hours, no call credit, and no way for the officer to
        # notice. They are listed with empty times for the officer to fill in;
        # saving step 1 creates the row. This is what the old checklist's
        # manual-hours field was for.
        assigned_ids = (
            (
                await self.db.execute(
                    select(ShiftAssignment.user_id).where(
                        ShiftAssignment.shift_id == str(shift_id),
                        # Only those who actually took the shift. Excluding
                        # just CANCELLED left DECLINED, PENDING and NO_SHOW on
                        # the roster, and a member listed there gets an
                        # attendance row and the apparatus's full call count by
                        # default — crediting calls to people who never worked.
                        ShiftAssignment.assignment_status.in_(
                            self.WORKING_ASSIGNMENT_STATUSES
                        ),
                    )
                )
            )
            .scalars()
            .all()
        )
        attended_ids = {str(a.user_id) for a in att_rows if a.user_id}
        missing_ids = [str(u) for u in assigned_ids if str(u) not in attended_ids]

        name_map = await self._get_user_name_map(
            [str(a.user_id) for a in att_rows if a.user_id] + missing_ids
        )

        members: List[Dict[str, Any]] = []
        combined_minutes = 0
        for uid in missing_ids:
            members.append(
                {
                    "user_id": uid,
                    "user_name": name_map.get(uid, ""),
                    "checked_in_at": None,
                    "checked_out_at": None,
                    "hours": 0.0,
                    "call_count": None,
                    # Nothing was recorded at all, which the wizard flags the
                    # same way as a missing check-out: something to fill in.
                    "missing_checkout": True,
                }
            )
        for att in att_rows:
            minutes = int(att.duration_minutes or 0)
            combined_minutes += minutes
            checked_out_at = self._closeout_shown_checkout(att)
            members.append(
                {
                    "user_id": str(att.user_id),
                    "user_name": name_map.get(str(att.user_id), ""),
                    "checked_in_at": att.checked_in_at,
                    "checked_out_at": checked_out_at,
                    "hours": hours_from_minutes(minutes) if minutes else 0.0,
                    # NULL means "never asked", which the wizard shows as the
                    # apparatus count rather than as a deliberate zero.
                    "call_count": att.call_count,
                    "missing_checkout": att.checked_in_at is not None
                    and att.checked_out_at is None,
                }
            )
        members.sort(key=lambda m: m["user_name"])

        # The close-out picker's list: calls another unit logged while this
        # shift was on, so one incident two units rolled on is claimed rather
        # than logged twice. Only count-only tracking reads it, and a finalized
        # shift has no wizard to show it in, so neither pays for the queries.
        attachable: List[Dict[str, Any]] = []
        if (
            tracking.get("mode") == CallTrackingMode.COUNT_ONLY
            and not shift.is_finalized
        ):
            attachable = await call_service.list_attachable_calls(
                shift, str(organization_id)
            )

        # What the wizard offers as rows. Retired types are dropped so no new
        # count can be filed under one — except where this shift already has
        # calls against it, because dropping the row there would take the
        # count off the screen while leaving it in the total, and the officer
        # would have no field to correct it in.
        reported_types = await call_service.shift_type_counts(str(shift_id))
        offered_types = [
            t
            for t in tracking.get("call_types", [])
            if t.get("active", True) or reported_types.get(t["slug"])
        ]

        return {
            "shift_id": str(shift_id),
            "is_finalized": bool(shift.is_finalized),
            # Resume point. Finalized shifts report 0 — the wizard is done, and
            # reopening deliberately restarts it.
            "closeout_step": (
                0 if shift.is_finalized else int(shift.closeout_step or 0)
            ),
            "call_tracking_mode": tracking.get("mode"),
            "call_types": offered_types,
            "members": members,
            # "Combined hours" and not "hours": summed across the crew, it is
            # several times the length of the shift and reads as a mistake
            # without the word.
            "combined_hours": hours_from_minutes(combined_minutes),
            "reported_call_count": await call_service.shift_response_count(
                str(shift_id)
            ),
            "reported_call_types": reported_types,
            "attachable_calls": attachable,
            "pass_down_notes": shift.pass_down_notes,
        }, None

    async def save_closeout_attendance(
        self,
        shift_id: UUID,
        organization_id: UUID | str,
        entries: List[Dict[str, Any]],
        locked_user_id: Optional[str] = None,
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """Step 1 — record when each member was actually on.

        Writes the real attendance rows rather than staging a draft, so the
        hours are correct the moment they are saved even if the officer never
        reaches the last step.

        Locks the shift row (``for_update=True``) before touching any
        ``ShiftAttendance`` row, matching ``finalize_shift``'s and
        ``save_closeout_calls``'s order. Without it, the ``_user_in_org``
        lookup below triggers autoflush on an existing entry's mutated
        ``checked_in_at``/``checked_out_at`` — an implicit attendance-row
        lock — before ``shift.closeout_step`` is ever touched, the reverse of
        ``finalize_shift``'s shift-then-attendance order. A closeout-attendance
        save racing a finalize on the same shift could deadlock, aborting one
        of two otherwise unrelated, ordinary requests.

        ``locked_user_id`` is the caller when they are admitted as the shift's
        officer alone (owner decision 2026-11-16, ADV2-8): their own row may
        come back unchanged, since the wizard sends every member on each
        save, but any change to it raises ``PermissionError``. Compared to the
        minute, the precision the wizard's time fields carry, so a check-in
        stamped at 07:02:34 and returned as 07:02 is not a change.
        """
        # Before the shift: settling an imported sign-up takes them this way
        # round, and changing time here weighs those sign-ups again.
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        shift = await self.get_shift_by_id(shift_id, organization_id, for_update=True)
        if not shift:
            return None, "Shift not found"
        if shift.status == ShiftStatus.CANCELLED:
            return None, "Cannot close out a cancelled shift."
        if shift.is_finalized:
            return None, "Shift is already finalized — reopen it to make changes"

        # Locking read: the shift lock above does not refresh this
        # transaction's REPEATABLE READ snapshot for the ShiftAttendance
        # table, which was established by _authorize_shift_management's
        # earlier plain shift query. Without with_for_update() here, a
        # member who checked in while this request waited on the shift lock
        # would still read as "no attendance row yet" and get a duplicate
        # row inserted below.
        existing = {
            str(a.user_id): a
            for a in (
                (
                    await self.db.execute(
                        select(ShiftAttendance)
                        .where(ShiftAttendance.shift_id == str(shift_id))
                        .with_for_update()
                    )
                )
                .scalars()
                .all()
            )
        }

        changed: List[ShiftAttendance] = []
        for entry in entries:
            uid = str(entry["user_id"])
            att = existing.get(uid)
            if locked_user_id and uid == str(locked_user_id):
                stored = (
                    (_to_minute(att.checked_in_at), _to_minute(att.checked_out_at))
                    if att is not None
                    else (None, None)
                )
                sent = (
                    _to_minute(entry.get("checked_in_at")),
                    _to_minute(entry.get("checked_out_at")),
                )
                if sent != stored:
                    raise PermissionError(
                        "You cannot record your own hours on a shift you run. "
                        "Check in and out yourself, or ask a scheduling admin."
                    )
                continue
            if (
                att is None
                and not entry.get("checked_in_at")
                and not entry.get("checked_out_at")
            ):
                # The wizard sends the whole crew. A row for a member with no
                # times would count as a shift worked, with every call on it.
                continue
            if att is None:
                # A client-supplied id must not pull a user from another org
                # onto this shift. This admits any member of the caller's org,
                # which is deliberate: the close-out is also how an officer
                # records someone who worked the shift but never checked in.
                if not await self._user_in_org(uid, organization_id):
                    return None, "One or more members are not in your organization"
                att = ShiftAttendance(
                    id=generate_uuid(),
                    shift_id=str(shift_id),
                    user_id=uid,
                )
                self.db.add(att)
                existing[uid] = att

            checked_in = entry.get("checked_in_at")
            checked_out = entry.get("checked_out_at")
            # The wizard sends every member on each save, edited or not. A
            # row shown an end worked out for display, and sent back as
            # shown, was not edited: writing it would put that end over the
            # stored one. Only such rows are skipped. A row shown its own
            # times is saved as before, so its credit is the one the wizard
            # works out from its whole-minute fields and shows the officer.
            shown_out = self._closeout_shown_checkout(att)
            if (
                att.checked_in_at is not None
                and att.checked_out_at is not None
                and shown_out != att.checked_out_at
                and _to_minute(checked_in) == _to_minute(att.checked_in_at)
                and _to_minute(checked_out) == _to_minute(shown_out)
            ):
                continue
            if checked_in and checked_out and checked_out <= checked_in:
                return None, (
                    "A member cannot be recorded as leaving before they arrived"
                )
            before = (att.checked_in_at, att.checked_out_at, att.duration_minutes)
            att.checked_in_at = checked_in
            att.checked_out_at = checked_out
            if checked_in and checked_out:
                minutes = int((checked_out - checked_in).total_seconds() / 60)
                if minutes > 48 * 60:
                    return None, "A single shift cannot exceed 48 hours"
                att.duration_minutes = max(minutes, 0)
            else:
                att.duration_minutes = None
            if before != (checked_in, checked_out, att.duration_minutes):
                changed.append(att)

        shift.closeout_step = max(int(shift.closeout_step or 0), 1)
        await self.db.flush()
        await self._weigh_signups_again(organization_id, changed)
        await self.db.commit()
        await self._sync_outreach_credit(shift_id, organization_id)
        return await self.get_closeout_state(shift_id, organization_id)

    async def save_closeout_calls(
        self,
        shift_id: UUID,
        organization_id: UUID | str,
        reported_call_count: Optional[int] = None,
        reported_call_types: Optional[Dict[str, int]] = None,
        attach_call_ids: Optional[List[str]] = None,
        recorded_by: Optional[str] = None,
        count_provided: bool = False,
        detach_call_ids: Optional[List[str]] = None,
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """Step 2 — record how many calls the apparatus ran.

        ``attach_call_ids`` claims calls another unit logged and
        ``detach_call_ids`` withdraws from ones claimed earlier — the picker's
        tick and untick. Detaches run first so a call moved from one claim to
        another in a single save is never counted twice in between, and both
        run before the count is reconciled because the count includes them.

        The rows written here are the department's real call record before the
        shift is finalized, which is correct: the calls happened, and
        ``record_shift_calls`` reconciles rather than appends, so a later
        correction moves the number instead of doubling it. Note the
        consequence: an officer who saves this step and abandons the wizard has
        already moved the department's call-volume report, which carries no
        preliminary marker of its own.

        Locks the shift row (``for_update=True``) before touching any
        ``OrgCall``/``OrgCallResponse`` row, matching ``finalize_shift``'s own
        order. ``finalize_shift`` also reconciles calls through
        ``record_shift_calls`` after locking the shift first; this method
        used to lock those same call rows (via the DELETE/UPDATE inside
        ``record_shift_calls``) before ever touching the shift row, the
        reverse order — a save-closeout-calls request racing a finalize on
        the same shift could deadlock, aborting one of two otherwise
        unrelated, ordinary requests.
        """
        shift = await self.get_shift_by_id(shift_id, organization_id, for_update=True)
        if not shift:
            return None, "Shift not found"
        if shift.status == ShiftStatus.CANCELLED:
            return None, "Cannot close out a cancelled shift."
        if shift.is_finalized:
            return None, "Shift is already finalized — reopen it to make changes"

        call_service = CallTrackingService(self.db)

        # This step belongs to count-only tracking and to nothing else.
        # Ungated, a department on detailed tracking could write
        # OrgCall/OrgCallResponse rows here that no report ever reads —
        # ``ReportsService.get_call_volume_report`` picks its source from the
        # org's current mode — while ``type_usage_counts`` *does* read them,
        # so those invisible rows would lock a call type against deletion on
        # the settings screen. A tab left open across a mode switch is the
        # realistic way in, and it needs no attacker.
        mode = (await call_service.get_settings(str(organization_id))).get("mode")
        if mode != CallTrackingMode.COUNT_ONLY:
            return None, "This organization does not record a call count at close-out"

        # SCH-13 round 4 (Codex review of PR #2437) — same fix and reasoning
        # as finalize_shift's own call-tracking block above: lock the
        # organization first whenever this save will also validate a type
        # breakdown, so attach_response's call-row lock never precedes it.
        will_lock_types = count_provided and any(
            int(v) > 0 for v in (reported_call_types or {}).values()
        )
        if (attach_call_ids or detach_call_ids) and will_lock_types:
            await call_service.get_settings(str(organization_id), for_update=True)

        for call_id in detach_call_ids or []:
            ok, err = await call_service.detach_response(
                str(call_id), shift, str(organization_id)
            )
            if not ok:
                return None, err

        for call_id in attach_call_ids or []:
            ok, err = await call_service.attach_response(
                str(call_id), shift, str(organization_id)
            )
            if not ok:
                return None, err

        # Three states, three behaviours (CLAUDE.md pitfall #1): an omitted
        # field leaves the record alone, an explicit null is the officer saying
        # "we did not track it" and must clear whatever a previous answer left
        # behind, and a number is reconciled to. Treating null as "skip" kept
        # the old rows, so a shift corrected back to untracked still reported
        # its previous total.
        if count_provided:
            _, err = await call_service.record_shift_calls(
                shift=shift,
                organization_id=str(organization_id),
                total_calls=reported_call_count or 0,
                type_counts=reported_call_types,
                recorded_by=recorded_by,
            )
            if err:
                return None, err

        shift.closeout_step = max(int(shift.closeout_step or 0), 2)
        await self.db.commit()
        return await self.get_closeout_state(shift_id, organization_id)

    async def reopen_shift(
        self,
        shift_id: UUID,
        organization_id: UUID | str,
    ) -> Tuple[Optional[Shift], Optional[str]]:
        """Reopen a finalized shift for corrections.

        Clears the finalized flag so attendance/assignments can be edited and
        the shift re-finalized. Snapshots (call_count/total_hours) and any
        draft completion reports are left intact — re-finalizing re-snapshots
        them. The caller is responsible for audit-logging the reason.
        """
        try:
            shift = await self.get_shift_by_id(
                shift_id, organization_id, for_update=True
            )
            if not shift:
                return None, "Shift not found"
            if not shift.is_finalized:
                return None, "Shift is not finalized"

            shift.is_finalized = False
            shift.finalized_at = None
            shift.finalized_by = None
            # Finalizing archives the validation prompt and leaves the
            # "already reminded" marker behind. A reopened shift needs
            # re-finalizing, so clear the marker or the post-shift task skips
            # it forever and nobody is reminded to close it out again. Fresh
            # dict reassignment — the JSON column does not track in-place
            # mutation.
            activities = shift.activities or {}
            if activities.get("validation_notification_sent"):
                shift.activities = {
                    k: v
                    for k, v in activities.items()
                    if k != "validation_notification_sent"
                }
            await self.db.commit()
            # Reopened, an evaluation that waited for close-out is hidden
            # again until the shift is re-finalized.
            await self._resync_shift_evaluation_credit(shift_id, organization_id)
            await self.db.refresh(shift)
            return shift, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def get_previous_pass_down(
        self, shift_id: UUID, organization_id: UUID | str
    ) -> Optional[Dict[str, Any]]:
        """The most recent prior shift's pass-down handoff, preferring the same
        apparatus, so the incoming crew sees what the last crew left them."""
        shift = await self.get_shift_by_id(shift_id, organization_id)
        if not shift or not shift.start_time:
            return None
        query = (
            select(Shift)
            .where(Shift.organization_id == str(organization_id))
            .where(Shift.id != str(shift_id))
            .where(Shift.pass_down_notes.isnot(None))
            .where(Shift.start_time < shift.start_time)
        )
        if shift.apparatus_id:
            same_vehicle = [
                str(shift.apparatus_id),
                *await replaced_setup_ids(
                    self.db, str(shift.apparatus_id), str(organization_id)
                ),
            ]
            query = query.where(Shift.apparatus_id.in_(same_vehicle))
        query = query.order_by(Shift.start_time.desc()).limit(1)
        prev = (await self.db.execute(query)).scalar_one_or_none()
        if not prev or not prev.pass_down_notes:
            return None
        return {
            "shift_id": prev.id,
            "shift_date": (prev.shift_date.isoformat() if prev.shift_date else None),
            "pass_down_notes": prev.pass_down_notes,
        }

    async def _create_draft_reports_for_trainees(
        self,
        shift: Shift,
        organization_id: UUID | str,
        finalized_by_user_id: str,
        authors: Optional[Counter[str]] = None,
    ) -> int:
        """Create draft ShiftCompletionReports for this shift's trainees.

        A member is a trainee if they have an active program enrollment
        (attendee-based, preserves prior behavior) **or** they hold an
        explicit training-slot assignment on the shift. For a training slot
        the report is drafted against the slot's linked program (falling back
        to any active enrollment) and attributed to the slot's evaluator
        (falling back to the finalizing officer).

        Called during finalization so the reviewer only needs to add narrative
        and ratings to complete each report. Returns the number of drafts
        created; ``authors``, when given, is filled with how many each member
        has to complete.
        """
        from app.services.shift_completion_service import (
            ShiftCompletionService,
            reports_filed_by_shift_officer,
        )

        # Under officer-on-the-rig authorship every draft belongs to the
        # shift's officer — not the finalizer, not a slot's evaluator — since
        # only they may complete it. No officer assigned means nobody may.
        officer_only = await reports_filed_by_shift_officer(self.db, organization_id)
        if officer_only and not shift.shift_officer_id:
            logger.info(
                "No draft reports for shift {}: the department files reports by "
                "Shift Officer and none is assigned",
                shift.id,
            )
            return 0

        att_result = await self.db.execute(
            select(ShiftAttendance).where(ShiftAttendance.shift_id == str(shift.id))
        )
        attendees = att_result.scalars().all()
        attendee_by_user = {str(a.user_id): a for a in attendees}

        # Explicit training-slot assignments on this shift.
        train_result = await self.db.execute(
            select(
                ShiftAssignment.user_id,
                ShiftAssignment.training_program_id,
                ShiftAssignment.training_evaluator_id,
            ).where(
                ShiftAssignment.shift_id == str(shift.id),
                ShiftAssignment.is_training.is_(True),
                ShiftAssignment.assignment_status.in_(self.WORKING_ASSIGNMENT_STATUSES),
            )
        )
        training_map = {
            str(uid): {"program_id": pid, "evaluator_id": eid}
            for uid, pid, eid in train_result.all()
        }

        candidate_ids = set(attendee_by_user.keys()) | set(training_map.keys())
        if not candidate_ids:
            return 0

        enrollment_result = await self.db.execute(
            select(
                ProgramEnrollment.user_id,
                ProgramEnrollment.id,
                ProgramEnrollment.program_id,
            ).where(
                ProgramEnrollment.organization_id == str(organization_id),
                ProgramEnrollment.user_id.in_(list(candidate_ids)),
                ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
            )
        )
        enrollments_by_user: Dict[str, list] = {}
        for uid, eid, pid in enrollment_result.all():
            enrollments_by_user.setdefault(str(uid), []).append((str(eid), str(pid)))

        # A member gets a draft if they hold a training slot or have an active
        # enrollment. Deduped so a member who is both is reported once.
        trainee_ids = set(enrollments_by_user.keys()) | set(training_map.keys())
        if not trainee_ids:
            return 0

        svc = ShiftCompletionService(self.db)
        created_count = 0

        for user_id in trainee_ids:
            try:
                slot = training_map.get(user_id)
                enrollments = enrollments_by_user.get(user_id, [])

                enrollment_id: Optional[str] = None
                if slot and slot.get("program_id"):
                    enrollment_id = next(
                        (
                            eid
                            for eid, pid in enrollments
                            if pid == str(slot["program_id"])
                        ),
                        None,
                    )
                if enrollment_id is None and enrollments:
                    enrollment_id = enrollments[0][0]

                # A non-flagged member with no active enrollment is not a
                # trainee; skip. A training slot with no enrollment still gets
                # a report so the evaluator's observation is recorded.
                if enrollment_id is None and not slot:
                    continue

                officer_id = finalized_by_user_id
                if slot and slot.get("evaluator_id"):
                    officer_id = str(slot["evaluator_id"])
                if officer_only:
                    officer_id = str(shift.shift_officer_id)

                # A trainee who closed out their own shift (and has no
                # evaluator named on their slot) would be drafted a report
                # about themselves, which create_report refuses. Skip it here
                # rather than logging that refusal as a failure; another
                # officer can still file one.
                if str(officer_id) == str(user_id):
                    logger.info(
                        "No draft report for trainee {} on shift {}: they "
                        "finalized it themselves",
                        user_id,
                        shift.id,
                    )
                    continue

                att = attendee_by_user.get(user_id)
                # Closed out without them: they did not attend, and a report
                # may not record that they did (SCH2-39).
                if att is None:
                    continue
                hours = 0.0
                if att.duration_minutes:
                    # Not rounded: this becomes the report's stored
                    # `hours_on_shift`, and rounding is a reporting rule.
                    hours = round(float(att.duration_minutes) / 60.0, 2)

                if hours <= 0 and shift.start_time and shift.end_time:
                    delta = shift.end_time - shift.start_time
                    hours = round(delta.total_seconds() / 3600.0, 2)

                if hours <= 0:
                    hours = 1.0

                await svc.create_report(
                    organization_id=organization_id,
                    officer_id=UUID(officer_id),
                    trainee_id=str(user_id),
                    shift_date=shift.shift_date,
                    hours_on_shift=hours,
                    shift_id=str(shift.id),
                    enrollment_id=enrollment_id,
                    review_status="draft",
                    commit=False,
                )
                created_count += 1
                if authors is not None:
                    authors[str(officer_id)] += 1
            except Exception as e:
                logger.error(
                    "Failed to create draft report for " "trainee {} on shift {}: {}",
                    user_id,
                    shift.id,
                    e,
                )

        return created_count

    async def _send_finalization_notification(
        self,
        shift: Shift,
        organization_id: UUID | str,
        officer_id: str,
        draft_count: int,
    ) -> None:
        """Send in-app + email notification after shift finalization
        listing the draft reports that were auto-created."""
        import html as _html

        from app.core.config import settings
        from app.models.notification import NotificationChannel
        from app.services.email_service import EmailService

        try:
            officer_result = await self.db.execute(
                select(User).where(User.id == officer_id)
            )
            officer = officer_result.scalar_one_or_none()
            if not officer:
                return

            org_result = await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
            org = org_result.scalar_one_or_none()
            if not org:
                return

            shift_date_str = (
                shift.shift_date.strftime("%b %d, %Y")
                if shift.shift_date
                else "Unknown"
            )
            plural = "s" if draft_count != 1 else ""
            subject = f"Shift Finalized: {draft_count} draft " f"report{plural} created"
            message = (
                f"The shift on {shift_date_str} has been "
                f"finalized. {draft_count} draft completion "
                f"report{plural} auto-created for trainees "
                f"on this shift. Please review and complete "
                f"them."
            )

            # In-app notification
            notif = NotificationLog(
                id=generate_uuid(),
                organization_id=str(organization_id),
                recipient_id=officer_id,
                channel=NotificationChannel.IN_APP,
                category="shift_finalized",
                subject=subject,
                message=message,
                action_url="/scheduling?tab=shift-reports&view=drafts",
                notification_metadata={
                    "shift_id": str(shift.id),
                    "draft_count": draft_count,
                },
                delivered=True,
            )
            self.db.add(notif)

            # Email notification
            if officer.email and member_receives_email(
                officer.notification_preferences,
                EmailKind.SCHEDULING_DUTIES,
                department_required_kinds(org),
            ):
                try:
                    from app.services.email_service import wrap_email_body

                    full_url = (
                        f"{settings.FRONTEND_URL}"
                        f"/scheduling?tab=shift-reports&view=drafts"
                    )
                    e_first = _html.escape(
                        officer.preferred_name or officer.first_name or ""
                    )
                    e_date = _html.escape(shift_date_str)
                    email_service = EmailService(organization=org)

                    html_body = wrap_email_body(
                        org,
                        "Shift Finalized",
                        f"<p>Hello {e_first},</p>"
                        f"<p>The shift on <strong>{e_date}"
                        f"</strong> has been finalized. "
                        f"<strong>{draft_count}</strong> draft "
                        f"completion report{plural} auto-created "
                        f"for trainees on this shift.</p>"
                        f"<p>Please review and complete each "
                        f"draft with ratings, skills, and "
                        f"narratives.</p>"
                        f'<p style="text-align: center;">'
                        f'<a href="{_html.escape(full_url)}" '
                        f'class="button" role="link">'
                        f"Review Draft Reports</a></p>",
                    )
                    text_body = (
                        f"Hi {officer.preferred_name or officer.first_name or ''},\n\n"
                        f"The shift on {shift_date_str} has "
                        f"been finalized. {draft_count} draft "
                        f"report{plural} auto-created.\n\n"
                        f"Review them at: {full_url}\n"
                    )

                    await email_service.send_email(
                        to_emails=[officer.email],
                        subject=subject,
                        html_body=html_body,
                        text_body=text_body,
                        db=self.db,
                        template_type="shift_finalized",
                    )
                except Exception as e:
                    logger.error(
                        "Failed to send finalization email " "to officer {}: {}",
                        officer_id,
                        e,
                    )

            await self.db.commit()
        except Exception as e:
            logger.error(
                "Failed to send finalization notification " "for shift {}: {}",
                shift.id,
                e,
            )
