"""The hours board: each member's hours and calls for a year, half, quarter
or month, in lists the department sets up (owner decisions 2026-12-16).

**Where the figures come from.** Every figure is the one an evaluation shows
for the same member and dates, read through
:meth:`EvaluationDataService.compute` rather than re-derived here (CLAUDE.md
pitfall #29), which in turn asks each module's own code: shift hours and calls
are the member's own hours page (finalized shifts, approved pre-shift work),
training hours the training module's completed records, admin hours the
approved entries, meetings the voting check's tally. A member credited with
calls while on call is an attendance row on the on-call shift, like any other.
Unlike an evaluation, the board measures the whole period: a leave of absence
does not remove days, because the board reports what a member did, not a rate
it grades.

**Who is on it.** Current members — signed in or on leave or suspended, but
not separated — filtered by each list. A department may also show members who
have since left, marked as former members; only those with something credited
in the period appear, so a board of last year does not fill with everyone who
ever resigned.

**Figures are kept for five minutes** (owner decision 2026-12-16). Working
out one member's figures reads every module's records, so a board of a whole
department is a few hundred queries; every member opening it at once, as they
do when the awards are announced, would repeat them all. The lists are kept
per department, period and settings for ``BOARD_CACHE_SECONDS`` in Redis, or
in this process when Redis is not connected, so a new credit can take that
long to show. Saving the settings changes the key, so a changed list shows
at once, and a member anonymized or deleted is taken off a kept board on the
next view. When several members open a board nobody has kept yet, one
request works it out and the rest wait for it: in this process by a lock per
key, and across workers by a short Redis claim when Redis is connected.

**Settings are written here only.** ``OrganizationService`` refuses the
``hours_board`` key, so the list filters are always checked against the
department's own classes, ranks and positions before they are stored.
"""

from __future__ import annotations

import asyncio
import copy
import hashlib
import secrets
import time
from collections import OrderedDict
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import date, timedelta
from typing import (
    Any,
    AsyncIterator,
    Awaitable,
    Callable,
    Dict,
    Iterable,
    List,
    Optional,
    Sequence,
    Tuple,
)

from loguru import logger
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.cache import cache_manager
from app.models.operational_rank import OperationalRank
from app.models.user import Organization, Position, User, UserStatus
from app.schemas.hours_board import (
    PERIOD_MONTHS,
    SETTINGS_KEY,
    TOTALLED_COLUMNS,
    HoursBoard,
    HoursBoardColumn,
    HoursBoardList,
    HoursBoardListResult,
    HoursBoardRow,
    HoursBoardSettings,
)
from app.services.evaluation_data_service import Coverage, EvaluationDataService
from app.services.member_service_history_service import SEPARATED_STATUSES
from app.utils.hours import round_hours_to_quarter, sum_hours_to_quarter
from app.utils.membership import MemberClass, effective_member_class
from app.utils.org_timezone import scheduling_timezone, today_in

#: May change the board's settings and see every list.
MANAGE_PERMISSIONS = ("settings.manage", "members.manage")
#: May see a list kept to leadership: the managers, and anyone who may
#: already read the department-wide hour reports.
LEADERSHIP_PERMISSIONS = MANAGE_PERMISSIONS + ("reports.view",)

#: Left the department, by the shared definition of time away
#: (``member_service_history_service.SEPARATED_STATUSES``), less ``archived``:
#: an archived account is one the department has put away, not a member who
#: served and left, so it is on neither side of the board.
FORMER_STATUSES = tuple(
    status
    for status in UserStatus
    if status in SEPARATED_STATUSES and status is not UserStatus.ARCHIVED
)
#: Still a member: may be back from leave, suspension or inactivity at any
#: time, and their work this period is theirs to be credited with.
CURRENT_STATUSES = tuple(
    status
    for status in UserStatus
    if status not in SEPARATED_STATUSES and status is not UserStatus.ARCHIVED
)

#: Kinds of position a list may filter on. ``system`` positions mirror ranks
#: and the baseline member grant; ranks are offered as their own filter.
OFFERED_POSITION_KINDS = ("office", "committee")

