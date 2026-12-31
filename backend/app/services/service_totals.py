"""Every hour and call a member has been credited with, for the tiers that ask.

The figures are the Hours Board's (CLAUDE.md pitfall #29), over the member's
whole service instead of one period: its Total Hours (shift, training and
administrative) and its Calls. Service that does not count toward tenure
(a member brought back "from zero") does not count here either.
"""

import time
from collections import OrderedDict
from dataclasses import dataclass
from datetime import date
from typing import Any, Dict, List, Optional, Sequence, Tuple
from zoneinfo import ZoneInfo

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cache import cache_manager
from app.models.user import MemberServicePeriod, User

_CACHE_PREFIX = "service_totals"
_CACHE_SECONDS = 300
#: The in-process fallback when Redis is not connected, one entry a
#: department. Capped, and stale entries are dropped as it is used (pitfall #9).
_LOCAL_CACHE_MAX = 64
_local_cache: "OrderedDict[str, Tuple[float, Dict[str, Any]]]" = OrderedDict()


@dataclass(frozen=True)
class ServiceTotals:
    hours: float
    calls: int


def clear_totals_cache() -> None:
    """Forget every total kept in this process."""
    _local_cache.clear()


def counted_stretches(
    member: Any, periods: Sequence[MemberServicePeriod], today: date
) -> List[Tuple[date, date]]:
    """The member's service that counts, as first and last days, through today.

    A stint nobody knows the start of, or a member with no hire date and no
    stints, is taken from the earliest day the Hours Board reads. Stints cannot
    overlap (``member_service_history_service``), so no day is counted twice.
    """
    # The Hours Board reads evaluation figures, which read the voting check in
    # membership_tier_service, which reads this module.
    from app.services.hours_board_service import EARLIEST_START

    hire_date: Optional[date] = member.hire_date
    stints = (
        [
            (period.start_date or hire_date, period.end_date)
            for period in periods
            if period.counts_toward_service
        ]
        if periods
        else [(hire_date, None)]
    )
    stretches = (
        (start or EARLIEST_START, today if end is None else min(end, today))
        for start, end in stints
    )
    return sorted((start, end) for start, end in stretches if start <= end)


class ServiceTotalsReader:
    """Reads members' totals, each at most once in the reader's life."""

    def __init__(self, db: AsyncSession):
        self.db = db
        self._kept: Dict[str, Any] = {}
        self._added = False

    async def read(
        self,
        organization_id: str,
        member: User,
        periods: Sequence[MemberServicePeriod],
        today: date,
        tz: ZoneInfo,
    ) -> ServiceTotals:
        from app.services.hours_board_service import HoursBoardService

        stretches = counted_stretches(member, periods, today)
        # Keyed on the service as well, so a corrected date is read afresh.
        service = " ".join(f"{start}/{end}" for start, end in stretches)
        kept = self._kept.get(str(member.id))
        if kept is not None and kept[0] == service:
            return ServiceTotals(hours=float(kept[1]), calls=int(kept[2]))
        hours, calls = 0.0, 0
        for start, end in stretches:
            more_hours, more_calls = await HoursBoardService(self.db).totals_between(
                organization_id, member, start, end, tz
            )
            hours += more_hours
            calls += more_calls
        self._kept[str(member.id)] = [service, hours, calls]
        self._added = True
        return ServiceTotals(hours=hours, calls=calls)

    async def recall(self, organization_id: str, today: date) -> None:
        """Start from the totals read for this department in the last minutes."""
        key = self._key(organization_id, today)
        stored: Any = None
        if cache_manager.is_connected:
            stored = await cache_manager.get(key)
        else:
            now = time.monotonic()
            for old in [k for k, (ends, _) in _local_cache.items() if ends <= now]:
                del _local_cache[old]
            entry = _local_cache.get(key)
            stored = entry[1] if entry else None
        if isinstance(stored, dict):
            self._kept = {
                user_id: kept
                for user_id, kept in stored.items()
                if isinstance(kept, list) and len(kept) == 3
            }

    async def remember(self, organization_id: str, today: date) -> None:
        """Keep what was read. Nothing new means nothing to keep, so a figure
        that was only recalled lapses when it was going to."""
        if not self._added:
            return
        key = self._key(organization_id, today)
        if cache_manager.is_connected:
            await cache_manager.set(key, self._kept, ttl=_CACHE_SECONDS)
            return
        _local_cache[key] = (time.monotonic() + _CACHE_SECONDS, self._kept)
        _local_cache.move_to_end(key)
        while len(_local_cache) > _LOCAL_CACHE_MAX:
            _local_cache.popitem(last=False)

    @staticmethod
    def _key(organization_id: str, today: date) -> str:
        return f"{_CACHE_PREFIX}:{organization_id}:{today.isoformat()}"
