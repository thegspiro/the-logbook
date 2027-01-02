"""
Scheduling API Endpoints

Endpoints for shift scheduling including shift management,
attendance tracking, and calendar views.
"""

import copy
from datetime import date, datetime, timedelta, timezone
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Query,
    Response,
    status,
)
from loguru import logger
from sqlalchemy import func
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import (
    AtStation,
    PaginationParams,
    ShiftScopeParams,
    StationAreas,
    get_current_user,
    require_permission,
    require_station_sheet,
    user_has_permission,
)
from app.core.audit import AUDIT_EVENT_SEAT_CLEARANCE_OVERRIDE, log_audit_event
from app.core.database import get_db
from app.core.error_codes import CodedHTTPException, CodedValueError
from app.core.utils import ensure_found, list_within_detail_limit, safe_error_detail
from app.models.call_tracking import (
    MAX_CALL_TYPES,
    UNCLASSIFIED_CALL_TYPE,
    CallTrackingMode,
    OrgCallResponse,
)
from app.models.event import Event
from app.models.event_request import EventRequest
from app.models.training import (
    AssignmentStatus,
    BasicApparatus,
    Shift,
    ShiftAssignment,
    ShiftAttendance,
    ShiftCall,
    ShiftPosition,
    ShiftPreWorkSession,
    ShiftWaitlistEntry,
    StandingShiftPattern,
    StandingShiftPeriod,
    SwapRequestStatus,
    TimeOffStatus,
)
from app.models.user import Organization, User
from app.schemas.scheduling import (
    ApparatusOptionsResponse,
    BasicApparatusCreate,
    BasicApparatusResponse,
    BasicApparatusUpdate,
    CalendarFeedResponse,
    CallTrackingSettings,
    CloseoutAttendanceRequest,
    CloseoutCallsRequest,
    CloseoutStateResponse,
    EligiblePositionsResponse,
    ExchangeCandidateResponse,
    GenerateShiftsRequest,
    LateSignupOpenRequest,
    MemberHoursHistoryResponse,
    MemberShiftHistoryResponse,
    MoveToTrainingSeatRequest,
    OpenSwapPickupResponse,
    OutreachCreditSummary,
    PatternAutoGeneration,
    PlatoonBulkAssign,
    PlatoonBulkAssignResult,
    PlatoonOverviewResponse,
    PositionRosterResponse,
    PreShiftEligibleShiftsResponse,
    PreShiftWorkDecision,
    PreShiftWorkEnd,
    PreShiftWorkReview,
    PreShiftWorkSessionResponse,
    PreShiftWorkStart,
    SchedulingEligibilitySettings,
    SchedulingEligibilitySettingsResponse,
    SchedulingFeatureSettings,
    SchedulingSummary,
    SchedulingWidgetPreferences,
    SchedulingWidgetPreferencesResponse,
    SchedulingWidgetSummary,
    SeatHoursResponse,
    ShiftAssignmentCreate,
    ShiftAssignmentResponse,
    ShiftAssignmentUpdate,
    ShiftAttendanceCreate,
    ShiftAttendanceResponse,
    ShiftAttendanceUpdate,
    ShiftCallCreate,
    ShiftCallResponse,
    ShiftCallUpdate,
    ShiftCancelRequest,
    ShiftComplianceResponse,
    ShiftCreate,
    ShiftDetailResponse,
    ShiftFinalizeRequest,
    ShiftPatternCreate,
    ShiftPatternCreateResponse,
    ShiftPatternResponse,
    ShiftPatternUpdate,
    ShiftReopenRequest,
    ShiftResponse,
    ShiftSignupRequest,
    ShiftsListResponse,
    ShiftSwapOfferResponseRequest,
    ShiftSwapRequestCreate,
    ShiftSwapRequestResponse,
    ShiftSwapRequestsPage,
    ShiftSwapReview,
    ShiftTemplateCreate,
    ShiftTemplateResponse,
    ShiftTemplateUpdate,
    ShiftTimeOffCreate,
    ShiftTimeOffRequestsPage,
    ShiftTimeOffResponse,
    ShiftTimeOffReview,
    ShiftTrainingSeatsUpdate,
    ShiftUpdate,
    ShiftWaitlistRequest,
    ShiftWaitlistResponse,
    StandingShiftCreate,
    StandingShiftCreateResult,
)
from app.schemas.scheduling import StandingShiftPattern as SchemaStandingShiftPattern
from app.schemas.scheduling import StandingShiftPeriod as SchemaStandingShiftPeriod
from app.schemas.scheduling import (
    StandingShiftPreviewResponse,
    StandingShiftResponse,
    TradeCandidateResponse,
    TraineeReportRequirementResponse,
)
from app.services.call_tracking_service import CallTrackingService
from app.services.clearance_policy import (
    ClearanceActivity,
    ClearanceReason,
    load_clearance_policy,
)
from app.services.event_request_service import (
    OUTREACH_SEAT_POSITION,
    outreach_role_label,
    outreach_sheet_titles,
    resolve_outreach_signup_role,
)
from app.services.external_shift_hours_service import (
    external_shifts_require_approval,
)
from app.services.integration_services.notification_dispatch import (
    notify_entity_created,
    notify_summary,
)
from app.services.member_supervisor_service import MemberSupervisorService
from app.services.outreach_sheet_credit import catch_up_outreach_sheets
from app.services.pre_shift_work_service import (
    PreShiftWorkService,
    approved_pre_work_minutes,
)
from app.services.scheduling_module_config_service import (
    apparatus_type_defaults_for_org,
)
from app.services.scheduling_service import (
    NOT_REQUESTERS_SUPERVISOR,
    SchedulingService,
    SignupActor,
    open_ended_cushion_hours,
    sunday_week_start,
)
from app.services.scheduling_widget_service import (
    MAX_WIDGET_WINDOW_DAYS,
    SchedulingWidgetService,
)
from app.services.sheet_waitlist_service import join_waitlist, leave_waitlist
from app.services.shift_completion_service import reports_filed_by_shift_officer
from app.services.shift_eligibility_service import ShiftEligibilityService
from app.services.shift_evaluation_service import ShiftEvaluationService
from app.services.shift_scope import ShiftScope
from app.services.standing_shift_service import MAX_SERIES_DAYS, StandingShiftService
from app.services.suspension_policy import (
    SUSPENDED_FROM_EVENTS,
    SUSPENDED_FROM_SHIFTS,
    SuspensionPolicy,
    is_suspended,
    may_attend_events,
    may_work_shifts,
)
from app.utils.counted import counted
from app.utils.db_retry import DEADLOCK_ATTEMPTS, reload_user_after_deadlock
from app.utils.delete_outcome import set_delete_outcome
from app.utils.hours import hours_from_minutes
from app.utils.model_updates import apply_updates
from app.utils.org_timezone import resolve_org_today, resolve_scheduling_timezone
from app.utils.outreach_roles import normalize_staffing_roles, required_seats
from app.utils.positions import UnknownSeatError, normalize_stored_positions

router = APIRouter()

# Maximum span for the open-shifts lookup window (about a year), so a caller
# cannot request an arbitrarily wide date range.
MAX_OPEN_SHIFTS_DAYS = 366

# How far ahead the default open-shifts window lists outreach signup sheets,
# against 30 days for duty shifts (owner decision, 2026-11-20). An outreach
# event is booked weeks ahead behind its own lead time, so a 30-day window hid
# most of them from the members asked to staff them.
OUTREACH_LOOKAHEAD_DAYS = 60

# The day panel asks about one day's shifts; a very busy station might run a
# dozen. The cap is what stops a caller asking about a whole year in one go.
MAX_BULK_ELIGIBILITY_SHIFTS = 50

# Maximum span for a single pattern-generation request. Generation WRITES a
# shift (+ assignments) per day in one transaction, so an unbounded range is a
# DoS (memory/DB exhaustion). About a year, matching the read-window cap.
MAX_GENERATION_DAYS = 366


def _enum_value(value) -> str | None:
    """Unwrap a SQLAlchemy Enum column to its string value.

    Columns declared with ``values_callable`` hand back the Python enum member
    on a freshly-flushed row but the raw string on a row loaded from the
    database, so neither ``.value`` nor ``str()`` alone is safe here.
    """
    if value is None:
        return None
    unwrapped: str = getattr(value, "value", value)
    return unwrapped


def _safe_detail(prefix: str, error: str | None) -> str:
    """Build a sanitized error detail from a service-layer error string."""
    if not error:
        return f"{prefix} An unexpected error occurred."
    return f"{prefix} {safe_error_detail(ValueError(error))}"


# Who may read why a rig is out of service: anyone who may open the apparatus
# record the reason is kept on.
_APPARATUS_REASON_PERMISSIONS = (
    "apparatus.view",
    "apparatus.edit",
    "apparatus.manage",
    "apparatus.maintenance",
)


def viewer_sees_apparatus_status_reason(user: User) -> bool:
    """Whether shift responses to ``user`` carry the rig's status reason."""
    return any(
        user_has_permission(user, permission)
        for permission in _APPARATUS_REASON_PERMISSIONS
    )


def _is_shift_officer(shift, user: User) -> bool:
    """True if ``user`` is the named on-duty officer of ``shift``.

    A suspended member keeps the seat on the record but not the authority it
    carries: a department that lets suspended members sign in opens their own
    records, not an officer's powers (app/services/suspension_policy.py).
    """
    if is_suspended(user):
        return False
    return bool(shift.shift_officer_id and str(shift.shift_officer_id) == str(user.id))


def _own_hours_locked(user: User) -> str | None:
    """The member whose hours ``user`` may not record on a shift they manage:
    themselves, when they are admitted as the shift's officer without
    ``scheduling.manage``; None when they hold it.

    Owner decision 2026-11-16 (ADV2-8). Pre-shift work refuses a shift
    officer approving their own time and events refuse an organizer recording
    their own attendance; close-out is held to the same line. The officer
    checks in and out like any member, or a scheduling admin records them.
    Only meaningful after ``_authorize_shift_management`` has admitted them.
    """
    if user_has_permission(user, "scheduling.manage"):
        return None
    return str(user.id)


_OWN_HOURS_REFUSED = (
    "You cannot record your own hours on a shift you run. "
    "Check in and out yourself, or ask a scheduling admin."
)


def _with_lock(state: dict, user: User) -> dict:
    """The close-out state, with the row the caller may not change named."""
    return {**state, "own_hours_locked_user_id": _own_hours_locked(user)}


#: Seats and removes members on a community outreach signup sheet, and on no
#: other shift (owner decision, 2026-12-12). ``scheduling.assign`` covers it.
SHEET_ASSIGN_PERMISSION = "scheduling.assign_outreach"


def _may_assign_on_sheet(shift, user: User) -> bool:
    """Whether ``user`` holds the sheet-only assignment grant for this shift.

    True only for a signup sheet. The flag is read from the shift the request
    names, never from the request, so the grant cannot be carried onto a duty
    shift by what the caller sends.
    """
    return getattr(shift, "is_outreach", False) is True and user_has_permission(
        user, SHEET_ASSIGN_PERMISSION
    )


#: What marks an assignment as a supervised training slot. Close-out reads
#: them: a training slot needs a trainee report, drafted against the program.
_TRAINING_SLOT_FIELDS = ("is_training", "training_program_id", "training_evaluator_id")


def _refuse_training_slot_on_sheet_grant(shift, user: User, data: dict) -> None:
    """Refuse a training slot from a caller admitted by the sheet grant alone.

    ``scheduling.assign_outreach`` seats and removes volunteers on a signup
    sheet. The assignment endpoints take the whole assignment schema, so
    without this the same grant could mark a volunteer's seat as a training
    slot and name a program and an evaluator, which starts a trainee report at
    close-out: a training record, not a seat. ``scheduling.assign`` and the
    shift's officer keep what they had. Clearing the fields is never refused.
    """
    if not any(data.get(field) for field in _TRAINING_SLOT_FIELDS):
        return
    if user_has_permission(user, "scheduling.assign"):
        return
    if shift is not None and _is_shift_officer(shift, user):
        return
    raise HTTPException(
        status_code=403,
        detail=(
            "Marking a seat as a training slot needs the scheduling.assign "
            "permission."
        ),
    )


def _may_assign_on(shift, user: User) -> bool:
    """Whether ``user`` may seat and remove members on this shift."""
    return (
        user_has_permission(user, "scheduling.assign")
        or _is_shift_officer(shift, user)
        or _may_assign_on_sheet(shift, user)
    )


def _sees_every_shift(user: User) -> bool:
    """Whether the schedule is shown to ``user`` without the member filter.

    The member filter lists what a member could sign up for. A scheduling
    manager and a holder of ``scheduling.assign`` staff every shift, so their
    own eligibility is not what decides which ones they are shown.
    """
    return user_has_permission(user, "scheduling.manage") or user_has_permission(
        user, "scheduling.assign"
    )


def _can_view_platoon_roster(shift, user: User) -> bool:
    """True when ``user`` may see the shift's staffing availability details."""
    return user_has_permission(user, "scheduling.manage") or _may_assign_on(shift, user)


def _roster_actor(user: User) -> SignupActor:
    """How the roster lock sees this caller.

    Only ``scheduling.manage`` is exempt from it, so — unlike ``_signup_actor``
    — this needs no shift to answer: an assigner and a member are bounded
    alike. The signup window gives an officer a grace period to seat a late
    arrival; changing a roster that has already become a record is the
    administrator's path, not theirs.
    """
    if user_has_permission(user, "scheduling.manage"):
        return SignupActor.MANAGER
    return SignupActor.MEMBER


def _signup_actor(shift, user: User) -> SignupActor:
    """How the signup window sees this caller on this shift.

    ``scheduling.manage`` is never bounded — adding somebody to a shift that
    ran last month is records work, and it is the one way a department repairs
    a roster. A delegated assigner, or the shift's own officer (who carries the
    same per-shift authority everywhere else in this module), is bounded by the
    department's grace period. Everybody else is a member.

    Resolved here rather than in the service, which cannot see the request and
    deliberately knows nothing about permissions.
    """
    if user_has_permission(user, "scheduling.manage"):
        return SignupActor.MANAGER
    if _may_assign_on(shift, user):
        return SignupActor.ASSIGNER
    return SignupActor.MEMBER


async def _authorize_shift_management(
    service: SchedulingService,
    current_user: User,
    shift_id: UUID,
    permission: str,
    *,
    on_sheet: bool = False,
):
    """Resolve a shift and authorize a roster/day-of-shift action on it.

    The action is allowed when the caller holds ``permission`` org-wide **or**
    is the shift's named on-duty officer (per-shift authority — the officer
    running a shift can manage its crew, attendance, calls, and closeout
    without a department-wide scheduling grant). Raises 404 if the shift is not
    in the caller's org, 403 if neither condition is met. Returns the shift.

    ``on_sheet`` marks an action the sheet-only assignment grant also admits:
    with it, a holder of ``scheduling.assign_outreach`` is allowed when the
    shift is a community outreach signup sheet, and refused on any other.
    """
    shift = await service.get_shift_by_id(shift_id, current_user.organization_id)
    if shift is None:
        raise HTTPException(status_code=404, detail="Shift not found")
    if user_has_permission(current_user, permission) or _is_shift_officer(
        shift, current_user
    ):
        return shift
    if on_sheet and _may_assign_on_sheet(shift, current_user):
        return shift
    raise HTTPException(status_code=403, detail="Insufficient permissions")


async def _authorize_handoff_access(
    service: SchedulingService,
    current_user: User,
    shift_id: UUID,
):
    """Allow handoff access only to the incoming crew or shift managers."""
    shift = await service.get_shift_by_id(shift_id, current_user.organization_id)
    if shift is None:
        raise HTTPException(status_code=404, detail="Shift not found")
    if user_has_permission(current_user, "scheduling.manage") or _is_shift_officer(
        shift, current_user
    ):
        return shift

    assignments = await service.get_shift_assignments(
        shift_id, current_user.organization_id
    )
    active_statuses = {
        AssignmentStatus.ASSIGNED.value,
        AssignmentStatus.CONFIRMED.value,
    }
    if any(
        str(assignment.user_id) == str(current_user.id)
        and assignment.assignment_status in active_statuses
        for assignment in assignments
    ):
        return shift
    raise HTTPException(status_code=403, detail="Insufficient permissions")


async def _attach_assignment_warnings(
    db: AsyncSession,
    service: SchedulingService,
    response: dict,
    shift_id: UUID,
    organization_id,
    user_id: str,
    position: str,
) -> dict:
    """Attach soft, non-blocking advisories to an assignment response — EVOC
    driver eligibility and overtime/hours. Shared by admin-assign and member
    self-signup so both surface the same warnings.
    """
    if position == "driver":
        from app.services.shift_eligibility_service import ShiftEligibilityService

        evoc_warnings = await ShiftEligibilityService(
            db
        ).get_driver_assignment_warnings(
            user_id=str(user_id),
            shift_id=str(shift_id),
            organization_id=str(organization_id),
        )
        if evoc_warnings:
            response["evoc_warnings"] = evoc_warnings

    shift = await service.get_shift_by_id(shift_id, organization_id)
    if shift is not None:
        overtime_warnings = await service.get_overtime_warnings(
            user_id=str(user_id),
            shift=shift,
            organization_id=organization_id,
        )
        if overtime_warnings:
            response["overtime_warnings"] = overtime_warnings
    return response


async def _authorize_assignment_management(
    service: SchedulingService,
    current_user: User,
    assignment_id: UUID,
):
    """Authorize editing/removing an existing assignment (keyed by its id).

    Allowed with ``scheduling.assign`` org-wide, when the caller is the
    officer of the assignment's shift, or with ``scheduling.assign_outreach``
    when that shift is a community outreach signup sheet. Returns the
    assignment.
    """
    assignment = await service.get_assignment_by_id(
        assignment_id, current_user.organization_id
    )
    if assignment is None:
        raise HTTPException(status_code=404, detail="Shift assignment not found")
    if not user_has_permission(current_user, "scheduling.assign"):
        shift = await service.get_shift_by_id(
            assignment.shift_id, current_user.organization_id
        )
        if not (shift and _may_assign_on(shift, current_user)):
            raise HTTPException(status_code=403, detail="Insufficient permissions")
    return assignment


# ============================================
# Apparatus enrichment helper
# ============================================


def _outreach_role_slots(
    org,
    needed: list[dict],
    roster: list[dict],
    waiting: dict[str, int] | None = None,
) -> list[dict]:
    """How full each role on an outreach signup sheet is.

    ``waiting`` counts the members in line per role. An open seat in a role
    with a line is held for that line, so a member cannot sign up for it
    directly: the screens that offer signup read ``waiting`` to say so
    instead of offering a seat the server will refuse.
    """
    if not needed:
        return []
    filled: dict[str, int] = {}
    for seat in roster:
        role = seat.get("outreach_role")
        if role:
            filled[role] = filled.get(role, 0) + 1
    return [
        {
            "role": entry["role"],
            "label": outreach_role_label(org, entry["role"]),
            "total": entry["count"],
            "filled": min(filled.get(entry["role"], 0), entry["count"]),
            "remaining": max(entry["count"] - filled.get(entry["role"], 0), 0),
            "waiting": (waiting or {}).get(entry["role"], 0),
            "essential": entry["essential"],
            "required": required_seats(entry),
        }
        for entry in needed
    ]


async def _shift_call_counts(
    db: AsyncSession, organization_id, shifts: list
) -> dict[str, int]:
    """The call count each shift reports, by shift id.

    A finalized shift reports the count finalize stored, which is the number
    the department signed off on. An open shift counts live from wherever the
    department's tracking mode records calls: ``ShiftCall`` rows in detailed
    mode, ``OrgCallResponse`` rows in count-only mode. Counting ``ShiftCall``
    unconditionally read 0 for every count-only shift, because that mode never
    writes one — the same number finalize's own snapshot rule refuses to use.
    """
    counts: dict[str, int] = {}
    live_ids = []
    for s in shifts:
        if s.is_finalized and s.call_count is not None:
            counts[str(s.id)] = int(s.call_count)
        else:
            live_ids.append(str(s.id))
    if not live_ids:
        return counts

    settings = await CallTrackingService(db).get_settings(str(organization_id))
    if settings.get("mode") == CallTrackingMode.COUNT_ONLY:
        query = (
            select(OrgCallResponse.shift_id, func.count(OrgCallResponse.id))
            .where(OrgCallResponse.shift_id.in_(live_ids))
            .where(OrgCallResponse.organization_id == str(organization_id))
            .group_by(OrgCallResponse.shift_id)
        )
    else:
        query = (
            select(ShiftCall.shift_id, func.count(ShiftCall.id))
            .where(ShiftCall.shift_id.in_(live_ids))
            .group_by(ShiftCall.shift_id)
        )
    for shift_id, n in (await db.execute(query)).all():
        counts[str(shift_id)] = int(n or 0)
    return counts


async def _seated_rosters(
    service: SchedulingService,
    organization_id: UUID | str,
    shifts: list[Shift],
    outreach_org: Organization | None,
) -> dict[str, list[dict]]:
    """Who holds a seat on each shift, by shift id, and who counts as crew.

    A trainee in a training seat is on the roster, and is crew only when they
    fill the crew seat they ride in.
    """
    seat_result = await service.db.execute(
        select(ShiftAssignment)
        .where(ShiftAssignment.shift_id.in_([s.id for s in shifts]))
        .where(ShiftAssignment.organization_id == str(organization_id))
        .where(
            ShiftAssignment.assignment_status.in_(
                [AssignmentStatus.ASSIGNED.value, AssignmentStatus.CONFIRMED.value]
            )
        )
        .order_by(ShiftAssignment.created_at)
    )
    seats = list(seat_result.scalars().all())
    seat_name_map = await service._get_user_name_map(
        list({s.user_id for s in seats if s.user_id})
    )
    shifts_by_id = {str(s.id): s for s in shifts}
    riding = service.trainee_riding_seats(shifts, seats)
    filling = await service.trainee_crew_seats(organization_id, shifts, seats)
    rosters: dict[str, list[dict]] = {}
    for seat in seats:
        key = str(seat.shift_id)
        rosters.setdefault(key, []).append(
            {
                "assignment_id": str(seat.id),
                "user_id": str(seat.user_id),
                "user_name": seat_name_map.get(str(seat.user_id)),
                "position": _enum_value(seat.position),
                "outreach_role": seat.outreach_role,
                "outreach_role_label": outreach_role_label(
                    outreach_org, seat.outreach_role
                ),
                "status": _enum_value(seat.assignment_status),
                "is_training": bool(seat.is_training),
                "crew_seat": riding.get(str(seat.id)),
                "counts_as_crew": (
                    str(seat.id) in filling
                    or service.training_seat_on_shift(shifts_by_id[key], seat.position)
                    is None
                ),
            }
        )
    return rosters


