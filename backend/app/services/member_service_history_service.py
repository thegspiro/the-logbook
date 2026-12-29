"""
Member Service History Service

Length of service, calculated from the stints a member actually served.

A member who leaves the department (dropped or retired) and later rejoins
should not have the time away counted as service. Each continuous stint is a
``MemberServicePeriod`` row; credited service is the sum of the stints that
count, and a department that restarts a returning member at zero keeps the
earlier stints on record as prior service instead of deleting them.

How the rows come to exist:

  1. A member who has never left has no rows. Their service is one unbroken
     stint from ``hire_date`` -- the calculation that existed before this
     module -- so nothing needed backfilling.
  2. On leaving (a status change into dropped/retired), the open stint is
     closed; for a member with no rows, the stint from hire to today is
     written first.
  3. On rejoining (reactivation, or a status change out of dropped/retired),
     a new stint opens, and the officer's choice decides whether the earlier
     ones keep counting.
  4. Officers can add, correct or remove stints directly, for history that
     predates this feature.

A member's first stint starts on their hire date, always (owner decision
2026-12-26). It is stored with a NULL start, so there is one date and not two
that can disagree: an edit to the hire date moves the stint, and an edit to
the stint's start moves the hire date (``_anchor_first_stint``).

"Today" is the department's date throughout (``resolve_org_today``), the same
one the tier service's years-of-service calculation uses, so the two can never
disagree on an anniversary -- and neither turns one over at 8 PM Eastern
because a UTC container already thinks it is tomorrow.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone, tzinfo
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import MemberServicePeriod, Organization, User, UserStatus
from app.schemas.organization import RejoinServiceCredit
from app.utils.membership import (
    MemberStatus,
    configured_tiers,
    derive_membership_type,
    effective_member_class,
    member_standing,
    ranks_as_from_tiers,
    status_for_tier,
)
from app.utils.org_timezone import (
    local_date,
    resolve_org_today,
    resolve_scheduling_timezone,
    today_in,
)

# Statuses in which a member is away from the department, so time spent in
# them is not service. Leave, suspension and inactivity are still membership
# and keep counting -- a department decision, confirmed when this was built.
SEPARATED_STATUSES = frozenset(
    {
        UserStatus.DROPPED_VOLUNTARY,
        UserStatus.DROPPED_INVOLUNTARY,
        UserStatus.RETIRED,
        UserStatus.ARCHIVED,
    }
)

# What a closed stint can record as the way it ended. ARCHIVED is not one: a
# member is archived after being dropped, so the drop is how the stint ended.
SEPARATION_STATUS_VALUES = frozenset(
    {
        UserStatus.DROPPED_VOLUNTARY.value,
        UserStatus.DROPPED_INVOLUNTARY.value,
        UserStatus.RETIRED.value,
    }
)


def is_separated(status: Any) -> bool:
    """True when ``status`` means the member is away from the department."""
    try:
        return UserStatus(status) in SEPARATED_STATUSES
    except ValueError:
        return False


def whole_years(start: Optional[date], today: date) -> int:
    """Completed anniversaries from ``start`` to ``today`` (0 without a start)."""
    if not start:
        return 0
    return (
        today.year - start.year - ((today.month, today.day) < (start.month, start.day))
    )


@dataclass(frozen=True)
class ResolvedPeriod:
    """A stint with its start resolved and its length measured."""

    period_id: Optional[str]
    start: Optional[date]
    start_is_hire_date: bool
    end: Optional[date]
    counts_toward_service: bool
    separation_status: Optional[str]
    notes: Optional[str]
    days: int


@dataclass(frozen=True)
class ServiceSummary:
    periods: List[ResolvedPeriod]
    credited_days: int
    prior_days: int
    # The date a single unbroken stint would have had to start on to equal
    # the credited service. Anniversary arithmetic runs on this, so a member
    # with one stint gets exactly the years their hire date always gave them.
    effective_service_start: Optional[date]
    credited_years: int
    # No stints are recorded and the member is separated, so the end of their
    # service was inferred from when their status last changed.
    is_estimated: bool
    is_recorded: bool


def _days(start: Optional[date], end: Optional[date], today: date) -> int:
    """Days served in a stint.

    A closed stint's end date is the member's last day of service (the
    rejoin dialog asks for it as "Last day of previous service"), so it is
    counted: 1 January 2000 to 31 December 2019 is twenty years, not one day
    short of them. An open stint is measured to ``today`` without counting
    it, which keeps a member's years turning over on their hire-date
    anniversary exactly as tier advancement always graded them. Stints
    cannot overlap (``_validate`` refuses a stint starting on or before the
    previous one's end), so no day is counted twice.
    """
    if not start:
        return 0
    if end is None:
        return max(0, (today - start).days)
    return max(0, (end - start).days + 1)


def _stint_closed_by(
    periods: Sequence[MemberServicePeriod], separation_status: UserStatus
) -> Optional[MemberServicePeriod]:
    """The latest stint that ``separation_status`` closed, if it is the last word.

    None while any stint is still open -- the history then says the member is
    serving, whatever their status, and there is no separation to point at.
    """
    if any(p.end_date is None for p in periods):
        return None
    closed = [p for p in periods if p.separation_status == separation_status.value]
    return closed[-1] if closed else None


def effective_separation_at(
    recorded_at: datetime,
    periods: Sequence[MemberServicePeriod],
    separation_status: UserStatus,
    tz: ZoneInfo,
) -> datetime:
    """When a separation took effect, for the clocks that count from it.

    ``recorded_at`` (``status_changed_at``) is when an officer entered the
    drop; the stint the drop closed ends on its effective date, the day the
    member actually left. A drop entered three weeks late is three weeks old,
    so this is ``recorded_at`` moved back by the days it was back-dated,
    counted on the department's calendar. It keeps the recording's time of
    day, so a drop that was not back-dated keeps exactly the moment it always
    had.

    It is never later than the recording: the stint's end can be edited in
    the service history afterwards, and moving it forward must not restart
    the clocks -- the undo-drop window would turn into a backdating tool, and
    a member mid-way to their 90-day property reminder would start again.
    With no stint closed by this separation (history entered by hand, or rows
    older than service history), the recording is all there is.

    The undo-drop window and the property-return reminders both count from
    this; keep them on the one definition so they cannot disagree.
    """
    if recorded_at.tzinfo is None:
        recorded_at = recorded_at.replace(tzinfo=timezone.utc)
    stint = _stint_closed_by(periods, separation_status)
    if stint is None or stint.end_date is None:
        return recorded_at
    backdated_days = (local_date(recorded_at, tz) - stint.end_date).days
    if backdated_days <= 0:
        return recorded_at
    return recorded_at - timedelta(days=backdated_days)


def implicit_separation_date(member: Any, today: date, tz: tzinfo) -> date:
    """Best available last day of service for a separated member with no stints.

    ``status_changed_at`` is when they were dropped or retired -- unless they
    were archived since, which overwrites it with the archive date. That is the
    estimate the reactivation dialog pre-fills and lets the officer correct.
    It is a UTC timestamp, read as its day on the department's calendar
    (``tz``): an evening status change is already the next day in UTC.
    """
    changed = getattr(member, "status_changed_at", None)
    if changed is None:
        return today
    changed_date: date = changed
    if isinstance(changed, datetime):
        aware = changed if changed.tzinfo else changed.replace(tzinfo=timezone.utc)
        changed_date = aware.astimezone(tz).date()
    return min(changed_date, today)


def last_day_of_service(
    member: Any,
    periods: Sequence[MemberServicePeriod],
    today: date,
    tz: tzinfo,
) -> date:
    """The last day a member who is no longer current was serving.

    The end of their last stint when every recorded stint is closed;
    otherwise -- no stints recorded, or a status such as suspended that
    closes none -- the day their status last changed, as
    :func:`implicit_separation_date` reads it. Never later than ``today``.
    Training is graded through this day for a member who has left (owner
    decision 2026-12-15), so a member who returns finds the figures they left
    with.
    """
    ends = [p.end_date for p in periods]
    if ends and all(end is not None for end in ends):
        return min(max(end for end in ends if end is not None), today)
    return implicit_separation_date(member, today, tz)


def summarize(
    member: Any,
    periods: Sequence[MemberServicePeriod],
    today: date,
    tz: tzinfo,
    *,
    implicit_end: Optional[date] = None,
) -> ServiceSummary:
    """Credited and prior service for ``member`` from their recorded stints.

    ``today`` and ``tz`` are the department's date and timezone; the caller
    resolves them. ``implicit_end`` fixes the estimated last day of a
    separated member with no stints, for a caller measuring to a ``today``
    other than the real one.
    """
    hire_date = getattr(member, "hire_date", None)
    resolved: List[ResolvedPeriod] = []
    is_estimated = False

    if periods:
        for p in periods:
            start = p.start_date or hire_date
            resolved.append(
                ResolvedPeriod(
                    period_id=str(p.id) if p.id else None,
                    start=start,
                    start_is_hire_date=p.start_date is None,
                    end=p.end_date,
                    counts_toward_service=bool(p.counts_toward_service),
                    separation_status=p.separation_status,
                    notes=p.notes,
                    days=_days(start, p.end_date, today),
                )
            )
    elif hire_date:
        separated = is_separated(getattr(member, "status", None))
        end = None
        if separated:
            end = implicit_end or implicit_separation_date(member, today, tz)
        is_estimated = separated
        resolved.append(
            ResolvedPeriod(
                period_id=None,
                start=hire_date,
                start_is_hire_date=True,
                end=end,
                counts_toward_service=True,
                separation_status=None,
                notes=None,
                days=_days(hire_date, end, today),
            )
        )

    credited_days = sum(p.days for p in resolved if p.counts_toward_service)
    prior_days = sum(p.days for p in resolved if not p.counts_toward_service)
    has_credited_start = any(
        p.counts_toward_service and p.start is not None for p in resolved
    )
    effective_start = (
        today - timedelta(days=credited_days) if has_credited_start else None
    )
    return ServiceSummary(
        periods=resolved,
        credited_days=credited_days,
        prior_days=prior_days,
        effective_service_start=effective_start,
        credited_years=whole_years(effective_start, today),
        is_estimated=is_estimated,
        is_recorded=bool(periods),
    )


def service_since(
    member: Any,
    periods: Sequence[MemberServicePeriod],
    today: date,
    tz: tzinfo,
) -> Optional[date]:
    """The date a member's credited service runs from -- "Member since".

    ``summarize``'s ``effective_service_start``: the day a single unbroken
    stint would have had to begin to equal the credited service, so it is the
    hire date for a member who never left, the rejoin date for one who
    restarted at zero, and the hire date moved forward by the time away for one
    whose earlier service keeps counting. The owner chose (2026-11-01) to show
    this rather than ``hire_date`` where a screen presents how long somebody
    has been a member; ``hire_date`` stays the date they first joined.

    It is measured to today while the member serves, which keeps it fixed: a
    day served adds a day of credit and a day to today. A separated member's
    credit stopped growing on their last day, so measuring to today would move
    the date forward daily; it is measured to the day after that last day
    instead. The day after, because ``_days`` counts the last day as served:
    an open stint measured to a ``today`` does not count ``today``, so the
    two agree only when the anchor is the first day not served.
    """
    anchor = today
    if is_separated(getattr(member, "status", None)):
        if periods and all(p.end_date is not None for p in periods):
            last_day = max(p.end_date for p in periods if p.end_date is not None)
            anchor = last_day + timedelta(days=1)
        elif not periods:
            # Resolved against the real today: with no status_changed_at the
            # estimate falls back to its ``today``, which must not be the
            # shifted anchor or the last day moves along with it.
            last_day = implicit_separation_date(member, today, tz)
            return summarize(
                member, periods, last_day + timedelta(days=1), tz, implicit_end=last_day
            ).effective_service_start
    return summarize(member, periods, anchor, tz).effective_service_start


def resolve_rejoin_credit(settings: Optional[Mapping[str, Any]]) -> RejoinServiceCredit:
    """The department's default, read defensively from free-form settings JSON.

    Absent or unreadable means CONTINUE, the choice closest to how service was
    counted before this setting existed (pitfall #19: absence is never a
    behaviour change).
    """
    tiers = (settings or {}).get("membership_tiers")
    raw = tiers.get("rejoin_service_credit") if isinstance(tiers, dict) else None
    try:
        return RejoinServiceCredit(raw) if raw else RejoinServiceCredit.CONTINUE
    except ValueError:
        logger.warning(f"Ignoring unknown rejoin_service_credit setting: {raw!r}")
        return RejoinServiceCredit.CONTINUE


STALE_HISTORY_MESSAGE = (
    "This member's service history was changed after you opened it. Reload the "
    "page and make your changes again."
)


def history_revision(periods: Iterable[MemberServicePeriod]) -> str:
    """Identifies the recorded stints an editor was shown.

    The save replaces the whole list, so one made from an older list would
    delete a stint recorded since. The hire date itself is not part of it: a
    stint starting on it follows a correction, which costs the editor nothing.
    ``replace_periods`` checks it separately when the save would change it.
    """
    rows = sorted(
        [
            str(p.id),
            str(p.start_date),
            str(p.end_date),
            str(bool(p.counts_toward_service)),
            str(p.separation_status),
            p.notes or "",
        ]
        for p in periods
    )
    return hashlib.sha256(json.dumps(rows).encode()).hexdigest()


class MemberServiceHistoryService:
    """Reads and writes a member's service stints."""

    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Reads
    # ------------------------------------------------------------------

    async def list_periods(
        self, organization_id: str, user_id: str, *, for_update: bool = False
    ) -> List[MemberServicePeriod]:
        # A NULL start is the hire date, the earliest stint, and MySQL sorts
        # NULL first on ASC -- so the natural order is chronological.
        query = (
            select(MemberServicePeriod)
            .where(
                MemberServicePeriod.organization_id == str(organization_id),
                MemberServicePeriod.user_id == str(user_id),
            )
            .order_by(
                MemberServicePeriod.start_date.asc(),
                MemberServicePeriod.created_at.asc(),
            )
        )
        if for_update:
            # populate_existing so a stint already in the identity map is
            # refreshed from the locked read rather than served stale.
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def periods_by_user(
        self, organization_id: str, user_ids: Iterable[str]
    ) -> Dict[str, List[MemberServicePeriod]]:
        """Every listed member's stints in one query, for batch readers."""
        ids = [str(u) for u in user_ids]
        if not ids:
            return {}
        result = await self.db.execute(
            select(MemberServicePeriod)
            .where(
                MemberServicePeriod.organization_id == str(organization_id),
                MemberServicePeriod.user_id.in_(ids),
            )
            .order_by(
                MemberServicePeriod.start_date.asc(),
                MemberServicePeriod.created_at.asc(),
            )
        )
        grouped: Dict[str, List[MemberServicePeriod]] = {}
        for period in result.scalars().all():
            grouped.setdefault(str(period.user_id), []).append(period)
        return grouped

    async def last_day_of_service_for(self, member: User) -> date:
        """``last_day_of_service`` for one member, on the department's calendar."""
        periods = await self.list_periods(member.organization_id, member.id)
        tz = await resolve_scheduling_timezone(self.db, member.organization_id)
        return last_day_of_service(member, periods, today_in(tz), tz)

    async def service_since_for(self, member: User) -> Optional[date]:
        """``service_since`` for one member, on the department's calendar."""
        periods = await self.list_periods(member.organization_id, member.id)
        tz = await resolve_scheduling_timezone(self.db, member.organization_id)
        return service_since(member, periods, today_in(tz), tz)

    async def service_since_by_user(
        self, organization_id: str, members: Sequence[User]
    ) -> Dict[str, Optional[date]]:
        """``service_since`` for every listed member, stints in one query."""
        grouped = await self.periods_by_user(organization_id, [m.id for m in members])
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        today = today_in(tz)
        return {
            str(m.id): service_since(m, grouped.get(str(m.id), []), today, tz)
            for m in members
        }

    async def get_rejoin_default(self, organization_id: str) -> RejoinServiceCredit:
        result = await self.db.execute(
            select(Organization.settings).where(Organization.id == str(organization_id))
        )
        return resolve_rejoin_credit(result.scalar_one_or_none())

    # ------------------------------------------------------------------
    # Lifecycle hooks -- called inside the status-change transaction
    # ------------------------------------------------------------------

    async def record_separation(
        self,
        member: User,
        separation_status: UserStatus,
        on_date: date,
        created_by: Optional[str],
        *,
        officer_dated: bool = False,
    ) -> Optional[MemberServicePeriod]:
        """Close the member's current stint as of ``on_date``.

        Does not commit; the caller's status change and this write land
        together or not at all.

        ``officer_dated`` means an officer typed ``on_date``. A date before the
        stint began is then refused rather than clamped: the clamp exists for
        the default of today against a hire date set in the future, and
        silently moving a date somebody entered would record a separation they
        never asked for. Raises ValueError for such a date.

        The caller must hold the member row's lock (Pitfall #27). The stints
        are read with a locking read as well: under REPEATABLE READ a plain
        SELECT answers from the transaction's first snapshot, so a second
        drop that waited on the member lock would still see no stints and
        write a second stint from hire -- counting the service twice.
        """
        periods = await self.list_periods(
            member.organization_id, member.id, for_update=True
        )
        open_periods = [p for p in periods if p.end_date is None]
        if open_periods:
            current = open_periods[-1]
            start = current.start_date or member.hire_date
            if officer_dated and start and on_date < start:
                raise ValueError(
                    f"The effective date cannot be before the member's current "
                    f"service began ({start.isoformat()})."
                )
            current.end_date = max(on_date, start) if start else on_date
            current.separation_status = separation_status.value
            return current
        if periods:
            # Every stint is already closed -- an officer entered this history
            # by hand. There is nothing open to close, and inventing a stint
            # would double-count time they already accounted for.
            return None
        if officer_dated and member.hire_date and on_date < member.hire_date:
            raise ValueError(
                f"The effective date cannot be before the member's hire date "
                f"({member.hire_date.isoformat()})."
            )
        period = MemberServicePeriod(
            organization_id=str(member.organization_id),
            user_id=str(member.id),
            start_date=None,
            end_date=on_date,
            separation_status=separation_status.value,
            counts_toward_service=True,
            created_by=created_by,
        )
        self.db.add(period)
        return period

    async def undo_separation(
        self, member: User, separation_status: UserStatus
    ) -> Optional[MemberServicePeriod]:
        """Reopen the stint a mistaken drop closed, as if it never happened.

        The reverse of :meth:`record_separation` for the undo-drop action
        (W15-3): the latest stint closed into ``separation_status`` gets its end
        and separation cleared, so the member's service runs on unbroken —
        unlike a rejoin, which opens a new stint and leaves a gap. Returns
        ``None`` when there is nothing to reopen (a stint is already open, or
        the history was entered by hand without one closed by this drop).

        Does not commit; the caller holds the member row's lock and changes
        the status in the same transaction.
        """
        periods = await self.list_periods(
            member.organization_id, member.id, for_update=True
        )
        reopened = _stint_closed_by(periods, separation_status)
        if reopened is None:
            return None
        reopened.end_date = None
        reopened.separation_status = None
        return reopened

    async def record_rejoin(
        self,
        member: User,
        rejoin_date: date,
        credit: Optional[RejoinServiceCredit],
        created_by: Optional[str],
        previous_service_end: Optional[date] = None,
        today: Optional[date] = None,
        returning_as: UserStatus = UserStatus.ACTIVE,
    ) -> MemberServicePeriod:
        """Open a new stint from ``rejoin_date``; apply the credit choice.

        Restarting at zero also takes away Life, which earlier service earned
        (owner decision 2026-12-26). They come back as Regular, or on
        probation when ``returning_as`` says so.

        Must run before the caller changes ``member.status``: a member with no
        recorded stints has their earlier service written here, and its end is
        inferred from the status they are leaving.

        ``previous_service_end`` corrects that inferred end. It is used only
        when no stints are recorded -- otherwise the recorded end stands and
        is edited in the service history instead.

        Raises ValueError for a date the history cannot hold.
        """
        tz = await resolve_scheduling_timezone(self.db, member.organization_id)
        today = today or today_in(tz)
        if rejoin_date > today:
            raise ValueError("The return date cannot be in the future.")
        credit = credit or await self.get_rejoin_default(member.organization_id)

        periods = await self.list_periods(
            member.organization_id, member.id, for_update=True
        )
        if any(p.end_date is None for p in periods):
            raise ValueError(
                "This member's service history still has a stint with no end "
                "date. Close it in their Service History before reinstating them."
            )

        if not periods and member.hire_date:
            end = previous_service_end or implicit_separation_date(member, today, tz)
            if end < member.hire_date:
                raise ValueError(
                    "The last day of previous service cannot be before the "
                    "member's hire date."
                )
            status_value = getattr(member.status, "value", member.status)
            prior = MemberServicePeriod(
                organization_id=str(member.organization_id),
                user_id=str(member.id),
                start_date=None,
                end_date=end,
                separation_status=(
                    status_value if status_value in SEPARATION_STATUS_VALUES else None
                ),
                counts_toward_service=True,
                created_by=created_by,
            )
            self.db.add(prior)
            periods = [prior]

        last_end = max((p.end_date for p in periods if p.end_date), default=None)
        if last_end and rejoin_date <= last_end:
            raise ValueError(
                f"The return date must be after the member's last day of "
                f"previous service ({last_end.isoformat()})."
            )

        if credit == RejoinServiceCredit.RESTART:
            for p in periods:
                p.counts_toward_service = False
            await self._remove_life(member, returning_as)

        # Nothing earlier is on file -- no stints and no hire date to infer one
        # from -- so this is the member's first stint and the hire date is its
        # start.
        is_first = not periods
        if is_first:
            member.hire_date = rejoin_date

        new_period = MemberServicePeriod(
            organization_id=str(member.organization_id),
            user_id=str(member.id),
            start_date=None if is_first else rejoin_date,
            end_date=None,
            counts_toward_service=True,
            created_by=created_by,
        )
        self.db.add(new_period)
        return new_period

    async def _remove_life(self, member: User, returning_as: UserStatus) -> None:
        """Move a member who counts as Life back to the start of membership.

        A department tier set to count as Life is Life here too.

        Raises ValueError when the member's class was never recorded and their
        tier does not imply one: a standard standing over an unset class reads
        as operational, which would give them the crew's open seats.
        """
        settings = await self.db.scalar(
            select(Organization.settings).where(
                Organization.id == str(member.organization_id)
            )
        )
        ranks_as = ranks_as_from_tiers(configured_tiers(settings))
        if status_for_tier(member_standing(member), ranks_as) != MemberStatus.LIFE:
            return
        if effective_member_class(member.member_class, member.membership_type) is None:
            raise ValueError(
                "Restarting this member's service removes their Life status, and "
                "their member class has not been set. Set the class on Edit "
                "Member first, or continue their prior service."
            )
        # The standing has to agree with the account status the caller is about
        # to write: the flush moves a probationary account whose standing is
        # not probationary to active, undoing the officer's choice.
        member.member_status = (
            MemberStatus.PROBATIONARY
            if returning_as == UserStatus.PROBATIONARY
            else MemberStatus.REGULAR
        )
        member.membership_type = derive_membership_type(
            member.member_class, member.member_status
        )
        member.membership_type_changed_at = datetime.now(timezone.utc)

    # ------------------------------------------------------------------
    # Officer edits
    # ------------------------------------------------------------------

    async def check_hire_date_change(
        self,
        member: User,
        new_hire_date: Optional[date],
        today: Optional[date] = None,
    ) -> None:
        """Refuse a hire-date edit that would empty the stint starting on it.

        A stint stored with a NULL start begins on whatever ``hire_date`` says
        at read time, so moving the hire date moves that stint's start with it
        -- and ``_days`` floors a stint that ends before it starts at zero. A
        hire date moved past the stint's recorded end would therefore wipe
        that service out with no error anywhere. Onto the end is allowed: the
        last day counts as served, so that is a one-day stint, which
        ``_validate`` accepts too. Refused rather than
        adjusted: the officer either mistyped the date, or the stint's own end
        is what is wrong, and only they know which -- the Service History
        editor is where the stint's dates are corrected.

        A future date is refused for the same reason: a recorded stint has
        already started, and ``_validate`` refuses a future start. With no
        recorded stint it is allowed, for a member who has yet to join.

        The caller holds the member's row. Raises ValueError (-> 400). Does
        not write.
        """
        # A locking read, as in replace_periods: the caller waited for the
        # member's row, and its snapshot may predate a stint saved meanwhile.
        periods = await self.list_periods(
            member.organization_id, member.id, for_update=True
        )
        for p in periods:
            if p.start_date is not None:
                continue
            if new_hire_date is None:
                raise ValueError(
                    "This member's service history has a stint that starts on "
                    "their hire date, so the hire date cannot be cleared."
                )
            today = today or await resolve_org_today(self.db, member.organization_id)
            if new_hire_date > today:
                raise ValueError(
                    "This member's service history has a stint that starts on "
                    "their hire date, so the hire date cannot be in the future."
                )
            if p.end_date is not None and new_hire_date > p.end_date:
                raise ValueError(
                    "This member's service history has a stint that starts on "
                    f"their hire date and ends {p.end_date.isoformat()}, so the "
                    "hire date cannot be later than that. Correct the stint in "
                    "Service History if its end date is what is wrong."
                )

    async def replace_periods(
        self,
        member: User,
        items: Sequence[Mapping[str, Any]],
        created_by: Optional[str],
        today: Optional[date] = None,
        *,
        revision: Optional[str] = None,
        hire_date_read: Optional[date] = None,
    ) -> List[MemberServicePeriod]:
        """Replace the member's whole stint list with ``items``, atomically.

        A full replacement rather than per-row edits, because a member with no
        stored stints still has one -- the stint implied by ``hire_date``, which
        has no row to edit. Correcting it and adding the earlier stint it
        overlaps would otherwise take two writes, the first of which is
        invalid on its own. Validated as a set, the history is never saved
        half-corrected.

        Each item carries every field (``start_date`` None meaning the hire
        date as it stands now). The earliest stint of the saved list is the
        member's first, so ``member.hire_date`` moves to its start. An item with an ``id`` updates that stint, one without creates
        one, and a stored stint not listed is deleted. An empty list removes
        the recorded history, and service falls back to ``hire_date``.
        ``revision`` is the ``history_revision`` the list was edited from; a
        history changed since is refused. ``hire_date_read``, read along with
        it, is the hire date the editor was shown: a save that would move a
        hire date changed since is refused too.
        Does not commit.
        """
        today = today or await resolve_org_today(self.db, member.organization_id)
        # A locking read: the caller holds the member's row, and the stints
        # must be the ones a status change committed, not this request's
        # snapshot. Otherwise one it added is neither kept nor deleted.
        existing = await self.list_periods(
            member.organization_id, member.id, for_update=True
        )
        if revision is not None and revision != history_revision(existing):
            raise ValueError(STALE_HISTORY_MESSAGE)
        by_id = {str(p.id): p for p in existing}

        kept: List[MemberServicePeriod] = []
        for item in items:
            period_id = item.get("id")
            hire_linked = item.get("start_date") is None
            if period_id:
                period = by_id.get(str(period_id))
                if period is None:
                    raise ValueError("A listed service stint does not exist.")
                # The editor sends no start for the stint it loaded as the
                # first. Earlier service added since has made another stint the
                # first, and starting this one on the hire date now would
                # credit the time away between the two.
                if hire_linked and period.start_date is not None:
                    raise ValueError(STALE_HISTORY_MESSAGE)
            else:
                if hire_linked and existing:
                    raise ValueError(STALE_HISTORY_MESSAGE)
                period = MemberServicePeriod(
                    organization_id=str(member.organization_id),
                    user_id=str(member.id),
                    created_by=created_by,
                )
            period.start_date = item.get("start_date")
            period.end_date = item.get("end_date")
            period.counts_toward_service = bool(item.get("counts_toward_service", True))
            period.separation_status = item.get("separation_status")
            period.notes = item.get("notes")
            kept.append(period)

        self._validate(member, kept, today)
        previous_hire_date = member.hire_date
        self._anchor_first_stint(member, kept)
        # The first stint's start is stored on the member, so the revision
        # cannot see it change. A list that leaves the hire date alone is fine
        # whatever it was read with.
        if (
            revision is not None
            and member.hire_date != previous_hire_date
            and previous_hire_date != hire_date_read
        ):
            raise ValueError(STALE_HISTORY_MESSAGE)

        kept_ids = {str(p.id) for p in kept if p.id}
        for period in existing:
            if str(period.id) not in kept_ids:
                await self.db.delete(period)
        for period in kept:
            if not period.id:
                self.db.add(period)
        return kept

    @staticmethod
    def _anchor_first_stint(
        member: Any, periods: Sequence[MemberServicePeriod]
    ) -> None:
        """Make the earliest stint start on the hire date, moving the hire date.

        Runs after ``_validate``, which leaves every stint with a start: its
        own, or the hire date when that is on file. The stint that was linked
        to the hire date is pinned to the date it had before the link moves,
        or adding earlier service would drag it back as well.
        """
        if not periods:
            return
        for p in periods:
            if p.start_date is None:
                p.start_date = member.hire_date
        first = min(periods, key=lambda p: p.start_date or date.max)
        member.hire_date = first.start_date
        first.start_date = None

    @staticmethod
    def _validate(
        member: Any,
        periods: Sequence[MemberServicePeriod],
        today: date,
    ) -> None:
        hire_date = getattr(member, "hire_date", None)

        hire_linked = [p for p in periods if p.start_date is None]
        if len(hire_linked) > 1:
            raise ValueError("Only one service stint can start on the hire date.")
        if hire_linked and hire_date is None:
            raise ValueError(
                "This member has no hire date on file, so every stint needs a "
                "start date."
            )

        for p in periods:
            start = p.start_date or hire_date
            if start and start > today:
                raise ValueError("A service stint cannot start in the future.")
            if p.end_date and p.end_date > today:
                raise ValueError("A service stint cannot end in the future.")
            if start and p.end_date and p.end_date < start:
                raise ValueError("A service stint cannot end before it starts.")
            if (
                p.separation_status is not None
                and p.separation_status not in SEPARATION_STATUS_VALUES
            ):
                raise ValueError(
                    "How a stint ended must be one of: "
                    + ", ".join(sorted(SEPARATION_STATUS_VALUES))
                )
            if p.end_date is None and p.separation_status is not None:
                raise ValueError(
                    "Only a stint with an end date can record how it ended."
                )

        open_periods = [p for p in periods if p.end_date is None]
        if len(open_periods) > 1:
            raise ValueError("A member can have only one stint without an end date.")
        if open_periods and is_separated(member.status):
            raise ValueError(
                "This member is not currently serving, so every stint needs an "
                "end date."
            )
        if periods and not open_periods and not is_separated(member.status):
            raise ValueError(
                "This member is currently serving, so their current stint must "
                "have no end date."
            )

        spans: List[tuple[date, date]] = []
        for p in periods:
            span_start = p.start_date or hire_date
            if span_start is not None:
                spans.append((span_start, p.end_date or today))
        spans.sort(key=lambda s: s[0])
        for (_a_start, a_end), (b_start, _b_end) in zip(spans, spans[1:]):
            if b_start <= a_end:
                raise ValueError(
                    f"Service stints cannot overlap: one runs to "
                    f"{a_end.isoformat()} and the next starts "
                    f"{b_start.isoformat()}."
                )
