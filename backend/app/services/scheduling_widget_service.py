"""Scoped, timezone-correct summaries for scheduling dashboard widgets."""

from __future__ import annotations

from collections import Counter
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.training import (
    AssignmentStatus,
    Shift,
    ShiftAssignment,
    ShiftStatus,
    SwapRequestStatus,
    TimeOffStatus,
)
from app.models.user import Organization
from app.services.scheduling_service import (
    SchedulingService,
    closeout_backlog_criteria,
)
from app.services.shift_scope import MAX_SCOPE_WINDOW_DAYS, shift_in_window
from app.utils.positions import normalize_stored_positions, training_seat_tokens

MAX_WIDGET_WINDOW_DAYS = MAX_SCOPE_WINDOW_DAYS
# More pending requests than any department has waiting at once.
REQUEST_LIMIT = 1000
ACTIVE_ASSIGNMENTS = {
    AssignmentStatus.ASSIGNED.value,
    AssignmentStatus.CONFIRMED.value,
}


def _as_utc(value: datetime) -> datetime:
    """Normalize MySQL's timezone-naive UTC datetimes for safe comparisons."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def organization_window(
    timezone_name: str, start: date, end: date
) -> tuple[datetime, datetime]:
    """Return UTC instants bounding inclusive organization-local calendar dates."""
    try:
        zone = ZoneInfo(timezone_name)
    except ZoneInfoNotFoundError:
        zone = ZoneInfo("America/New_York")
    local_start = datetime.combine(start, time.min, tzinfo=zone)
    local_end = datetime.combine(end + timedelta(days=1), time.min, tzinfo=zone)
    return local_start.astimezone(timezone.utc), local_end.astimezone(timezone.utc)


def _is_trainee(shift: Shift | None, assignment: ShiftAssignment) -> bool:
    """Whether ``assignment`` holds one of ``shift``'s training seats.

    A crew seat the shift itself lists under the same name is the crew seat,
    as ``SchedulingService.training_seat_on_shift`` decides.
    """
    if shift is None:
        return False
    tokens = {
        token.casefold()
        for token in training_seat_tokens(getattr(shift, "training_positions", None))
    }
    if not tokens:
        return False
    position = assignment.position
    seat = str(getattr(position, "value", position) or "").strip().casefold()
    if seat not in tokens:
        return False
    crew = normalize_stored_positions(shift.positions)
    return not (
        isinstance(crew, list)
        and any(
            str(slot.get("position") or "").strip().casefold() == seat
            for slot in crew
            if isinstance(slot, dict)
        )
    )


class SchedulingWidgetService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def summarize(
        self,
        organization_id: str,
        start: date,
        end: date,
        platoon: str | None = None,
        shift_type: str | None = None,
        position: str | None = None,
    ) -> dict:
        org = await self.db.get(Organization, organization_id)
        timezone_name = (org.timezone if org else None) or "America/New_York"
        module_settings = ((org.settings or {}).get("modules", {})) if org else {}
        scheduling_enabled = module_settings.get("scheduling", True) is not False
        window_start, window_end = organization_window(timezone_name, start, end)
        if not scheduling_enabled:
            return self._empty(timezone_name, window_start, window_end, False)

        query = select(Shift).where(
            Shift.organization_id == organization_id,
            Shift.status == ShiftStatus.SCHEDULED.value,
            shift_in_window(window_start, window_end),
        )
        if platoon:
            query = query.where(Shift.platoon == platoon)
        shifts = list((await self.db.execute(query)).scalars().all())
        if shift_type:
            shifts = [
                shift
                for shift in shifts
                if isinstance(shift.activities, dict)
                and shift.activities.get("shift_type") == shift_type
            ]
        shift_ids = [shift.id for shift in shifts]
        on_shifts: list[ShiftAssignment] = []
        assignments: list[ShiftAssignment] = []
        if shift_ids:
            assignment_query = select(ShiftAssignment).where(
                ShiftAssignment.organization_id == organization_id,
                ShiftAssignment.shift_id.in_(shift_ids),
            )
            on_shifts = list(
                (
                    await self.db.execute(
                        assignment_query.order_by(ShiftAssignment.created_at)
                    )
                )
                .scalars()
                .all()
            )
            assignments = [
                item for item in on_shifts if not position or item.position == position
            ]

        by_shift = Counter(
            str(item.shift_id)
            for item in assignments
            if item.assignment_status in ACTIVE_ASSIGNMENTS
        )
        today_start, today_end = organization_window(timezone_name, start, start)
        today_staffing = sum(
            by_shift[str(shift.id)]
            for shift in shifts
            if _as_utc(shift.start_time) < today_end
            and _as_utc(shift.end_time or shift.start_time) > today_start
        )
        # The gap figures count crew only, as the shift list, calendar and
        # coverage report do (SCH2-65): a trainee is crew when they are cleared
        # for the crew seat they ride in. today_staffing above is a headcount
        # of who is on duty and keeps every trainee.
        shift_by_id = {str(shift.id): shift for shift in shifts}
        filling = await SchedulingService(self.db).trainee_crew_seats(
            organization_id,
            shifts,
            [a for a in on_shifts if a.assignment_status in ACTIVE_ASSIGNMENTS],
        )
        crew_by_shift = Counter(
            str(item.shift_id)
            for item in on_shifts
            if item.assignment_status in ACTIVE_ASSIGNMENTS
            and (not position or filling.get(str(item.id), item.position) == position)
            and (
                str(item.id) in filling
                or not _is_trainee(shift_by_id.get(str(item.shift_id)), item)
            )
        )
        held = Counter(
            (
                str(item.shift_id),
                str(filling.get(str(item.id), item.position) or "").casefold(),
            )
            for item in on_shifts
            if item.assignment_status in ACTIVE_ASSIGNMENTS
        )
        gaps = 0
        open_slots = 0
        for shift in shifts:
            normalized_positions = normalize_stored_positions(shift.positions)
            required_positions = (
                [
                    slot
                    for slot in normalized_positions
                    if slot.get("required", True)
                    and (not position or slot.get("position") == position)
                ]
                if isinstance(normalized_positions, list)
                else []
            )
            # Seat by seat, as open shifts are found: somebody in an optional
            # seat does not cover a required one that is empty.
            needed = Counter(
                str(slot.get("position") or "").casefold()
                for slot in required_positions
            )
            missing = sum(
                max(count - held[(str(shift.id), name)], 0)
                for name, count in needed.items()
            )
            if not position:
                missing = max(
                    missing, (shift.min_staffing or 0) - crew_by_shift[str(shift.id)]
                )
            open_slots += missing
            gaps += int(missing > 0 and _as_utc(shift.start_time) >= today_end)

        pending = await self._waiting_on_officers(
            organization_id,
            {str(shift_id) for shift_id in shift_ids},
            start,
            end,
            # Only a platoon, type or position filter narrows whose time off
            # counts; without one every request in the window does.
            (
                {str(item.user_id) for item in assignments}
                if platoon or shift_type or position
                else None
            ),
        )
        # The whole backlog, not the window: a shift from last week that was
        # never closed out is the one that most needs somebody.
        backlog = (
            select(func.count())
            .select_from(Shift)
            .where(
                closeout_backlog_criteria(
                    organization_id,
                    (org.settings or {}) if org else {},
                    datetime.now(timezone.utc),
                )
            )
        )
        if platoon:
            backlog = backlog.where(Shift.platoon == platoon)
        incomplete = (await self.db.execute(backlog)).scalar() or 0
        loads = Counter(
            str(item.user_id)
            for item in assignments
            if item.assignment_status in ACTIVE_ASSIGNMENTS
        )
        imbalance = (max(loads.values()) - min(loads.values())) if len(loads) > 1 else 0
        return {
            "timezone": timezone_name,
            "window_start": window_start,
            "window_end": window_end,
            "today_staffing": today_staffing,
            "future_coverage_gaps": gaps,
            "open_slots": open_slots,
            "pending_staffing_changes": pending,
            "incomplete_closeouts": incomplete,
            "workload_imbalance": imbalance,
            "scheduling_enabled": True,
        }

    async def _waiting_on_officers(
        self,
        organization_id: str,
        shift_ids: set[str],
        start: date,
        end: date,
        member_ids: set[str] | None,
    ) -> int:
        """Swap and time-off requests in the window that await an officer.

        Read through the officers' own lists, so the tile counts what the
        Requests tab it opens shows.
        """
        service = SchedulingService(self.db)
        swaps, _ = await service.get_swap_requests(
            organization_id, status=SwapRequestStatus.PENDING, limit=REQUEST_LIMIT
        )
        time_off, _ = await service.get_time_off_requests(
            organization_id, status=TimeOffStatus.PENDING, limit=REQUEST_LIMIT
        )
        return sum(
            str(swap.offering_shift_id) in shift_ids
            or str(swap.requesting_shift_id) in shift_ids
            for swap in swaps
        ) + sum(
            item.start_date <= end
            and item.end_date >= start
            and (member_ids is None or str(item.user_id) in member_ids)
            for item in time_off
        )

    @staticmethod
    def _empty(timezone_name, window_start, window_end, enabled) -> dict:
        return {
            "timezone": timezone_name,
            "window_start": window_start,
            "window_end": window_end,
            "today_staffing": 0,
            "future_coverage_gaps": 0,
            "open_slots": 0,
            "pending_staffing_changes": 0,
            "incomplete_closeouts": 0,
            "workload_imbalance": 0,
            "scheduling_enabled": enabled,
        }
