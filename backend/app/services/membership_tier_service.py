"""
Membership Tier Service

Handles tier advancement by years of service, hours and calls, and provides
meeting attendance calculation for voting eligibility.
"""

from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import (
    AbstractSet,
    Any,
    Callable,
    Dict,
    FrozenSet,
    Iterable,
    List,
    Optional,
    Sequence,
    Tuple,
)
from zoneinfo import ZoneInfo

from dateutil.relativedelta import relativedelta
from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import user_has_permission
from app.core.audit import log_audit_event
from app.core.event_audience import INCLUDE_RESTRICTED, not_from_restricted_event
from app.models.meeting import Meeting, MeetingAttendee, attendance_counts
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    MemberLeaveOfAbsence,
    MemberServicePeriod,
    MembershipTierDeferral,
    Organization,
    User,
    UserStatus,
    account_status_for_membership,
    sync_account_status_with_membership,
)
from app.services.admin_continuity_service import (
    LastAdministratorError,
    assert_rank_change_retains_administrator,
    lock_administrator_continuity,
)
from app.services.dues_terms import refuse_excusing_own_dues
from app.services.member_service_history_service import (
    MemberServiceHistoryService,
    summarize,
    whole_years,
)
from app.services.separation_of_duties import SeparationOfDutiesError
from app.services.service_totals import ServiceTotals, ServiceTotalsReader
from app.utils.counted import counted
from app.utils.membership import (
    LEGACY_MEMBERSHIP_TYPES,
    VOTER_TYPE_LABELS,
    MemberStatus,
    canonical_member_status,
    configured_tiers,
    derive_membership_type,
    is_administrative,
    is_retired,
    ladder_status,
    member_standing,
    ranks_as_from_tiers,
    split_membership_type,
    standing_from,
    tier_for_member,
    tier_for_status,
    voter_type_decided_by_class,
    voter_type_key,
)
from app.utils.org_timezone import (
    local_date,
    local_day_start_utc,
    resolve_org_today,
    resolve_scheduling_timezone,
    scheduling_timezone,
    today_in,
)


def current_stint_start(
    member: Any, periods: Sequence[MemberServicePeriod]
) -> Optional[date]:
    """The day the member's current stint of membership began, if known.

    That is the start of their latest recorded stint (a NULL start being the
    hire date), or ``hire_date`` for a member who has never separated and so
    has no stints recorded. The latest stint is taken whatever its
    ``counts_toward_service`` flag: that flag decides whether earlier years
    count toward tenure, but the gap before the current stint is time the
    member was not in the department either way, and they cannot be expected
    to have attended meetings held during it.
    """
    hire_date = getattr(member, "hire_date", None) if member is not None else None
    starts = [p.start_date or hire_date for p in periods]
    known = [s for s in starts if s is not None]
    if known:
        latest: date = max(known)
        return latest
    return hire_date


def attendance_window(
    member: Any,
    periods: Sequence[MemberServicePeriod],
    period_months: int,
    today: date,
) -> Tuple[date, date]:
    """Inclusive date range of the meetings a member is judged on.

    Starts at the later of the look-back cutoff and the start of the member's
    current stint, so a recent hire or a reinstated member is not charged with
    meetings held before they (re)joined. Ends at ``today`` -- the
    department's date, which the caller resolves -- so a meeting already
    scheduled for next week is not an absence before it has happened.
    """
    cutoff = today - relativedelta(months=period_months)
    stint_start = current_stint_start(member, periods)
    start = max(cutoff, stint_start) if stint_start else cutoff
    return start, today


@dataclass(frozen=True)
class AttendanceTally:
    """One member's meetings inside their attendance window, classified."""

    in_window: FrozenSet[str]
    waived: FrozenSet[str]
    on_leave: FrozenSet[str]
    eligible: FrozenSet[str]
    attended: FrozenSet[str]

    @property
    def pct(self) -> float:
        # No eligible meetings -- none held, or all waived/on leave -- must not
        # read as a failing attendance record.
        if not self.eligible:
            return 100.0
        return round((len(self.attended) / len(self.eligible)) * 100, 1)


def tally_attendance(
    meetings: Iterable[Tuple[str, date]],
    window: Tuple[date, date],
    waived_ids: AbstractSet[str],
    present_ids: AbstractSet[str],
    leaves: Sequence[Any],
) -> AttendanceTally:
    """Classify ``meetings`` for voting-eligibility attendance.

    Shared by the ballot check and the secretary's attendance dashboard so the
    two can never disagree on whether a member may vote (pitfall #29).

    Works from meeting-id sets so a meeting that is both waived and inside a
    leave is excluded exactly once -- subtracting a waived count and an
    on-leave count separately double-excluded it and could push the
    percentage above 100%. Attendance is counted only within the eligible set
    for the same reason: a member marked present at a meeting during their
    leave must not count toward the percentage.

    **Check-in wins** (owner decision, 2026-11-10): a meeting the member was
    present at is attended even when they also hold a waiver for it, so a
    waiver excuses only a meeting they missed. Callers therefore pass every
    meeting the member was marked present at as ``present_ids``, waiver or
    not; this is the one place the two are reconciled.
    """
    start, end = window
    dated = [(mid, md) for mid, md in meetings if start <= md <= end]
    in_window = frozenset(mid for mid, _ in dated)

    on_leave = set()
    for mid, md in dated:
        for leave in leaves:
            # end_date is None for permanent leave — treat as open-ended.
            if leave.start_date <= md and (
                leave.end_date is None or md <= leave.end_date
            ):
                on_leave.add(mid)
                break

    present = frozenset(present_ids)
    waived = (in_window & frozenset(waived_ids)) - present
    eligible = in_window - waived - on_leave
    return AttendanceTally(
        in_window=in_window,
        waived=waived,
        on_leave=frozenset(on_leave),
        eligible=eligible,
        attended=eligible & present,
    )


def stint_window(
    member: Any, periods: Sequence[MemberServicePeriod], today: date
) -> Tuple[date, date]:
    """Every meeting since the member's current stint began, up to ``today``.

    A member with no known start is judged on every meeting to date; the
    count rule then looks only at the most recent of them.
    """
    stint_start = current_stint_start(member, periods)
    return (stint_start or date.min), today


