"""
When the built-in scheduler runs each task.

A task that repeats every few minutes or hours keeps a plain interval, counted
on the monotonic clock. A daily, weekly or monthly task runs at the set time in
its ``SCHEDULE`` cron entry, read on the department's timezone (owner decision,
2026-12-09). Counting 24 hours from startup instead moved every 06:20 job to
whatever hour the backend last restarted, which is how a screening booked for
tomorrow after a mid-afternoon run went unreminded.

At startup a set-time task whose time has already passed today runs once, in
case the backend was down when it was due; one whose time is still to come
waits for it, so a restart at 03:00 sends no reminders at 03:00. The day each
one last covered is recorded in Redis (``app.core.background_claim``), and a
worker that starts or takes over the claim applies it with
``apply_recorded_days``, so a task that did run today is not run again (owner
decision, CI2-11). Without Redis the startup rule alone applies.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import List, Mapping, Optional
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import Organization
from app.utils.org_timezone import timezone_named

# A task repeating at least this often is a cadence, not a time of day: its
# cron (``*/15 * * * *``) says how often, and it keeps its interval.
SET_TIME_MIN_INTERVAL_SECONDS = 86400

# Far enough back to find the 31st from any date (the longest run of months
# without one is two), with room to spare.
_SEARCH_DAYS = 400


@dataclass(frozen=True)
class SetTime:
    """A time of day, optionally on one weekday or one day of the month."""

    hour: int
    minute: int
    # Python's numbering: Monday is 0, Sunday is 6.
    weekday: Optional[int] = None
    day_of_month: Optional[int] = None

    @property
    def cadence(self) -> str:
        if self.weekday is not None:
            return "weekly"
        if self.day_of_month is not None:
            return "monthly"
        return "daily"

    def falls_on(self, day: date) -> bool:
        if self.weekday is not None:
            return day.weekday() == self.weekday
        if self.day_of_month is not None:
            return day.day == self.day_of_month
        return True


def _field(value: str, low: int, high: int, what: str) -> int:
    if not value.isdigit() or not low <= int(value) <= high:
        raise ValueError(f"{what} must be a number from {low} to {high}, not {value!r}")
    return int(value)


def parse_set_time(cron: str) -> SetTime:
    """Read ``M H * * *``, ``M H * * D`` or ``M H D * *``.

    Anything else — a step, a range, a list, a month — is refused rather than
    guessed at: every long-cadence task in ``SCHEDULE`` uses one of these three
    shapes, and a test holds new ones to them.
    """
    parts = cron.split()
    if len(parts) != 5:
        raise ValueError(f"expected five cron fields, got {cron!r}")
    minute_s, hour_s, dom_s, month_s, dow_s = parts
    minute = _field(minute_s, 0, 59, "the minute")
    hour = _field(hour_s, 0, 23, "the hour")
    if month_s != "*":
        raise ValueError(f"a set month is not supported: {cron!r}")
    if dom_s != "*" and dow_s != "*":
        raise ValueError(f"a day of the month and a weekday together: {cron!r}")
    if dow_s != "*":
        # Cron counts Sunday as 0 or 7 and Monday as 1.
        cron_weekday = _field(dow_s, 0, 7, "the weekday")
        return SetTime(hour, minute, weekday=(cron_weekday - 1) % 7)
    if dom_s != "*":
        return SetTime(hour, minute, day_of_month=_field(dom_s, 1, 31, "the day"))
    return SetTime(hour, minute)


def latest_slot(set_time: SetTime, now: datetime) -> datetime:
    """The most recent occurrence of ``set_time`` at or before ``now``, in
    ``now``'s timezone.

    A time that falls in the spring-forward gap is kept on its own day (zoneinfo
    reads it with the offset in force before the change, an hour later in wall
    terms), and one that happens twice in autumn is its first occurrence, so it
    is one slot, not two.
    """
    tz = now.tzinfo
    now_utc = now.astimezone(timezone.utc)
    day = now.date()
    for _ in range(_SEARCH_DAYS):
        if set_time.falls_on(day):
            candidate = datetime.combine(
                day, time(set_time.hour, set_time.minute), tzinfo=tz
            )
            if candidate.astimezone(timezone.utc) <= now_utc:
                return candidate
        day -= timedelta(days=1)
    raise ValueError(f"no occurrence of {set_time} in the last {_SEARCH_DAYS} days")


@dataclass
class TimetableEntry:
    name: str
    interval: int
    set_time: Optional[SetTime]
    # Monotonic seconds of the last run, for an interval task.
    last_run: Optional[float] = None
    # The department's calendar day of the slot the last run covered, for a
    # set-time task. A day, not an instant: after the department's timezone
    # changes, yesterday's slot recomputed on the new clock is still
    # yesterday's, though it falls at another UTC hour, so it neither runs
    # again early nor makes today's wait beyond its set time.
    last_slot_day: Optional[date] = None

    def is_due(self, now_monotonic: float, now_local: datetime) -> bool:
        if self.set_time is None:
            return (
                self.last_run is None or now_monotonic - self.last_run >= self.interval
            )
        if self.last_slot_day is None:
            return True
        return latest_slot(self.set_time, now_local).date() > self.last_slot_day

    def mark_run(self, now_monotonic: float, now_local: datetime) -> None:
        if self.set_time is None:
            self.last_run = now_monotonic
        else:
            self.last_slot_day = latest_slot(self.set_time, now_local).date()


def build_timetable(
    intervals: Mapping[str, int],
    schedule: Mapping[str, Mapping[str, object]],
    started_at: datetime,
) -> List[TimetableEntry]:
    """One entry per task in ``intervals``, in its order.

    ``started_at`` is the department's local time at startup. It decides which
    set-time tasks catch up now: those whose latest slot fell today.
    """
    entries: List[TimetableEntry] = []
    for name, interval in intervals.items():
        set_time = _set_time_for(name, interval, schedule.get(name))
        entries.append(TimetableEntry(name=name, interval=interval, set_time=set_time))
    rebase_timetable(entries, started_at)
    return entries


def rebase_timetable(entries: List[TimetableEntry], now_local: datetime) -> None:
    """Apply the startup rule as of ``now_local``.

    Called at startup and each time this worker wins the scheduler claim. A
    standby worker built its timetable when it started, and the slots that
    passed while another worker held the claim are not owed to it: a slot
    before today counts as done, and today's runs now only if its time has
    passed and this worker has not run it. Interval tasks are left alone.
    """
    for entry in entries:
        if entry.set_time is None:
            continue
        slot = latest_slot(entry.set_time, now_local)
        if slot.date() == now_local.date():
            continue
        # Its time has not come yet today (or this is not its day): count the
        # last slot as done and wait for the next one.
        if entry.last_slot_day is None or slot.date() > entry.last_slot_day:
            entry.last_slot_day = slot.date()


def apply_recorded_days(
    entries: List[TimetableEntry], recorded: Mapping[str, date]
) -> None:
    """Count the slots another worker, or this one before a restart, has run."""
    for entry in entries:
        day = recorded.get(entry.name)
        if entry.set_time is None or day is None:
            continue
        if entry.last_slot_day is None or day > entry.last_slot_day:
            entry.last_slot_day = day


def _set_time_for(
    name: str, interval: int, entry: Optional[Mapping[str, object]]
) -> Optional[SetTime]:
    if interval < SET_TIME_MIN_INTERVAL_SECONDS:
        return None
    cron = entry.get("cron") if entry else None
    if not isinstance(cron, str):
        logger.warning(
            "Scheduled task {} has no cron entry in SCHEDULE; it repeats every "
            "{} seconds from startup instead of at a set time",
            name,
            interval,
        )
        return None
    try:
        return parse_set_time(cron)
    except ValueError as exc:
        logger.error(
            "Scheduled task {} has an unreadable cron {!r} ({}); it repeats "
            "every {} seconds from startup instead of at a set time",
            name,
            cron,
            exc,
            interval,
        )
        return None


async def department_timezone(db: AsyncSession, fallback: ZoneInfo) -> ZoneInfo:
    """The department's timezone, for reading set times.

    One department per installation (owner policy, 2026-11-01); where an older
    install holds more than one, the first created is the department. The
    database being unreachable keeps ``fallback`` — the last answer — rather
    than moving every set time to the default zone for the length of an outage.
    """
    try:
        result = await db.execute(
            select(Organization.timezone)
            .order_by(Organization.created_at, Organization.id)
            .limit(1)
        )
        return timezone_named(result.scalar_one_or_none())
    except Exception as exc:
        logger.warning(
            "Could not read the department's timezone for the scheduler ({}); "
            "keeping {}",
            type(exc).__name__,
            fallback.key,
        )
        return fallback
