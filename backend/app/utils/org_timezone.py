"""
One answer to "what timezone is this department in".

Scheduling reads the organization's timezone in several places — generating
shifts from a pattern's local start times, and deciding whether a stored UTC
start is a day or a night shift. Those have to agree: a service that falls
back to UTC while its neighbour falls back to a US Eastern default will call
the same 23:00Z row a day shift in one code path and a night shift in the
other, for exactly the organizations that never set a timezone.

The fallback is ``America/New_York`` because that is what shift generation has
always used, and generation writes real timestamps — changing it would move
existing departments' shift times.
"""

from datetime import date, datetime, time, timedelta, timezone
from typing import List, Optional, Tuple
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import Organization

DEFAULT_SCHEDULING_TIMEZONE = "America/New_York"

# For an emailed deadline. A ballot's close is read on phones that may sit in
# another zone than the department's, and "05:00 PM" with no zone is the
# member's guess; the abbreviation ("CDT") says whose clock it is (W50-68).
ZONED_DATE_TIME_FORMAT = "%B %d, %Y at %I:%M %p %Z"


def scheduling_timezone(organization: Optional[Organization]) -> ZoneInfo:
    """The organization's timezone, or the scheduling default."""
    return timezone_named(
        getattr(organization, "timezone", None) if organization else None
    )


def timezone_named(name: Optional[str]) -> ZoneInfo:
    """A stored timezone name as a zone, or the scheduling default."""
    try:
        return ZoneInfo(name or DEFAULT_SCHEDULING_TIMEZONE)
    except Exception:
        # A timezone typed into org settings by hand can be nonsense. Falling
        # back beats raising out of a scheduled task that would otherwise take
        # out the whole organization's shift generation.
        return ZoneInfo(DEFAULT_SCHEDULING_TIMEZONE)


def format_in_org_timezone(
    value: datetime,
    organization: Optional[Organization],
    fmt: str = "%B %d, %Y at %I:%M %p",
) -> str:
    """Render a stored timestamp as wall-clock time in the department's zone.

    Timestamps are stored as UTC, and MySQL hands some of them back naive, so
    a naive value is read as UTC rather than as local time. Emails have no
    browser to localize for the reader, so this is the only conversion an
    emailed time ever gets.
    """
    aware = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return aware.astimezone(scheduling_timezone(organization)).strftime(fmt)


def reporting_timezone(organization: Optional[Organization]) -> ZoneInfo:
    """The timezone a report's date range is read in: the department's, else UTC.

    Deliberately not ``scheduling_timezone``: that one falls back to
    America/New_York because changing it would move existing shift times. A
    report has no such history to protect, and an organization with no usable
    timezone is better served by UTC than by a guess (GF-24a, owner decision).
    """
    name = getattr(organization, "timezone", None) if organization else None
    if not name:
        return ZoneInfo("UTC")
    try:
        return ZoneInfo(name)
    except Exception:
        return ZoneInfo("UTC")


async def resolve_reporting_timezone(
    db: AsyncSession, organization_id: UUID | str
) -> ZoneInfo:
    """Load the organization and resolve its reporting timezone."""
    result = await db.execute(
        select(Organization).where(Organization.id == str(organization_id))
    )
    return reporting_timezone(result.scalar_one_or_none())


def local_range_utc(
    start: Optional[date], end: Optional[date], tz: ZoneInfo
) -> Tuple[Optional[datetime], Optional[datetime]]:
    """UTC bounds for an inclusive range of department-calendar days.

    Returns ``(start_inclusive, end_exclusive)``: compare ``>= start`` and
    ``< end``. The end is the next local midnight rather than 23:59:59.999999
    so a record stamped in the last microsecond of the day is not lost, and so
    a DST day of 23 or 25 hours is bounded by the calendar, not by arithmetic.
    Either side is ``None`` when its date is.
    """
    return (
        local_day_start_utc(start, tz) if start else None,
        local_day_start_utc(end + timedelta(days=1), tz) if end else None,
    )


async def resolve_local_range_utc(
    db: AsyncSession,
    organization_id: UUID | str,
    start: Optional[date],
    end: Optional[date],
) -> Tuple[Optional[datetime], Optional[datetime]]:
    """``local_range_utc`` in the organization's reporting timezone.

    An unbounded range needs no timezone, so nothing is loaded for it.
    """
    if start is None and end is None:
        return None, None
    tz = await resolve_reporting_timezone(db, organization_id)
    return local_range_utc(start, end, tz)


async def resolve_scheduling_timezone(
    db: AsyncSession, organization_id: UUID | str
) -> ZoneInfo:
    """Load the organization and resolve its scheduling timezone."""
    result = await db.execute(
        select(Organization).where(Organization.id == str(organization_id))
    )
    return scheduling_timezone(result.scalar_one_or_none())


def org_today(organization: Optional[Organization]) -> date:
    """Today's date on the department's calendar.

    ``date.today()`` is the server's date, and a container runs in UTC, which
    is already tomorrow for a US department every evening. Anything that
    counts days, picks "last month", or decides expired-versus-not has to ask
    the department's calendar instead.
    """
    return today_in(scheduling_timezone(organization))


def today_in(tz: ZoneInfo) -> date:
    """Today's date in ``tz``, for a caller that has already resolved it."""
    return datetime.now(tz).date()


async def resolve_org_today(db: AsyncSession, organization_id: UUID | str) -> date:
    """Load the organization and return today's date in its timezone."""
    return today_in(await resolve_scheduling_timezone(db, organization_id))


def local_day_start_utc(day: date, tz: ZoneInfo) -> datetime:
    """The UTC instant at which ``day`` begins on the department's calendar.

    A date filter against a UTC timestamp column has to be bounded by the
    department's midnight, not UTC's, or an evening row is filed under the
    next day.
    """
    return datetime.combine(day, time.min, tz).astimezone(timezone.utc)


def to_local(value: datetime, tz: ZoneInfo) -> datetime:
    """A stored UTC timestamp as wall-clock time in ``tz``.

    MySQL hands some timestamps back naive, so a naive value is read as UTC
    rather than as local time.
    """
    aware = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return aware.astimezone(tz)


def local_date(value: datetime, tz: ZoneInfo) -> date:
    """The department's calendar date of a stored UTC timestamp.

    ``value.date()`` on a UTC timestamp is the UTC day, which is already
    tomorrow for an evening event; a naive value is read as UTC.
    """
    return to_local(value, tz).date()


def stored_calendar_day(value: Optional[datetime]) -> Optional[date]:
    """The calendar day a date-only value was stored as, or None.

    Some date-only fields (a minutes action item's due date) live in a
    DATETIME column at UTC midnight. They are read in UTC, never converted to
    the department's zone: west of Greenwich that would turn the 15th into the
    14th. This matches the frontend's ``formatCalendarDate``.
    """
    if value is None:
        return None
    if value.tzinfo is not None:
        value = value.astimezone(timezone.utc)
    return value.date()


def local_and_utc_dates(value: datetime, tz: ZoneInfo) -> List[date]:
    """The department's date of ``value``, then its UTC date if that differs.

    For finding a row keyed by a date that older code derived from the UTC
    timestamp: a row written before its writer moved to the department's
    calendar carries the UTC date, and a lookup that accepted only the new
    one would miss it and write a duplicate beside it.
    """
    aware = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    dates = [to_local(aware, tz).date()]
    utc_day = aware.astimezone(timezone.utc).date()
    if utc_day not in dates:
        dates.append(utc_day)
    return dates
