"""Reading hours and finding earlier records for the historical CSV import.

The owner's rules (2026-12-15):

- A row's hours come from its start and end times when it has both, and from
  its hours or duration column otherwise.
- A duration may be written ``1:30``, ``90 min`` or ``2 hrs`` as well as a
  plain number of hours. Anything else is refused with the reason, never read
  as zero.
- A row is a repeat of a record the department already accepted when the
  member, the course and the completion date all match. A repeat with the
  same hours is skipped as already recorded; one whose hours differ is held
  for the officer to review, because either figure could be the right one.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Iterable, Optional

from sqlalchemy import select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.training import TrainingRecord, TrainingStatus

_HOUR_UNITS = r"(?:h|hr|hrs|hour|hours)"
_MINUTE_UNITS = r"(?:m|min|mins|minute|minutes)"
_NUMBER = r"(\d+(?:\.\d+)?)"

_CLOCK = re.compile(r"^(\d+):([0-5]\d)$")
_HOURS_ONLY = re.compile(rf"^{_NUMBER}\s*{_HOUR_UNITS}$", re.IGNORECASE)
_MINUTES_ONLY = re.compile(rf"^{_NUMBER}\s*{_MINUTE_UNITS}$", re.IGNORECASE)
_HOURS_AND_MINUTES = re.compile(
    rf"^{_NUMBER}\s*{_HOUR_UNITS}\s*{_NUMBER}\s*{_MINUTE_UNITS}$", re.IGNORECASE
)
# Longer than any duration a cell can hold ("12 hours 30 minutes" is 19).
# Refused on its length before it is converted or matched, and not echoed
# back, since a cell can run to the csv module's 131,072-character limit.
_HOURS_MAX_LENGTH = 32


def parse_hours_text(text: str) -> float:
    """Hours written as a number, ``h:mm``, or with an hours or minutes unit.

    Raises ``ValueError`` with the message the preview shows.
    """
    value = text.strip()
    if len(value) > _HOURS_MAX_LENGTH:
        raise ValueError(f"Hours too long to read ({len(value)} characters)")
    try:
        number = float(value)
    except ValueError:
        number = None
    if number is not None:
        # float() reads "nan" and "inf", which no hours cell can hold.
        if not math.isfinite(number):
            raise ValueError(f"Invalid number: {value}")
        return number
    if match := _CLOCK.match(value):
        return int(match.group(1)) + int(match.group(2)) / 60
    if match := _HOURS_ONLY.match(value):
        return float(match.group(1))
    if match := _MINUTES_ONLY.match(value):
        return float(match.group(1)) / 60
    if match := _HOURS_AND_MINUTES.match(value):
        return float(match.group(1)) + float(match.group(2)) / 60
    raise ValueError(f"Unreadable hours: {value}")


# One structural pass per value, accepting exactly the clock formats
# "%H:%M", "%H:%M:%S", "%I:%M %p", "%I:%M%p", "%I %p" and "%I%p", and the
# dates "%Y-%m-%d", "%m/%d/%Y", "%m-%d-%Y", "%m/%d/%y" and "%Y/%m/%d". Trying
# each strptime format in turn cost 36 failed parses for every unreadable
# cell, so a small file of them held the worker for seconds (security review).
_CLOCK_TIME = re.compile(r"(\d{1,2})(?::(\d{1,2})(?::(\d{1,2}))?)?\s?([AP]M)?")
# strptime's %d also takes a space-padded single digit (" 5"), which some
# spreadsheets write; %m does not.
_DAY = r"(\d{1,2}| [1-9])"
_YEAR_FIRST = re.compile(rf"(\d{{4}})([-/])(\d{{1,2}})\2{_DAY}")
_YEAR_LAST = re.compile(rf"(\d{{1,2}})([-/]){_DAY}\2(\d{{4}}|\d{{2}})")
# A date, one space, and the rest as the clock time. Matched as a whole so a
# padded day's space is not taken for the one before the time.
_DATE_THEN_TIME = re.compile(
    rf"(\d{{4}}[-/]\d{{1,2}}[-/]{_DAY}|\d{{1,2}}[-/]{_DAY}[-/](?:\d{{4}}|\d{{2}})) (.+)"
)
# Member/date pairs per earlier-records query, keeping each IN list modest.
_PAIR_CHUNK = 500
# Longer than any time a cell can hold; refused before it is read.
_MOMENT_MAX_LENGTH = 64


def _clock_time(text: str) -> time | None:
    match = _CLOCK_TIME.fullmatch(text)
    if match is None:
        return None
    hour_text, minute_text, second_text, meridiem = match.groups()
    hour = int(hour_text)
    minute = int(minute_text or 0)
    second = int(second_text or 0)
    if meridiem:
        # A 12-hour time takes no seconds, and an hour alone needs AM or PM.
        if second_text is not None or not 1 <= hour <= 12:
            return None
        hour = hour % 12 + (12 if meridiem == "PM" else 0)
    elif minute_text is None or hour > 23:
        return None
    if minute > 59 or second > 59:
        return None
    return time(hour, minute, second)


def _calendar_date(text: str) -> date | None:
    if match := _YEAR_FIRST.fullmatch(text):
        year, _sep, month, day = match.groups()
    elif match := _YEAR_LAST.fullmatch(text):
        month, sep, day, year = match.groups()
        if len(year) == 2:
            if sep != "/":
                return None
            # strptime's %y: 69-99 are the 1900s, 00-68 the 2000s.
            year = str(int(year) + (1900 if int(year) >= 69 else 2000))
    else:
        return None
    try:
        return date(int(year), int(month), int(day))
    except ValueError:
        return None


def _parse_moment(text: str) -> time | datetime | None:
    value = " ".join(text.strip().split()).upper()
    if len(value) > _MOMENT_MAX_LENGTH:
        return None
    clock = _clock_time(value)
    if clock is not None:
        return clock
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        pass
    parts = _DATE_THEN_TIME.fullmatch(value)
    if parts is None:
        return None
    day = _calendar_date(parts.group(1))
    clock = _clock_time(parts.group(4)) if day is not None else None
    if day is None or clock is None:
        return None
    return datetime.combine(day, clock)


def hours_between(start_text: str, end_text: str) -> float:
    """Hours from a start time to an end time.

    Both are clock times, or both carry a date. Clock times that run past
    midnight (22:00 to 02:00) are a session that ran overnight. Raises
    ``ValueError`` with the message the preview shows.
    """
    start = _parse_moment(start_text)
    if start is None:
        raise ValueError(f"Unreadable start time: {start_text.strip()}")
    end = _parse_moment(end_text)
    if end is None:
        raise ValueError(f"Unreadable end time: {end_text.strip()}")
    if isinstance(start, datetime) and isinstance(end, datetime):
        if start.tzinfo is not None or end.tzinfo is not None:
            if start.tzinfo is None or end.tzinfo is None:
                raise ValueError(
                    "Start and end times must both give a time zone, or neither"
                )
        span = end - start
        if span <= timedelta(0):
            raise ValueError("End time is before the start time")
        return span.total_seconds() / 3600
    if isinstance(start, datetime) or isinstance(end, datetime):
        raise ValueError("Start and end times must both include a date, or neither")
    day = date(2000, 1, 1)
    span = datetime.combine(day, end) - datetime.combine(day, start)
    # Without dates, an end earlier than the start runs past midnight. The
    # same time at both ends could be nothing or a full day; neither is a
    # safe guess, so the row is refused with the reason.
    if span == timedelta(0):
        raise ValueError("End time is the same as the start time")
    if span < timedelta(0):
        span += timedelta(days=1)
    return span.total_seconds() / 3600


def format_hours(hours: float) -> str:
    return f"{round(hours, 2):g}"


def _same_hours(a: float, b: float) -> bool:
    return round(a, 2) == round(b, 2)


@dataclass(frozen=True)
class _Prior:
    course_id: Optional[str]
    course_name: str
    hours: float


def _course_matches(prior: _Prior, course_id: Optional[str], course_name: str) -> bool:
    # The catalog allows two courses with one name, told apart by code, and
    # the import resolves a row by code before name. So two known ids decide
    # on their own; the name is the fallback only when one side has none.
    if course_id and prior.course_id:
        return str(prior.course_id) == str(course_id)
    return prior.course_name == course_name.strip().lower()


def _is_namesake(prior: _Prior, course_id: Optional[str], course_name: str) -> bool:
    """A record under a different catalog course with this row's name.

    Not a repeat, since the catalog allows two courses with one name, but
    not safely new either: when a course is deactivated, its code no longer
    resolves and the row falls back to an active namesake, so a re-upload of
    a recorded completion would arrive under the other course's id. Held for
    review so the officer decides, rather than credited twice.
    """
    return bool(
        course_id
        and prior.course_id
        and str(prior.course_id) != str(course_id)
        and prior.course_name == course_name.strip().lower()
    )


class _SeenRows:
    """The rows of one file sharing a member, day and course, in file order.

    Keeps only what a later row is compared on: the first row with each
    number of hours, and the earliest row whose hours differ from a given
    number. That is the first row unless it has those very hours, in which
    case it is the first row whose hours differ from the first row's.
    """

    def __init__(self) -> None:
        self._first_with_hours: dict[float, int] = {}
        self._first: Optional[tuple[int, float]] = None
        self._first_other: Optional[tuple[int, float]] = None

    def add(self, row_number: int, hours: float) -> None:
        self._first_with_hours.setdefault(round(hours, 2), row_number)
        if self._first is None:
            self._first = (row_number, hours)
        elif self._first_other is None and not _same_hours(self._first[1], hours):
            self._first_other = (row_number, hours)

    def same_as(self, hours: float) -> Optional[int]:
        return self._first_with_hours.get(round(hours, 2))

    def differs(self, hours: float) -> Optional[tuple[int, float]]:
        if self._first is None:
            return None
        if not _same_hours(self._first[1], hours):
            return self._first
        return self._first_other


class RepeatCheck:
    """Earlier records for one import, and the rows already seen in its file.

    Loaded with the stored records for every member and date in the file,
    then asked once per row in file order, with each row that will import
    passed to ``add``.
    """

    def __init__(self, priors: dict[tuple[str, date], list[_Prior]]):
        self._priors = priors
        # Rows already seen in the file, indexed so a check is constant work
        # whatever the file holds: a scan of every earlier row for the member
        # and day let one small upload of a single course with distinct hours
        # tie up the worker for seconds (security review). A row with a
        # course id is found under that id and, when it has none, under its
        # name; ``_course_matches`` decides which buckets a new row reads.
        self._by_id: dict[tuple[str, date, str], _SeenRows] = {}
        self._by_name: dict[tuple[str, date, str], _SeenRows] = {}
        self._by_name_without_id: dict[tuple[str, date, str], _SeenRows] = {}

    @classmethod
    async def load(
        cls,
        db: AsyncSession,
        organization_id: str,
        keys: Iterable[tuple[str, date]],
    ) -> "RepeatCheck":
        wanted = {(str(user_id), day) for user_id, day in keys}
        priors: dict[tuple[str, date], list[_Prior]] = {}
        if not wanted:
            return cls(priors)
        # The exact (member, date) pairs, a chunk at a time. Two separate IN
        # lists would match every member against every date, so n pairs could
        # fetch n squared records before they were filtered (security review).
        pairs = sorted(wanted)
        for start in range(0, len(pairs), _PAIR_CHUNK):
            chunk = pairs[start : start + _PAIR_CHUNK]
            result = await db.execute(
                select(
                    TrainingRecord.user_id,
                    TrainingRecord.completion_date,
                    TrainingRecord.course_id,
                    TrainingRecord.course_name,
                    TrainingRecord.hours_completed,
                ).where(
                    TrainingRecord.organization_id == str(organization_id),
                    tuple_(TrainingRecord.user_id, TrainingRecord.completion_date).in_(
                        chunk
                    ),
                    # A cancelled record was taken back; re-importing it is
                    # the way to restore it, not a repeat.
                    TrainingRecord.status != TrainingStatus.CANCELLED,
                )
            )
            for user_id, day, course_id, course_name, hours in result.all():
                # A matched pair always has a date; the column is nullable.
                if day is None:
                    continue
                priors.setdefault((str(user_id), day), []).append(
                    _Prior(
                        str(course_id) if course_id else None,
                        (course_name or "").strip().lower(),
                        float(hours or 0),
                    )
                )
        return cls(priors)

    def check(
        self,
        row_number: int,
        user_id: str,
        day: date,
        course_id: Optional[str],
        course_name: str,
        hours: float,
    ) -> tuple[Optional[str], Optional[str]]:
        """``(duplicate_reason, review_reason)`` for one row; at most one set.

        Asking records nothing. A row is compared only with the rows passed to
        ``add``, which are the rows that will be (or were) imported: one held
        for review, refused or failed must not shut out a later row that
        offers the same record (owner decision 2026-12-15).
        """
        key = (str(user_id), day)
        name = course_name.strip().lower()
        duplicate: Optional[str] = None
        review: Optional[str] = None
        for prior in self._priors.get(key, []):
            if not _course_matches(prior, course_id, course_name):
                if _is_namesake(prior, course_id, course_name):
                    review = review or (
                        f"Already recorded for {day.isoformat()} under another "
                        f"course with the same name "
                        f"({format_hours(prior.hours)} hours)"
                    )
                continue
            if _same_hours(prior.hours, hours):
                duplicate = (
                    f"Already recorded for {day.isoformat()} "
                    f"({format_hours(prior.hours)} hours)"
                )
                break
            review = review or (
                f"Already recorded for {day.isoformat()} with "
                f"{format_hours(prior.hours)} hours; this row has "
                f"{format_hours(hours)}"
            )
        if course_id:
            buckets = [
                self._by_id.get((*key, str(course_id))),
                self._by_name_without_id.get((*key, name)),
            ]
        else:
            buckets = [self._by_name.get((*key, name))]
        seen = [bucket for bucket in buckets if bucket is not None]
        if duplicate is None:
            # An exact repeat anywhere in the file outranks a difference with
            # an earlier row: a review can be overridden, a repeat cannot.
            repeats = [r for r in (b.same_as(hours) for b in seen) if r is not None]
            if repeats:
                duplicate = f"Same as row {min(repeats)} in this file"
                review = None
            else:
                differing = [d for d in (b.differs(hours) for b in seen) if d]
                if differing and review is None:
                    earlier_row, earlier_hours = min(differing)
                    review = (
                        f"Row {earlier_row} in this file has the same member, "
                        f"course and date with {format_hours(earlier_hours)} "
                        f"hours; this row has {format_hours(hours)}"
                    )
        return duplicate, review

    def add(
        self,
        row_number: int,
        user_id: str,
        day: date,
        course_id: Optional[str],
        course_name: str,
        hours: float,
    ) -> None:
        """Count a row as imported, so later rows in the file are compared
        with it."""
        key = (str(user_id), day)
        name = course_name.strip().lower()
        if course_id:
            self._by_id.setdefault((*key, str(course_id)), _SeenRows()).add(
                row_number, hours
            )
        else:
            self._by_name_without_id.setdefault((*key, name), _SeenRows()).add(
                row_number, hours
            )
        self._by_name.setdefault((*key, name), _SeenRows()).add(row_number, hours)