#: The evaluation data source each column reads.
_SOURCES: Dict[str, str] = {
    "shift_hours": "shifts.hours",
    "calls": "calls.responses",
    "external_hours": "shifts.external_hours",
    "training_hours": "training.hours",
    "admin_hours": "admin_hours.hours",
    "events_attended": "events.attended_count",
    "meetings_attended": "events.meeting_attendance_pct",
}
_COUNT_COLUMNS = frozenset({"calls", "events_attended", "meetings_attended"})

#: No department kept records before this, and the period arithmetic needs
#: room to step back a year from any date it accepts.
EARLIEST_START = date(1900, 1, 1)

#: The list a board switched on with none defined shows.
EVERYONE = HoursBoardList(id="all", name="All Members")

#: How long a computed board is reused (owner decision 2026-12-16).
BOARD_CACHE_SECONDS = 300
_CACHE_PREFIX = "hours_board:lists"

#: The in-process fallback when Redis is not connected. Capped, and stale
#: entries are dropped as it is used (CLAUDE.md pitfall #9).
_LOCAL_CACHE_MAX = 64
_local_cache: "OrderedDict[str, tuple[float, list]]" = OrderedDict()


def clear_board_cache() -> None:
    """Forget every board kept in this process."""
    _local_cache.clear()


def _board_cache_key(
    organization_id: str, start: date, settings: HoursBoardSettings, tz_name: str
) -> str:
    # The settings are part of the key, so a saved change to the lists,
    # columns or order is never answered from a board computed before it.
    digest = hashlib.sha256(
        f"{tz_name}|{settings.model_dump_json()}".encode()
    ).hexdigest()[:32]
    return f"{_CACHE_PREFIX}:{organization_id}:{start.isoformat()}:{digest}"


async def _cached_lists(key: str) -> Optional[List[HoursBoardListResult]]:
    stored: Optional[list] = None
    if cache_manager.is_connected:
        stored = await cache_manager.get(key)
    else:
        now = time.monotonic()
        for old in [k for k, (expires, _) in _local_cache.items() if expires <= now]:
            del _local_cache[old]
        entry = _local_cache.get(key)
        if entry is not None:
            stored = entry[1]
    if not isinstance(stored, list):
        return None
    try:
        return [HoursBoardListResult.model_validate(item) for item in stored]
    except ValidationError:
        # A board kept by an earlier release, in a shape this one no longer
        # reads: work it out again rather than fail the page.
        return None


async def _keep_lists(key: str, lists: List[HoursBoardListResult]) -> None:
    stored = [entry.model_dump(mode="json") for entry in lists]
    if cache_manager.is_connected:
        await cache_manager.set(key, stored, ttl=BOARD_CACHE_SECONDS)
        return
    _local_cache[key] = (time.monotonic() + BOARD_CACHE_SECONDS, stored)
    _local_cache.move_to_end(key)
    while len(_local_cache) > _LOCAL_CACHE_MAX:
        _local_cache.popitem(last=False)


#: A worker's claim on working out a board lapses after this, so a worker
#: that dies mid-way does not hold the others off for good.
_CLAIM_SECONDS = 120
#: How long a request waits for another worker's board before working it
#: out itself: no worse than having no cache at all.
_WAIT_SECONDS = 30.0
_POLL_SECONDS = 0.25
#: Claimed with no Redis: the lock in this process is the only coordination.
_LOCAL_CLAIM = "local"

#: One lock per board being worked out in this process, with the number of
#: requests holding or awaiting it. An entry lives only while it is in use,
#: so the map is bounded by the requests in flight.
_turns: Dict[str, Tuple[asyncio.Lock, int]] = {}


@asynccontextmanager
async def _turn(key: str) -> AsyncIterator[None]:
    lock, users = _turns.get(key, (asyncio.Lock(), 0))
    _turns[key] = (lock, users + 1)
    try:
        async with lock:
            yield
    finally:
        lock, users = _turns[key]
        if users <= 1:
            del _turns[key]
        else:
            _turns[key] = (lock, users - 1)


