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
from typing import Any, Dict, Optional, Sequence, Tuple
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


def counted_from(member: Any, periods: Sequence[MemberServicePeriod]) -> Optional[date]:
    """The first day of the member's service that counts, if anyone knows it."""
    hire_date: Optional[date] = member.hire_date
    if not periods:
        return hire_date
    starts = [
        start
        for start in (
            p.start_date or hire_date for p in periods if p.counts_toward_service
        )
        if start is not None
    ]
    return min(starts, default=None)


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
        # The Hours Board reads evaluation figures, which read the voting
        # check in membership_tier_service, which reads this module.
        from app.services.hours_board_service import EARLIEST_START, HoursBoardService

        since = counted_from(member, periods) or EARLIEST_START
        kept = self._kept.get(str(member.id))
        # Keyed on the start as well, so a corrected hire date is read afresh.
        if kept is not None and kept[0] == since.isoformat():
            return ServiceTotals(hours=float(kept[1]), calls=int(kept[2]))
        hours, calls = 0.0, 0
        if since <= today:
            hours, calls = await HoursBoardService(self.db).totals_between(
                organization_id, member, since, today, tz
            )
        self._kept[str(member.id)] = [since.isoformat(), hours, calls]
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
