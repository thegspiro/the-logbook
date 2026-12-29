"""The billing periods of a dues schedule (owner decision 2026-12-23).

One schedule bills each member once per period: a quarterly schedule can be
generated again every quarter instead of being copied into a new one. The
schedule's due date is its first period's, and each later period falls due the
same number of months on.

A period is named by where its due day falls on the department's calendar
("2027", "2027-H1", "2027-Q2", "2027-03"), and that name is what
``uq_member_dues_schedule_user_period`` holds unique. It is not the due date
itself, so moving a schedule from 1 March to 15 March does not make the same
year billable a second time.
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Iterable, Optional
from zoneinfo import ZoneInfo

from app.models.finance import DuesFrequency
from app.utils.org_timezone import local_date, local_day_start_utc

MONTHS_IN_PERIOD = {
    DuesFrequency.ANNUAL: 12,
    DuesFrequency.SEMI_ANNUAL: 6,
    DuesFrequency.QUARTERLY: 3,
    DuesFrequency.MONTHLY: 1,
}

# Twenty years of a monthly schedule: past any real one, and a bound on a due
# date typed with the wrong century.
MAX_PERIODS = 240


@dataclass(frozen=True)
class DuesPeriod:
    key: str
    label: str
    due_date: datetime


def period_key(day: date, frequency: DuesFrequency | str) -> str:
    """The stored name of the period whose dues fall due on ``day``."""
    frequency = DuesFrequency(frequency)
    if frequency == DuesFrequency.MONTHLY:
        return f"{day.year:04d}-{day.month:02d}"
    if frequency == DuesFrequency.QUARTERLY:
        return f"{day.year:04d}-Q{(day.month - 1) // 3 + 1}"
    if frequency == DuesFrequency.SEMI_ANNUAL:
        return f"{day.year:04d}-H{1 if day.month <= 6 else 2}"
    return f"{day.year:04d}"


def period_label(day: date, frequency: DuesFrequency | str) -> str:
    """The same period in words, for the billing dialog."""
    frequency = DuesFrequency(frequency)
    if frequency == DuesFrequency.MONTHLY:
        return f"{calendar.month_name[day.month]} {day.year}"
    if frequency == DuesFrequency.QUARTERLY:
        return f"Quarter {(day.month - 1) // 3 + 1} of {day.year}"
    if frequency == DuesFrequency.SEMI_ANNUAL:
        return f"{'First' if day.month <= 6 else 'Second'} half of {day.year}"
    return str(day.year)


def months_after(day: date, months: int) -> date:
    """``day`` moved on by whole months, held to the month's last day."""
    index = day.year * 12 + day.month - 1 + months
    year, month = index // 12, index % 12 + 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def offered_periods(
    schedule: Any, billed: Iterable[str], today: date, tz: ZoneInfo
) -> list[DuesPeriod]:
    """The periods a treasurer may bill, oldest first.

    From the schedule's first period to whichever is later: the one after the
    last billed, or the first still to fall due. So a period already billed can
    be run again for members who joined since, a quarter nobody billed can be
    billed late, and no one is billed years ahead by accident.
    """
    billed = set(billed)
    first = local_date(schedule.due_date, tz)
    step = MONTHS_IN_PERIOD[DuesFrequency(schedule.frequency)]
    periods: list[DuesPeriod] = []
    last_billed = -1
    reached_today = False
    for index in range(MAX_PERIODS):
        # From the first day each time: stepping from the previous period
        # would turn 31 January into the 28th for the rest of the year.
        day = months_after(first, index * step)
        period = DuesPeriod(
            key=period_key(day, schedule.frequency),
            label=period_label(day, schedule.frequency),
            due_date=schedule.due_date if index == 0 else local_day_start_utc(day, tz),
        )
        periods.append(period)
        if period.key in billed:
            last_billed = index
        reached_today = reached_today or day >= today
        if reached_today and last_billed < index:
            break
    return periods


def suggested_period(
    periods: list[DuesPeriod], billed: Iterable[str], today: date, tz: ZoneInfo
) -> Optional[DuesPeriod]:
    """The period to offer first: the one being collected now.

    The last billed period until its due day passes, then the next. A schedule
    nobody has been billed under starts at its first period, which may already
    be past (dues entered late are billed as overdue).
    """
    billed = set(billed)
    done = [i for i, period in enumerate(periods) if period.key in billed]
    if not periods:
        return None
    if not done:
        return periods[0]
    last = done[-1]
    if local_date(periods[last].due_date, tz) < today and last + 1 < len(periods):
        return periods[last + 1]
    return periods[last]