async def _enrich_shifts(
    service: SchedulingService,
    organization_id,
    shifts: list,
) -> list[dict]:
    """Convert Shift ORM objects to dicts enriched with apparatus details,
    shift officer names, attendee counts, and the seated roster.

    The roster is carried on every shift in the list so a calendar can render
    "who is on this shift" from the one month fetch. Without it the detail
    panel needs a second round trip per day the member clicks, and the
    calendar cannot colour a cell by "you are on it" at all.
    """
    if not shifts:
        return []

    apparatus_ids = list({s.apparatus_id for s in shifts if s.apparatus_id})
    apparatus_map = await service._get_apparatus_map(organization_id, apparatus_ids)

    # Outreach signup sheets name their seats by role (tour guide, educator)
    # rather than by crew position, and the roles live on the event request the
    # sheet was opened from. Resolved in one pass here, and only when the batch
    # actually contains one, so an ordinary month of duty shifts costs nothing.
    outreach_ids = [str(s.id) for s in shifts if getattr(s, "is_outreach", False)]
    outreach_org = None
    outreach_needs: dict[str, list[dict]] = {}
    outreach_titles: dict[str, str] = {}
    outreach_waiting: dict[str, dict[str, int]] = {}
    if outreach_ids:
        outreach_org = await service.db.scalar(
            select(Organization).where(Organization.id == str(organization_id))
        )
        need_rows = await service.db.execute(
            select(EventRequest).where(
                EventRequest.staffing_shift_id.in_(outreach_ids),
                EventRequest.organization_id == str(organization_id),
            )
        )
        for req in need_rows.scalars().all():
            outreach_needs[str(req.staffing_shift_id)] = normalize_staffing_roles(
                req.staffing_roles
            )
        # A sheet an outreach event opened directly keeps its roles on the
        # event (owner decision, 2026-11-20).
        event_rows = await service.db.execute(
            select(Event.staffing_shift_id, Event.staffing_roles).where(
                Event.staffing_shift_id.in_(outreach_ids),
                Event.organization_id == str(organization_id),
            )
        )
        for sheet_id, roles in event_rows.all():
            outreach_needs.setdefault(str(sheet_id), normalize_staffing_roles(roles))
        outreach_titles = await outreach_sheet_titles(
            service.db, outreach_org, str(organization_id), outreach_ids
        )
        waiting_rows = await service.db.execute(
            select(
                ShiftWaitlistEntry.shift_id,
                ShiftWaitlistEntry.outreach_role,
                func.count(),
            )
            .where(
                ShiftWaitlistEntry.shift_id.in_(outreach_ids),
                ShiftWaitlistEntry.organization_id == str(organization_id),
            )
            .group_by(ShiftWaitlistEntry.shift_id, ShiftWaitlistEntry.outreach_role)
        )
        for sheet_id, waited_role, count in waiting_rows.all():
            outreach_waiting.setdefault(str(sheet_id), {})[waited_role] = count

    # Resolve shift officer names
    officer_ids = list({s.shift_officer_id for s in shifts if s.shift_officer_id})
    user_name_map = await service._get_user_name_map(officer_ids)

    shift_ids = [s.id for s in shifts]
    attendee_counts: dict[str, int] = {}
    rosters: dict[str, list[dict]] = {}
    call_counts: dict[str, int] = {}
    hours_map: dict[str, float] = {}
    if shift_ids:
        rosters = await _seated_rosters(service, organization_id, shifts, outreach_org)
        # attendee_count is the crew's strength: the calendar and the
        # staffing-gap list measure it against the crew size.
        attendee_counts = {
            key: sum(1 for seat in roster if seat["counts_as_crew"])
            for key, roster in rosters.items()
        }

        call_counts = await _shift_call_counts(service.db, organization_id, shifts)

        hours_result = await service.db.execute(
            select(
                ShiftAttendance.shift_id,
                func.coalesce(func.sum(ShiftAttendance.duration_minutes), 0),
            )
            .where(ShiftAttendance.shift_id.in_(shift_ids))
            .group_by(ShiftAttendance.shift_id)
        )
        prep_rows = await approved_pre_work_minutes(
            service.db,
            ShiftPreWorkSession.shift_id.in_(shift_ids),
            group_by=[ShiftPreWorkSession.shift_id],
        )
        prep_by_shift = {str(r[0]): float(r.minutes or 0) for r in prep_rows}
        for hours_row in hours_result.all():
            # coalesce(sum(...), 0) is never NULL; `or 0` narrows the column type.
            total_min = float(hours_row[1] or 0) + prep_by_shift.pop(
                str(hours_row[0]), 0.0
            )
            hours_map[str(hours_row[0])] = hours_from_minutes(total_min)
        for sid, prep_min in prep_by_shift.items():
            hours_map[sid] = hours_from_minutes(prep_min)

    enriched = []
    for s in shifts:
        d = {c.key: getattr(s, c.key) for c in s.__table__.columns}
        # Pass-downs are operationally sensitive and are served exclusively by
        # the roster-authorized handoff endpoint below.
        d.pop("pass_down_notes", None)
        service._enrich_shift_dict(d, apparatus_map, user_name_map)
        d["attendee_count"] = attendee_counts.get(str(s.id), 0)
        d["roster"] = rosters.get(str(s.id), [])
        d["outreach_roles"] = _outreach_role_slots(
            outreach_org,
            outreach_needs.get(str(s.id), []),
            rosters.get(str(s.id), []),
            outreach_waiting.get(str(s.id)),
        )
        d["outreach_title"] = outreach_titles.get(str(s.id))
        d["call_count"] = call_counts.get(str(s.id), 0)
        d["total_hours"] = hours_map.get(str(s.id))
        enriched.append(d)
    await _add_training_trainers(service, organization_id, shifts, enriched)
    return enriched


async def _add_training_trainers(
    service: SchedulingService, organization_id, shifts: list, shift_dicts: list
) -> None:
    """Say, on each training seat, whether its trainer is in place.

    Written onto the ``training_positions`` entries ``_enrich_shift_dict``
    built. A shift with no training seat for a seat that has a trainer card
    is left as it is, and costs no query.
    """
    status = await service.training_trainer_status(organization_id, shifts)
    if not status:
        return
    trainer_ids = list(
        {uid for seats in status.values() for uid in seats.values() if uid}
    )
    names = await service._get_user_name_map(trainer_ids)
    can_file = await _trainers_who_can_file_reports(
        service.db, organization_id, trainer_ids
    )
    officer_only = bool(trainer_ids) and await reports_filed_by_shift_officer(
        service.db, organization_id
    )
    officers = {
        str(shift.id): str(shift.shift_officer_id)
        for shift in shifts
        if getattr(shift, "shift_officer_id", None)
    }
    for d in shift_dicts:
        seats = status.get(str(d.get("id")))
        if not seats:
            continue
        for entry in d.get("training_positions") or []:
            seat = str(entry.get("position") or "").casefold()
            if seat not in seats:
                continue
            trainer_id = seats[seat]
            entry["trainer_user_id"] = trainer_id
            entry["trainer_name"] = names.get(trainer_id) if trainer_id else None
            entry["trainer_needed"] = trainer_id is None
            # A draft goes to the slot's evaluator only where the department
            # has not reserved reports for the shift's officer, and only a
            # training manager or that officer can then complete it. Offering
            # the switch to anyone else would leave a draft nobody can finish.
            is_shift_officer = bool(trainer_id) and officers.get(
                str(d.get("id"))
            ) == str(trainer_id)
            entry["trainer_can_evaluate"] = bool(trainer_id) and (
                is_shift_officer or (not officer_only and trainer_id in can_file)
            )


async def _trainers_who_can_file_reports(
    db: AsyncSession, organization_id, user_ids: list
) -> set:
    """Which of these members hold ``training.manage``, by id."""
    if not user_ids:
        return set()
    users = (
        (
            await db.execute(
                select(User)
                .where(
                    User.id.in_([str(uid) for uid in user_ids]),
                    User.organization_id == str(organization_id),
                )
                .options(selectinload(User.positions))
            )
        )
        .scalars()
        .all()
    )
    return {
        str(user.id) for user in users if user_has_permission(user, "training.manage")
    }


async def _member_visible_shifts(
    service: SchedulingService, current_user: User, shifts: list
) -> list:
    """Apply signup eligibility to member-facing schedule results.

    Whoever may seat members on a shift sees it whatever they could sign up
    for themselves: ``scheduling.assign`` reaches every shift, and the
    sheet-only grant every signup sheet.
    """
    if not shifts or _sees_every_shift(current_user):
        return shifts
    eligible = await ShiftEligibilityService(service.db).get_eligible_positions_bulk(
        current_user,
        str(current_user.organization_id),
        [str(shift.id) for shift in shifts],
    )
    # The member's own seats stay visible whatever their eligibility, as the
    # detail check below already allows.
    seated = await service.member_seated_shift_ids(
        current_user.id, current_user.organization_id, [shift.id for shift in shifts]
    )
    return [
        shift
        for shift in shifts
        if eligible.get(str(shift.id))
        or str(shift.id) in seated
        or _may_assign_on(shift, current_user)
    ]


async def _ensure_member_can_view_shift(
    service: SchedulingService, current_user: User, shift
) -> None:
    """Prevent direct detail URLs from bypassing member list visibility.

    A caller who may seat members on the shift is not judged on their own
    eligibility for it: the assignment routes already let them staff it.
    """
    if user_has_permission(current_user, "scheduling.manage") or _may_assign_on(
        shift, current_user
    ):
        return
    assignment = await service.db.execute(
        select(ShiftAssignment.id).where(
            ShiftAssignment.shift_id == str(shift.id),
            ShiftAssignment.organization_id == str(current_user.organization_id),
            ShiftAssignment.user_id == str(current_user.id),
            ShiftAssignment.assignment_status.in_(
                SchedulingService.SEATED_ASSIGNMENT_STATUSES
            ),
        )
    )
    if assignment.scalar_one_or_none() is not None:
        return
    # An attendance record does not open the shift. A check-in is the
    # member's own act, bounded only by the check-in window while roster-only
    # check-in is off, and finalizing a shift approves no row individually:
    # admitting on attendance would let a member write their own way in.
    eligible = await ShiftEligibilityService(service.db).get_eligible_positions(
        current_user, str(current_user.organization_id), str(shift.id)
    )
    if not eligible:
        raise HTTPException(
            status_code=403, detail="You are not eligible to view this shift"
        )


async def _visible_shift(service: SchedulingService, current_user: User, shift_id):
    """The shift a sub-resource read is about, held to the detail's rule.

    A shift's crew, check-in times and calls are part of its detail, so the
    routes that return them answer only for a shift the caller could open:
    404 outside the department, 403 for one the detail route refuses.
    """
    shift = ensure_found(
        await service.get_shift_by_id(shift_id, current_user.organization_id),
        "Shift",
    )
    await _ensure_member_can_view_shift(service, current_user, shift)
    return shift


async def _ensure_shift_record_reader(
    service: SchedulingService, current_user: User, shift
) -> None:
    """Hold who-checked-in-when and what-calls-ran to the people on the shift.

    Owner decision 2026-12-15 (SCH2-79): the shift's crew, its officer and
    ``scheduling.manage``. Opening a shift is wider than this: someone who may
    staff it, or could sign up for it, needs its crew but not its records.
    """
    if user_has_permission(current_user, "scheduling.manage") or _is_shift_officer(
        shift, current_user
    ):
        return
    seated = await service.member_seated_shift_ids(
        current_user.id, current_user.organization_id, [shift.id]
    )
    if str(shift.id) not in seated:
        raise HTTPException(
            status_code=403,
            detail=(
                "Attendance and calls are shown to the shift's crew, its "
                "officer and scheduling administrators"
            ),
        )


# ============================================
# Shift Endpoints
# ============================================


@router.get("/shifts", response_model=ShiftsListResponse)
async def list_shifts(
    start_date: str | None = None,
    end_date: str | None = None,
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    # `scheduling.manage` alongside `scheduling.view`, because matching is
    # literal: `permission_matches` accepts an exact name, `scheduling.*` or
    # `*`, and nothing makes `manage` imply `view`. A position granted only
    # `scheduling.manage` — which is what every page in Scheduling
    # Administration requires — was admitted to those pages and then refused
    # the shifts they are built to list, so the close-out queue and the
    # staffing-gaps list could only ever show their load-failure state. Widened
    # rather than narrowed: nobody who could read this before loses it, and it
    # is the pairing `print_document_service` already uses for the same reason.
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """List shifts with optional date filtering.

    Readable with either scheduling grant; see the note on the dependency.
    """
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )

    try:
        start = date.fromisoformat(start_date) if start_date else None
        end = date.fromisoformat(end_date) if end_date else None
    except ValueError:
        raise HTTPException(
            status_code=400, detail="Invalid date format. Use YYYY-MM-DD."
        )

    if _sees_every_shift(current_user):
        shifts, total = await service.get_shifts(
            current_user.organization_id,
            start_date=start,
            end_date=end,
            skip=pagination.skip,
            limit=pagination.limit,
        )
    else:
        shifts, total = await service.get_member_visible_shifts(
            current_user,
            current_user.organization_id,
            start_date=start,
            end_date=end,
            skip=pagination.skip,
            limit=pagination.limit,
            sees_every_signup_sheet=user_has_permission(
                current_user, SHEET_ASSIGN_PERMISSION
            ),
        )

    enriched = await _enrich_shifts(service, current_user.organization_id, shifts)
    return {
        "shifts": enriched,
        "total": total,
        "skip": pagination.skip,
        "limit": pagination.limit,
    }


