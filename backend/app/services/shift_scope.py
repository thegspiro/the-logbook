"""The staffing-tile scope: which shifts a dashboard tile is counting.

Each Scheduling Operations tile counts shifts in a window from the
department's today, optionally at one station, in one platoon or marked as
special operations. The tab the tile opens lists the same shifts, so the rule
is written once here, for the tiles and for the lists behind them (owner
decision 2026-12-22).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any, Optional

from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.training import (
    Shift,
    ShiftAssignment,
    ShiftCompletionReport,
    ShiftStatus,
    ShiftSwapRequest,
    ShiftTimeOff,
)
from app.utils.org_timezone import (
    local_day_start_utc,
    resolve_scheduling_timezone,
    today_in,
)

MAX_SCOPE_WINDOW_DAYS = 93

# How JSON writes the values Python treats as false, unquoted.
_FALSE_JSON_VALUES = ("null", "false", "0", "")


def shift_in_window(
    window_start: datetime, window_end: datetime
) -> ColumnElement[bool]:
    """A shift running at any point in the window.

    One with no end time counts from its start: compared on ``end_time``
    alone, NULL dropped every open-ended shift.
    """
    return and_(
        Shift.start_time < window_end,
        or_(
            Shift.end_time > window_start,
            and_(Shift.end_time.is_(None), Shift.start_time >= window_start),
        ),
    )


@dataclass(frozen=True)
class ShiftScope:
    """The filters a tile carries to the tab it opens. All optional."""

    station_id: Optional[str] = None
    platoon: Optional[str] = None
    special_operations: bool = False
    horizon_days: Optional[int] = None

    @property
    def names_shifts(self) -> bool:
        """Whether a filter describes the shift itself, not only its date."""
        return bool(self.station_id or self.platoon or self.special_operations)

    async def bind(
        self, db: AsyncSession, organization_id: Any
    ) -> Optional["BoundShiftScope"]:
        """Fix the scope to one department's today; ``None`` with no filter."""
        if not self.names_shifts and self.horizon_days is None:
            return None
        org_id = str(organization_id)
        window_days: Optional[tuple[date, date]] = None
        window: Optional[tuple[datetime, datetime]] = None
        if self.horizon_days is not None:
            zone = await resolve_scheduling_timezone(db, org_id)
            today = today_in(zone)
            window_days = (today, today + timedelta(days=self.horizon_days - 1))
            window = (
                local_day_start_utc(today, zone),
                local_day_start_utc(today + timedelta(days=self.horizon_days), zone),
            )
        return BoundShiftScope(self, org_id, window_days, window)


@dataclass(frozen=True)
class BoundShiftScope:
    scope: ShiftScope
    organization_id: str
    window_days: Optional[tuple[date, date]]
    window: Optional[tuple[datetime, datetime]]

    def shift_criteria(self) -> list[ColumnElement[bool]]:
        criteria: list[ColumnElement[bool]] = [
            Shift.organization_id == self.organization_id,
            # The tiles leave a cancelled shift out of every figure.
            Shift.status == ShiftStatus.SCHEDULED.value,
        ]
        if self.window:
            criteria.append(shift_in_window(*self.window))
        if self.scope.station_id:
            criteria.append(Shift.station_id == self.scope.station_id)
        if self.scope.platoon:
            criteria.append(Shift.platoon == self.scope.platoon)
        if self.scope.special_operations:
            criteria.append(
                func.json_unquote(
                    func.json_extract(Shift.activities, "$.special_operations")
                ).notin_(_FALSE_JSON_VALUES)
            )
        return criteria

    def swap_criterion(self) -> ColumnElement[bool]:
        """Swaps that give up or ask for a shift in scope."""
        shift_ids = select(Shift.id).where(*self.shift_criteria())
        return or_(
            ShiftSwapRequest.offering_shift_id.in_(shift_ids),
            ShiftSwapRequest.requesting_shift_id.in_(shift_ids),
        )

    def time_off_criterion(self) -> ColumnElement[bool]:
        """Time off overlapping the window.

        A request names dates, not a shift, so a station, platoon or
        special-operations filter keeps those whose member was rostered on such
        a shift within the dates asked for. Any roster status counts: approving
        the request is what releases the seat.
        """
        criteria: list[ColumnElement[bool]] = []
        if self.window_days:
            first, last = self.window_days
            criteria += [
                ShiftTimeOff.start_date <= last,
                ShiftTimeOff.end_date >= first,
            ]
        if self.scope.names_shifts:
            criteria.append(
                select(ShiftAssignment.id)
                .join(Shift, Shift.id == ShiftAssignment.shift_id)
                .where(
                    *self.shift_criteria(),
                    ShiftAssignment.organization_id == self.organization_id,
                    ShiftAssignment.user_id == ShiftTimeOff.user_id,
                    Shift.shift_date >= ShiftTimeOff.start_date,
                    Shift.shift_date <= ShiftTimeOff.end_date,
                )
                .correlate(ShiftTimeOff)
                .exists()
            )
        return and_(*criteria)

    def report_criterion(self) -> ColumnElement[bool]:
        """Reports about a shift in scope.

        A report filed without a scheduled shift has only a date, so it can
        match a window but never a station, platoon or special operation.
        """
        on_shift = ShiftCompletionReport.shift_id.in_(
            select(Shift.id).where(*self.shift_criteria())
        )
        if self.window_days is None or self.scope.names_shifts:
            return on_shift
        return or_(
            on_shift,
            and_(
                ShiftCompletionReport.shift_id.is_(None),
                ShiftCompletionReport.shift_date.between(*self.window_days),
            ),
        )