async def _claim(key: str) -> Optional[str]:
    """A token when this worker should work the board out; None when another
    worker already is."""
    client = cache_manager.redis_client if cache_manager.is_connected else None
    if client is None:
        return _LOCAL_CLAIM
    token = secrets.token_hex(8)
    try:
        taken = await client.set(f"{key}:claim", token, nx=True, ex=_CLAIM_SECONDS)
    except Exception as exc:
        logger.warning("Hours board claim unavailable: {}", type(exc).__name__)
        return _LOCAL_CLAIM
    return token if taken else None


async def _release(key: str, token: str) -> None:
    client = cache_manager.redis_client if cache_manager.is_connected else None
    if token == _LOCAL_CLAIM or client is None:
        return
    try:
        # Only our own claim: one that lapsed may since be another worker's.
        if await client.get(f"{key}:claim") == token:
            await client.delete(f"{key}:claim")
    except Exception as exc:
        logger.warning("Hours board claim not released: {}", type(exc).__name__)


async def _board_from_other_worker(key: str) -> Optional[List[HoursBoardListResult]]:
    """The board another worker is working out, once it is kept; None when
    that worker gives up or takes too long."""
    client = cache_manager.redis_client
    deadline = time.monotonic() + _WAIT_SECONDS
    while time.monotonic() < deadline:
        await asyncio.sleep(_POLL_SECONDS)
        found = await _cached_lists(key)
        if found is not None:
            return found
        try:
            if client is None or not await client.exists(f"{key}:claim"):
                return None
        except Exception:
            return None
    return None


async def _kept_or_worked_out(
    key: str, work_out: Callable[[], Awaitable[List[HoursBoardListResult]]]
) -> Tuple[List[HoursBoardListResult], bool]:
    """The kept board, or one worked out now; True when it was kept."""
    found = await _cached_lists(key)
    if found is not None:
        return found, True
    async with _turn(key):
        found = await _cached_lists(key)
        if found is not None:
            return found, True
        token = await _claim(key)
        if token is None:
            found = await _board_from_other_worker(key)
            if found is not None:
                return found, True
        try:
            lists = await work_out()
            await _keep_lists(key, lists)
        finally:
            if token is not None:
                await _release(key, token)
        return lists, False


# ------------------------------------------------------------------ periods