@router.post(
    "/shifts", response_model=ShiftResponse, status_code=status.HTTP_201_CREATED
)
async def create_shift(
    shift: ShiftCreate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Create a new shift"""
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    shift_data = shift.model_dump(exclude_none=True)
    result, error = await service.create_shift(
        current_user.organization_id, shift_data, current_user.id
    )
    if error or result is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to create shift.", error),
        )
    # Notify the org's chat integrations about the new shift (background).
    platoon = getattr(result, "platoon", None)
    start_time = getattr(result, "start_time", None)
    end_time = getattr(result, "end_time", None)
    background_tasks.add_task(
        notify_entity_created,
        str(current_user.organization_id),
        "shift",
        {
            "type": f"Platoon {platoon}" if platoon else "Shift",
            "start_time": start_time.isoformat() if start_time else "",
            "end_time": end_time.isoformat() if end_time else "",
            "crew": [],
        },
    )
    enriched = await _enrich_shifts(service, current_user.organization_id, [result])
    return enriched[0]


@router.get("/shifts/open", response_model=list[ShiftResponse])
async def get_open_shifts(
    start_date: str | None = None,
    end_date: str | None = None,
    apparatus_id: str | None = None,
    shift_scope: ShiftScopeParams = ShiftScope(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get upcoming shifts, optionally filtered by date range, apparatus and the
    dashboard staffing tiles' filters (platoon, days from today).

    For a member, "open" means a seat *they* can claim — a shift whose only
    empty seats are positions they are not cleared for is not listed. A holder
    of ``scheduling.manage`` gets the department-wide staffing-gap view.

    Must be registered before /shifts/{shift_id} to avoid route shadowing.
    """
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    try:
        start = (
            date.fromisoformat(start_date)
            if start_date
            else await resolve_org_today(db, current_user.organization_id)
        )
        end = date.fromisoformat(end_date) if end_date else start + timedelta(days=30)
        # Only the default window reaches further for outreach sheets; a caller
        # who named an end date gets exactly that range.
        outreach_end = (
            None if end_date else start + timedelta(days=OUTREACH_LOOKAHEAD_DAYS)
        )
    except ValueError:
        raise HTTPException(
            status_code=400, detail="Invalid date format. Use YYYY-MM-DD."
        )

    # Bound the window so a caller cannot request an arbitrarily wide range
    # (and so a reversed range is rejected rather than silently scanning).
    if end < start:
        raise HTTPException(
            status_code=400, detail="end_date must not be before start_date."
        )
    if (end - start).days > MAX_OPEN_SHIFTS_DAYS:
        raise HTTPException(
            status_code=400,
            detail=f"Date range must not exceed {MAX_OPEN_SHIFTS_DAYS} days.",
        )

    # Date window, finalized status, and apparatus are filtered in SQL; the
    # result is every open shift in the window with shifts the current user is
    # already on removed (computed in a single assignment scan).
    #
    # A member gets the seat-level answer: a shift is listed only when one of
    # its *unclaimed* seats is a position they are cleared for. The shift-level
    # answer — "does the department still need somebody here" — put a shift
    # with an empty driver's seat in front of a firefighter, who was then
    # refused at signup with a message about a race that had not happened.
    # `scheduling.manage` keeps the department-wide view it has always had:
    # this tab is also how a scheduling admin finds the gaps.
    bound_scope = await shift_scope.bind(db, current_user.organization_id)
    if user_has_permission(current_user, "scheduling.manage"):
        shifts_list = await service.get_open_shifts(
            current_user.organization_id,
            start,
            end,
            apparatus_id=apparatus_id,
            exclude_user_id=str(current_user.id),
            outreach_end_date=outreach_end,
            scope=bound_scope,
        )
    else:
        shifts_list = await service.get_claimable_shifts(
            current_user,
            current_user.organization_id,
            start,
            end,
            apparatus_id=apparatus_id,
            outreach_end_date=outreach_end,
            scope=bound_scope,
        )

    return await _enrich_shifts(service, current_user.organization_id, shifts_list)


@router.get("/shifts/needing-closeout", response_model=ShiftsListResponse)
async def list_shifts_needing_closeout(
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    # `scheduling.manage` alone, unlike `/shifts`. This is the whole
    # department's backlog with no member filter applied, and it is reached
    # from an administration page that already stands on `manage`. A named
    # shift officer closing their own shift does not come through here.
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Shifts that have ended and were never closed out, oldest first.

    The row list behind the administration hub's "needs close-out" metric, from
    the same predicate, so the count on the card and the length of this queue
    cannot disagree.

    Must be registered before /shifts/{shift_id} to avoid route shadowing.
    """
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    shifts, total = await service.get_closeout_backlog(
        current_user.organization_id,
        skip=pagination.skip,
        limit=pagination.limit,
    )
    enriched = await _enrich_shifts(service, current_user.organization_id, shifts)
    return {
        "shifts": enriched,
        "total": total,
        "skip": pagination.skip,
        "limit": pagination.limit,
    }


@router.get("/shifts/{shift_id}", response_model=ShiftDetailResponse)
async def get_shift(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    # See the note on `list_shifts`: `manage` does not imply `view`, and this
    # read is behind a `scheduling.manage` administration page.
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """Get a shift by ID with attendance"""
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    shift = ensure_found(
        await service.get_shift_by_id(shift_id, current_user.organization_id),
        "Shift",
    )
    await _ensure_member_can_view_shift(service, current_user, shift)

    attendance_records = await service.get_shift_attendance(
        shift_id, current_user.organization_id
    )
    apparatus_ids = [shift.apparatus_id] if shift.apparatus_id else []
    apparatus_map = await service._get_apparatus_map(
        current_user.organization_id, apparatus_ids
    )
    officer_ids = [shift.shift_officer_id] if shift.shift_officer_id else []
    user_name_map = await service._get_user_name_map(officer_ids)
    d = {c.key: getattr(shift, c.key) for c in shift.__table__.columns}
    d.pop("pass_down_notes", None)
    service._enrich_shift_dict(d, apparatus_map, user_name_map)
    await _add_training_trainers(service, current_user.organization_id, [shift], [d])

    call_count = (
        await _shift_call_counts(service.db, current_user.organization_id, [shift])
    ).get(str(shift.id), 0)
    # Per-member credit follows the same rule. Once finalized, each attendance
    # row carries the count finalize credited — in count-only mode that is the
    # apparatus's number, adjusted for a late arrival, and no per-incident row
    # exists to recount it from. Live counting from ShiftCall applies only to
    # an open shift in detailed mode; an open count-only shift has no
    # per-member figure until close-out, so the stored value is served as is.
    member_call_counts = None
    if not shift.is_finalized:
        tracking = await CallTrackingService(service.db).get_settings(
            str(current_user.organization_id)
        )
        if tracking.get("mode") != CallTrackingMode.COUNT_ONLY:
            member_call_counts = await service.compute_member_call_counts(shift_id)

    total_min_result = await service.db.execute(
        select(func.coalesce(func.sum(ShiftAttendance.duration_minutes), 0)).where(
            ShiftAttendance.shift_id == str(shift_id)
        )
    )
    # MySQL's SUM() over an integer column comes back as DECIMAL, and Decimal
    # does not support division by a float — dividing straight through raises
    # TypeError and 500s the whole shift detail response. The list endpoint
    # above coerces for the same reason.
    total_min = float(total_min_result.scalar() or 0)
    total_min += await PreShiftWorkService(service.db).approved_minutes_for_shift(
        str(shift_id)
    )
    total_hours = hours_from_minutes(total_min) if total_min > 0 else None

    attendees = await service.enrich_attendance_records(
        attendance_records, member_call_counts
    )

    # The roster reveals other members' availability and leave status. Keep
    # general shift details visible to members, but only fetch and expose these
    # staffing details to schedulers or the officer responsible for the shift.
    platoon_roster = (
        await service.get_platoon_roster_for_shift(shift)
        if _can_view_platoon_roster(shift, current_user)
        else []
    )

    # Whether check-in is open, decided by the same helper the check-in endpoint
    # enforces with. Published so the check-in screen can disable its own button
    # and say why, rather than offering an action the API will refuse — and so
    # the rule has one implementation rather than one per side.
    checkin_closed_reason = await service.checkin_closed_reason(
        shift, current_user.organization_id
    )

    # The same arrangement for signup: the panel disables its own button and
    # prints this rather than reimplementing the rule and drifting from what
    # the API enforces. Actor-relative — a manager always reads open — which is
    # why it belongs on the detail response, where the caller is known.
    signup_closed_reason = await service.signup_closed_reason(
        shift, current_user.organization_id, _signup_actor(shift, current_user)
    )

    # The panel's crew count reads which trainees count as crew off the roster.
    outreach_org = (
        await db.scalar(
            select(Organization).where(
                Organization.id == str(current_user.organization_id)
            )
        )
        if shift.is_outreach
        else None
    )
    rosters = await _seated_rosters(
        service, current_user.organization_id, [shift], outreach_org
    )

    return {
        **d,
        "roster": rosters.get(str(shift.id), []),
        "attendees": attendees,
        "attendee_count": len(attendees),
        "call_count": call_count,
        "total_hours": total_hours,
        "platoon_roster": platoon_roster,
        "checkin_open": checkin_closed_reason is None,
        "checkin_closed_reason": checkin_closed_reason,
        "signup_open": signup_closed_reason is None,
        "signup_closed_reason": signup_closed_reason,
    }


@router.patch("/shifts/{shift_id}", response_model=ShiftResponse)
async def update_shift(
    shift_id: UUID,
    shift: ShiftUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Update a shift"""
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    update_data = shift.model_dump(exclude_unset=True)
    result, error = await service.update_shift(
        shift_id,
        current_user.organization_id,
        update_data,
        updated_by=current_user.id,
    )
    if error or result is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to update shift.", error),
        )
    enriched = await _enrich_shifts(service, current_user.organization_id, [result])
    return enriched[0]


@router.delete("/shifts/{shift_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_shift(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Delete a shift"""
    service = SchedulingService(db)
    success, error = await service.delete_shift(shift_id, current_user.organization_id)
    if not success:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to delete shift.", error)
        )


@router.post("/shifts/{shift_id}/finalize", response_model=ShiftResponse)
async def finalize_shift(
    shift_id: UUID,
    body: ShiftFinalizeRequest = ShiftFinalizeRequest(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Finalize a shift after the officer has reviewed attendance and checklists.

    Optionally include ``manual_hours`` to credit members who did not
    check in/out with a specific number of hours.

    Departments on ``count_only`` call tracking report call volume here:
    ``reported_call_count`` (the number this apparatus ran), an optional
    ``reported_call_types`` tally, ``member_call_counts`` for members who were
    not on every call, and ``attach_call_ids`` for calls another unit already
    logged that this apparatus was also on — attaching is what keeps a single
    incident counted once for the department when two units roll.

    Once finalized the shift is considered closed and attendance is locked.

    An officer admitted on the shift alone may not credit themselves through
    ``manual_hours`` (ADV2-8, 403).

    **Permissions required:** scheduling.manage, or being the shift's officer.
    """
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.manage"
    )
    # A shift officer may close out their own shift, but closing it without
    # the trainee reports the department requires is a scheduling admin's call.
    if body.override_missing_reports and not user_has_permission(
        current_user, "scheduling.manage"
    ):
        raise HTTPException(
            status_code=403,
            detail="Only a scheduling admin can close out without the trainee reports",
        )
    locked = _own_hours_locked(current_user)
    if locked and any(str(e.user_id) == locked for e in body.manual_hours or []):
        raise HTTPException(status_code=403, detail=_OWN_HOURS_REFUSED)
    manual = None
    if body.manual_hours:
        manual = [
            {"user_id": str(entry.user_id), "hours": entry.hours}
            for entry in body.manual_hours
        ]
    member_credits = None
    if body.member_call_counts:
        member_credits = {
            str(entry.user_id): entry.call_count for entry in body.member_call_counts
        }
    shift, error = await service.finalize_shift(
        shift_id,
        current_user.organization_id,
        finalized_by_user_id=str(current_user.id),
        manual_hours=manual,
        override_incomplete_checks=body.override_incomplete_checks,
        pass_down_notes=body.pass_down_notes,
        reported_call_count=body.reported_call_count,
        reported_call_types=body.reported_call_types,
        member_call_counts_in=member_credits,
        attach_call_ids=(
            [str(c) for c in body.attach_call_ids] if body.attach_call_ids else None
        ),
        override_missing_reports=body.override_missing_reports,
    )
    await _reload_actor_if_expired(db, current_user)
    if not shift:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to finalize shift.", error),
        )
    # Audited only when the override let the close-out past something: a
    # ticked box on a shift with nothing outstanding waived nothing.
    if service.last_finalize_waived_reports:
        await log_audit_event(
            db=db,
            event_type="shift_finalized_report_override",
            event_category="scheduling",
            severity="WARNING",
            event_data={
                "organization_id": str(current_user.organization_id),
                "shift_id": str(shift_id),
                "reason": (body.report_override_reason or "").strip(),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    if service.last_finalize_waived_checks:
        await log_audit_event(
            db=db,
            event_type="shift_finalized_check_override",
            event_category="scheduling",
            severity="WARNING",
            event_data={
                "organization_id": str(current_user.organization_id),
                "shift_id": str(shift_id),
                "reason": (body.override_reason or "").strip() or None,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    # SchedulingService.finalize_shift archives the related shift-validation
    # prompt itself, so every finalize path clears it — not just this endpoint.
    enriched = await _enrich_shifts(service, current_user.organization_id, [shift])
    return enriched[0]


@router.get(
    "/shifts/{shift_id}/trainee-reports",
    response_model=TraineeReportRequirementResponse,
)
async def get_shift_trainee_report_requirement(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Which trainee reports and shift evaluations close-out still needs.

    **Permissions required:** scheduling.manage, or being the shift's officer.
    """
    service = SchedulingService(db)
    await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.manage"
    )
    org = (
        await db.execute(
            select(Organization).where(
                Organization.id == str(current_user.organization_id)
            )
        )
    ).scalar_one_or_none()
    required = service.trainee_reports_required(org)
    missing = (
        await service.missing_trainee_reports(shift_id, current_user.organization_id)
        if required
        else []
    )
    missing_evaluations = await ShiftEvaluationService(db).missing_required(
        shift_id, current_user.organization_id
    )
    return {
        "required": required,
        "missing": [{"user_id": uid, "name": name} for uid, name in missing],
        "missing_evaluations": [
            {"user_id": uid, "name": label} for uid, label in missing_evaluations
        ],
        "can_override": user_has_permission(current_user, "scheduling.manage"),
    }


@router.get("/shifts/{shift_id}/closeout", response_model=CloseoutStateResponse)
async def get_shift_closeout_state(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Everything the close-out wizard needs, plus where to resume.

    ``closeout_step`` is 0 before the officer starts, 1 once attendance times
    are saved and 2 once calls are, so a phone that locked mid-flow reopens on
    the screen it left rather than at the beginning.

    **Permissions required:** scheduling.manage, or being the shift's officer.
    """
    service = SchedulingService(db)
    await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.manage"
    )
    state, error = await service.get_closeout_state(
        shift_id, current_user.organization_id
    )
    if state is None:
        raise HTTPException(
            status_code=404, detail=_safe_detail("Shift not found.", error)
        )
    return _with_lock(state, current_user)


@router.patch(
    "/shifts/{shift_id}/closeout/attendance", response_model=CloseoutStateResponse
)
async def save_shift_closeout_attendance(
    shift_id: UUID,
    body: CloseoutAttendanceRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Step 1 of close-out — record when each member was actually on.

    Saves immediately rather than holding the answer until the last screen, so
    an interrupted close-out keeps the hours already confirmed.

    An officer admitted on the shift alone may send their own row back but
    not change it (ADV2-8): that is 403, and nothing in the save is applied.

    **Permissions required:** scheduling.manage, or being the shift's officer.
    """
    service = SchedulingService(db)
    await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.manage"
    )
    try:
        state, error = await service.save_closeout_attendance(
            shift_id,
            current_user.organization_id,
            [
                {
                    "user_id": str(e.user_id),
                    "checked_in_at": e.checked_in_at,
                    "checked_out_at": e.checked_out_at,
                }
                for e in body.entries
            ],
            locked_user_id=_own_hours_locked(current_user),
        )
    except PermissionError:
        await db.rollback()
        raise HTTPException(status_code=403, detail=_OWN_HOURS_REFUSED)
    if state is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to save attendance.", error),
        )
    return _with_lock(state, current_user)


@router.patch("/shifts/{shift_id}/closeout/calls", response_model=CloseoutStateResponse)
async def save_shift_closeout_calls(
    shift_id: UUID,
    body: CloseoutCallsRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Step 2 of close-out — record how many calls the apparatus ran.

    ``attach_call_ids`` claims calls another unit already logged, so a single
    incident two units rolled on counts once for the department and as a run
    for each of them. ``detach_call_ids`` withdraws an earlier claim.

    **Permissions required:** scheduling.manage, or being the shift's officer.
    """
    service = SchedulingService(db)
    await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.manage"
    )
    state, error = await service.save_closeout_calls(
        shift_id,
        current_user.organization_id,
        reported_call_count=body.reported_call_count,
        reported_call_types=body.reported_call_types,
        attach_call_ids=(
            [str(c) for c in body.attach_call_ids] if body.attach_call_ids else None
        ),
        recorded_by=str(current_user.id),
        # Distinguishes "not sent" from an explicit null, so a client that
        # only attaches calls does not wipe a count it never mentioned.
        count_provided="reported_call_count" in body.model_fields_set,
        detach_call_ids=(
            [str(c) for c in body.detach_call_ids] if body.detach_call_ids else None
        ),
    )
    if state is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to save call count.", error),
        )
    return _with_lock(state, current_user)


@router.post("/shifts/{shift_id}/reopen", response_model=ShiftResponse)
async def reopen_shift(
    shift_id: UUID,
    body: ShiftReopenRequest = ShiftReopenRequest(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Reopen a finalized shift for corrections, then it can be re-finalized.

    **Permissions required:** scheduling.manage, or being the shift's officer.
    """
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.manage"
    )
    shift, error = await service.reopen_shift(shift_id, current_user.organization_id)
    await _reload_actor_if_expired(db, current_user)
    if not shift:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to reopen shift.", error),
        )
    await log_audit_event(
        db=db,
        event_type="shift_reopened",
        event_category="scheduling",
        severity="WARNING",
        event_data={
            "organization_id": str(current_user.organization_id),
            "shift_id": str(shift_id),
            "reason": (body.reason or "").strip() or None,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    enriched = await _enrich_shifts(service, current_user.organization_id, [shift])
    return enriched[0]


@router.get("/shifts/{shift_id}/handoff")
async def get_shift_handoff(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return the previous crew's pass-down for this shift (same apparatus),
    or null when there is none. Access is limited to the incoming roster, its
    officer, and organization-wide scheduling managers."""
    service = SchedulingService(db)
    await _authorize_handoff_access(service, current_user, shift_id)
    return await service.get_previous_pass_down(shift_id, current_user.organization_id)


@router.post("/shifts/{shift_id}/cancel", response_model=ShiftResponse)
async def cancel_shift(
    shift_id: UUID,
    body: ShiftCancelRequest = ShiftCancelRequest(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Cancel a shift without deleting it.

    Preserves the shift record and its history, marks all active assignments
    cancelled, and notifies the assigned crew. A finalized shift cannot be
    cancelled.

    **Permissions required:** scheduling.manage, or being the shift's officer.
    """
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.manage"
    )
    shift, error = await service.cancel_shift(
        shift_id,
        current_user.organization_id,
        cancelled_by_user_id=str(current_user.id),
        reason=(body.reason or None) if body else None,
    )
    await _reload_actor_if_expired(db, current_user)
    if not shift:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to cancel shift.", error),
        )
    enriched = await _enrich_shifts(service, current_user.organization_id, [shift])
    return enriched[0]


@router.post("/shifts/{shift_id}/late-signup", response_model=ShiftResponse)
async def open_late_signup(
    shift_id: UUID,
    body: LateSignupOpenRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Reopen signup on this shift for a bounded number of minutes from now.

    Signup normally closes when the shift starts. This is the escape hatch for
    the crew that turns up one short: it reopens the shift for members *and*
    officers alike, because "allow last-minute additions" means letting people
    put themselves on, not only letting the officer type their names in.

    A duration rather than an instant on purpose — the server resolves it
    against the same clock the enforcement reads, so a device running a few
    minutes fast cannot open a window shorter than the officer intended.

    Not offered to ``scheduling.manage``, who are never bound by the window and
    so have nothing to reopen.

    **Permissions required:** scheduling.assign, or being the shift's officer.
    On a community outreach signup sheet, scheduling.assign_outreach also
    allows it.
    """
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.assign", on_sheet=True
    )
    shift, error = await service.open_late_signup(
        shift_id, current_user.organization_id, minutes=body.minutes
    )
    if not shift:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to reopen signup.", error),
        )
    await log_audit_event(
        db=db,
        event_type="shift_late_signup_opened",
        event_category="scheduling",
        severity="INFO",
        event_data={
            "organization_id": str(current_user.organization_id),
            "shift_id": str(shift_id),
            "minutes": body.minutes,
            "late_signup_until": (
                shift.late_signup_until.isoformat() if shift.late_signup_until else None
            ),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    enriched = await _enrich_shifts(service, current_user.organization_id, [shift])
    return enriched[0]


@router.put("/shifts/{shift_id}/training-seats", response_model=ShiftResponse)
async def set_shift_training_seats(
    shift_id: UUID,
    body: ShiftTrainingSeatsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Set the training seats on a shift, which is what makes it a training shift.

    A training seat is beside one of the crew's — a driver's or an officer's —
    for a member still in the program that leads to it. The qualified member
    keeps the real seat. The trainee uses a spare seat on the apparatus, or
    the crew seat named in ``in_place_of`` when it has none, and counts toward
    the crew only when cleared for that crew seat themselves. If that seat is
    taken, ``remove_assignment_id`` names the member who comes off the shift
    to make room; they are notified. Only a member with an active
    enrollment in a program for that seat can take it, by signing up or by
    being assigned.

    The body is the whole list, one entry per seat; an empty list makes the
    shift an ordinary one again. A training seat somebody holds cannot be
    removed until they are moved or taken off the shift.

    **Permissions required:** scheduling.assign, or being the shift's officer.
    """
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.assign"
    )
    try:
        shift, error = await service.set_training_seats(
            shift_id,
            current_user.organization_id,
            [seat.model_dump() for seat in body.positions],
            actor=_roster_actor(current_user),
            remove_assignment_id=body.remove_assignment_id,
            removed_by=current_user.id,
        )
    except CodedValueError as e:
        raise _curated_refusal(e)
    if not shift:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to change the training seats.", error),
        )
    await log_audit_event(
        db=db,
        event_type="shift_training_seats_changed",
        event_category="scheduling",
        severity="INFO",
        event_data={
            "organization_id": str(current_user.organization_id),
            "shift_id": str(shift_id),
            "training_positions": shift.training_positions or [],
            "removed_assignment_id": (
                str(body.remove_assignment_id) if body.remove_assignment_id else None
            ),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    enriched = await _enrich_shifts(service, current_user.organization_id, [shift])
    return enriched[0]


@router.delete("/shifts/{shift_id}/late-signup", response_model=ShiftResponse)
async def close_late_signup(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Withdraw this shift's late-signup window, returning it to the org rule.

    **Permissions required:** scheduling.assign, or being the shift's officer.
    On a community outreach signup sheet, scheduling.assign_outreach also
    allows it.
    """
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.assign", on_sheet=True
    )
    shift, error = await service.close_late_signup(
        shift_id, current_user.organization_id
    )
    if not shift:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to close late signup.", error),
        )
    await log_audit_event(
        db=db,
        event_type="shift_late_signup_closed",
        event_category="scheduling",
        severity="INFO",
        event_data={
            "organization_id": str(current_user.organization_id),
            "shift_id": str(shift_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    enriched = await _enrich_shifts(service, current_user.organization_id, [shift])
    return enriched[0]


# ============================================
# Attendance Endpoints
# ============================================


@router.post(
    "/shifts/{shift_id}/attendance",
    response_model=ShiftAttendanceResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_attendance(
    shift_id: UUID,
    attendance: ShiftAttendanceCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Add an attendance record to a shift.

    An officer admitted on the shift alone may not add their own record
    (ADV2-8): they check in like any member, or a scheduling admin adds it.

    **Permissions required:** scheduling.manage, or being the shift's officer.
    """
    service = SchedulingService(db)
    await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.manage"
    )
    if _own_hours_locked(current_user) == str(attendance.user_id):
        raise HTTPException(status_code=403, detail=_OWN_HOURS_REFUSED)
    result, error = await service.add_attendance(
        shift_id, current_user.organization_id, attendance.model_dump(exclude_none=True)
    )
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to add attendance.", error)
        )
    enriched = await service.enrich_attendance_records([result])
    return enriched[0]


@router.get(
    "/shifts/{shift_id}/attendance", response_model=list[ShiftAttendanceResponse]
)
async def get_attendance(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    # `scheduling.manage` alongside `scheduling.view`: matching is literal, so
    # nothing makes `manage` imply `view`, and every page in Scheduling
    # Administration is gated on `manage` alone. A position holding only that
    # grant was admitted to those pages and refused the reads they are built
    # on. Widened, never narrowed — no caller who could read this before loses
    # it. See the note on `list_shifts`.
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """Get all attendance records for a shift.

    Answered for the shift's crew, its officer and scheduling.manage.
    """
    service = SchedulingService(db)
    shift = await _visible_shift(service, current_user, shift_id)
    await _ensure_shift_record_reader(service, current_user, shift)
    attendance = await service.get_shift_attendance(
        shift_id, current_user.organization_id
    )
    return await service.enrich_attendance_records(attendance)


@router.patch("/attendance/{attendance_id}", response_model=ShiftAttendanceResponse)
async def update_attendance(
    attendance_id: UUID,
    attendance: ShiftAttendanceUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Update an attendance record"""
    service = SchedulingService(db)
    result, error = await service.update_attendance(
        attendance_id,
        current_user.organization_id,
        attendance.model_dump(exclude_unset=True),
    )
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to update attendance.", error)
        )
    enriched = await service.enrich_attendance_records([result])
    return enriched[0]


@router.delete("/attendance/{attendance_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_attendance(
    attendance_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Remove an attendance record"""
    service = SchedulingService(db)
    success, error = await service.remove_attendance(
        attendance_id, current_user.organization_id
    )
    if not success:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to remove attendance.", error)
        )


# ============================================
# Member Self-Service Check-In / Check-Out
# ============================================


@router.post(
    "/shifts/{shift_id}/check-in",
    response_model=ShiftAttendanceResponse,
)
async def member_check_in(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Member self-service check-in for a shift."""
    service = SchedulingService(db)
    result, error = await service.member_check_in(
        shift_id=str(shift_id),
        user_id=str(current_user.id),
        organization_id=current_user.organization_id,
    )
    if not result:
        raise HTTPException(
            status_code=400,
            detail=error or "Unable to check in",
        )
    enriched = await service.enrich_attendance_records([result])
    return enriched[0]


@router.post(
    "/shifts/{shift_id}/check-out",
    response_model=ShiftAttendanceResponse,
)
async def member_check_out(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Member self-service check-out for a shift."""
    service = SchedulingService(db)
    result, error = await service.member_check_out(
        shift_id=str(shift_id),
        user_id=str(current_user.id),
        organization_id=current_user.organization_id,
    )
    if not result:
        raise HTTPException(
            status_code=400,
            detail=error or "Unable to check out",
        )
    enriched = await service.enrich_attendance_records([result])
    enriched[0]["check_out_capped"] = result.check_out_capped
    return enriched[0]


# ============================================
# Pre-Shift Work
# ============================================


@router.get(
    "/pre-shift-work/eligible-shifts",
    response_model=PreShiftEligibleShiftsResponse,
)
async def get_pre_shift_eligible_shifts(
    apparatus_id: str | None = Query(None, max_length=36),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Upcoming shifts the caller may log pre-shift work against."""
    enabled, shifts = await PreShiftWorkService(db).eligible_shifts(
        str(current_user.id), current_user.organization_id, apparatus_id
    )
    return {"enabled": enabled, "shifts": shifts}


@router.get(
    "/pre-shift-work/active",
    response_model=PreShiftWorkSessionResponse | None,
)
async def get_active_pre_shift_work(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The caller's running pre-shift session, or null."""
    service = PreShiftWorkService(db)
    session = await service.active_session(
        str(current_user.id), current_user.organization_id
    )
    if session is None:
        return None
    return (await service.to_dicts([session], current_user.organization_id))[0]


@router.get(
    "/pre-shift-work/pending",
    response_model=list[PreShiftWorkSessionResponse],
)
async def list_pre_shift_work_awaiting_review(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Department-wide queue of pre-shift time an officer still has to review."""
    service = PreShiftWorkService(db)
    sessions = await service.list_awaiting_review(current_user.organization_id)
    return await service.to_dicts(sessions, current_user.organization_id)


@router.post(
    "/pre-shift-work",
    response_model=PreShiftWorkSessionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def start_pre_shift_work(
    body: PreShiftWorkStart,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Start timing pre-shift work for one of the caller's upcoming shifts."""
    service = PreShiftWorkService(db)
    try:
        session = await service.start(
            str(current_user.id),
            current_user.organization_id,
            str(body.shift_id),
            body.apparatus_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if session is None:
        raise HTTPException(status_code=404, detail="Shift not found")
    return (await service.to_dicts([session], current_user.organization_id))[0]


@router.post(
    "/pre-shift-work/{session_id}/end",
    response_model=PreShiftWorkSessionResponse,
)
async def end_pre_shift_work(
    session_id: UUID,
    body: PreShiftWorkEnd,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """End the caller's running pre-shift session; it then awaits approval."""
    service = PreShiftWorkService(db)
    try:
        session = await service.end(
            str(current_user.id),
            current_user.organization_id,
            str(session_id),
            body.note,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if session is None:
        raise HTTPException(status_code=404, detail="Pre-shift work not found")
    return (await service.to_dicts([session], current_user.organization_id))[0]


@router.get(
    "/shifts/{shift_id}/pre-shift-work",
    response_model=list[PreShiftWorkSessionResponse],
)
async def list_shift_pre_shift_work(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Every pre-shift session logged against a shift, for its officer."""
    await _authorize_shift_management(
        SchedulingService(db), current_user, shift_id, "scheduling.manage"
    )
    service = PreShiftWorkService(db)
    sessions = await service.list_for_shift(str(shift_id), current_user.organization_id)
    return await service.to_dicts(sessions, current_user.organization_id)


@router.post(
    "/pre-shift-work/{session_id}/review",
    response_model=PreShiftWorkSessionResponse,
)
async def review_pre_shift_work(
    session_id: UUID,
    body: PreShiftWorkReview,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Approve, adjust or reject a pre-shift session.

    Open to ``scheduling.manage`` and to the shift's officer; the service
    refuses a shift officer reviewing their own time.
    """
    service = PreShiftWorkService(db)
    approve = body.decision == PreShiftWorkDecision.APPROVE
    try:
        session = await service.review(
            current_user,
            str(session_id),
            can_manage=user_has_permission(current_user, "scheduling.manage"),
            approve=approve,
            approved_minutes=body.approved_minutes,
            started_at=body.started_at,
            ended_at=body.ended_at,
            review_note=body.review_note,
        )
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=safe_error_detail(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if session is None:
        raise HTTPException(status_code=404, detail="Pre-shift work not found")

    await log_audit_event(
        db=db,
        event_type=(
            "shift_pre_work_approved" if approve else "shift_pre_work_rejected"
        ),
        event_category="scheduling",
        severity="INFO",
        event_data={
            "organization_id": str(current_user.organization_id),
            "session_id": str(session.id),
            "shift_id": str(session.shift_id),
            "member_id": str(session.user_id),
            "duration_minutes": session.duration_minutes,
            "approved_minutes": session.approved_minutes,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return (await service.to_dicts([session], current_user.organization_id))[0]


@router.get("/apparatus/{apparatus_id}/active-shift")
async def get_active_shift_for_apparatus(
    apparatus_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Find the active or next upcoming shift for an apparatus."""
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    shift = await service.get_active_shift_for_apparatus(
        apparatus_id=apparatus_id,
        organization_id=current_user.organization_id,
    )
    if not shift:
        raise HTTPException(
            status_code=404,
            detail="No active shift found for this apparatus",
        )
    shift_dict = {c.name: getattr(shift, c.name) for c in shift.__table__.columns}
    # The handoff is for the crew (get_shift_handoff checks the roster); this
    # is open to any member holding the apparatus's tag.
    shift_dict.pop("pass_down_notes", None)
    apparatus_ids = [shift.apparatus_id] if shift.apparatus_id else []
    apparatus_map = await service._get_apparatus_map(
        current_user.organization_id, apparatus_ids
    )
    service._enrich_shift_dict(shift_dict, apparatus_map)
    return shift_dict


@router.get("/my-attendance-history")
async def get_my_attendance_history(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    start_date: str | None = None,
    end_date: str | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get the current member's attendance history.

    Optional ``start_date`` / ``end_date`` (YYYY-MM-DD) bound the lookup by
    shift date. ``offset`` pages past ``limit`` records: the Past view of My
    Shifts reads a member's whole history this way, and stopped at the first
    50 before it could.

    Each record says whether its shift is finalized, which is when its hours
    become credit (``get_member_month_totals``), so a row can say "credited"
    or "awaiting close-out" in the terms the Hours tab totals.
    """
    from app.models.training import Shift, ShiftAttendance

    try:
        start = date.fromisoformat(start_date) if start_date else None
        end = date.fromisoformat(end_date) if end_date else None
    except ValueError:
        raise HTTPException(
            status_code=400, detail="Invalid date format. Use YYYY-MM-DD."
        )

    query = (
        select(ShiftAttendance, Shift)
        .join(Shift, ShiftAttendance.shift_id == Shift.id)
        .where(
            ShiftAttendance.user_id == str(current_user.id),
            Shift.organization_id == str(current_user.organization_id),
        )
    )
    if start:
        query = query.where(Shift.shift_date >= start)
    if end:
        query = query.where(Shift.shift_date <= end)
    # The id breaks ties between records on one date, so a page boundary that
    # falls inside a date cannot repeat one record and skip another.
    query = (
        query.order_by(Shift.shift_date.desc(), ShiftAttendance.id)
        .offset(offset)
        .limit(limit)
    )

    result = await db.execute(query)
    rows = result.all()
    records = [r[0] for r in rows]
    shift_by_attendance = {r[0].id: r[1] for r in rows}
    service = SchedulingService(db)
    enriched = await service.enrich_attendance_records(records)
    for entry in enriched:
        shift = shift_by_attendance.get(entry["id"])
        if shift is not None:
            entry["shift_date"] = str(shift.shift_date) if shift.shift_date else None
            entry["shift_start_time"] = (
                shift.start_time.isoformat() if shift.start_time else None
            )
            entry["shift_end_time"] = (
                shift.end_time.isoformat() if shift.end_time else None
            )
            entry["shift_is_finalized"] = bool(shift.is_finalized)
    return enriched


@router.get(
    "/shifts/{shift_id}/my-attendance",
    response_model=ShiftAttendanceResponse | None,
)
async def get_my_attendance(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get the current member's attendance for a shift.

    ``null`` when they have none. Not having checked in is the normal state
    before a shift, and the check-in page asks on every opening: a 404 here
    logged a failed request on each ordinary visit. A shift the caller cannot
    see answers ``null`` too, the same answer it gave as a 404 before, so
    nothing is revealed about another department's shifts.
    """
    service = SchedulingService(db)
    result = await service.get_my_attendance(
        shift_id=str(shift_id),
        user_id=str(current_user.id),
        organization_id=current_user.organization_id,
    )
    if not result:
        return None
    enriched = await service.enrich_attendance_records([result])
    return enriched[0]


# ============================================
# Calendar View Endpoints
# ============================================


# The calendar and the summary below take either grant, like `/shifts`.
# `permission_matches` is literal, so `scheduling.manage` does not imply
# `scheduling.view`: a position granted `manage` alone reached the board and
# the dashboard — neither is permission-gated as a route — and was refused the
# shifts they exist to draw. Widening leaks nothing, because every shift these
# two return is already readable through `/shifts`, which admits both grants;
# what it buys is that one grant no longer produces a half-broken screen.
@router.get("/calendar/week", response_model=list[ShiftResponse])
async def get_week_calendar(
    week_start: str | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """Get shifts for a specific week"""
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    try:
        if week_start:
            start = date.fromisoformat(week_start)
        else:
            today = await resolve_org_today(db, current_user.organization_id)
            start = sunday_week_start(today)
    except ValueError:
        raise HTTPException(
            status_code=400, detail="Invalid date format. Use YYYY-MM-DD."
        )
    shifts = await service.get_week_shifts(current_user.organization_id, start)
    shifts = await _member_visible_shifts(service, current_user, shifts)
    return await _enrich_shifts(service, current_user.organization_id, shifts)


@router.get("/calendar/month", response_model=list[ShiftResponse])
async def get_month_calendar(
    year: int | None = None,
    month: int | None = Query(None, ge=1, le=12),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """Get shifts for a specific month"""
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    today = await resolve_org_today(db, current_user.organization_id)
    y = year or today.year
    m = month or today.month
    shifts = await service.get_month_shifts(current_user.organization_id, y, m)
    shifts = await _member_visible_shifts(service, current_user, shifts)
    return await _enrich_shifts(service, current_user.organization_id, shifts)


# ============================================
# Summary Endpoint
# ============================================


@router.get("/summary", response_model=SchedulingSummary)
async def get_scheduling_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """Get scheduling module summary statistics"""
    service = SchedulingService(db)
    return await service.get_summary(current_user.organization_id)


def _outreach_credit_response(summary, applied: bool) -> OutreachCreditSummary:
    return OutreachCreditSummary(
        applied=applied,
        sheets=summary.sheets,
        sheets_waiting_for_event=summary.sheets_waiting_for_event,
        sheets_awaiting_finalize=summary.sheets_awaiting_finalize,
        volunteers=summary.volunteers,
        attendance_updated=summary.attendance_updated,
        entries_credited=summary.entries_credited,
        hours=hours_from_minutes(summary.minutes),
    )


@router.get("/outreach-credit", response_model=OutreachCreditSummary)
async def preview_outreach_credit(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Preview crediting past community outreach sheets through their events.

    Reports what the catch-up would do and changes nothing.

    **Requires permission: scheduling.manage**
    """
    summary = await catch_up_outreach_sheets(
        db, str(current_user.organization_id), dry_run=True
    )
    return _outreach_credit_response(summary, applied=False)


@router.post("/outreach-credit", response_model=OutreachCreditSummary)
async def run_outreach_credit(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Credit past community outreach sheets through their events.

    Carries each sheet's recorded time onto its event's attendance, and for an
    event already finalized writes the admin hours. Safe to run again: it
    compares and corrects, so nothing is credited twice.

    **Requires permission: scheduling.manage**
    """
    try:
        summary = await catch_up_outreach_sheets(
            db, str(current_user.organization_id), dry_run=False
        )
    except Exception as e:
        await db.rollback()
        raise HTTPException(status_code=500, detail=safe_error_detail(e))
    await log_audit_event(
        db=db,
        event_type="outreach_sheet_hours_credited",
        event_category="scheduling",
        severity="INFO",
        event_data={
            "organization_id": str(current_user.organization_id),
            "sheets": summary.sheets,
            "volunteers": summary.volunteers,
            "attendance_updated": summary.attendance_updated,
            "entries_credited": summary.entries_credited,
            "minutes": summary.minutes,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return _outreach_credit_response(summary, applied=True)


WIDGET_KEYS = {
    "today_staffing",
    "future_coverage_gaps",
    "open_slots",
    "pending_staffing_changes",
    "incomplete_closeouts",
    "workload_balance",
}


async def _available_platoons(db: AsyncSession, organization_id) -> set[str]:
    platoons = await db.scalars(
        select(Shift.platoon)
        .where(
            Shift.organization_id == organization_id,
            Shift.platoon.is_not(None),
        )
        .distinct()
    )
    return {platoon for platoon in platoons if platoon is not None}


# Department-wide staffing reporting: coverage gaps, incomplete closeouts and
# workload balance across every member, plus per-user filter defaults for them.
# `scheduling.view` is a baseline member grant (it is what lets a firefighter
# read their own schedule), so these three endpoints require scheduling.manage
# instead — the dashboard block they feed is leadership reporting, not a
# member's own shifts.
@router.get("/dashboard/widgets", response_model=SchedulingWidgetSummary)
async def get_scheduling_widget_summary(
    start_date: date,
    end_date: date,
    platoon: str | None = Query(None, max_length=20),
    shift_type: str | None = Query(None, max_length=50),
    position: str | None = Query(None, max_length=50),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Return purpose-built staffing totals for one bounded, scoped window."""
    if end_date < start_date or (end_date - start_date).days >= MAX_WIDGET_WINDOW_DAYS:
        raise HTTPException(status_code=422, detail="Date window must be 1 to 93 days")
    platoons = await _available_platoons(db, current_user.organization_id)
    if platoon and platoon not in platoons:
        raise HTTPException(status_code=422, detail="Platoon is not available")
    return await SchedulingWidgetService(db).summarize(
        str(current_user.organization_id),
        start_date,
        end_date,
        platoon,
        shift_type,
        position,
    )


@router.get(
    "/dashboard/widget-preferences",
    response_model=SchedulingWidgetPreferencesResponse,
)
async def get_scheduling_widget_preferences(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Return saved defaults, dropping resources that are no longer accessible."""
    platoons = await _available_platoons(db, current_user.organization_id)
    raw = (current_user.notification_preferences or {}).get(
        "scheduling_dashboard_widgets", {}
    )
    clean = {}
    for key, value in raw.items():
        if key not in WIDGET_KEYS or not isinstance(value, dict):
            continue
        item = dict(value)
        if item.get("platoon") not in platoons:
            item.pop("platoon", None)
        clean[key] = item
    return {
        "widgets": clean,
        "available_platoons": sorted(platoons),
    }


@router.put("/dashboard/widget-preferences", response_model=SchedulingWidgetPreferences)
async def save_scheduling_widget_preferences(
    payload: SchedulingWidgetPreferences,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Save only filters that still resolve inside the caller's organization."""
    unknown = set(payload.widgets) - WIDGET_KEYS
    if unknown:
        raise HTTPException(status_code=422, detail="Unknown scheduling widget")
    platoons = await _available_platoons(db, current_user.organization_id)
    for value in payload.widgets.values():
        if value.platoon and value.platoon not in platoons:
            raise HTTPException(status_code=422, detail="Platoon is not available")
    preferences = copy.deepcopy(current_user.notification_preferences or {})
    preferences["scheduling_dashboard_widgets"] = {
        key: value.model_dump(exclude_none=True)
        for key, value in payload.widgets.items()
    }
    current_user.notification_preferences = preferences
    await db.commit()
    return payload


# ============================================
# Shift Call Endpoints
# ============================================


@router.post(
    "/shifts/{shift_id}/calls",
    response_model=ShiftCallResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_call(
    shift_id: UUID,
    call: ShiftCallCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Create a call record for a shift.

    **Permissions required:** scheduling.manage, or being the shift's officer.
    """
    service = SchedulingService(db)
    await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.manage"
    )
    call_data = call.model_dump(exclude_none=True)
    call_data.pop("shift_id", None)
    result, error = await service.create_shift_call(
        current_user.organization_id, shift_id, call_data
    )
    if error:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to create call.", error)
        )
    return result


@router.get("/shifts/{shift_id}/calls", response_model=list[ShiftCallResponse])
async def list_shift_calls(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    # See the note on `list_shifts`. A detailed department records its calls on
    # the shift panel, which is where the close-out queue sends an officer.
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """List all calls for a shift.

    Answered for the shift's crew, its officer and scheduling.manage.
    """
    service = SchedulingService(db)
    shift = await _visible_shift(service, current_user, shift_id)
    await _ensure_shift_record_reader(service, current_user, shift)
    calls = await service.get_shift_calls(shift_id, current_user.organization_id)
    return calls


@router.get("/calls/{call_id}", response_model=ShiftCallResponse)
async def get_call(
    call_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """Get a specific call by ID.

    Answered for the shift's crew, its officer and scheduling.manage.
    """
    service = SchedulingService(db)
    call = ensure_found(
        await service.get_shift_call_by_id(call_id, current_user.organization_id),
        "Call",
    )
    shift = await _visible_shift(service, current_user, call.shift_id)
    await _ensure_shift_record_reader(service, current_user, shift)
    return call


@router.patch("/calls/{call_id}", response_model=ShiftCallResponse)
async def update_call(
    call_id: UUID,
    call: ShiftCallUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Update a call record"""
    service = SchedulingService(db)
    update_data = call.model_dump(exclude_unset=True)
    result, error = await service.update_shift_call(
        call_id, current_user.organization_id, update_data
    )
    if error:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to update call.", error)
        )
    return result


@router.delete("/calls/{call_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_call(
    call_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Delete a call record"""
    service = SchedulingService(db)
    success, error = await service.delete_shift_call(
        call_id, current_user.organization_id
    )
    if not success:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to delete call.", error)
        )


# ============================================
# Shift Template Endpoints
# ============================================


@router.get("/templates", response_model=list[ShiftTemplateResponse])
async def list_templates(
    active_only: bool = Query(True),
    db: AsyncSession = Depends(get_db),
    # See the note on `list_shifts`: `manage` does not imply `view`, and
    # templates and patterns are reached only from Shift Planning, which is
    # gated on `scheduling.manage` alone.
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """List shift templates"""
    service = SchedulingService(db)
    templates = await service.get_templates(
        current_user.organization_id, active_only=active_only
    )
    return templates


@router.post(
    "/templates",
    response_model=ShiftTemplateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_template(
    template: ShiftTemplateCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Create a shift template"""
    service = SchedulingService(db)
    template_data = template.model_dump(exclude_none=True)
    result, error = await service.create_template(
        current_user.organization_id, template_data, current_user.id
    )
    if error:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to create template.", error)
        )
    return result


@router.get("/templates/{template_id}", response_model=ShiftTemplateResponse)
async def get_template(
    template_id: UUID,
    db: AsyncSession = Depends(get_db),
    # See the note on `list_shifts`: `manage` does not imply `view`, and
    # templates and patterns are reached only from Shift Planning, which is
    # gated on `scheduling.manage` alone.
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """Get a shift template by ID"""
    service = SchedulingService(db)
    template = ensure_found(
        await service.get_template_by_id(template_id, current_user.organization_id),
        "Template",
    )
    return template


@router.patch("/templates/{template_id}", response_model=ShiftTemplateResponse)
async def update_template(
    template_id: UUID,
    template: ShiftTemplateUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Update a shift template"""
    service = SchedulingService(db)
    update_data = template.model_dump(exclude_unset=True)
    result, error = await service.update_template(
        template_id, current_user.organization_id, update_data
    )
    if error:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to update template.", error)
        )
    return result


@router.delete("/templates/{template_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_template(
    template_id: UUID,
    response: Response,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Delete a shift template, or deactivate it while it is in use.

    A template any shift (any date) or pattern names is deactivated instead,
    so those keep their template and its equipment checklists. 204 either
    way; ``X-Delete-Outcome`` says which happened.
    """
    service = SchedulingService(db)
    deleted, error = await service.remove_template(
        template_id, current_user.organization_id
    )
    if deleted is None:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to delete template.", error)
        )
    set_delete_outcome(response, deleted)


# ============================================
# Shift Pattern Endpoints
# ============================================


async def _pattern_responses(
    service: SchedulingService, patterns: list, organization_id
) -> list[ShiftPatternResponse]:
    """Patterns as responses, each flagged with the inactive templates that
    stop it generating (one query for the whole list)."""
    held = await service.inactive_templates_by_pattern(patterns, organization_id)
    responses = []
    for pattern in patterns:
        response = ShiftPatternResponse.model_validate(pattern)
        response.inactive_templates = held.get(str(pattern.id), [])
        responses.append(response)
    return responses


def _announce_generated_shifts(
    background_tasks: BackgroundTasks, organization_id: str, count: int
) -> None:
    """One summary notification for a bulk create, not one per shift."""
    background_tasks.add_task(
        notify_summary,
        organization_id,
        "🚒 Shifts published",
        f"{counted(count, 'shift was', 'shifts were')} published to the schedule.",
    )


@router.get("/patterns", response_model=list[ShiftPatternResponse])
async def list_patterns(
    active_only: bool = Query(True),
    db: AsyncSession = Depends(get_db),
    # See the note on `list_shifts`: `manage` does not imply `view`, and
    # templates and patterns are reached only from Shift Planning, which is
    # gated on `scheduling.manage` alone.
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """List shift patterns"""
    service = SchedulingService(db)
    patterns = await service.get_patterns(
        current_user.organization_id, active_only=active_only
    )
    return await _pattern_responses(service, patterns, current_user.organization_id)


@router.post(
    "/patterns",
    response_model=ShiftPatternCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_pattern(
    pattern: ShiftPatternCreate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Create a shift pattern.

    With automatic shift generation on, its shifts are created too, out to the
    department's weeks ahead, and reported in ``auto_generated``.
    """
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    # Read before generating: a failed generation rolls the session back,
    # which expires every row loaded here.
    organization_id = str(current_user.organization_id)
    user_id = str(current_user.id)
    pattern_data = pattern.model_dump(exclude_none=True)
    result, error = await service.create_pattern(organization_id, pattern_data, user_id)
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to create pattern.", error)
        )
    (base,) = await _pattern_responses(service, [result], organization_id)
    response = ShiftPatternCreateResponse(**base.model_dump())

    generated = await service.auto_generate_new_pattern(
        result, organization_id, user_id
    )
    if generated is None:
        return response
    shifts, generation_error = generated
    response.auto_generated = PatternAutoGeneration(
        shifts_created=len(shifts),
        driver_warnings=service.last_generation_warnings,
        seat_warnings=service.last_generation_seat_warnings,
        error=(
            _safe_detail("Unable to generate shifts.", generation_error)
            if generation_error
            else None
        ),
    )
    if shifts:
        _announce_generated_shifts(background_tasks, organization_id, len(shifts))
    return response


@router.get("/patterns/{pattern_id}", response_model=ShiftPatternResponse)
async def get_pattern(
    pattern_id: UUID,
    db: AsyncSession = Depends(get_db),
    # See the note on `list_shifts`: `manage` does not imply `view`, and
    # templates and patterns are reached only from Shift Planning, which is
    # gated on `scheduling.manage` alone.
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """Get a shift pattern by ID"""
    service = SchedulingService(db)
    pattern = ensure_found(
        await service.get_pattern_by_id(pattern_id, current_user.organization_id),
        "Pattern",
    )
    (response,) = await _pattern_responses(
        service, [pattern], current_user.organization_id
    )
    return response


@router.patch("/patterns/{pattern_id}", response_model=ShiftPatternResponse)
async def update_pattern(
    pattern_id: UUID,
    pattern: ShiftPatternUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Update a shift pattern"""
    service = SchedulingService(db)
    update_data = pattern.model_dump(exclude_unset=True)
    result, error = await service.update_pattern(
        pattern_id, current_user.organization_id, update_data
    )
    if error:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to update pattern.", error)
        )
    (response,) = await _pattern_responses(
        service, [result], current_user.organization_id
    )
    return response


@router.delete("/patterns/{pattern_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_pattern(
    pattern_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Delete a shift pattern"""
    service = SchedulingService(db)
    success, error = await service.delete_pattern(
        pattern_id, current_user.organization_id
    )
    if not success:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to delete pattern.", error)
        )


@router.post("/patterns/{pattern_id}/generate")
async def generate_shifts_from_pattern(
    pattern_id: UUID,
    request: GenerateShiftsRequest,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Generate shifts from a pattern for a date range"""
    if request.end_date < request.start_date:
        raise HTTPException(
            status_code=400, detail="End date must be on or after start date."
        )
    if (request.end_date - request.start_date).days > MAX_GENERATION_DAYS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Date range too large — generate at most "
                f"{MAX_GENERATION_DAYS} days at a time."
            ),
        )
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    # A pattern held by an inactive template is a state the officer has to
    # change, not a bad request: 409, with what to do about it.
    pattern = await service.get_pattern_by_id(pattern_id, current_user.organization_id)
    if pattern is not None and not pattern.is_active:
        raise HTTPException(status_code=409, detail=service.PAUSED_PATTERN_MESSAGE)
    if pattern is not None:
        held = await service.inactive_templates_by_pattern(
            [pattern], current_user.organization_id
        )
        if held:
            raise HTTPException(
                status_code=409,
                detail=service.inactive_template_message(held[str(pattern.id)]),
            )
    result, error = await service.generate_shifts_from_pattern(
        pattern_id,
        current_user.organization_id,
        request.start_date,
        request.end_date,
        current_user.id,
    )
    if error:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to generate shifts.", error)
        )
    if result:
        _announce_generated_shifts(
            background_tasks, str(current_user.organization_id), len(result)
        )
    enriched = await _enrich_shifts(service, current_user.organization_id, result)
    response: dict = {"shifts_created": len(result), "shifts": enriched}

    # Driver seats the pattern could not fill because the member lacks the
    # apparatus's EVOC level. Reported rather than silently dropped — an
    # unfilled driver seat the officer does not know about is worse than the
    # unqualified assignment enforcement just prevented.
    if service.last_generation_warnings:
        response["driver_warnings"] = service.last_generation_warnings
    # Members the pattern names whom it could not seat — not eligible for the
    # seat, the seat already full, or a conflict that date — for the same
    # reason: an officer has to know the roster is short.
    if service.last_generation_seat_warnings:
        response["seat_warnings"] = service.last_generation_seat_warnings
    return response


# ============================================
# Shift Assignment Endpoints
# ============================================


@router.get(
    "/shifts/{shift_id}/assignments", response_model=list[ShiftAssignmentResponse]
)
async def list_shift_assignments(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    # `scheduling.manage` alongside `scheduling.view`: matching is literal, so
    # nothing makes `manage` imply `view`, and every page in Scheduling
    # Administration is gated on `manage` alone. A position holding only that
    # grant was admitted to those pages and refused the reads they are built
    # on. Widened, never narrowed — no caller who could read this before loses
    # it. See the note on `list_shifts`.
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
):
    """List all assignments for a shift the caller can open."""
    service = SchedulingService(db)
    await _visible_shift(service, current_user, shift_id)
    assignments = await service.get_shift_assignments(
        shift_id, current_user.organization_id
    )
    return await service.enrich_assignments(assignments)


@router.get(
    "/shifts/{shift_id}/exchange-candidates",
    response_model=list[ExchangeCandidateResponse],
)
async def list_exchange_candidates(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Seats the caller could exchange their seat on this shift for.

    Member self-service, scoped by the caller's own seat like the trade
    candidates below. Only pairs where both members are cleared for the seat
    they would take are listed — the same rule that refuses an unqualified
    exchange when it is submitted. Holding no seat is a 409, for the same
    reason as there: an empty list would read as "nobody can exchange".
    """
    service = SchedulingService(db)
    shift = await service.get_shift_by_id(shift_id, current_user.organization_id)
    ensure_found(shift, "Shift")
    candidates = await service.get_exchange_candidates(
        current_user.organization_id, shift_id, current_user.id
    )
    if candidates is None:
        raise HTTPException(
            status_code=409,
            detail="You are not on this shift, so there is no seat to exchange.",
        )
    return candidates


@router.get(
    "/shifts/{shift_id}/trade-candidates",
    response_model=list[TradeCandidateResponse],
)
async def list_trade_candidates(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Members the caller could offer their seat on this shift to.

    Member self-service, like signup: you can only offer a seat you hold, so
    the caller's own assignment is what scopes the query. Holding no seat is a
    409 rather than an empty list — an empty list would read as "nobody can
    cover this", which is a different and much more alarming answer.
    """
    service = SchedulingService(db)
    shift = await service.get_shift_by_id(shift_id, current_user.organization_id)
    ensure_found(shift, "Shift")

    assignments = await service.get_shift_assignments(
        shift_id, current_user.organization_id
    )
    mine = next(
        (
            a
            for a in assignments
            if str(a.user_id) == str(current_user.id)
            and _enum_value(a.assignment_status)
            in (AssignmentStatus.ASSIGNED.value, AssignmentStatus.CONFIRMED.value)
        ),
        None,
    )
    if not mine:
        raise HTTPException(
            status_code=409,
            detail="You are not on this shift, so there is no seat to offer.",
        )

    return await service.get_trade_candidates(
        current_user.organization_id,
        shift_id,
        current_user.id,
        _enum_value(mine.position) or ShiftPosition.FIREFIGHTER.value,
    )


@router.get("/shifts/{shift_id}/unavailable-members")
async def get_unavailable_members(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.assign", "scheduling.assign_outreach")
    ),
):
    """Return user IDs that cannot be assigned to a shift.

    They are on leave, have approved time off, are not cleared to staff, or are
    already on it. The answer does not say which.

    ``leave_requested_user_ids`` names members with an undecided leave request
    covering the shift date. They can still be assigned; the picker says so.

    ``training_seat_only_user_ids`` names members who may take the shift's
    training seats but none of its crew seats.

    **Permissions required:** scheduling.assign, or scheduling.assign_outreach
    when the shift is a community outreach signup sheet.
    """
    service = SchedulingService(db)
    if not user_has_permission(current_user, "scheduling.assign"):
        # The sheet-only grant got the caller through the gate above. It
        # answers for a signup sheet and nothing else: who is on leave on a
        # duty shift's date is not theirs to read.
        shift = await service.get_shift_by_id(shift_id, current_user.organization_id)
        if shift is None:
            raise HTTPException(status_code=404, detail="Shift not found")
        if not _may_assign_on_sheet(shift, current_user):
            raise HTTPException(status_code=403, detail="Insufficient permissions")
    user_ids = await service.get_unavailable_user_ids(
        current_user.organization_id, shift_id
    )
    requested = await service.get_leave_requested_user_ids(
        current_user.organization_id, shift_id
    )
    training_only = await service.get_training_seat_only_user_ids(
        current_user.organization_id, shift_id
    )
    return {
        "unavailable_user_ids": user_ids,
        "leave_requested_user_ids": requested,
        "training_seat_only_user_ids": training_only,
    }


def _curated_refusal(exc: CodedValueError) -> CodedHTTPException:
    """Turn a curated scheduling refusal into an error response that keeps its code.

    The message names what is missing and how to resolve it; the code
    (``LB-SCHED-001``) is what the UI keys its "request an exception" offer
    off, so it must survive the trip rather than being flattened into an
    anonymous 400.

    A seat the shift does not have (``LB-SCHED-003``) is a 422 rather than a
    400: the request named something that does not exist, which is the same
    answer request validation gave when the seat vocabulary was a closed enum.
    """
    return CodedHTTPException(
        status_code=422 if isinstance(exc, UnknownSeatError) else 400,
        detail=str(exc),
        error_code=exc.error_code,
    )


def _refuse_override_at_station(at_station: bool, requested: bool) -> None:
    """Keep an officer's exception to a seat's rules off a shared screen.

    SEC: ordinary staffing stays there, but whoever comes next to a screen left
    signed in could otherwise seat themselves past a clearance or a
    qualification under the officer's name.
    """
    if at_station and requested:
        raise HTTPException(
            status_code=403,
            detail="Make an exception to a seat’s rules from your own phone or "
            "computer, not at a shared station.",
        )


def _seat_override_requested(
    current_user: User,
    requested: bool,
    reason: str | None,
    at_station: bool = False,
) -> bool:
    """Whether this officer may seat somebody in an ungranted custom seat.

    The answer the service is given: ``True`` waives eligibility for such a
    seat, ``False`` makes the service refuse it with ``LB-SCHED-004`` so the
    screen can offer the override. Only ``scheduling.manage`` may use it — a
    delegated assigner or a shift officer can seat members in granted seats,
    not decide that an ungranted one needs no grant — and a reason is
    required, because the audit event is the only account of why.
    """
    if not requested:
        return False
    _refuse_override_at_station(at_station, requested)
    if not user_has_permission(current_user, "scheduling.manage"):
        raise HTTPException(
            status_code=403,
            detail="Only a scheduling manager can seat a member by override.",
        )
    if not (reason or "").strip():
        raise HTTPException(
            status_code=400,
            detail="Give a reason for seating this member by override.",
        )
    return True


def _clearance_withheld_from(current_user: User) -> str | None:
    """The caller's id when they may not learn another member's clearance.

    Only the people who may already see it, or override it, may fill a gated
    seat with someone else; anyone else could learn it by trying (owner
    decision, 2026-12-14).
    """
    if user_has_permission(current_user, "scheduling.manage") or (
        user_has_permission(current_user, "medical_screening.view")
    ):
        return None
    return str(current_user.id)


def _clearance_override_requested(
    current_user: User,
    requested: bool,
    reason: str | None,
    at_station: bool = False,
) -> bool:
    """Whether this officer may seat a member who is not medically cleared.

    ``False`` makes the service refuse such a seat with ``LB-SCHED-005`` so the
    screen can offer the override; ``True`` seats the member. The same rule as
    the custom-seat override: ``scheduling.manage`` only, with a reason,
    because the audit event is the only account of why (owner decisions,
    2026-12-14).
    """
    return _seat_override_requested(current_user, requested, reason, at_station)


async def _audit_clearance_override(
    db: AsyncSession, current_user: User, assignment, reason: str | None
) -> None:
    """Record that an officer seated a member past the medical clearance gate.

    The member's medical status is not in the event: what was overridden is
    named by the event type, and the screening record says the rest to the
    people allowed to read it.
    """
    await log_audit_event(
        db=db,
        # One of MEDICAL_AUDIT_EVENT_TYPES: it names who was not cleared, so
        # the audit views show it only to medical screening viewers.
        event_type=AUDIT_EVENT_SEAT_CLEARANCE_OVERRIDE,
        event_category="scheduling",
        severity="WARNING",
        event_data={
            "organization_id": str(current_user.organization_id),
            "assignment_id": str(assignment.id),
            "shift_id": str(assignment.shift_id),
            "member_id": str(assignment.user_id),
            "position": str(getattr(assignment.position, "value", assignment.position)),
            "reason": (reason or "").strip() or None,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


async def _reload_actor_if_expired(db: AsyncSession, current_user: User) -> None:
    """Load the signed-in member again when a rollback has expired them.

    The work that follows a saved seat (waiting-list and RSVP sync, swap
    clean-up) guards its own failure by rolling back. The request shares one
    session with ``get_current_user``, so that expires the member as well, and
    an expired row cannot load lazily under asyncio: reading the member for
    the audit or the advisories turned a saved seat into a 500.
    """
    # ``raiseerr=False``: a caller that is not a mapped row (a stub in a
    # unit test) has nothing a rollback could expire.
    state = sa_inspect(current_user, raiseerr=False)
    if state is not None and state.expired_attributes:
        await db.refresh(current_user)


async def _audit_seat_override(
    db: AsyncSession, current_user: User, assignment, reason: str | None
) -> None:
    await log_audit_event(
        db=db,
        event_type="shift_seat_eligibility_override",
        event_category="scheduling",
        severity="WARNING",
        event_data={
            "organization_id": str(current_user.organization_id),
            "assignment_id": str(assignment.id),
            "shift_id": str(assignment.shift_id),
            "member_id": str(assignment.user_id),
            "position": str(getattr(assignment.position, "value", assignment.position)),
            "reason": (reason or "").strip() or None,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.post(
    "/shifts/{shift_id}/assignments",
    response_model=ShiftAssignmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_assignment(
    shift_id: UUID,
    assignment: ShiftAssignmentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """Create a shift assignment.

    When assigning a driver position, EVOC eligibility is checked and
    any warnings are returned in the ``evoc_warnings`` field. They do not
    block the assignment unless the department enforces EVOC, in which case
    an unqualified driver is refused.

    **Permissions required:** scheduling.assign, or being the shift's officer.
    On a community outreach signup sheet, scheduling.assign_outreach also
    allows it.
    """
    service = SchedulingService(db)
    shift = await _authorize_shift_management(
        service, current_user, shift_id, "scheduling.assign", on_sheet=True
    )
    assignment_data = assignment.model_dump(exclude_none=True)
    _refuse_training_slot_on_sheet_grant(shift, current_user, assignment_data)
    clearance_override = _clearance_override_requested(
        current_user,
        assignment_data.pop("override_medical_clearance", False),
        assignment_data.pop("override_medical_clearance_reason", None),
        at_station,
    )
    seat_override = _seat_override_requested(
        current_user,
        assignment_data.pop("override_seat_eligibility", False),
        assignment_data.pop("override_reason", None),
        at_station,
    )

    # An officer seating somebody on an outreach sheet chooses the same roles
    # the member would have. Validated the same way, so a hand-made assignment
    # cannot overfill a role that self-signup would have refused.
    if shift is not None and shift.is_outreach:
        try:
            role = await resolve_outreach_signup_role(
                db,
                shift,
                assignment_data.get("outreach_role"),
                current_user.organization_id,
                # An officer choosing who fills a seat is not jumping the
                # waiting list; that is their call to make.
                ahead_of_waitlist=True,
            )
        except ValueError as e:
            raise HTTPException(status_code=400, detail=safe_error_detail(e))
        if role:
            assignment_data["outreach_role"] = role
            assignment_data["position"] = OUTREACH_SEAT_POSITION
    else:
        assignment_data.pop("outreach_role", None)

    try:
        result, error = await service.create_assignment(
            current_user.organization_id,
            shift_id,
            assignment_data,
            current_user.id,
            actor=_signup_actor(shift, current_user),
            seat_override=seat_override,
            override_reason=assignment.override_reason,
            clearance_override=clearance_override,
            clearance_withheld_from=_clearance_withheld_from(current_user),
            name_leave_dates=_sees_every_shift(current_user),
        )
    except CodedValueError as e:
        raise _curated_refusal(e)
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to create assignment.", error)
        )
    await _reload_actor_if_expired(db, current_user)
    if service.last_assignment_overrode_seat:
        await _audit_seat_override(db, current_user, result, assignment.override_reason)
    if service.last_assignment_overrode_clearance:
        await _audit_clearance_override(
            db, current_user, result, assignment.override_medical_clearance_reason
        )
    enriched = await service.enrich_assignments([result])
    response = enriched[0]

    # Soft, non-blocking advisories (EVOC driver eligibility, overtime).
    response = await _attach_assignment_warnings(
        db,
        service,
        response,
        shift_id,
        current_user.organization_id,
        str(assignment_data.get("user_id", "")),
        assignment_data.get("position", ""),
    )

    return response


@router.patch("/assignments/{assignment_id}", response_model=ShiftAssignmentResponse)
async def update_assignment(
    assignment_id: UUID,
    assignment: ShiftAssignmentUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """Update a shift assignment.

    **Permissions required:** scheduling.assign, or being the shift's officer.
    On a community outreach signup sheet, scheduling.assign_outreach also
    allows it.
    """
    service = SchedulingService(db)
    existing = await _authorize_assignment_management(
        service, current_user, assignment_id
    )
    update_data = assignment.model_dump(exclude_unset=True)
    if any(update_data.get(field) for field in _TRAINING_SLOT_FIELDS):
        _refuse_training_slot_on_sheet_grant(
            await service.get_shift_by_id(
                existing.shift_id, current_user.organization_id
            ),
            current_user,
            update_data,
        )
    clearance_override = _clearance_override_requested(
        current_user,
        update_data.pop("override_medical_clearance", False),
        update_data.pop("override_medical_clearance_reason", None),
        at_station,
    )
    seat_override = _seat_override_requested(
        current_user,
        update_data.pop("override_seat_eligibility", False),
        update_data.pop("override_reason", None),
        at_station,
    )
    try:
        result, error = await service.update_assignment(
            assignment_id,
            current_user.organization_id,
            update_data,
            actor=_roster_actor(current_user),
            seat_override=seat_override,
            override_reason=assignment.override_reason,
            clearance_override=clearance_override,
            clearance_withheld_from=_clearance_withheld_from(current_user),
        )
        await _reload_actor_if_expired(db, current_user)
    except CodedValueError as e:
        raise _curated_refusal(e)
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to update assignment.", error)
        )
    if service.last_assignment_overrode_seat:
        await _audit_seat_override(db, current_user, result, assignment.override_reason)
    if service.last_assignment_overrode_clearance:
        await _audit_clearance_override(
            db, current_user, result, assignment.override_medical_clearance_reason
        )
    enriched = await service.enrich_assignments([result])
    response = enriched[0]

    # An edit that moves someone into the driver seat under an approved
    # exception carries that exception's operating restrictions. The crew-board
    # position editor uses this endpoint, and an officer who never sees them is
    # relying on a control that did not reach them.
    if service.last_assignment_warnings:
        response["evoc_warnings"] = service.last_assignment_warnings
    return response


@router.post(
    "/assignments/{assignment_id}/move-to-training",
    response_model=ShiftAssignmentResponse,
)
async def move_assignment_to_training_seat(
    assignment_id: UUID,
    body: MoveToTrainingSeatRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Move a member already on a shift into a training seat.

    Converts a filled shift in one step: the shift gains a training seat for
    ``position`` if it has no free one, the member's assignment moves into
    it, and the crew seat they held is open again. On an apparatus with no
    spare seat they stay in the seat they ride in, which becomes the training
    seat. The member must have an active enrollment in a program for that
    seat; when they do not, nothing changes, the added seat included.

    **Permissions required:** scheduling.assign, or being the shift's officer.
    A community outreach signup sheet has no training seats, so the move is
    always refused there.
    """
    service = SchedulingService(db)
    before = await _authorize_assignment_management(
        service, current_user, assignment_id
    )
    previous_position = str(getattr(before.position, "value", before.position))
    try:
        result, error = await service.move_to_training_seat(
            assignment_id,
            current_user.organization_id,
            body.position,
            actor=_roster_actor(current_user),
        )
    except CodedValueError as e:
        raise _curated_refusal(e)
    if error or result is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to move the member.", error),
        )
    await log_audit_event(
        db=db,
        event_type="shift_assignment_moved_to_training_seat",
        event_category="scheduling",
        severity="INFO",
        event_data={
            "organization_id": str(current_user.organization_id),
            "assignment_id": str(result.id),
            "shift_id": str(result.shift_id),
            "member_id": str(result.user_id),
            "from_position": previous_position,
            "position": str(getattr(result.position, "value", result.position)),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    enriched = await service.enrich_assignments([result])
    return enriched[0]


@router.delete("/assignments/{assignment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_assignment(
    assignment_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Delete a shift assignment.

    **Permissions required:** scheduling.assign, or being the shift's officer.
    On a community outreach signup sheet, scheduling.assign_outreach also
    allows it.
    """
    service = SchedulingService(db)
    await _authorize_assignment_management(service, current_user, assignment_id)
    success, error = await service.delete_assignment(
        assignment_id,
        current_user.organization_id,
        actor=_roster_actor(current_user),
        removed_by=current_user.id,
    )
    if not success:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to delete assignment.", error)
        )


@router.post(
    "/assignments/{assignment_id}/confirm", response_model=ShiftAssignmentResponse
)
async def confirm_assignment(
    assignment_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Confirm own shift assignment"""
    service = SchedulingService(db)
    result, error = await service.confirm_assignment(
        assignment_id,
        current_user.id,
        current_user.organization_id,
        actor=_roster_actor(current_user),
    )
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to confirm assignment.", error)
        )
    enriched = await service.enrich_assignments([result])
    return enriched[0]


@router.post(
    "/assignments/{assignment_id}/decline", response_model=ShiftAssignmentResponse
)
async def decline_assignment(
    assignment_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Decline own shift assignment.

    The mirror of ``confirm``: answering a roster is the member's own decision
    either way, so both are self-scoped rather than permission-gated. Declining
    on somebody else's behalf is an officer edit and goes through
    ``PATCH /assignments/{assignment_id}``, which requires scheduling.assign or
    being the shift's officer.
    """
    service = SchedulingService(db)
    result, error = await service.decline_assignment(
        assignment_id,
        current_user.id,
        current_user.organization_id,
        actor=_roster_actor(current_user),
    )
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to decline assignment.", error)
        )
    enriched = await service.enrich_assignments([result])
    return enriched[0]


# ============================================
# Shift Swap Request Endpoints
# ============================================


# Both swap reads take either grant, for the reason the time-off pair below
# does: each already *branches* on `scheduling.manage` to decide what it
# returns, so gating them on `scheduling.swap` alone put that branch behind a
# door the grant it tests for could not open. The base grant differs — swaps
# are gated on `scheduling.swap`, which every line member holds, rather than
# `scheduling.view` — but a position granted `manage` alone holds neither, and
# it is the position `/swap-requests/{id}/review` exists for.
#
# The writes below stay on `scheduling.swap` alone and are not part of this:
# none of them branches on `manage`, because proposing and cancelling a swap
# are the member's own actions, not an officer's.
@router.get("/swap-requests", response_model=ShiftSwapRequestsPage)
async def list_swap_requests(
    status_filter: str | None = Query(None, alias="status"),
    mine: bool = False,
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.swap", "scheduling.manage")
    ),
    shift_scope: ShiftScopeParams = ShiftScope(),
):
    """List shift swap requests.

    ``mine`` narrows to swaps the caller is a participant in. A member already
    only sees their own; the flag matters for an officer, whose org-wide page
    can push their own pending offer past the page limit — the board asks the
    question "what is waiting on me", not "what is outstanding anywhere".

    An exchange joins the org-wide page once its named colleague accepts it.

    The staffing-tile filters keep swaps that offer or ask for a matching
    shift.
    """
    service = SchedulingService(db)
    swap_status = None
    if status_filter:
        try:
            swap_status = SwapRequestStatus(status_filter)
        except ValueError:
            raise HTTPException(
                status_code=400, detail=f"Invalid status: {status_filter}"
            )
    bound_scope = await shift_scope.bind(db, current_user.organization_id)
    if user_has_permission(current_user, "scheduling.manage") and not mine:
        requests, total = await service.get_swap_requests(
            current_user.organization_id,
            status=swap_status,
            skip=pagination.skip,
            limit=pagination.limit,
            viewer_id=current_user.id,
            scope=bound_scope,
        )
    else:
        requests, total = await service.get_swap_requests_for_user(
            current_user.organization_id,
            current_user.id,
            status=swap_status,
            skip=pagination.skip,
            limit=pagination.limit,
            scope=bound_scope,
        )
    return {
        "items": await service.enrich_swap_requests(requests),
        "total": total,
        "skip": pagination.skip,
        "limit": pagination.limit,
    }


@router.post(
    "/swap-requests",
    response_model=ShiftSwapRequestResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_swap_request(
    swap_request: ShiftSwapRequestCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.swap")),
    station_areas: StationAreas = None,
):
    """Create a shift swap request"""
    for named in (swap_request.offering_shift_id, swap_request.requesting_shift_id):
        if named is not None:
            await require_station_sheet(db, station_areas, current_user, named)
    service = SchedulingService(db)
    request_data = swap_request.model_dump(exclude_none=True)
    try:
        result, error = await service.create_swap_request(
            current_user.organization_id, current_user.id, request_data
        )
    except UnknownSeatError as e:
        raise _curated_refusal(e)
    if error or result is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to create swap request.", error),
        )
    enriched = await service.enrich_swap_requests([result])
    return enriched[0]


@router.get("/swap-requests/open", response_model=list[OpenSwapPickupResponse])
async def list_open_swaps(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.swap")),
):
    """Open swaps the caller is cleared to pick up.

    An open swap names nobody, so it is offered to every member cleared for
    the seat by the signup eligibility rule — the same rule the exchange
    picker and the pickup itself apply. Another member's open swap is visible
    here only when the caller could take it.

    **Permissions required:** scheduling.swap
    """
    service = SchedulingService(db)
    return await service.get_open_swaps_for_member(
        current_user.organization_id, current_user.id
    )


@router.post(
    "/swap-requests/{request_id}/pick-up", response_model=ShiftSwapRequestResponse
)
async def pick_up_open_swap(
    request_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.swap")),
):
    """Pick up an open swap; the seat moves to the caller.

    Member self-service, like accepting a targeted offer: it is the offerer
    withdrawing and the caller signing up, so it is bounded by the member
    signup window and by the same eligibility, leave, overlap and seat-cap
    checks as a signup.

    **Permissions required:** scheduling.swap
    """
    service = SchedulingService(db)
    try:
        result, error = await service.pick_up_open_swap(
            request_id, current_user.organization_id, current_user.id
        )
        await _reload_actor_if_expired(db, current_user)
    except UnknownSeatError as e:
        raise _curated_refusal(e)
    if error or result is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to pick up this shift.", error),
        )
    await log_audit_event(
        db=db,
        event_type="shift_open_swap_picked_up",
        event_category="scheduling",
        severity="INFO",
        event_data={
            "organization_id": str(current_user.organization_id),
            "swap_request_id": str(request_id),
            "shift_id": str(result.offering_shift_id),
            "from_user_id": str(result.requesting_user_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    enriched = await service.enrich_swap_requests([result])
    return enriched[0]


@router.get("/swap-requests/{request_id}", response_model=ShiftSwapRequestResponse)
async def get_swap_request(
    request_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.swap", "scheduling.manage")
    ),
):
    """Get a specific swap request"""
    service = SchedulingService(db)
    if user_has_permission(current_user, "scheduling.manage"):
        result = await service.get_swap_request_for_officer(
            request_id, current_user.organization_id, current_user.id
        )
    else:
        result = await service.get_swap_request_for_user_by_id(
            request_id, current_user.organization_id, current_user.id
        )
    swap_request = ensure_found(result, "Swap request")
    enriched = await service.enrich_swap_requests([swap_request])
    return enriched[0]


@router.post(
    "/swap-requests/{request_id}/review", response_model=ShiftSwapRequestResponse
)
async def review_swap_request(
    request_id: UUID,
    review: ShiftSwapReview,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
    at_station: AtStation = False,
):
    """Review (approve/deny) a shift swap request"""
    _refuse_override_at_station(at_station, review.override_qualification)
    service = SchedulingService(db)
    try:
        result, error = await service.review_swap_request(
            request_id,
            current_user.organization_id,
            current_user.id,
            SwapRequestStatus(review.status.value),
            review.reviewer_notes,
            override_qualification=review.override_qualification,
        )
        await _reload_actor_if_expired(db, current_user)
    except CodedValueError as exc:
        # Keeps the curated code: LB-SCHED-001 (EVOC) and LB-SCHED-002
        # (exchange qualification) are what the screen keys its offers off.
        raise _curated_refusal(exc)
    if error or result is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to review swap request.", error),
        )
    if service.last_review_overrode_qualification:
        await log_audit_event(
            db=db,
            event_type="shift_exchange_qualification_override",
            event_category="scheduling",
            severity="WARNING",
            event_data={
                "organization_id": str(current_user.organization_id),
                "swap_request_id": str(request_id),
                "reason": (review.reviewer_notes or "").strip() or None,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    enriched = await service.enrich_swap_requests([result])
    return enriched[0]


@router.post(
    "/swap-requests/{request_id}/respond", response_model=ShiftSwapRequestResponse
)
async def respond_to_swap_offer(
    request_id: UUID,
    answer: ShiftSwapOfferResponseRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Accept or decline a seat, or an exchange, a colleague offered you.

    Member self-service, and deliberately not the manager review above: that
    one refuses participants by design. Accepting a one-way offer grants no
    authority anybody lacked — it is the offerer withdrawing and the accepter
    signing up, in one step, both already unprivileged. Without it a targeted
    offer cannot complete at all: manager review reads a set target as "there
    must be a shift coming back" and rejects an offer that has none.

    Accepting an exchange moves nobody: it sends the request to an officer.
    """
    service = SchedulingService(db)
    try:
        result, error = await service.respond_to_swap_offer(
            request_id,
            current_user.organization_id,
            current_user.id,
            accept=answer.accept,
            note=answer.note,
        )
        await _reload_actor_if_expired(db, current_user)
    except UnknownSeatError as e:
        raise _curated_refusal(e)
    if error or result is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to answer this offer.", error),
        )
    enriched = await service.enrich_swap_requests([result])
    return enriched[0]


@router.post(
    "/swap-requests/{request_id}/cancel", response_model=ShiftSwapRequestResponse
)
async def cancel_swap_request(
    request_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.swap")),
):
    """Cancel own shift swap request"""
    service = SchedulingService(db)
    result, error = await service.cancel_swap_request(
        request_id, current_user.organization_id, current_user.id
    )
    if error or result is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to cancel swap request.", error),
        )
    enriched = await service.enrich_swap_requests([result])
    return enriched[0]


# ============================================
# Time-Off Endpoints
# ============================================


# Both time-off reads take either grant, because both already *branch* on
# `scheduling.manage` to decide what they return — the whole department's
# requests for a reviewer, the caller's own for everyone else. Gating the pair
# on `scheduling.view` alone put that branch behind a door the grant it tests
# for could not open: a position granted `manage` alone is exactly who
# `/time-off/{id}/review` is for, and could not reach the list that finds a
# request to review.
@router.get("/time-off", response_model=ShiftTimeOffRequestsPage)
async def list_time_off_requests(
    status_filter: str | None = Query(None, alias="status"),
    user_id: UUID | None = None,
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
    shift_scope: ShiftScopeParams = ShiftScope(),
    at_station: AtStation = False,
):
    """List time-off requests.

    The staffing-tile filters keep requests that overlap the window, from
    members rostered on a matching shift when they name a platoon.

    At a shared station everyone, a scheduling officer included, reads only
    their own, and without the reasons and notes: those can be medical or about
    the member's family, and the next person at the screen could read them.
    """
    service = SchedulingService(db)
    time_off_status = None
    if status_filter:
        try:
            time_off_status = TimeOffStatus(status_filter)
        except ValueError:
            raise HTTPException(
                status_code=400, detail=f"Invalid status: {status_filter}"
            )
    bound_scope = await shift_scope.bind(db, current_user.organization_id)
    if not at_station and user_has_permission(current_user, "scheduling.manage"):
        requests, total = await service.get_time_off_requests(
            current_user.organization_id,
            status=time_off_status,
            user_id=user_id,
            skip=pagination.skip,
            limit=pagination.limit,
            scope=bound_scope,
        )
    else:
        # The authenticated identity, never a client-provided user_id, defines
        # the member scope: the caller's own requests, plus the pending ones
        # of the members they supervise today, which they may decide (owner
        # decisions 2026-11-01 and 2026-12-15). A user_id narrows that scope
        # and never widens it -- one outside it reads the caller's own, as it
        # always has.
        crew = (
            []
            if at_station
            else await MemberSupervisorService(db).current_crew_ids(
                str(current_user.organization_id), str(current_user.id)
            )
        )
        one_member = user_id is not None and str(user_id) in crew
        if one_member or (user_id is None and crew):
            requests, total = await service.get_time_off_requests(
                current_user.organization_id,
                status=time_off_status,
                user_id=None if one_member else current_user.id,
                supervised_ids=[str(user_id)] if one_member else crew,
                skip=pagination.skip,
                limit=pagination.limit,
                scope=bound_scope,
            )
        else:
            requests, total = await service.get_time_off_requests_for_user(
                current_user.organization_id,
                current_user.id,
                status=time_off_status,
                skip=pagination.skip,
                limit=pagination.limit,
                scope=bound_scope,
            )
    return {
        "items": await _time_off_items(service, current_user, requests, at_station),
        "total": total,
        "skip": pagination.skip,
        "limit": pagination.limit,
    }


async def _time_off_items(
    service: SchedulingService,
    current_user: User,
    requests: list,
    at_station: bool = False,
) -> list[dict]:
    """Enriched time-off rows, each flagged with whether the caller may
    decide it as the requester's supervisor.

    A scheduling officer reviews every request whatever the flag says, so
    their rows are left unflagged rather than looked up.
    """
    items = await service.enrich_time_off_requests(requests)
    if at_station:
        return [{**item, "reason": None, "reviewer_notes": None} for item in items]
    if user_has_permission(current_user, "scheduling.manage"):
        return items
    reviewable = await service.time_off_ids_reviewable_as_supervisor(
        current_user.organization_id, current_user.id, requests
    )
    if reviewable:
        # The response field defaults to False, so only the flagged rows
        # need touching.
        for item in items:
            item["reviewable_as_supervisor"] = str(item.get("id")) in reviewable
    return items


@router.post(
    "/time-off",
    response_model=ShiftTimeOffResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_time_off_request(
    time_off: ShiftTimeOffCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.swap")),
):
    """Create a time-off request.

    Requires ``scheduling.swap``. A suspended member holds it so that, where
    the department lets them work shifts, they can manage their schedule; with
    shifts off they have no shifts to be away from, so the request is refused.
    """
    if not await may_work_shifts(db, current_user):
        raise HTTPException(status_code=403, detail=SUSPENDED_FROM_SHIFTS)
    service = SchedulingService(db)
    time_off_data = time_off.model_dump(exclude_none=True)
    result, error = await service.create_time_off(
        current_user.organization_id, current_user.id, time_off_data
    )
    if error or result is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to create time-off request.", error),
        )
    enriched = await service.enrich_time_off_requests([result])
    return enriched[0]


@router.get("/time-off/{time_off_id}", response_model=ShiftTimeOffResponse)
async def get_time_off_request(
    time_off_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.view", "scheduling.manage")
    ),
    at_station: AtStation = False,
):
    """Get a specific time-off request.

    At a shared station only one's own, without its reason or notes.
    """
    service = SchedulingService(db)
    if not at_station and user_has_permission(current_user, "scheduling.manage"):
        result = await service.get_time_off_by_id(
            time_off_id, current_user.organization_id
        )
    else:
        result = await service.get_time_off_for_user_by_id(
            time_off_id, current_user.organization_id, current_user.id
        )
        if result is None and not at_station:
            # Not the caller's own: their supervisor today may read it too.
            # Anyone else is told it does not exist, as before.
            crew = await MemberSupervisorService(db).current_crew_ids(
                str(current_user.organization_id), str(current_user.id)
            )
            if crew:
                candidate = await service.get_time_off_by_id(
                    time_off_id, current_user.organization_id
                )
                if candidate is not None and str(candidate.user_id) in crew:
                    result = candidate
    time_off = ensure_found(result, "Time-off request")
    enriched = await _time_off_items(service, current_user, [time_off], at_station)
    return enriched[0]


@router.post("/time-off/{time_off_id}/review", response_model=ShiftTimeOffResponse)
async def review_time_off_request(
    time_off_id: UUID,
    review: ShiftTimeOffReview,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Review (approve/deny) a time-off request.

    **Requires** `scheduling.manage`, or being the requester's supervisor
    today (owner decision 2026-11-01: approvals route to the supervisor). The
    supervisor check is made by the service under the request's row lock, at
    the moment of the decision.
    """
    service = SchedulingService(db)
    as_supervisor = not user_has_permission(current_user, "scheduling.manage")
    result, error = await service.review_time_off(
        time_off_id,
        current_user.organization_id,
        current_user.id,
        TimeOffStatus(review.status.value),
        review.reviewer_notes,
        as_supervisor=as_supervisor,
    )
    await _reload_actor_if_expired(db, current_user)
    if error == NOT_REQUESTERS_SUPERVISOR:
        raise HTTPException(status_code=403, detail=NOT_REQUESTERS_SUPERVISOR)
    if error or result is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to review time-off request.", error),
        )
    enriched = await _time_off_items(service, current_user, [result])
    return enriched[0]


@router.post("/time-off/{time_off_id}/cancel", response_model=ShiftTimeOffResponse)
async def cancel_time_off_request(
    time_off_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.swap")),
):
    """Cancel own time-off request"""
    service = SchedulingService(db)
    result, error = await service.cancel_time_off(
        time_off_id, current_user.organization_id, current_user.id
    )
    if error or result is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to cancel time-off request.", error),
        )
    enriched = await service.enrich_time_off_requests([result])
    return enriched[0]


@router.get("/availability")
async def get_member_availability(
    start_date: str = Query(...),
    end_date: str = Query(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.assign")),
    at_station: AtStation = False,
):
    """Get per-member availability summary for a date range"""
    service = SchedulingService(db)
    try:
        start = date.fromisoformat(start_date)
        end = date.fromisoformat(end_date)
    except ValueError:
        raise HTTPException(
            status_code=400, detail="Invalid date format. Use YYYY-MM-DD."
        )
    members = await service.get_availability_summary(
        current_user.organization_id, start, end
    )
    if at_station:
        members = [{**row, "email": None} for row in members]
    return members


# ============================================
# Personal Shift Endpoints
# ============================================


@router.get("/my-shifts")
async def get_my_shifts(
    start_date: str | None = None,
    end_date: str | None = None,
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get current user's shifts"""
    service = SchedulingService(db)
    service.show_apparatus_status_reason = viewer_sees_apparatus_status_reason(
        current_user
    )
    try:
        start = date.fromisoformat(start_date) if start_date else None
        end = date.fromisoformat(end_date) if end_date else None
    except ValueError:
        raise HTTPException(
            status_code=400, detail="Invalid date format. Use YYYY-MM-DD."
        )
    shift_dicts, total = await service.get_my_shifts(
        current_user.id,
        current_user.organization_id,
        start_date=start,
        end_date=end,
        skip=pagination.skip,
        limit=pagination.limit,
    )
    # get_my_shifts returns plain dicts (not ORM objects), so skip _enrich_shifts
    return {
        "shifts": shift_dicts,
        "total": total,
        "skip": pagination.skip,
        "limit": pagination.limit,
    }


@router.get("/my-assignments", response_model=list[ShiftAssignmentResponse])
async def get_my_assignments(
    start_date: str | None = None,
    end_date: str | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get current user's shift assignments with shift details"""
    service = SchedulingService(db)
    try:
        start = date.fromisoformat(start_date) if start_date else None
        end = date.fromisoformat(end_date) if end_date else None
    except ValueError:
        raise HTTPException(
            status_code=400, detail="Invalid date format. Use YYYY-MM-DD."
        )
    assignments = await service.get_user_assignments(
        current_user.id,
        current_user.organization_id,
        start_date=start,
        end_date=end,
    )
    return await service.enrich_assignments_with_shifts(
        assignments, current_user.organization_id
    )


@router.get("/my-hours-history", response_model=MemberHoursHistoryResponse)
async def get_my_hours_history(
    year: int | None = Query(None, ge=2000, le=2100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The caller's own shift hours and call credit, month by month.

    No permission dependency beyond authentication: this reports the
    caller's own attendance and nothing else, the same basis on which
    ``/my-attendance-history`` is exposed. ``scheduling.report`` gates the
    department-wide member-hours report, which names every member.

    Defaults to the current year in the department's timezone. The previous
    month is always reported, whichever year is being viewed.
    """
    service = SchedulingService(db)
    return await service.get_my_hours_history(
        current_user.id, current_user.organization_id, year
    )


@router.get(
    "/members/{user_id}/hours-history", response_model=MemberHoursHistoryResponse
)
async def get_member_hours_history(
    user_id: UUID,
    year: int | None = Query(None, ge=2000, le=2100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """One member's shift hours and call credit, month by month — the figures
    ``/my-hours-history`` gives a member about themself, for their profile.

    The member may read their own; anyone else needs ``scheduling.report``,
    which already shows them every member's hours in the department's
    member-hours report, so this discloses nothing that report does not.
    The member must belong to the caller's organization: an id from another
    one reads as not found, never as forbidden, so the response is no oracle
    for which ids exist elsewhere (pitfall #14).
    """
    if str(user_id) != str(current_user.id) and not user_has_permission(
        current_user, "scheduling.report"
    ):
        raise HTTPException(status_code=403, detail="Not permitted")
    member = (
        await db.execute(
            select(User.id).where(
                User.id == str(user_id),
                User.organization_id == str(current_user.organization_id),
            )
        )
    ).scalar_one_or_none()
    if member is None:
        raise HTTPException(status_code=404, detail="Member not found")
    service = SchedulingService(db)
    return await service.get_my_hours_history(
        str(user_id), current_user.organization_id, year
    )


@router.get("/seat-hours", response_model=SeatHoursResponse)
async def get_seat_hours(
    position: str = Query(..., min_length=1, max_length=100),
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.report")),
):
    """
    Every member's credited department shifts in one seat over a period:
    hours, shifts and calls, most hours first. Backs the member roster's
    Time in seat filter, and reads the same figures as Reports, Hours by
    Position.

    Either date may be left open for an open-ended period.

    **Requires permission: scheduling.report**
    """
    if start_date and end_date and start_date > end_date:
        raise HTTPException(
            status_code=400, detail="The start date is after the end date"
        )
    members = await SchedulingService(db).get_seat_hours(
        current_user.organization_id, position, start_date, end_date
    )
    return {
        "position": position,
        "start_date": start_date,
        "end_date": end_date,
        "members": members,
    }


async def _resolve_shift_history_year(db: AsyncSession, organization_id, year):
    if year is not None:
        return year
    tz = await resolve_scheduling_timezone(db, organization_id)
    return datetime.now(tz).date().year


@router.get("/my-shift-history", response_model=MemberShiftHistoryResponse)
async def get_my_shift_history(
    year: int | None = Query(None, ge=2000, le=2100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The caller's own shifts in one year: the department's own and those
    logged with other departments, one row per shift.

    The rows behind ``/my-hours-history``, on the same basis — the caller's
    own record, so authentication is the only gate. Defaults to the current
    year in the department's timezone.
    """
    service = SchedulingService(db)
    return await service.get_member_shift_history(
        current_user.id,
        current_user.organization_id,
        await _resolve_shift_history_year(db, current_user.organization_id, year),
    )


@router.get(
    "/members/{user_id}/shift-history", response_model=MemberShiftHistoryResponse
)
async def get_member_shift_history(
    user_id: UUID,
    year: int | None = Query(None, ge=2000, le=2100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """One member's shifts in one year, for their profile — the rows behind
    ``/members/{user_id}/hours-history``, under the same rule: the member may
    read their own, anyone else needs ``scheduling.report``, and a member of
    another organization reads as not found (pitfall #14).
    """
    if str(user_id) != str(current_user.id) and not user_has_permission(
        current_user, "scheduling.report"
    ):
        raise HTTPException(status_code=403, detail="Not permitted")
    member = (
        await db.execute(
            select(User.id).where(
                User.id == str(user_id),
                User.organization_id == str(current_user.organization_id),
            )
        )
    ).scalar_one_or_none()
    if member is None:
        raise HTTPException(status_code=404, detail="Member not found")
    service = SchedulingService(db)
    return await service.get_member_shift_history(
        str(user_id),
        current_user.organization_id,
        await _resolve_shift_history_year(db, current_user.organization_id, year),
    )


# ============================================
# Report Endpoints
# ============================================

MAX_REPORT_DAYS = 366  # Maximum date range for report endpoints (1 year)


def _parse_and_validate_report_dates(start_date: str, end_date: str):
    """Parse and validate report date range. Raises HTTPException on failure."""
    try:
        start = date.fromisoformat(start_date)
        end = date.fromisoformat(end_date)
    except ValueError:
        raise HTTPException(
            status_code=400, detail="Invalid date format. Use YYYY-MM-DD."
        )
    if end < start:
        raise HTTPException(
            status_code=400, detail="end_date must not be before start_date."
        )
    if (end - start).days > MAX_REPORT_DAYS:
        raise HTTPException(
            status_code=400,
            detail=f"Date range must not exceed {MAX_REPORT_DAYS} days.",
        )
    return start, end


@router.get("/reports/member-hours")
async def get_member_hours_report(
    start_date: str = Query(...),
    end_date: str = Query(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.report")),
    at_station: AtStation = False,
):
    """Get member hours report for a date range"""
    start, end = _parse_and_validate_report_dates(start_date, end_date)
    service = SchedulingService(db)
    members = await service.get_member_hours_report(
        current_user.organization_id, start, end
    )
    if at_station:
        members = [{**row, "email": None} for row in members]
    return {
        "members": members,
        "period_start": start.isoformat(),
        "period_end": end.isoformat(),
        "total_members": len(members),
    }


@router.get("/reports/coverage")
async def get_coverage_report(
    start_date: str = Query(...),
    end_date: str = Query(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.report")),
):
    """Get shift coverage report for a date range"""
    start, end = _parse_and_validate_report_dates(start_date, end_date)
    service = SchedulingService(db)
    report = await service.get_shift_coverage_report(
        current_user.organization_id, start, end
    )
    return report


@router.get("/reports/call-volume")
async def get_call_volume_report(
    start_date: str = Query(...),
    end_date: str = Query(...),
    group_by: str = Query("day", pattern="^(day|week|month)$"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.report")),
):
    """Get call volume report for a date range

    ``periods`` holds one row per day, week or month; ``avg_response_seconds``
    beside it is the average over every call in the range.
    """
    start, end = _parse_and_validate_report_dates(start_date, end_date)
    service = SchedulingService(db)
    report = await service.get_call_volume_report(
        current_user.organization_id, start, end, group_by=group_by
    )
    return report


@router.get("/reports/compliance", response_model=ShiftComplianceResponse)
async def get_shift_compliance_report(
    reference_date: str | None = Query(
        None,
        description="Reference date for compliance calculation (YYYY-MM-DD). Defaults to today.",
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.report")),
):
    """
    Get shift/hours compliance report.

    Checks all active training requirements of type SHIFTS or HOURS
    against actual shift attendance records. Returns per-member
    compliance status for each requirement, respecting role/position
    applicability filters.
    """
    service = SchedulingService(db)
    ref_date = None
    if reference_date:
        try:
            ref_date = date.fromisoformat(reference_date)
        except ValueError:
            raise HTTPException(
                status_code=400, detail="Invalid date format. Use YYYY-MM-DD."
            )

    if ref_date is None:
        ref_date = await resolve_org_today(db, current_user.organization_id)
    compliance = await service.get_shift_compliance(
        current_user.organization_id, reference_date=ref_date
    )
    return {
        "requirements": compliance,
        "reference_date": ref_date.isoformat(),
        "total_requirements": len(compliance),
    }


# ============================================
# Shift Signup (Member Self-Service)
# ============================================


@router.post(
    "/shifts/{shift_id}/signup",
    response_model=ShiftAssignmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def signup_for_shift(
    shift_id: UUID,
    signup: ShiftSignupRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Member signs up for an open position on a shift.
    Does not require scheduling.assign permission — any member can sign up.
    Enforces position eligibility based on rank, training, and membership type.

    On a community-outreach signup sheet the member picks an outreach *role*
    (tour guide, educator, facilitator) instead: nobody is riding a seat on an
    engine at a school visit, so the crew positions say nothing useful. The
    underlying seat stays a plain ``volunteer`` so capacity, coverage and the
    calendar read the sheet as the ordinary open shift it is.
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    # Many members claim seats at once when a month's shifts are published, and
    # two of them can deadlock (see the held-seats read in
    # _validate_assignment_candidate). Nothing was saved for the one refused,
    # so the whole request runs again.
    for attempt in range(1, DEADLOCK_ATTEMPTS + 1):
        service = SchedulingService(db)
        try:
            return await _sign_up_for_shift(service, db, shift_id, signup, current_user)
        except HTTPException:
            if (
                service.last_assignment_deadlocked is not True
                or attempt == DEADLOCK_ATTEMPTS
            ):
                raise
        logger.warning(
            "Deadlock signing up for shift {} (attempt {}); retrying",
            shift_id,
            attempt,
        )
        await reload_user_after_deadlock(db, user_id, organization_id)
    raise RuntimeError("Retry exhausted")  # pragma: no cover


async def _sign_up_for_shift(
    service: SchedulingService,
    db: AsyncSession,
    shift_id: UUID,
    signup: ShiftSignupRequest,
    current_user: User,
) -> dict:
    """One attempt at ``signup_for_shift``."""
    shift = await service.get_shift_by_id(shift_id, current_user.organization_id)
    if not shift:
        raise HTTPException(status_code=404, detail="Shift not found")

    position_value = signup.position
    outreach_role = None
    if not shift.is_outreach:
        # Ahead of eligibility, so a seat the shift does not have is reported
        # as that rather than as "you are not eligible for it".
        try:
            position_value = service.resolve_shift_seat(shift, position_value)
        except UnknownSeatError as e:
            raise _curated_refusal(e)
    if shift.is_outreach:
        try:
            outreach_role = await resolve_outreach_signup_role(
                db, shift, signup.outreach_role, current_user.organization_id
            )
        except ValueError as e:
            raise HTTPException(status_code=400, detail=safe_error_detail(e))
        # The sheet's seats are all `volunteer`; whatever position the client
        # sent is not what the member is being asked to choose here.
        position_value = OUTREACH_SEAT_POSITION

    # Eligibility check (self-service only — admin assignments bypass this)
    eligibility = ShiftEligibilityService(db)
    eligible = await eligibility.get_eligible_positions(
        user=current_user,
        organization_id=current_user.organization_id,
        shift_id=str(shift_id),
    )
    if position_value not in eligible:
        # Before the qualification messages: they would send the member to a
        # scheduling admin about a rank that is not what stops them.
        not_cleared = await service.signup_clearance_refusal(
            current_user.organization_id, shift, current_user.id, position_value
        )
        if not_cleared:
            raise HTTPException(status_code=403, detail=not_cleared)
    if not eligible:
        # Name the two things an admin can actually change. The bare
        # "not eligible" this used to return sent members to a scheduling
        # admin who had no more information than they did.
        raise HTTPException(
            status_code=403,
            detail=(
                "You are not eligible to sign up for this shift. None of its "
                "positions are covered by your rank, qualifications, or your "
                "completed training. Ask a scheduling admin to review your "
                "qualifications and rank, or the positions on this shift."
            ),
        )
    if position_value not in eligible:
        raise HTTPException(
            status_code=403,
            detail=(
                f"You are not eligible for the '{position_value}' "
                f"position. Eligible positions: {', '.join(eligible)}."
            ),
        )

    # A member's own tap is their commitment, so it lands confirmed: the Open
    # Shifts screen promises the shift "goes straight onto your schedule", and
    # leaving it ASSIGNED asked them to confirm what they had just claimed and
    # printed them as "unconfirmed" on the crew roster. Officer assignments and
    # standing claims (seated automatically, months ahead) still wait on the
    # member's confirmation.
    assignment_data = {
        "user_id": str(current_user.id),
        "position": position_value,
        "assignment_status": AssignmentStatus.CONFIRMED,
        "confirmed_at": datetime.now(timezone.utc),
    }
    if outreach_role:
        assignment_data["outreach_role"] = outreach_role
    try:
        result, error = await service.create_assignment(
            current_user.organization_id,
            shift_id,
            assignment_data,
            current_user.id,
            self_signup=True,
            # A shift inside the member's leave dates is refused; one before
            # or after them is not (owner decision 2026-12-27, replacing
            # 2026-12-01), unless the department chose to allow it. An
            # outreach sheet is an event, which this choice does not cover.
            allow_on_leave=bool(shift.is_outreach)
            or not (
                await load_clearance_policy(db, current_user.organization_id)
            ).stops([ClearanceReason.ON_LEAVE], ClearanceActivity.SHIFT_SIGNUP),
        )
    except CodedValueError as e:
        raise _curated_refusal(e)
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to sign up for shift.", error)
        )
    await _reload_actor_if_expired(db, current_user)
    enriched = await service.enrich_assignments([result])
    response = enriched[0]
    # Same soft advisories a member would get if an officer assigned them.
    response = await _attach_assignment_warnings(
        db,
        service,
        response,
        shift_id,
        current_user.organization_id,
        str(current_user.id),
        position_value,
    )
    return response


@router.delete("/shifts/{shift_id}/signup", status_code=status.HTTP_204_NO_CONTENT)
async def withdraw_from_shift(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Member withdraws their signup from a shift.
    Finds and deletes the current user's assignment for the specified shift.
    """
    service = SchedulingService(db)
    assignments = await service.get_shift_assignments(
        shift_id, current_user.organization_id
    )
    user_assignment = next(
        (a for a in assignments if str(a.user_id) == str(current_user.id)), None
    )
    if not user_assignment:
        raise HTTPException(
            status_code=404, detail="You are not assigned to this shift."
        )
    success, error = await service.delete_assignment(
        UUID(user_assignment.id),
        current_user.organization_id,
        actor=_roster_actor(current_user),
        removed_by=current_user.id,
    )
    if not success:
        raise HTTPException(
            status_code=400, detail=_safe_detail("Unable to withdraw.", error)
        )


@router.post(
    "/shifts/{shift_id}/waitlist",
    response_model=ShiftWaitlistResponse,
    status_code=status.HTTP_201_CREATED,
)
async def join_shift_waitlist(
    shift_id: UUID,
    data: ShiftWaitlistRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Member joins the waiting list for a role on a full volunteer signup sheet.

    Owner decision, 2026-12-12. Any member, as with signing up: when a seat in
    the role frees, the member who has waited longest is signed up for it and
    told. Only a signup sheet has a waiting list, only for a role whose seats
    are all taken, and only while the member could still sign up (the signup
    window and their eligibility are the ones signing up checks).
    """
    service = SchedulingService(db)
    shift = await service.get_shift_by_id(shift_id, current_user.organization_id)
    if not shift:
        raise HTTPException(status_code=404, detail="Shift not found")
    if shift.is_outreach:
        # A sheet's seats are event RSVPs too, so a suspended member also
        # needs the events switch, as signing up for a seat does.
        if not await may_attend_events(db, current_user):
            raise HTTPException(status_code=403, detail=SUSPENDED_FROM_EVENTS)
        eligible = await ShiftEligibilityService(db).get_eligible_positions(
            user=current_user,
            organization_id=current_user.organization_id,
            shift_id=str(shift_id),
        )
        if OUTREACH_SEAT_POSITION not in eligible:
            raise HTTPException(
                status_code=403,
                detail=(
                    "You are not eligible to sign up for this shift, so you "
                    "cannot wait for a seat on it. Ask a scheduling admin to "
                    "review your qualifications and rank."
                ),
            )
    try:
        entry = await join_waitlist(service, shift, current_user, data.outreach_role)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    role = entry.outreach_role
    response = ShiftWaitlistResponse(
        shift_id=str(shift_id),
        outreach_role=role,
        outreach_role_label=outreach_role_label(
            await db.scalar(
                select(Organization).where(
                    Organization.id == str(current_user.organization_id)
                )
            ),
            role,
        ),
    )
    # A role can be joined while a seat in it stands open, when the members
    # ahead could not be seated. The line is settled at once, so a member who
    # can take that seat is not left waiting beside it.
    await service._promote_sheet_waitlist(shift_id, current_user.organization_id)
    return response


@router.delete("/shifts/{shift_id}/waitlist", status_code=status.HTTP_204_NO_CONTENT)
async def leave_shift_waitlist(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Member leaves a signup sheet's waiting list. Their own place only: the
    row is found by the caller's id and department.
    """
    if not await leave_waitlist(db, str(shift_id), current_user):
        raise HTTPException(status_code=404, detail="You are not on this waiting list.")


# ============================================
# Standing Shifts (recurring member self-signup)
# ============================================


async def _withdraw_member(
    db: AsyncSession,
    organization_id: UUID,
    shift_id: UUID,
    user_id: UUID,
    actor: SignupActor,
) -> tuple[bool, str | None]:
    """Drop one member's seat on one shift, by ids.

    ``StandingShiftService.end_claim`` needs a way to release the dates a
    member has not worked yet, and the assignment id it would otherwise have
    to look up is exactly what this endpoint module already resolves.

    ``actor`` is the caller as the roster lock sees them, as
    ``withdraw_from_shift`` passes it. Left to ``delete_assignment``'s
    manager default, a member giving up a series' remaining dates dropped
    seats on rosters the lock refuses them one shift at a time.
    """
    service = SchedulingService(db)
    assignments = await service.get_shift_assignments(shift_id, organization_id)
    mine = next((a for a in assignments if str(a.user_id) == str(user_id)), None)
    if not mine:
        return False, "Not assigned"
    return await service.delete_assignment(
        UUID(mine.id), organization_id, actor=actor, removed_by=user_id
    )


@router.get("/standing-shifts/preview", response_model=StandingShiftPreviewResponse)
async def preview_standing_shift(
    weekday: int = Query(..., ge=0, le=6),
    start_date: str = Query(...),
    end_date: str = Query(...),
    pattern: SchemaStandingShiftPattern = SchemaStandingShiftPattern.WEEKLY,
    period: SchemaStandingShiftPeriod = SchemaStandingShiftPeriod.DAY,
    apparatus_id: str | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The dates a standing claim would cover, with conflicts flagged.

    Read-only: the member sees the exact commitment, and the count on the
    save button, before anything is written.
    """
    try:
        start = date.fromisoformat(start_date)
        end = date.fromisoformat(end_date)
    except ValueError:
        raise HTTPException(
            status_code=400, detail="Invalid date format. Use YYYY-MM-DD."
        )
    if end < start:
        raise HTTPException(
            status_code=400, detail="The end date must be on or after the start date."
        )
    if (end - start).days > MAX_SERIES_DAYS:
        raise HTTPException(
            status_code=400,
            detail=f"A standing shift can run at most {MAX_SERIES_DAYS} days.",
        )

    return await StandingShiftService(db).preview(
        current_user.organization_id,
        current_user.id,
        StandingShiftPattern(pattern.value),
        weekday,
        StandingShiftPeriod(period.value),
        start,
        end,
        apparatus_id,
    )


@router.get(
    "/shifts/{shift_id}/standing-claim",
    response_model=StandingShiftResponse | None,
)
async def get_standing_claim_for_shift(
    shift_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The caller's standing series this shift belongs to, or null.

    The give-up flow asks before offering "also remove me from the rest of
    this standing series" — an always-present checkbox invites a member to end
    a series they never set up.
    """
    service = SchedulingService(db)
    shift = ensure_found(
        await service.get_shift_by_id(shift_id, current_user.organization_id),
        "Shift",
    )
    return await StandingShiftService(db).claim_covering_shift(
        current_user.organization_id, current_user.id, shift
    )


@router.get("/standing-shifts", response_model=list[StandingShiftResponse])
async def list_standing_shifts(
    active_only: bool = True,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The caller's own standing shift claims."""
    return await StandingShiftService(db).list_for_user(
        current_user.organization_id, current_user.id, active_only=active_only
    )


async def _suspended_may_claim_series(db: AsyncSession, organization_id) -> bool:
    """Whether the saved settings let a suspended member claim a series.

    Read under a share lock on the organization row, held until the claim
    commits: a save turning shifts off waits for it, and the release that
    follows the save then ends it. Every date it seats is checked again by
    the ordinary seat validation, so a claim with no shifts yet is covered
    when they are created.
    """
    settings_now = await db.scalar(
        select(Organization.settings)
        .where(Organization.id == str(organization_id))
        .with_for_update(read=True)
    )
    return SuspensionPolicy.from_settings(settings_now).may_work_shifts


@router.post(
    "/standing-shifts",
    response_model=StandingShiftCreateResult,
    status_code=status.HTTP_201_CREATED,
)
async def create_standing_shift(
    payload: StandingShiftCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Claim a recurring shift, and take the matching dates already on record.

    Seating goes through the ordinary signup path, so eligibility, capacity
    and driver qualification apply to every date exactly as they would to a
    single tap on the calendar. Dates it refuses are reported as skipped
    rather than failing the series.
    """
    if is_suspended(current_user) and not await _suspended_may_claim_series(
        db, current_user.organization_id
    ):
        raise HTTPException(status_code=403, detail=SUSPENDED_FROM_SHIFTS)
    service = SchedulingService(db)
    try:
        position = await service.resolve_department_seat(
            current_user.organization_id, payload.position
        )
    except UnknownSeatError as e:
        raise _curated_refusal(e)
    claim, summary, error = await StandingShiftService(db).create(
        current_user.organization_id,
        current_user.id,
        pattern=StandingShiftPattern(payload.pattern.value),
        weekday=payload.weekday,
        period=StandingShiftPeriod(payload.period.value),
        position=position,
        start_date=payload.start_date,
        end_date=payload.end_date,
        apparatus_id=payload.apparatus_id,
        assign=service.seat_member_self_service,
    )
    if error or claim is None:
        raise HTTPException(
            status_code=400,
            detail=_safe_detail("Unable to create the standing shift.", error),
        )
    await log_audit_event(
        db=db,
        event_type="standing_shift_created",
        event_category="scheduling",
        severity="INFO",
        event_data={
            "standing_shift_claim_id": str(claim.id),
            "claimed": summary.get("claimed", 0),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        organization_id=str(current_user.organization_id),
    )
    return {"claim": claim, **summary}


@router.delete("/standing-shifts/{claim_id}", response_model=dict)
async def end_standing_shift(
    claim_id: UUID,
    release_future: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """End a standing series, optionally giving up its future dates.

    Ending the series and giving up the dates already on the roster are
    separate decisions, so ``release_future`` defaults to off — quietly
    emptying seats a duty officer has already counted on is how a shift goes
    short with nobody notified.
    """
    standing = StandingShiftService(db)
    claim = ensure_found(
        await standing.get_claim(claim_id, current_user.organization_id),
        "Standing shift",
    )
    # A claim is the member's own commitment; an officer changing someone
    # else's belongs on the roster, not here.
    if str(claim.user_id) != str(current_user.id):
        raise HTTPException(
            status_code=403, detail="You can only end your own standing shifts."
        )

    # Read before the release: a refused date rolls the session back, which
    # expires the claim and the signed-in member the audit below names.
    actor = _roster_actor(current_user)
    ended_claim_id = str(claim.id)
    actor_id = str(current_user.id)
    actor_name = current_user.username
    actor_org_id = str(current_user.organization_id)

    async def _withdraw(org_id: UUID, shift_id: UUID, user_id: UUID):
        return await _withdraw_member(db, org_id, shift_id, user_id, actor)

    result = await standing.end_claim(
        claim, release_future=release_future, withdraw=_withdraw
    )
    await log_audit_event(
        db=db,
        event_type="standing_shift_ended",
        event_category="scheduling",
        severity="INFO",
        event_data={"standing_shift_claim_id": ended_claim_id, **result},
        user_id=actor_id,
        username=actor_name,
        organization_id=actor_org_id,
    )
    return result


# ============================================
# Apparatus Options (Unified vehicle picker)
# ============================================


# DEFAULT_APPARATUS_TYPES was removed on 2026-08-26. It was a second copy of
# the eleven strings in DEFAULT_APPARATUS_TYPE_DEFAULTS, and the vehicle
# picker's fallback below is its only consumer — so making one agency-aware and
# not the other would have left a new EMS department offered Engine and Ladder
# as its entire picker. The fallback now reads the staffing templates directly.


@router.get("/apparatus-options", response_model=ApparatusOptionsResponse)
async def list_apparatus_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return available vehicles for shift template assignment.

    Priority: full Apparatus module records > BasicApparatus records > hardcoded defaults.
    """
    from app.schemas.scheduling import ApparatusOption
    from app.services.apparatus_options import department_apparatus_options

    options, source = await department_apparatus_options(
        db, str(current_user.organization_id)
    )

    # 3. Fall back to hardcoded defaults, narrowed to what this kind of agency
    #    runs. An EMS-only service that has not entered its vehicles was
    #    otherwise offered Engine, Ladder, Tanker, Brush, Tower and Hazmat as
    #    its entire picker.
    if not options:
        agency_defaults = await apparatus_type_defaults_for_org(
            db, str(current_user.organization_id)
        )
        for t in agency_defaults:
            options.append(
                ApparatusOption(
                    name=t.capitalize(),
                    apparatus_type=t,
                    source="default",
                )
            )
        source = "default"

    return ApparatusOptionsResponse(options=options, source=source)


# ============================================
# Basic Apparatus (Lightweight)
# ============================================


@router.get("/apparatus", response_model=list[BasicApparatusResponse])
async def list_basic_apparatus(
    is_active: bool | None = True,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List all basic apparatus for the organization"""
    query = select(BasicApparatus).where(
        BasicApparatus.organization_id == str(current_user.organization_id)
    )
    if is_active is not None:
        query = query.where(BasicApparatus.is_active == is_active)
    query = query.order_by(BasicApparatus.unit_number)
    result = await db.execute(query)
    return result.scalars().all()


@router.post(
    "/apparatus",
    response_model=BasicApparatusResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_basic_apparatus(
    apparatus: BasicApparatusCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Create a new basic apparatus entry"""
    new_apparatus = BasicApparatus(
        organization_id=str(current_user.organization_id),
        unit_number=apparatus.unit_number,
        name=apparatus.name,
        apparatus_type=apparatus.apparatus_type,
        min_staffing=apparatus.min_staffing,
        positions=normalize_stored_positions(apparatus.positions),
    )
    db.add(new_apparatus)
    await db.commit()
    await db.refresh(new_apparatus)
    return new_apparatus


@router.patch("/apparatus/{apparatus_id}", response_model=BasicApparatusResponse)
async def update_basic_apparatus(
    apparatus_id: UUID,
    apparatus: BasicApparatusUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Update a basic apparatus entry"""
    result = await db.execute(
        select(BasicApparatus).where(
            BasicApparatus.id == str(apparatus_id),
            BasicApparatus.organization_id == str(current_user.organization_id),
        )
    )
    existing = ensure_found(result.scalar_one_or_none(), "Apparatus")
    update_data = apparatus.model_dump(exclude_unset=True)
    if "positions" in update_data:
        update_data["positions"] = normalize_stored_positions(update_data["positions"])
    try:
        apply_updates(existing, update_data)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await db.commit()
    await db.refresh(existing)
    return existing


@router.post(
    "/apparatus/{apparatus_id}/reactivate", response_model=BasicApparatusResponse
)
async def reactivate_basic_apparatus(
    apparatus_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Put a deactivated vehicle back in the vehicle pickers.

    The only way a vehicle becomes inactive is a delete it was in use for, so
    this is the delete's undo and has its own endpoint rather than an
    ``is_active`` field on the edit form. Only the flag changes: nothing the
    deactivation left alone is touched, and nothing is re-added to any shift.
    Reactivating an active vehicle is a no-op and is not audited.
    """
    result = await db.execute(
        select(BasicApparatus).where(
            BasicApparatus.id == str(apparatus_id),
            BasicApparatus.organization_id == str(current_user.organization_id),
        )
    )
    existing = ensure_found(result.scalar_one_or_none(), "Apparatus")
    if existing.is_active is not True:
        existing.is_active = True
        await log_audit_event(
            db=db,
            event_type="basic_apparatus_reactivated",
            event_category="scheduling",
            severity="INFO",
            event_data={
                "organization_id": str(current_user.organization_id),
                "apparatus_id": str(existing.id),
                "unit_number": existing.unit_number,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await db.commit()
        await db.refresh(existing)
    return existing


@router.delete("/apparatus/{apparatus_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_basic_apparatus(
    apparatus_id: UUID,
    response: Response,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Delete a basic apparatus entry, or deactivate it while it is in use.

    A vehicle any shift template, shift, pre-work session, equipment check or
    call response names is deactivated instead, so those records still
    resolve it. 204 either way; ``X-Delete-Outcome`` says which happened.
    """
    result = await db.execute(
        select(BasicApparatus).where(
            BasicApparatus.id == str(apparatus_id),
            BasicApparatus.organization_id == str(current_user.organization_id),
        )
    )
    existing = ensure_found(result.scalar_one_or_none(), "Apparatus")
    deleted = await SchedulingService(db).remove_basic_apparatus(
        existing, str(current_user.organization_id)
    )
    set_delete_outcome(response, deleted)


# ============================================
# Position Eligibility
# ============================================


@router.get(
    "/eligibility/positions",
    response_model=EligiblePositionsResponse,
)
async def get_eligible_positions(
    shift_id: str | None = Query(
        None, description="Optional shift ID to check against"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Return the shift positions the current user is eligible to sign up for.

    When ``shift_id`` is provided, the result is intersected with the
    shift's defined positions and accounts for the shift's
    ``open_to_all_members`` flag, and ``open_positions`` narrows it further to
    the seats nobody has claimed yet and the member could take — what a signup
    picker should offer, since signing up for the rest is refused.

    **Authentication required**
    """
    service = ShiftEligibilityService(db)
    positions = await service.get_eligible_positions(
        user=current_user,
        organization_id=current_user.organization_id,
        shift_id=shift_id,
    )
    is_excluded = len(positions) == 0 and not shift_id

    open_positions: list[str] = []
    if shift_id and positions:
        scheduling_service = SchedulingService(db)
        shift = await scheduling_service.get_shift_by_id(
            shift_id, current_user.organization_id
        )
        if shift is not None and shift.is_outreach:
            # An outreach sheet's seats are roles, reported with their own
            # `remaining` counts; its positions are all the one placeholder
            # seat, so narrowing by them would empty a picker the client does
            # not use for these shifts anyway.
            open_positions = list(positions)
        elif shift is not None:
            seats = (
                await scheduling_service.open_positions_by_shift(
                    current_user.organization_id, [shift]
                )
            ).get(str(shift.id))
            # A training seat is open or taken on its own count, whatever
            # shape the crew's seats take, so it is answered apart from them.
            crew_positions = [
                position
                for position in positions
                if scheduling_service.training_seat_on_shift(shift, position) is None
            ]
            if seats is None or not seats.has_named_seats:
                # A shift that names no seats caps by headcount, not by
                # position, so every eligible position stays on offer while the
                # crew is short — and an unsized shift is capped at nothing.
                if seats is None or seats.unnamed_headroom is not False:
                    open_positions = list(crew_positions)
            else:
                open_positions = [
                    position
                    for position in crew_positions
                    if str(position).lower() in seats.positions
                ]
            if seats is not None:
                open_positions.extend(
                    position
                    for position in positions
                    if position not in crew_positions
                    and str(position).casefold() in seats.training
                )
            # Once a shift has a training seat, the real seat beside it is a
            # designated trainer's. Taken out of the offer for a member
            # without the card, who would only be refused on signup.
            trainer_only = (
                await scheduling_service.trainer_gated_seats(
                    current_user.id, current_user.organization_id, [shift]
                )
            ).get(str(shift.id), set())
            if trainer_only:
                open_positions = [
                    position
                    for position in open_positions
                    if str(position).casefold() not in trainer_only
                ]
        if shift is not None:
            # Nor a seat the department's medical clearance gate would refuse.
            uncleared = (
                await scheduling_service.clearance_gated_seats(
                    current_user.id,
                    current_user.organization_id,
                    [shift],
                    {str(shift.id): open_positions},
                )
            ).get(str(shift.id), set())
            open_positions = [
                position
                for position in open_positions
                if str(position).casefold() not in uncleared
            ]

    return EligiblePositionsResponse(
        positions=positions,
        is_excluded=is_excluded,
        open_positions=open_positions,
    )


@router.get(
    "/eligibility/positions/bulk",
    response_model=dict[str, list[str]],
)
async def get_eligible_positions_bulk(
    shift_ids: str = Query(
        ...,
        description="Comma-separated shift IDs to check against",
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Eligible positions for several shifts at once, keyed by shift ID.

    The day panel renders a claim button per shift, and each button needs the
    answer for its own shift. Asking one shift at a time re-ran the whole
    member-side computation — membership type, rank, completed training, the
    org's open positions — once per shift; a station running six apparatus
    paid six times for one answer.

    A shift ID the caller cannot see (another org's, or one since deleted)
    comes back with an empty list rather than being absent: the caller asked
    about it, and a missing key reads as "not answered yet".

    **Authentication required**
    """
    requested = [value.strip() for value in shift_ids.split(",") if value.strip()]
    if not requested:
        return {}
    if len(requested) > MAX_BULK_ELIGIBILITY_SHIFTS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"At most {MAX_BULK_ELIGIBILITY_SHIFTS} shifts can be checked at once."
            ),
        )

    service = ShiftEligibilityService(db)
    eligible = await service.get_eligible_positions_bulk(
        user=current_user,
        organization_id=current_user.organization_id,
        shift_ids=requested,
    )
    # The calendar claims straight from this answer, so the trainer rule and
    # the medical clearance gate are applied here as they are to the
    # single-shift picker above: a seat beside a training seat is offered only
    # to a member holding the trainer card, and one the gate would refuse the
    # member is not offered.
    scheduling_service = SchedulingService(db)
    shifts = (
        list(
            (
                await db.execute(
                    select(Shift).where(
                        Shift.id.in_(list(eligible)),
                        Shift.organization_id == str(current_user.organization_id),
                    )
                )
            )
            .scalars()
            .all()
        )
        if eligible
        else []
    )
    trainer_only = await scheduling_service.trainer_gated_seats(
        current_user.id,
        current_user.organization_id,
        [shift for shift in shifts if shift.training_positions is not None],
    )
    uncleared = await scheduling_service.clearance_gated_seats(
        current_user.id, current_user.organization_id, shifts, eligible
    )
    for withheld in (trainer_only, uncleared):
        for shift_id, seats in withheld.items():
            eligible[shift_id] = [
                position
                for position in eligible.get(shift_id, [])
                if str(position).casefold() not in seats
            ]
    return eligible


@router.get(
    "/eligibility/roster",
    response_model=PositionRosterResponse,
)
async def get_position_roster(
    position: str = Query(
        "driver",
        description="Shift position to build the roster for",
        max_length=50,
    ),
    db: AsyncSession = Depends(get_db),
    # `scheduling.manage` alone. This accepted the training grants too, because
    # the roster reads as a training-compliance view — but the page moved into
    # Scheduling Administration and narrowed to the one grant, and a client gate
    # is not a gate: leaving this wider let a training officer keep pulling the
    # whole roster, member eligibility and EVOC standing included, straight from
    # the API. The revocation has to be enforced where the data is.
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """
    List every active member eligible for a shift position, and why.

    Answers "who is cleared to drive?" without opening each apparatus in
    turn. Each entry reports the sources of the member's eligibility (rank,
    completed training, or the org's open-position list), their current EVOC
    level, and the apparatus they hold an operator record on.

    **Permissions required:** scheduling.manage
    """
    service = ShiftEligibilityService(db)
    roster = await service.get_position_roster(
        organization_id=current_user.organization_id,
        position=position.strip().lower(),
    )
    return PositionRosterResponse(**roster)


@router.get(
    "/eligibility/settings",
    response_model=SchedulingEligibilitySettingsResponse,
)
async def get_eligibility_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """
    Get the org's scheduling eligibility configuration.

    **Permissions required:** scheduling.manage
    """
    service = ShiftEligibilityService(db)
    org = await service._get_org(current_user.organization_id)
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    excluded = service.get_excluded_membership_types(org)
    open_pos = service.get_open_positions(org)
    return SchedulingEligibilitySettingsResponse(
        excluded_membership_types=excluded,
        open_positions=open_pos,
    )


@router.put(
    "/eligibility/settings",
    response_model=SchedulingEligibilitySettingsResponse,
)
async def update_eligibility_settings(
    data: SchedulingEligibilitySettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """
    Update the org's scheduling eligibility configuration.

    **Permissions required:** scheduling.manage
    """
    service = ShiftEligibilityService(db)
    try:
        result = await service.update_scheduling_settings(
            organization_id=current_user.organization_id,
            excluded_membership_types=data.excluded_membership_types,
            open_positions=data.open_positions,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))

    return SchedulingEligibilitySettingsResponse(
        excluded_membership_types=result.get(
            "excluded_membership_types",
            [],
        ),
        open_positions=result.get("open_positions", []),
    )


async def _reject_deleting_a_used_call_type(
    db: AsyncSession,
    organization_id: str,
    incoming: CallTrackingSettings,
) -> None:
    """Refuse a save that drops a type calls are filed under.

    The editor already hides delete for a type with anything on record, but
    that decision is made against a settings snapshot the browser may have
    held for an hour, and a direct API client never saw it at all. Either way
    the write replaces the whole list, so a slug dropped from it leaves every
    call filed under it with nothing to resolve its label — exactly what
    retirement exists to prevent. Retiring on the caller's behalf would be
    worse than refusing: it silently does something other than what they
    asked for.

    Compared against the **raw** stored slugs rather than the reader's
    normalized list. The reader truncates at the cap and drops duplicates and
    the reserved slug, and a slug it hid is still the value its calls are
    filed under — so a save built from the shortened list the editor was given
    would drop it without this guard ever seeing it go.
    """
    eligibility = ShiftEligibilityService(db)
    # Locked before anything below is derived from it — not merely before
    # the usage check. Every value this guard decides with (`in_force`,
    # `persisted`, `removed`, and the cap comparison) reads `org.settings`,
    # so a lock taken only later (as an earlier revision of this guard did)
    # protects the usage check but not these: two admins saving different
    # call-type lists concurrently could each derive `persisted` from a
    # pre-lock read of the *other* count, satisfy the cap ratchet against a
    # stale ceiling, and between them grow the department's stored list past
    # what either save alone would have allowed (Codex review). Refreshing
    # `org` alone (`populate_existing`, see `_get_org`) cannot fix this by
    # itself — it refreshes the ORM object, not values already computed from
    # an earlier, unrefreshed read of it — so the lock has to come before
    # those values are computed, not merely before the row is next read.
    org = await eligibility._get_org(organization_id, for_update=True)
    if org is None:
        return
    in_force = eligibility.effective_call_type_slugs(org)

    # The cap, enforced as a ratchet rather than a wall. A hand-edited
    # configuration already over it must still be able to save a list that
    # does not grow, or the only way to shorten it is barred. Measured
    # against the *persisted* list, not the set in force: the latter adds the
    # defaults the reader falls back to, which are not entries this save is
    # replacing, so counting them would raise the ceiling — 49 legacy slugs
    # the reader rejects plus the nine defaults would let 51 through.
    persisted = eligibility.stored_call_type_slugs(org)
    if len(incoming.call_types) > MAX_CALL_TYPES and len(incoming.call_types) > len(
        persisted
    ):
        raise ValueError(f"A department can have at most {MAX_CALL_TYPES} call types.")

    kept = {t.slug for t in incoming.call_types}
    removed = in_force - kept
    # The reserved bucket slug can never be kept — the reader hides it and the
    # schema refuses it — so counting its disappearance as a deletion left an
    # organization that had configured it unable to save its settings at all:
    # every representable payload omits it, and this guard rejected every one.
    # Its own calls keep resolving through the untyped bucket, which is where
    # a report already counts them.
    removed.discard(UNCLASSIFIED_CALL_TYPE)
    if not removed:
        return

    service = CallTrackingService(db)

    # The organization row is already locked (above); this is the
    # locking-read half of the same protocol (Pitfall #27) applied to
    # `org_calls`/`shift_completion_reports` usage. The corresponding write
    # path (`CallTrackingService.record_shift_calls`, when a close-out names
    # a type) takes the same organization lock before validating against
    # settings, so the two requests serialize on it instead of each
    # deciding from a stale read of the other's in-flight change. A plain
    # read here would let a concurrently-committing close-out's new call go
    # unseen even after the organization lock is held, under this
    # transaction's own REPEATABLE READ snapshot — the same "the row is
    # locked and the count is stale anyway" trap FORM-10 closed for
    # form-submission de-duplication.
    locked = await service.slugs_locked_by_history(
        organization_id, removed, for_update=True
    )
    blocked = sorted(removed & locked)
    if blocked:
        raise ValueError(
            list_within_detail_limit(
                "Cannot delete a call type that history still refers to: ",
                blocked,
                ". Turn it off instead to stop offering it.",
            )
        )

    # Requirements are read after the history check and without a lock of
    # their own: a requirement saved concurrently with this deletion is the
    # one race left open, and it degrades rather than corrupts — the
    # requirement keeps the slug, which still matches every report that stored
    # it.
    required = await service.slugs_named_by_requirements(organization_id, removed)
    if required:
        raise ValueError(
            list_within_detail_limit(
                "Cannot delete a call type a training requirement counts: ",
                sorted(required),
                ". Turn it off instead, or remove it from the requirement first.",
            )
        )


async def _call_type_usage_for(db: AsyncSession, user: User) -> dict[str, int]:
    """Per-type call counts, for callers allowed to see call volume.

    This endpoint is readable by every member so the UI can gate platoon
    features, but an all-time call tally broken down by type is the same
    operational picture ``/scheduling/reports/call-volume`` gates behind
    ``scheduling.report`` — served here it would be a coarse call-volume
    report with no permission on it at all. Only the settings screen needs
    it, and that screen already requires ``scheduling.manage`` to save, so
    everyone else gets an empty map and an editor that offers retirement
    rather than deletion.
    """
    if not (
        user_has_permission(user, "scheduling.manage")
        or user_has_permission(user, "scheduling.report")
    ):
        return {}
    return await CallTrackingService(db).type_usage_counts(user.organization_id)


async def _call_type_locked_for(db: AsyncSession, user: User) -> list[str]:
    """Types the editor must not offer to delete, for the same audience.

    Broader than a call count: a filed shift report can outlive the calls it
    was built from. Sent so the editor can disable delete up front rather than
    letting the save come back refused with nothing on screen having warned.
    """
    if not (
        user_has_permission(user, "scheduling.manage")
        or user_has_permission(user, "scheduling.report")
    ):
        return []
    eligibility = ShiftEligibilityService(db)
    org = await eligibility._get_org(user.organization_id)
    if org is None:
        return []
    # Bounded by what is actually in force. The answer can only contain those
    # slugs, and asking unbounded made the settings screen's cost grow with
    # the department's whole report history.
    candidates = eligibility.effective_call_type_slugs(org)
    if not candidates:
        return []
    service = CallTrackingService(db)
    return sorted(
        await service.slugs_locked_by_history(user.organization_id, candidates)
        | await service.slugs_named_by_requirements(user.organization_id, candidates)
    )


async def _feature_settings_response(
    db: AsyncSession,
    service: ShiftEligibilityService,
    org: Organization,
    current_user: User,
) -> SchedulingFeatureSettings:
    """The settings as stored, read through the same degrading readers for
    GET and PUT. The PUT used to assemble its own response from the update's
    return value and left ``pre_shift_work_enabled`` out, so the schema default
    (True) came back and switching pre-shift work off redrew the toggle On."""
    overtime = service.get_overtime_settings(org)
    autogen = service.get_auto_generate_settings(org)
    lifecycle = service.get_lifecycle_settings(org)
    window = service.get_signup_window_settings(org)
    return SchedulingFeatureSettings(
        platoons_enabled=service.get_platoons_enabled(org),
        max_hours_per_window=overtime.get("max_hours_per_window"),
        hours_window_days=int(overtime.get("hours_window_days", 7) or 7),
        auto_generate_enabled=bool(autogen.get("auto_generate_enabled", False)),
        auto_generate_weeks=int(autogen.get("auto_generate_weeks", 4) or 4),
        require_end_of_shift_checks=bool(
            lifecycle.get("require_end_of_shift_checks", False)
        ),
        restrict_checkin_to_assigned=bool(
            lifecycle.get("restrict_checkin_to_assigned", False)
        ),
        pre_shift_work_enabled=bool(lifecycle.get("pre_shift_work_enabled", True)),
        signup_closes_minutes_before=window["signup_closes_minutes_before"],
        late_signup_grace_minutes=window["late_signup_grace_minutes"],
        open_ended_shift_cushion_hours=open_ended_cushion_hours(org.settings or {}),
        enforce_evoc=service.get_evoc_enforcement(org),
        external_shifts_require_approval=external_shifts_require_approval(org.settings),
        call_tracking=CallTrackingSettings(**service.get_call_tracking_settings(org)),
        call_type_usage=await _call_type_usage_for(db, current_user),
        call_type_locked=await _call_type_locked_for(db, current_user),
    )


@router.get("/settings", response_model=SchedulingFeatureSettings)
async def get_scheduling_feature_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Department-wide scheduling feature toggles. Readable by any member so
    the UI can gate platoon features."""
    service = ShiftEligibilityService(db)
    org = await service._get_org(current_user.organization_id)
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")
    return await _feature_settings_response(db, service, org, current_user)


@router.put("/settings", response_model=SchedulingFeatureSettings)
async def update_scheduling_feature_settings(
    data: SchedulingFeatureSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Update department-wide scheduling feature toggles."""
    service = ShiftEligibilityService(db)
    try:
        # Only touch the overtime fields when the caller actually sent them,
        # so a partial save (e.g. the platoon toggle) can't wipe the cap.
        fields_set = data.model_fields_set
        if "call_tracking" in fields_set and data.call_tracking is not None:
            await _reject_deleting_a_used_call_type(
                db, current_user.organization_id, data.call_tracking
            )
        await service.update_scheduling_settings(
            organization_id=current_user.organization_id,
            # Guarded like every sibling field. Passed unconditionally, a
            # partial save from any single toggle (which sends only its own
            # key) carried the schema default False and switched platoon
            # scheduling off behind the user's back.
            platoons_enabled=(
                data.platoons_enabled if "platoons_enabled" in fields_set else None
            ),
            max_hours_per_window=(
                (data.max_hours_per_window or 0.0)
                if "max_hours_per_window" in fields_set
                else None
            ),
            hours_window_days=(
                data.hours_window_days if "hours_window_days" in fields_set else None
            ),
            auto_generate_enabled=(
                data.auto_generate_enabled
                if "auto_generate_enabled" in fields_set
                else None
            ),
            auto_generate_weeks=(
                data.auto_generate_weeks
                if "auto_generate_weeks" in fields_set
                else None
            ),
            require_end_of_shift_checks=(
                data.require_end_of_shift_checks
                if "require_end_of_shift_checks" in fields_set
                else None
            ),
            restrict_checkin_to_assigned=(
                data.restrict_checkin_to_assigned
                if "restrict_checkin_to_assigned" in fields_set
                else None
            ),
            pre_shift_work_enabled=(
                data.pre_shift_work_enabled
                if "pre_shift_work_enabled" in fields_set
                else None
            ),
            # Guarded like every sibling field: each settings control sends
            # only its own key, and passing the schema default unconditionally
            # would reset the department's signup window from a save of an
            # unrelated toggle.
            signup_closes_minutes_before=(
                data.signup_closes_minutes_before
                if "signup_closes_minutes_before" in fields_set
                else None
            ),
            late_signup_grace_minutes=(
                data.late_signup_grace_minutes
                if "late_signup_grace_minutes" in fields_set
                else None
            ),
            enforce_evoc=(data.enforce_evoc if "enforce_evoc" in fields_set else None),
            external_shifts_require_approval=(
                data.external_shifts_require_approval
                if "external_shifts_require_approval" in fields_set
                else None
            ),
            # Guarded like every sibling field: a partial save from another
            # toggle sends only its own key, and passing the schema default
            # unconditionally would reset the department's call-type list.
            call_tracking=(
                data.call_tracking.model_dump()
                if "call_tracking" in fields_set and data.call_tracking is not None
                else None
            ),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    # Read the saved settings back through the same degrading readers the GET
    # path uses. A bare `int()` here raises *outside* the try above, so one
    # hand-edited value like "tomorrow" turned an unrelated toggle's save into
    # a 500 — reported to the admin as a failure, with the write already
    # committed. It also mishandled a stored null, which `or 0` silently
    # turned into "closes at the start" rather than the built-in default.
    saved_org = ensure_found(
        await service._get_org(current_user.organization_id), "Organization"
    )
    return await _feature_settings_response(db, service, saved_org, current_user)


@router.get("/calendar-feed", response_model=CalendarFeedResponse)
async def get_calendar_feed(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return the member's personal ICS calendar-feed token/path, creating the
    token on first use. Subscribe by prepending the site origin to feed_path."""
    service = SchedulingService(db)
    token = await service.ensure_calendar_token(
        current_user.id, current_user.organization_id
    )
    if not token:
        raise HTTPException(status_code=404, detail="User not found")
    return CalendarFeedResponse(
        token=token, feed_path=f"/api/public/v1/calendar/{token}.ics"
    )


@router.post("/calendar-feed/rotate", response_model=CalendarFeedResponse)
async def rotate_calendar_feed(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Issue a new calendar-feed token, invalidating the previous feed URL."""
    service = SchedulingService(db)
    token = await service.rotate_calendar_token(
        current_user.id, current_user.organization_id
    )
    if not token:
        raise HTTPException(status_code=404, detail="User not found")
    return CalendarFeedResponse(
        token=token, feed_path=f"/api/public/v1/calendar/{token}.ics"
    )


@router.get("/platoons/overview", response_model=PlatoonOverviewResponse)
async def get_platoon_overview(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Department-wide platoon roster: every named platoon plus the unassigned
    bucket, with each platoon's active members."""
    service = ShiftEligibilityService(db)
    org = await service._get_org(current_user.organization_id)
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")
    groups = await service.get_platoon_overview(current_user.organization_id)
    return PlatoonOverviewResponse(
        platoons_enabled=service.get_platoons_enabled(org),
        groups=groups,
    )


@router.post("/platoons/bulk-assign", response_model=PlatoonBulkAssignResult)
async def bulk_assign_platoon(
    data: PlatoonBulkAssign,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("scheduling.manage")),
):
    """Assign a platoon to (or clear it from) many members at once.

    Only members in the caller's organization are updated.
    """
    service = ShiftEligibilityService(db)
    updated = await service.bulk_assign_platoon(
        organization_id=current_user.organization_id,
        user_ids=[str(uid) for uid in data.user_ids],
        platoon=data.platoon,
    )
    await log_audit_event(
        db=db,
        event_type="platoon_bulk_assigned",
        event_category="scheduling",
        severity="INFO",
        event_data={
            "organization_id": str(current_user.organization_id),
            "platoon": (data.platoon or "").strip() or None,
            "member_count": updated,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return PlatoonBulkAssignResult(
        updated=updated,
        platoon=(data.platoon or "").strip() or None,
    )