def whole_months_between(start: date, end: date) -> int:
    """Completed calendar months from ``start`` to ``end`` (0 if end <= start)."""
    if end <= start:
        return 0
    delta = relativedelta(end, start)
    return delta.years * 12 + delta.months


@dataclass(frozen=True)
class RecentAttendance:
    """Attendance at a member's most recent meetings, for the count rule.

    The window is the member's last ``of_last_meetings`` meetings, reaching
    back past a meeting excused by leave but **not** past a waived one: a
    waived meeting shortens the window instead (owner decision, 2026-11-13).
    """

    # Meetings attended among those counted.
    attended: int
    # Meetings counted: ``looked_back`` less the waived ones.
    considered: int
    # Meetings in the window: the requested look-back, or fewer when the
    # member has not had that many since their stint began.
    looked_back: int
    # Waived meetings in the window that the member missed. A waived meeting
    # they attended is attended (check-in wins) and is not counted here.
    waived: int

    def required(self, min_meetings: int, of_last_meetings: int) -> int:
        """Meetings the member must have attended among those counted.

        The requirement for ``looked_back`` meetings, pro-rated when the
        member has had fewer than the look-back, then capped at the meetings
        left once waivers are taken out: 6 of the last 12 with one waived is
        6 of 11, and 6 of 12 with seven waived is 5 of 5. Judged over the
        same window either way, so a waiver never pulls an older meeting in.
        """
        return min(
            required_recent_meetings(min_meetings, of_last_meetings, self.looked_back),
            self.considered,
        )


def tally_recent_attendance(
    meetings: Iterable[Tuple[str, date]],
    window: Tuple[date, date],
    waived_ids: AbstractSet[str],
    present_ids: AbstractSet[str],
    leaves: Sequence[Any],
    last_meetings: int,
) -> RecentAttendance:
    """Attendance at the member's ``last_meetings`` most recent meetings.

    Classification (window, waivers, leave, check-in wins) comes from
    ``tally_attendance``, so the count rule and the percentage rule agree on
    what each meeting is. They differ only in the window: a meeting during a
    leave is skipped and the window reaches back one more, while a waived
    meeting stays in the window and is not counted (owner decision,
    2026-11-13; before it, a waiver reached back too). Ties on a date are
    broken by meeting id so the result is stable.
    """
    meetings = list(meetings)
    tally = tally_attendance(meetings, window, waived_ids, present_ids, leaves)
    reachable = tally.in_window - tally.on_leave
    dated = sorted(
        ((md, mid) for mid, md in meetings if mid in reachable),
        reverse=True,
    )
    recent = {mid for _, mid in dated[:last_meetings]}
    waived = recent & tally.waived
    return RecentAttendance(
        attended=len(recent & tally.attended),
        considered=len(recent) - len(waived),
        looked_back=len(recent),
        waived=len(waived),
    )