def _add_months(day: date, months: int) -> date:
    """``day`` moved by whole months. Safe because the start day is <= 28."""
    index = day.year * 12 + (day.month - 1) + months
    return date(index // 12, index % 12 + 1, day.day)


def period_start_for(settings: HoursBoardSettings, day: date) -> date:
    """The start of the board period that contains ``day``."""
    year_start = date(day.year, settings.period_start_month, settings.period_start_day)
    if year_start > day:
        year_start = date(
            day.year - 1, settings.period_start_month, settings.period_start_day
        )
    length = PERIOD_MONTHS[settings.period]
    start = year_start
    while _add_months(start, length) <= day:
        start = _add_months(start, length)
    return start


def period_end_for(settings: HoursBoardSettings, start: date) -> date:
    return _add_months(start, PERIOD_MONTHS[settings.period]) - timedelta(days=1)


# ----------------------------------------------------------------- settings


def read_settings(organization: Optional[Organization]) -> HoursBoardSettings:
    """The stored settings, or the switched-off default.

    A stored value the model cannot read degrades to the default rather than
    raising (CLAUDE.md pitfall #19): the board is then off, which is what a
    department sees before it sets one up, and the settings screen shows that.
    """
    raw = (getattr(organization, "settings", None) or {}).get(SETTINGS_KEY)
    if not isinstance(raw, dict):
        return HoursBoardSettings()
    try:
        return HoursBoardSettings.model_validate(raw)
    except ValidationError:
        logger.warning(
            "Stored hours board settings for organization {} are unreadable; "
            "treating the board as off",
            getattr(organization, "id", None),
        )
        return HoursBoardSettings()


def _member_matches(member: User, entry: HoursBoardList) -> bool:
    if entry.member_classes and (
        effective_member_class(member.member_class, member.membership_type)
        not in entry.member_classes
    ):
        return False
    if entry.ranks and (member.rank or "") not in entry.ranks:
        return False
    if entry.position_ids and not set(entry.position_ids).intersection(
        str(p.id) for p in member.positions
    ):
        return False
    return True


def _place_rows(rows: List[HoursBoardRow], column: str) -> None:
    """Number a ranked list, equal figures sharing a place (1, 2, 2, 4)."""
    previous: Any = object()
    place = 0
    for index, row in enumerate(rows, start=1):
        value = getattr(row, column)
        if value != previous:
            place = index
            previous = value
        row.place = place


@dataclass
class _Member:
    user: User
    name: str
    sort_name: str
    rank_label: Optional[str]
    former: bool


class HoursBoardService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def _organization(
        self, organization_id: str, for_update: bool = False
    ) -> Organization:
        query = select(Organization).where(Organization.id == organization_id)
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        org = (await self.db.execute(query)).scalar_one_or_none()
        if org is None:
            raise ValueError("Department not found")
        return org

    async def get_settings(self, organization_id: str) -> HoursBoardSettings:
        return read_settings(await self._organization(organization_id))

    async def _rank_names(
        self, organization_id: str, current: bool = False
    ) -> Dict[str, str]:
        query = (
            select(OperationalRank.rank_code, OperationalRank.display_name)
            .where(OperationalRank.organization_id == organization_id)
            .order_by(OperationalRank.sort_order, OperationalRank.display_name)
        )
        if current:
            # A locking read answers from the latest commit, not from the
            # snapshot the request's first read opened (pitfall #27).
            query = query.with_for_update(read=True)
        rows = (await self.db.execute(query)).all()
        return {code: name for code, name in rows}

    async def options(self, organization_id: str) -> Dict[str, Any]:
        """What each list's filters may choose from."""
        ranks = (
            await self.db.execute(
                select(OperationalRank.rank_code, OperationalRank.display_name)
                .where(
                    OperationalRank.organization_id == organization_id,
                    OperationalRank.is_active.is_(True),
                )
                .order_by(OperationalRank.sort_order, OperationalRank.display_name)
            )
        ).all()
        positions = (
            await self.db.execute(
                select(Position.id, Position.name)
                .where(
                    Position.organization_id == organization_id,
                    Position.kind.in_(OFFERED_POSITION_KINDS),
                )
                .order_by(Position.name)
            )
        ).all()
        return {
            "member_classes": list(MemberClass.ALL),
            "ranks": [{"code": code, "name": name} for code, name in ranks],
            "positions": [{"id": str(pid), "name": name} for pid, name in positions],
        }

    async def _validate_lists(
        self,
        organization_id: str,
        lists: Sequence[HoursBoardList],
        stored: Sequence[HoursBoardList] = (),
    ) -> None:
        """Refuse a class, rank or position the department does not have.

        Ranks may be retired ones: a list made for last year's ladder still
        reads last year's board correctly.

        A rank or position the list already held when it was saved is let
        through even once it has been deleted. Every save sends every list, so
        refusing it would block the whole section, the switch included, until
        somebody found and unticked a choice that no longer exists. It matches
        nobody, so keeping it never widens the list.
        """
        known_ranks = set(await self._rank_names(organization_id, current=True))
        stored_by_id = {entry.id: entry for entry in stored}
        wanted_positions = {p for entry in lists for p in entry.position_ids}
        found_positions: set[str] = set()
        if wanted_positions:
            found_positions = {
                str(pid)
                for pid in (
                    await self.db.execute(
                        select(Position.id).where(
                            Position.organization_id == organization_id,
                            Position.id.in_(wanted_positions),
                        )
                    )
                )
                .scalars()
                .all()
            }
        for entry in lists:
            previous = stored_by_id.get(entry.id)
            kept_ranks = set(previous.ranks) if previous else set()
            kept_positions = set(previous.position_ids) if previous else set()
            if set(entry.member_classes) - set(MemberClass.ALL):
                raise ValueError(
                    f'"{entry.name}" names a member class that does not exist.'
                )
            if set(entry.ranks) - known_ranks - kept_ranks:
                raise ValueError(
                    f'"{entry.name}" names a rank this department does not have.'
                )
            if set(entry.position_ids) - found_positions - kept_positions:
                raise ValueError(
                    f'"{entry.name}" names a position this department does not have.'
                )

    async def update_settings(
        self, organization_id: str, settings: HoursBoardSettings
    ) -> HoursBoardSettings:
        """Validate and store the whole section.

        The organization row is locked and the settings deep-copied: the whole
        JSON column is written back, so an unlocked read would revert a
        concurrent writer's other keys (pitfalls #12 and #27).

        The rank codes are then read current, after that lock. A rank rename
        takes the same organization lock before it locks the rank, so once
        this holds it any rename has committed and its new code is the one
        seen here; read from the request's snapshot instead, the old code
        would pass as a real rank and be written back over the rename.
        """
        org = await self._organization(organization_id, for_update=True)
        stored = read_settings(org)
        await self._validate_lists(organization_id, settings.lists, stored.lists)
        current = copy.deepcopy(org.settings or {})
        current[SETTINGS_KEY] = settings.model_dump(mode="json")
        org.settings = current
        await self.db.flush()
        return settings

    # -------------------------------------------------------------- board

    async def _members(
        self, organization_id: str, include_former: bool
    ) -> List[_Member]:
        statuses = CURRENT_STATUSES + (FORMER_STATUSES if include_former else ())
        users = (
            (
                await self.db.execute(
                    select(User)
                    .where(
                        User.organization_id == organization_id,
                        User.status.in_(statuses),
                        User.deleted_at.is_(None),
                        User.anonymized_at.is_(None),
                    )
                    .options(selectinload(User.positions))
                )
            )
            .scalars()
            .all()
        )
        rank_names = await self._rank_names(organization_id)
        members = []
        for user in users:
            members.append(
                _Member(
                    user=user,
                    name=user.display_name,
                    sort_name=f"{user.last_name or ''} {user.first_name or ''}".lower(),
                    rank_label=rank_names.get(user.rank or "", user.rank or None),
                    former=user.status in FORMER_STATUSES,
                )
            )
        return members

    async def _figures(
        self,
        organization_id: str,
        member: User,
        coverage: Coverage,
        columns: Iterable[str],
        tz: Any,
    ) -> Dict[str, Any]:
        wanted = set(columns)
        if "total_hours" in wanted:
            wanted.update(TOTALLED_COLUMNS)
        keys = [_SOURCES[c] for c in _SOURCES if c in wanted]
        computed = await EvaluationDataService(self.db).compute(
            organization_id, member, coverage, keys, tz
        )
        figures: Dict[str, Any] = {}
        for column, key in _SOURCES.items():
            if column not in wanted:
                continue
            entry = computed.get(key) or {}
            if column == "meetings_attended":
                # The tally reports a rate; the board shows the meetings, and
                # a period with none held is simply none attended.
                value: Any = int(entry.get("attended") or 0)
            elif column in _COUNT_COLUMNS:
                value = int(entry.get("value") or 0)
            else:
                value = round_hours_to_quarter(float(entry.get("value") or 0))
            figures[column] = value
        if "total_hours" in wanted:
            figures["total_hours"] = sum_hours_to_quarter(
                figures[c] for c in TOTALLED_COLUMNS if c in columns
            )
        return figures

    async def totals_between(
        self, organization_id: str, member: User, start: date, end: date, tz: Any
    ) -> Tuple[float, int]:
        """One member's total hours and calls from ``start`` to ``end``, as a
        board of those dates would show them."""
        figures = await self._figures(
            organization_id,
            member,
            Coverage(start=start, end=end, excluded=()),
            (*TOTALLED_COLUMNS, "total_hours", "calls"),
            tz,
        )
        return float(figures["total_hours"]), int(figures["calls"])

    async def board(
        self,
        organization_id: str,
        viewer_permissions: Sequence[str],
        can_manage: bool,
        start: Optional[date] = None,
    ) -> HoursBoard:
        """The board for the period starting ``start`` (default: today's).

        ``viewer_permissions`` are the leadership permissions the caller
        holds; a list kept to leadership is left out for anyone holding none.
        """
        org = await self._organization(organization_id)
        settings = read_settings(org)
        tz = scheduling_timezone(org)
        current = period_start_for(settings, today_in(tz))
        if start is None:
            start = current
        elif start < EARLIEST_START:
            raise ValueError("That period is too far back.")
        elif start > current:
            # Checked first: a far-future date would overflow the period
            # arithmetic below before it could be refused for what it is.
            raise ValueError("That period has not started yet.")
        elif period_start_for(settings, start) != start:
            raise ValueError("That date does not start one of the board's periods.")
        end = period_end_for(settings, start)
        previous = period_start_for(settings, start - timedelta(days=1))

        result = HoursBoard(
            enabled=settings.enabled,
            period=settings.period,
            period_start=start,
            period_end=end,
            previous_start=previous,
            next_start=None if start == current else end + timedelta(days=1),
            columns=settings.columns,
            order=settings.order,
            rank_by=settings.ranking_column(),
            ranking_style=settings.ranking_style,
            lists=[],
            can_manage=can_manage,
        )
        if not settings.enabled:
            return result

        visible = [
            entry
            for entry in (settings.lists or [EVERYONE])
            if entry.visibility == "members" or viewer_permissions
        ]
        if not visible:
            return result

        key = _board_cache_key(organization_id, start, settings, str(tz))
        computed, kept = await _kept_or_worked_out(
            key,
            lambda: self._list_results(organization_id, settings, start, end, tz),
        )
        if kept:
            computed = await self._without_removed_members(
                organization_id, settings, computed
            )
        result.lists = [
            entry
            for entry in computed
            if entry.visibility == "members" or viewer_permissions
        ]
        return result

    async def _without_removed_members(
        self,
        organization_id: str,
        settings: HoursBoardSettings,
        lists: List[HoursBoardListResult],
    ) -> List[HoursBoardListResult]:
        """A kept board less anyone anonymized or deleted since it was worked
        out. Anonymization is a privacy request, so it takes effect on the
        next view rather than when the kept board expires."""
        kept_ids = {row.user_id for entry in lists for row in entry.rows}
        if not kept_ids:
            return lists
        still_shown = set(
            (
                await self.db.execute(
                    select(User.id).where(
                        User.organization_id == organization_id,
                        User.id.in_(kept_ids),
                        User.deleted_at.is_(None),
                        User.anonymized_at.is_(None),
                    )
                )
            )
            .scalars()
            .all()
        )
        if still_shown >= kept_ids:
            return lists
        column: HoursBoardColumn = settings.ranking_column()
        results = []
        for entry in lists:
            rows = [row for row in entry.rows if row.user_id in still_shown]
            if settings.order == "ranked" and settings.ranking_style != "table":
                _place_rows(rows, column)
            results.append(entry.model_copy(update={"rows": rows}))
        return results

    async def _list_results(
        self,
        organization_id: str,
        settings: HoursBoardSettings,
        start: date,
        end: date,
        tz: Any,
    ) -> List[HoursBoardListResult]:
        """Every list on the board, leadership's included: the result is
        kept for every viewer, and each sees only the lists open to them."""
        lists = list(settings.lists or [EVERYONE])
        members = await self._members(organization_id, settings.include_former_members)
        wanted = [m for m in members if any(_member_matches(m.user, e) for e in lists)]
        coverage = Coverage(start=start, end=end, excluded=())
        rows: Dict[str, HoursBoardRow] = {}
        for member in wanted:
            figures = await self._figures(
                organization_id, member.user, coverage, settings.columns, tz
            )
            if member.former and not any(figures.values()):
                continue
            shown = {c: figures[c] for c in settings.columns}
            rows[member.user.id] = HoursBoardRow(
                user_id=member.user.id,
                name=member.name,
                rank=member.rank_label,
                former_member=member.former,
                **shown,
            )

        by_name = sorted(
            (m for m in wanted if m.user.id in rows), key=lambda m: m.sort_name
        )
        column: HoursBoardColumn = settings.ranking_column()
        results: List[HoursBoardListResult] = []
        for entry in lists:
            entry_rows = [
                rows[m.user.id].model_copy()
                for m in by_name
                if _member_matches(m.user, entry)
            ]
            if settings.order == "ranked":
                # A stable sort on the name order keeps equal figures by name.
                entry_rows.sort(key=lambda r: getattr(r, column) or 0, reverse=True)
                if settings.ranking_style != "table":
                    _place_rows(entry_rows, column)
            results.append(
                HoursBoardListResult(
                    id=entry.id,
                    name=entry.name,
                    visibility=entry.visibility,
                    rows=entry_rows,
                )
            )
        return results