def required_recent_meetings(
    min_meetings: int, of_last_meetings: int, considered: int
) -> int:
    """Meetings a member must have attended among ``considered`` meetings.

    The count rule calls this through ``RecentAttendance.required``, which
    also caps it at the meetings left once waivers are taken out; use that.

    A member who has had fewer meetings than the look-back -- a
    recent joiner, or a department that has not met that often -- is held to
    the same proportion rather than to a count they could not reach:
    6 of 12 becomes 2 of 4. Rounded up, so the proportion is never relaxed.
    """
    if considered >= of_last_meetings:
        return min_meetings
    return -(-min_meetings * considered // of_last_meetings)


def type_wait_start(
    member: Any, periods: Sequence[MemberServicePeriod], tz: ZoneInfo
) -> Optional[date]:
    """The date a member's voting waiting period counts from, or None.

    A secretary's ``voting_wait_from`` wins outright: it is a deliberate
    correction, and clamping it to the current stint would undo the very
    case it exists for (crediting a rejoined member's earlier standing).

    Otherwise it is when the member became the type the wait is set for —
    ``member_class_since`` for a type decided by class (administrative,
    social), ``member_status_since`` for one decided by status — but never
    before the current stint began, so a member who left and rejoined is not
    credited with time from before they came back. With no stamp, the stint
    start stands in; with neither, None, which the wait reads as "no wait":
    a missing record is not evidence of a recent change.
    """
    type_key = voter_type_key(
        getattr(member, "member_class", None),
        ladder_status(member),
        getattr(member, "membership_type", None),
    )
    return wait_start_for(
        member,
        periods,
        tz,
        by_class=bool(type_key and voter_type_decided_by_class(type_key)),
        counted_from="type",
    )


def wait_start_for(
    member: Any,
    periods: Sequence[MemberServicePeriod],
    tz: ZoneInfo,
    *,
    by_class: bool,
    counted_from: str,
) -> Optional[date]:
    """The date a wait set for one member type counts from, or None.

    ``type_wait_start`` with the choices a per-type rule makes explicit:
    ``by_class`` picks the class stamp over the status stamp, and
    ``counted_from == "joined"`` counts from the current stint instead of
    from when the member became the type. A secretary's ``voting_wait_from``
    wins in every case.

    A retired member's wait counts from when the mark was recorded, not from
    the day the officer entered: backdating it would shorten the wait, and
    that takes ``elections.manage``.
    """
    override: Optional[date] = getattr(member, "voting_wait_from", None)
    if override is not None:
        return override
    stint = current_stint_start(member, periods)
    if counted_from == "joined":
        return stint
    if by_class:
        stamp = getattr(member, "member_class_since", None)
    elif is_retired(member):
        stamp = getattr(member, "retired_recorded_at", None)
    else:
        stamp = getattr(member, "member_status_since", None)
    became = local_date(stamp, tz) if stamp is not None else None
    if became is None:
        return stint
    return max(became, stint) if stint is not None else became


@dataclass(frozen=True)
class WaitOutcome:
    """Where one member stands against one waiting-period rule.

    ``state`` is ``no_rule`` (no wait for their type, or no type), ``never``
    (their type may not vote), ``waived`` (a secretary waived the wait),
    ``eligible`` (the wait is over, or there is no date to wait from) or
    ``waiting``. ``eligible_from`` is set for ``waiting`` and for an
    ``eligible`` that had a date.
    """

    state: str
    type_key: Optional[str]
    months: Optional[int] = None
    eligible_from: Optional[date] = None


def evaluate_wait(
    waiting_periods: Any,
    type_key: Optional[str],
    start: Optional[date],
    waived: bool,
    today: date,
) -> WaitOutcome:
    """Judge one member against an election's ``waiting_periods``.

    The rules are free-form JSON once stored, so a malformed entry reads as
    "no rule" rather than raising — an exception here would take down a whole
    roster or ballot send, not one member. A waiver lifts the wait, never a
    ``never``: that is a rule about the type, not about how long the member
    has held it.
    """
    if not type_key or not isinstance(waiting_periods, dict):
        return WaitOutcome("no_rule", type_key)
    period = waiting_periods.get(type_key)
    if not isinstance(period, dict):
        return WaitOutcome("no_rule", type_key)
    mode = period.get("mode")
    if mode == "never":
        return WaitOutcome("never", type_key)
    months = period.get("months")
    if (
        mode != "months"
        or isinstance(months, bool)
        or not isinstance(months, int)
        or months <= 0
    ):
        return WaitOutcome("no_rule", type_key)
    if waived:
        return WaitOutcome("waived", type_key, months)
    if start is None:
        return WaitOutcome("eligible", type_key, months)
    eligible_from = start + relativedelta(months=months)
    state = "eligible" if today >= eligible_from else "waiting"
    return WaitOutcome(state, type_key, months, eligible_from)


def wait_ineligibility_reason(outcome: WaitOutcome) -> Optional[str]:
    """Why ``outcome`` keeps a member from voting, or None when it does not.

    One wording for the ballot check, the roster and the member's profile, so
    the three never describe one rule two ways (pitfall #29).
    """
    if outcome.type_key is None:
        return None
    label = VOTER_TYPE_LABELS.get(outcome.type_key, outcome.type_key.title())
    if outcome.state == "never":
        return f"{label} members are not eligible to vote"
    if outcome.state == "waiting" and outcome.eligible_from is not None:
        day = outcome.eligible_from
        # Month first ("Apr 30, 2027"), as the profile card's
        # formatCalendarDate shows the same date; %-d is not portable.
        return (
            f"{label} members may vote {counted(outcome.months or 0, 'month')} "
            f"after becoming {label.lower()}; eligible from {day:%b} {day.day}, {day.year}"
        )
    return None


def uses_totals(tier: Dict[str, Any]) -> bool:
    """Whether the department asks for hours or calls to reach ``tier``."""
    return bool(tier.get("hours_required") or tier.get("calls_required"))


def reaches_tier(
    tier: Dict[str, Any], years: int, totals: Optional[ServiceTotals]
) -> bool:
    """Whether a member's service meets what ``tier`` asks for.

    Years, hours and calls each count only when the tier sets them, and the
    department says whether a member needs all of them or any one. A tier that
    asks for nothing is open to everyone below it. ``totals`` may be left out
    when no tier in question uses them; one that does is then not met.
    """
    checks: List[bool] = []
    if tier.get("years_required"):
        checks.append(years >= tier["years_required"])
    if tier.get("hours_required"):
        checks.append(totals is not None and totals.hours >= tier["hours_required"])
    if tier.get("calls_required"):
        checks.append(totals is not None and totals.calls >= tier["calls_required"])
    if not checks:
        return True
    return any(checks) if tier.get("criteria_match") == "any" else all(checks)


#: Hours and calls that meet anything a department can ask for.
_ENOUGH = ServiceTotals(hours=float("inf"), calls=2**62)


@dataclass(frozen=True)
class AwaitingMember:
    """A member who meets a tier that an officer has to confirm."""

    member: User
    current_tier: Dict[str, Any]
    tier: Dict[str, Any]
    credited_years: int
    # Their hours and calls, when the tier asks for either.
    totals: Optional[ServiceTotals]
    # Set while an officer has said "Not now".
    deferral: Optional[MembershipTierDeferral]


class MembershipTierService:
    """Manages membership tier progression and meeting attendance queries."""

    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Meeting attendance
    # ------------------------------------------------------------------

    async def get_meeting_attendance_pct(
        self,
        user_id: str,
        organization_id: str,
        period_months: int = 12,
        meeting_types: Optional[Sequence[str]] = None,
    ) -> float:
        """
        Calculate a member's meeting attendance percentage over a look-back
        period.  Attendance = (meetings marked present / eligible meetings) * 100.
        Only meetings inside ``attendance_window`` count -- none from before the
        member's current stint began, and none that have not happened yet.
        Waived meetings and meetings that fall within an active Leave of Absence
        are excluded from both numerator and denominator so they don't penalise
        the member's percentage. ``meeting_types`` limits the count to those
        meeting types; None counts every meeting. A meeting linked to a
        restricted event never counts.
        Returns 100.0 if no eligible meetings occurred.
        """
        loaded = await self._load_attendance(
            user_id,
            organization_id,
            lambda member, periods, today: attendance_window(
                member, periods, period_months, today
            ),
            meeting_types,
        )
        if loaded is None:
            return 100.0  # No meetings held — don't penalise
        return tally_attendance(*loaded).pct

    async def get_recent_meeting_attendance(
        self,
        user_id: str,
        organization_id: str,
        last_meetings: int,
        meeting_types: Optional[Sequence[str]] = None,
    ) -> RecentAttendance:
        """How many of the member's last ``last_meetings`` meetings they attended.

        Meetings held since the member's current stint began, on or before
        the department's today, and not during a leave of absence. A waived
        meeting stays in the window and is not counted; see
        ``tally_recent_attendance``.
        """
        loaded = await self._load_attendance(
            user_id,
            organization_id,
            stint_window,
            meeting_types,
        )
        if loaded is None:
            return RecentAttendance(attended=0, considered=0, looked_back=0, waived=0)
        return tally_recent_attendance(*loaded, last_meetings=last_meetings)

    async def get_type_wait_start(
        self, member: User, organization_id: str
    ) -> Optional[date]:
        """The date ``member``'s voting waiting period counts from, or None
        when nothing records one. See ``type_wait_start``."""
        periods = await MemberServiceHistoryService(self.db).list_periods(
            organization_id, str(member.id)
        )
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        return type_wait_start(member, periods, tz)

    async def get_wait_start(
        self,
        member: User,
        organization_id: str,
        *,
        by_class: bool,
        counted_from: str,
    ) -> Optional[date]:
        """``wait_start_for`` with the member's stints and the department's
        time zone looked up."""
        periods = await MemberServiceHistoryService(self.db).list_periods(
            organization_id, str(member.id)
        )
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        return wait_start_for(
            member, periods, tz, by_class=by_class, counted_from=counted_from
        )

    async def _load_attendance(
        self,
        user_id: str,
        organization_id: str,
        window_for: Callable[
            [Any, Sequence[MemberServicePeriod], date], Tuple[date, date]
        ],
        meeting_types: Optional[Sequence[str]],
    ) -> Optional[
        Tuple[
            List[Tuple[str, date]],
            Tuple[date, date],
            AbstractSet[str],
            AbstractSet[str],
            List[Any],
        ]
    ]:
        """The inputs ``tally_attendance`` needs, or None when no meeting
        falls inside the member's window."""
        today = await resolve_org_today(self.db, organization_id)
        member_result = await self.db.execute(
            select(User).where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
            )
        )
        member = member_result.scalar_one_or_none()
        periods = (
            await MemberServiceHistoryService(self.db).list_periods(
                organization_id, user_id
            )
            if member is not None
            else []
        )
        window_start, window_end = window_for(member, periods, today)

        meeting_filters = [
            Meeting.organization_id == organization_id,
            Meeting.meeting_date >= window_start,
            Meeting.meeting_date <= window_end,
            attendance_counts(),
        ]
        if meeting_types:
            meeting_filters.append(Meeting.meeting_type.in_(list(meeting_types)))
        # A meeting linked to a restricted event is left out of the count and
        # of the meetings held (owner decision, 2026-12-19): a board meeting
        # is not a department meeting, and only its audience could attend it.
        meeting_filters.append(not_from_restricted_event(Meeting.event_id))
        # A member's voting eligibility must not depend on who is asking: an
        # officer outside a restricted meeting's audience, or the member once
        # they have left it, counts the same meetings and attendance. Only ids
        # and dates leave these queries.
        everything = {INCLUDE_RESTRICTED: True}
        window_meetings_subq = select(Meeting.id).where(*meeting_filters)
        meetings_result = await self.db.execute(
            select(Meeting.id, Meeting.meeting_date)
            .where(*meeting_filters)
            .execution_options(**everything)
        )
        meetings = [(row[0], row[1]) for row in meetings_result.all()]
        if not meetings:
            return None

        waived_result = await self.db.execute(
            select(MeetingAttendee.meeting_id)
            .where(
                MeetingAttendee.user_id == user_id,
                MeetingAttendee.waiver_reason.isnot(None),
                MeetingAttendee.meeting_id.in_(window_meetings_subq),
            )
            .execution_options(**everything)
        )
        waived_ids = {row[0] for row in waived_result.all()}

        leave_result = await self.db.execute(
            select(MemberLeaveOfAbsence).where(
                MemberLeaveOfAbsence.organization_id == organization_id,
                MemberLeaveOfAbsence.user_id == user_id,
                MemberLeaveOfAbsence.active.is_(True),
            )
        )
        leaves = list(leave_result.scalars().all())

        attended_result = await self.db.execute(
            select(MeetingAttendee.meeting_id)
            .where(
                MeetingAttendee.user_id == user_id,
                MeetingAttendee.present.is_(True),
                MeetingAttendee.meeting_id.in_(window_meetings_subq),
            )
            .execution_options(**everything)
        )
        present_ids = {row[0] for row in attended_result.all()}

        return meetings, (window_start, window_end), waived_ids, present_ids, leaves

    # ------------------------------------------------------------------
    # Tier resolution helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _load_tiers(organization: Organization) -> List[Dict[str, Any]]:
        """Load and sort the tier list from org settings."""
        return configured_tiers(organization.settings)

    @staticmethod
    def years_of_service(hire_date: Optional[date], today: date) -> int:
        """Completed years from hire_date to ``today``, ignoring any time away.

        Tier advancement uses credited service (``summarize``) instead; this
        is the same anniversary arithmetic for a single unbroken stint.
        """
        return whole_years(hire_date, today)

    def resolve_tier(
        self,
        tiers: List[Dict[str, Any]],
        yos: int,
        totals: Optional[ServiceTotals] = None,
    ) -> Optional[Dict[str, Any]]:
        """Return the highest tier the member qualifies for by their service."""
        best = None
        for tier in tiers:
            if reaches_tier(tier, yos, totals):
                if best is None or tier.get("sort_order", 0) > best.get(
                    "sort_order", 0
                ):
                    best = tier
        return best

    @staticmethod
    def next_rungs(
        tiers: Sequence[Dict[str, Any]],
        current: Dict[str, Any],
        years: int,
        totals: Optional[ServiceTotals] = None,
    ) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
        """Where their service takes a member standing on ``current``.

        ``(automatic, awaiting)``: the rung the monthly run moves them to by
        itself, and the first rung above it that an officer has to confirm.
        The climb stops there, so no automatic rung higher up carries a member
        past a tier nobody has confirmed. A rung to confirm that they have not
        reached holds them below it too: a tier above can ask for less, such
        as years alone where this one asks for hours. An officer can still
        confirm them onto a higher one.

        A rung to confirm that shares its stored standing with one below it
        is passed over: nobody can stand on it, so the same member would be
        offered again after every confirmation. The settings screen refuses
        such a ladder.
        """
        automatic: Optional[Dict[str, Any]] = None
        floor = current.get("sort_order", 0)
        held_below = False
        for tier in sorted(tiers, key=lambda t: t.get("sort_order", 0)):
            if tier.get("sort_order", 0) <= floor or tier["id"] == current["id"]:
                continue
            reached = reaches_tier(tier, years, totals)
            if tier.get("requires_confirmation"):
                if tier_for_status(tiers, tier["id"]) is not tier:
                    continue
                if reached:
                    return automatic, tier
                held_below = True
            elif reached and not held_below:
                automatic, floor = tier, tier.get("sort_order", 0)
        return automatic, None

    async def _climb(
        self,
        organization_id: str,
        tiers: Sequence[Dict[str, Any]],
        current: Dict[str, Any],
        member: User,
        periods: Sequence[MemberServicePeriod],
        today: date,
        org_tz: ZoneInfo,
        reader: ServiceTotalsReader,
    ) -> Tuple[
        Optional[Dict[str, Any]],
        Optional[Dict[str, Any]],
        int,
        Optional[ServiceTotals],
    ]:
        """``next_rungs`` for one member, with their credited years and totals.

        The hours and calls are several queries a member, so they are read only
        for one whose next rung depends on them, or whose waiting tier shows
        them to the officer.
        """
        years = summarize(member, periods, today, org_tz).credited_years
        automatic, awaiting = self.next_rungs(tiers, current, years)
        totals: Optional[ServiceTotals] = None
        undecided = (automatic, awaiting) != self.next_rungs(
            tiers, current, years, _ENOUGH
        )
        if undecided or (awaiting is not None and uses_totals(awaiting)):
            totals = await reader.read(organization_id, member, periods, today, org_tz)
            automatic, awaiting = self.next_rungs(tiers, current, years, totals)
        return automatic, awaiting, years, totals

    def get_tier_by_id(
        self, tiers: List[Dict[str, Any]], tier_id: str
    ) -> Optional[Dict[str, Any]]:
        """Look up a tier definition by its id."""
        for tier in tiers:
            if tier.get("id") == tier_id:
                return tier
        return None

    # The lookups below are the canonical helpers in ``app.utils.membership``,
    # kept here as names because the advancement code and its tests call them
    # on the service. One definition, so a reader cannot drift (Pitfall #29).
    tier_for_status = staticmethod(tier_for_status)
    tier_for_member = staticmethod(tier_for_member)

    @staticmethod
    def ranks_as_by_tier(organization: Optional[Organization]) -> Dict[str, str]:
        """tier id (canonical) -> the built-in status it counts as.

        Only tiers that declare ``ranks_as`` appear; a tier without one counts
        as nothing, which is what ``status_for_tier`` relies on.
        """
        return ranks_as_from_tiers(
            configured_tiers(organization.settings if organization else None)
        )

    async def status_on_return(self, member: Any) -> UserStatus:
        """The account status "back to active" means for this member.

        Standing drives the status only when the standing is written, and a
        member's standing does not change while they are away. Without asking
        again on the way back, a member who was on probation when they went on
        leave returned as a full member nobody had promoted.
        """
        standing = canonical_member_status(
            standing_from(member.member_status, member.membership_type)
        )
        ranks_as: Dict[str, str] = {}
        if standing is not None and standing not in MemberStatus.ALL:
            organization = (
                await self.db.execute(
                    select(Organization).where(
                        Organization.id == str(member.organization_id)
                    )
                )
            ).scalar_one_or_none()
            ranks_as = self.ranks_as_by_tier(organization)
        return (
            account_status_for_membership(standing, UserStatus.ACTIVE, ranks_as)
            or UserStatus.ACTIVE
        )

    _current_standing = staticmethod(member_standing)

    @staticmethod
    def _move_to_tier(member: Any, tier_id: str) -> None:
        """Put ``member`` on ``tier_id`` without touching their class.

        The ladder is a statement about tenure, so every class climbs it: an
        administrative member with twenty years reaches Life like anyone
        else, and stays administrative. The one exception is a tier named
        in the legacy vocabulary for a *class* (``administrative``,
        ``honorary``): such a rung is a class change by construction, and is
        written the way it always was, through the legacy column, so the
        reconciler moves the class with it.
        """
        legacy = canonical_tier = canonical_member_status(tier_id)
        if tier_id in LEGACY_MEMBERSHIP_TYPES:
            cls, _status = split_membership_type(tier_id)
            if cls != "operational":
                member.membership_type = tier_id
                return
        member.member_status = canonical_tier
        # Written as well as derived at flush so a caller reading the row
        # before the flush -- the audit entry, a test double -- sees the
        # legacy value the reconciler will settle on.
        member.membership_type = derive_membership_type(
            getattr(member, "member_class", None), legacy
        )

    def _apply_move(
        self,
        organization: Organization,
        member: User,
        previous_tier: str,
        target_tier: Dict[str, Any],
        now: datetime,
        credited_years: int,
    ) -> Dict[str, Any]:
        """Put ``member`` on ``target_tier`` and describe what moved, for the
        audit entry. The caller holds the Organization and member locks."""
        self._move_to_tier(member, target_tier["id"])
        member.membership_type_changed_at = now

        # An administrative member holds no operational rank, and this is a
        # writer of the membership class like any other — the monthly run an
        # unattended one, which is what makes it the dangerous one. Tier ids
        # are organization-configurable, so a department that names a tier
        # `administrative` moves ranked operational members into that class
        # on a schedule, and without this they would keep every permission
        # their rank confers while nobody is watching the change happen.
        cleared_rank = member.rank
        if cleared_rank and is_administrative(None, target_tier["id"]):
            member.rank = None
        else:
            cleared_rank = None

        # The account status follows the tier the same way it follows a
        # change made by hand: a member advanced off the probationary rung
        # becomes active. Applied here so the audit entry records it.
        status_change = sync_account_status_with_membership(
            member,
            now=now,
            member_status=canonical_member_status(target_tier["id"]),
            ranks_as_by_tier=self.ranks_as_by_tier(organization),
        )
        entry: Dict[str, Any] = {
            "user_id": str(member.id),
            # The key the member's audit history looks a target up by.
            "target_user_id": str(member.id),
            "name": member.display_name,
            "previous_tier": previous_tier,
            "new_tier": target_tier["id"],
            "years_of_service": credited_years,
            "cleared_rank": cleared_rank,
        }
        if status_change:
            entry["previous_status"], entry["new_status"] = status_change
        return entry

    # ------------------------------------------------------------------
    # Batch auto-advance
    # ------------------------------------------------------------------

    async def advance_all(
        self,
        organization_id: str,
        performed_by: str,
    ) -> Dict[str, Any]:
        """
        Scan every active/probationary member and promote them to the
        highest tier they qualify for without an officer's confirmation (see
        ``next_rungs``).  Returns a summary of changes.

        **A member is only advanced along a ladder they are already on.** A
        ``membership_type`` that is not one of this organization's configured
        tiers used to be treated as sort_order 0 — the bottom rung — so this
        unattended monthly job promoted the four legacy types that are not
        tiers in the shipped defaults (``administrative``, ``honorary``,
        ``retired``, ``prospective``) into an operational tier. Setting
        ``membership_type`` fires ``_reconcile_membership``, which rewrote
        ``member_class`` to ``operational`` with it: an administrative member
        became an operational one overnight, could self-sign up for shifts,
        matched operational ballots, and slipped past the rank-clearing guard
        below, which asks ``is_administrative`` of the *new* type.

        Skipping is the conservative direction. An organization whose ladder
        uses ids none of its members hold yet advances nobody until an admin
        sets a starting tier, rather than sorting its whole roster onto rung
        zero and climbing from there.

        **The Organization row is locked for the whole scan** (owner decision
        USR-10a). ``update_membership_tier_config`` refuses to remove a tier
        members hold, and it decides that under the same lock; without this
        one, a scan could commit a member onto a tier while an edit removing it
        was between its occupancy count and its own commit. The lock is taken
        first — before any member row — which is the order every writer of a
        member's tier uses (``change_membership_type`` locks the Organization
        before the member too), and released by the commit at the end of every
        path, so a settings edit waits only as long as one scan. The tier
        config is read off the locked row, so the scan always works from the
        ladder as it stands once no edit can be in flight.
        """
        org_result = await self.db.execute(
            select(Organization)
            .where(Organization.id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        organization = org_result.scalar_one_or_none()
        if not organization:
            return {"advanced": 0, "members": []}

        tier_config = (organization.settings or {}).get("membership_tiers", {})
        skipped: Optional[str] = None
        tiers: List[Dict[str, Any]] = []
        if not tier_config.get("auto_advance", True):
            skipped = "Auto-advance is disabled"
        else:
            tiers = self._load_tiers(organization)
            if not tiers:
                skipped = "No membership tiers configured"

        advanced: List[Dict[str, Any]] = []
        off_ladder = 0
        kept_for_administrator = 0
        if skipped is None:
            advanced, off_ladder, kept_for_administrator = await self._advance_members(
                organization, organization_id, tiers, performed_by
            )

        if advanced:
            # Audit inside the same transaction as the change, and commit both
            # together. Written after the mutations and before the commit on
            # purpose: `log_audit_event` opens a SAVEPOINT, so an audit failure
            # rolls back only itself and still lets the advancement land, while
            # a success is durable with the row it describes rather than
            # separately from it.
            #
            # The previous order — commit, then audit — lost the audit trail
            # outright on the scheduled path. `log_audit_event` releasing its
            # savepoint does not commit the outer transaction, `_for_each_org`
            # never commits, and the task loop's
            # `async with async_session_factory()` only closes the session, so
            # the rows were discarded. Demonstrated: a cron-path advance moved
            # a member from `active` to `senior` and wrote **zero**
            # `membership_tier_auto_advanced` rows. The endpoint path happened
            # to survive it only because FastAPI's `get_session` dependency
            # commits on teardown — which is not something a service should
            # depend on for its own audit trail, least of all this one: it
            # changes a member's membership class unattended and clears the
            # operational rank of anyone moved into an administrative tier,
            # so the audit row is the only record that those permissions went
            # away.
            for entry in advanced:
                await log_audit_event(
                    db=self.db,
                    event_type="membership_tier_auto_advanced",
                    event_category="user_management",
                    severity="info",
                    event_data=entry,
                    user_id=performed_by,
                    # The scheduled run's actor is not a member, so the
                    # department cannot be read off them.
                    organization_id=str(organization_id),
                )
        # Unconditional: with nothing advanced this is what releases the
        # Organization lock, which would otherwise be held until whatever owns
        # the session next commits — on the scheduled path, past every later
        # organization's scan.
        await self.db.commit()

        if skipped is not None:
            return {"advanced": 0, "members": [], "message": skipped}

        logger.info(
            "Membership tier advance: {} members advanced, {} not on the tier "
            "ladder, {} held back as the last administrator, in org {}",
            len(advanced),
            off_ladder,
            kept_for_administrator,
            organization_id,
        )

        return {
            "organization_id": organization_id,
            "advanced": len(advanced),
            "members": advanced,
            "off_ladder": off_ladder,
            "kept_for_administrator": kept_for_administrator,
        }

    async def _advance_members(
        self,
        organization: Organization,
        organization_id: str,
        tiers: List[Dict[str, Any]],
        performed_by: str,
    ) -> Tuple[List[Dict[str, Any]], int, int]:
        """The scan itself; runs under ``advance_all``'s Organization lock.

        Returns the advancements (one entry per member moved), how many
        members hold a ``membership_type`` that is not on this ladder, and how
        many were held back because the move would clear the rank the last
        administrator's access rests on.
        """
        # Load all active / probationary members
        result = await self.db.execute(
            select(User).where(
                User.organization_id == organization_id,
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
                # Stepped away on Life, which is where they stay.
                User.retired_on.is_(None),
            )
        )
        members = result.scalars().all()

        # Credited service, not time since hire: a member who left and came
        # back does not advance on the years they were away. One query for
        # every candidate's stints; a member with none is one unbroken stint
        # from hire_date, so their years are exactly what they always were.
        history = MemberServiceHistoryService(self.db)
        stints_by_member = await history.periods_by_user(
            organization_id, [m.id for m in members]
        )
        org_tz = scheduling_timezone(organization)
        today = today_in(org_tz)

        advanced = []
        kept_for_administrator = 0
        # Members whose current membership_type is not one of this
        # organization's tiers. Counted rather than silently dropped: an
        # unattended job that quietly declines to touch part of the roster
        # should say how much of it.
        off_ladder = 0
        now = datetime.now(timezone.utc)
        reader = ServiceTotalsReader(self.db)

        for candidate in members:
            stints = stints_by_member.get(str(candidate.id), [])
            current_tier_def = self.tier_for_status(
                tiers, self._current_standing(candidate)
            )
            if current_tier_def is None:
                # Only advance along this ladder: a standing that is not a
                # rung (administrative, honorary, retired, prospective in the
                # shipped defaults) is left where it is.
                off_ladder += 1
                continue
            # Upward only, and never onto a tier an officer confirms.
            reached, _, yos, totals = await self._climb(
                organization_id,
                tiers,
                current_tier_def,
                candidate,
                stints,
                today,
                org_tz,
                reader,
            )
            if reached is None:
                continue

            # Lock this member's row before mutating it: this is another
            # writer of the class/rank invariant update_user_profile and
            # change_membership_type already serialize against via their own
            # locks, and the batch SELECT above is unlocked -- without
            # re-selecting under a lock here, a concurrent profile update
            # racing this scan could land the same administrative-member-
            # holding-a-rank contradiction those two close. populate_existing
            # because this request's session may already hold the row (e.g.
            # this scan running back-to-back with another write in the same
            # transaction).
            locked_result = await self.db.execute(
                select(User)
                .where(User.id == candidate.id)
                .options(selectinload(User.positions))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            member = locked_result.scalar_one_or_none()
            if not member or member.deleted_at is not None or is_retired(member):
                continue
            # Re-check eligibility under the lock: the batch read above may
            # now be stale (another transaction already advanced or changed
            # this member's standing since).
            current_tier_def = self.tier_for_status(
                tiers, self._current_standing(member)
            )
            if current_tier_def is None:
                off_ladder += 1
                continue
            # They were left out above when nothing depended on them, which a
            # standing changed since can alter.
            if totals is None and any(uses_totals(t) for t in tiers):
                totals = await reader.read(
                    organization_id, member, stints, today, org_tz
                )
            target_tier = self.next_rungs(tiers, current_tier_def, yos, totals)[0]
            if target_tier is None:
                continue
            # The officer who runs this by hand waits for the monthly run or
            # for somebody else, as with every other way onto a No dues tier.
            try:
                refuse_excusing_own_dues(
                    organization.settings, member, performed_by, target_tier["id"]
                )
            except SeparationOfDutiesError:
                continue

            # A move into an administrative tier clears the rank, and the
            # department's only administrator can hold that role by rank
            # alone. The manual paths refuse such a move (ORU2-11); with
            # nobody here to refuse to, the member stays where they are and
            # is counted, rather than the department losing its last
            # administrator overnight.
            if member.rank and is_administrative(None, target_tier["id"]):
                try:
                    await assert_rank_change_retains_administrator(
                        self.db,
                        str(organization_id),
                        member,
                        None,
                        action="move to the administrative class",
                    )
                except LastAdministratorError:
                    kept_for_administrator += 1
                    continue

            advanced.append(
                self._apply_move(
                    organization, member, current_tier_def["id"], target_tier, now, yos
                )
            )

        return advanced, off_ladder, kept_for_administrator

    # ------------------------------------------------------------------
    # Tiers an officer confirms
    # ------------------------------------------------------------------

    async def list_awaiting_confirmation(
        self, organization_id: str
    ) -> List[AwaitingMember]:
        """Current members who meet a tier an officer confirms.

        Includes the ones set aside with "Not now", each carrying its
        deferral, so a caller can list them apart. Read whether or not the
        department runs automatic advancement: a department that switched it
        off to promote by vote is the one this list is for.
        """
        organization = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        if organization is None:
            return []
        tiers = self._load_tiers(organization)
        if not any(tier.get("requires_confirmation") for tier in tiers):
            return []
        members = (
            (
                await self.db.execute(
                    select(User)
                    .where(
                        User.organization_id == str(organization_id),
                        User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                        User.deleted_at.is_(None),
                        User.retired_on.is_(None),
                    )
                    .order_by(User.last_name, User.first_name, User.id)
                )
            )
            .scalars()
            .all()
        )
        stints = await MemberServiceHistoryService(self.db).periods_by_user(
            str(organization_id), [m.id for m in members]
        )
        deferrals = {
            (str(d.user_id), d.tier_id): d
            for d in (
                await self.db.execute(
                    select(MembershipTierDeferral).where(
                        MembershipTierDeferral.organization_id == str(organization_id)
                    )
                )
            )
            .scalars()
            .all()
        }
        org_tz = scheduling_timezone(organization)
        today = today_in(org_tz)
        # The administration hub asks on every visit, so a department whose
        # tiers count hours or calls reuses its totals for a few minutes.
        reader = ServiceTotalsReader(self.db)
        await reader.recall(str(organization_id), today)
        waiting: List[AwaitingMember] = []
        for member in members:
            current = self.tier_for_status(tiers, self._current_standing(member))
            if current is None:
                continue
            _, tier, years, totals = await self._climb(
                str(organization_id),
                tiers,
                current,
                member,
                stints.get(str(member.id), []),
                today,
                org_tz,
                reader,
            )
            if tier is not None:
                waiting.append(
                    AwaitingMember(
                        member=member,
                        current_tier=current,
                        tier=tier,
                        credited_years=years,
                        totals=totals,
                        deferral=deferrals.get((str(member.id), tier["id"])),
                    )
                )
        await reader.remember(str(organization_id), today)
        return waiting

    async def _lock_awaiting(
        self, organization_id: str, user_id: str, tier_id: str
    ) -> Tuple[Organization, AwaitingMember]:
        """Lock the ladder, then the member, and prove they wait for ``tier_id``.

        Organization before member, the order every writer of a tier uses
        (USR-10a). Judged again under the locks, because the list the officer
        clicked in may be minutes old. Raises LookupError when no such current
        member exists and ValueError when they are not waiting for the tier.
        """
        if is_administrative(None, tier_id):
            # Such a rung clears the rank, and the continuity lock comes
            # before every row lock.
            await lock_administrator_continuity(self.db, str(organization_id))
        organization = (
            await self.db.execute(
                select(Organization)
                .where(Organization.id == str(organization_id))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one()
        member = (
            await self.db.execute(
                select(User)
                .where(
                    User.id == str(user_id),
                    User.organization_id == str(organization_id),
                    User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                    User.deleted_at.is_(None),
                )
                .options(selectinload(User.positions))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if member is None:
            raise LookupError("Member not found")
        if is_retired(member):
            raise ValueError(
                f"{member.display_name} is marked Retired, so their tier stays as it is."
            )
        tiers = self._load_tiers(organization)
        periods = await MemberServiceHistoryService(self.db).list_periods(
            str(organization_id), str(user_id), for_update=True
        )
        org_tz = scheduling_timezone(organization)
        current = self.tier_for_status(tiers, self._current_standing(member))
        tier: Optional[Dict[str, Any]] = None
        years = 0
        totals: Optional[ServiceTotals] = None
        if current is not None:
            _, tier, years, totals = await self._climb(
                str(organization_id),
                tiers,
                current,
                member,
                periods,
                today_in(org_tz),
                org_tz,
                ServiceTotalsReader(self.db),
            )
        if current is None or tier is None or tier["id"] != tier_id:
            raise ValueError(
                f"{member.display_name} is no longer waiting for this tier. "
                "Reload the list."
            )
        deferral = (
            await self.db.execute(
                select(MembershipTierDeferral)
                .where(
                    MembershipTierDeferral.organization_id == str(organization_id),
                    MembershipTierDeferral.user_id == str(user_id),
                    MembershipTierDeferral.tier_id == tier_id,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        return organization, AwaitingMember(
            member, current, tier, years, totals, deferral
        )

    async def confirm_tier(
        self,
        organization_id: str,
        user_id: str,
        tier_id: str,
        granted_on: date,
        note: Optional[str],
        performed_by: User,
    ) -> Dict[str, Any]:
        """Grant the tier ``user_id`` is waiting for, as of ``granted_on``.

        The date is when the department granted it, which a vote may have done
        before anyone opened this list. A voting waiting period counts from
        when the member became the type, so an earlier date can shorten one.
        Moving that start is elections.manage's to do on the member's voting
        card, and it is here too: from anyone else the wait counts from now.
        """
        organization, waiting = await self._lock_awaiting(
            organization_id, user_id, tier_id
        )
        member = waiting.member
        refuse_excusing_own_dues(
            organization.settings, member, performed_by.id, tier_id
        )
        org_tz = scheduling_timezone(organization)
        if granted_on > today_in(org_tz):
            raise ValueError("The date granted cannot be in the future.")
        if member.hire_date and granted_on < member.hire_date:
            raise ValueError(
                "The date granted cannot be before the member's hire date."
            )
        if member.rank and is_administrative(None, tier_id):
            try:
                await assert_rank_change_retains_administrator(
                    self.db,
                    str(organization_id),
                    member,
                    None,
                    action="move to the administrative class",
                )
            except LastAdministratorError as e:
                raise ValueError(str(e)) from e
        # Read before the move: an officer confirming their own tier can lose the
        # rank that grants this.
        sets_wait = granted_on == today_in(org_tz) or user_has_permission(
            performed_by, "elections.manage"
        )
        was = (member.member_class, member.member_status)
        entry = self._apply_move(
            organization,
            member,
            waiting.current_tier["id"],
            waiting.tier,
            datetime.now(timezone.utc),
            waiting.credited_years,
        )
        if waiting.deferral is not None:
            await self.db.delete(waiting.deferral)
        # The flush listener stamps a changed class or status with the moment
        # of the write; the granted date replaces that stamp afterwards.
        await self.db.flush()
        if sets_wait:
            granted_at = local_day_start_utc(granted_on, org_tz)
            if member.member_class != was[0]:
                member.member_class_since = granted_at
            if member.member_status != was[1]:
                member.member_status_since = granted_at
        entry["granted_on"] = granted_on.isoformat()
        entry["voting_wait_from_grant"] = sets_wait
        entry["note"] = note
        await self._audit(performed_by, "membership_tier_confirmed", entry)
        await self.db.commit()
        return entry

    async def defer_tier(
        self,
        organization_id: str,
        user_id: str,
        tier_id: str,
        note: Optional[str],
        performed_by: User,
    ) -> None:
        """Take the member off the waiting list for ``tier_id`` ("Not now").

        Saying it twice keeps one row, with the latest note.
        """
        _organization, waiting = await self._lock_awaiting(
            organization_id, user_id, tier_id
        )
        deferral = waiting.deferral
        if deferral is None:
            deferral = MembershipTierDeferral(
                organization_id=str(organization_id),
                user_id=str(user_id),
                tier_id=tier_id,
            )
            self.db.add(deferral)
        deferral.note = note
        deferral.deferred_by = str(performed_by.id)
        deferral.deferred_at = datetime.now(timezone.utc)
        # The reason stays on the deferral, which needs members.manage to read;
        # the audit log is open to people without it.
        await self._audit(
            performed_by,
            "membership_tier_deferred",
            {
                "target_user_id": str(user_id),
                "name": waiting.member.display_name,
                "tier": tier_id,
            },
        )
        await self.db.commit()

    async def resume_tier(
        self, organization_id: str, user_id: str, tier_id: str, performed_by: User
    ) -> None:
        """Put a member set aside with "Not now" back on the waiting list."""
        _organization, waiting = await self._lock_awaiting(
            organization_id, user_id, tier_id
        )
        if waiting.deferral is not None:
            await self.db.delete(waiting.deferral)
            await self._audit(
                performed_by,
                "membership_tier_deferral_ended",
                {
                    "target_user_id": str(user_id),
                    "name": waiting.member.display_name,
                    "tier": tier_id,
                },
            )
        await self.db.commit()

    async def _audit(
        self, performed_by: User, event_type: str, event_data: Dict[str, Any]
    ) -> None:
        """Written before the commit, so the entry lands with its change."""
        await log_audit_event(
            db=self.db,
            event_type=event_type,
            event_category="user_management",
            severity="info",
            event_data=event_data,
            user_id=str(performed_by.id),
            username=performed_by.username,
        )
