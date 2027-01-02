"""How another application's hours table is read, as pure functions.

A row there becomes one row of a historical import: the same headers every
time, whatever the other application calls its columns, so the import's own
steps (sorting, review, commit) need to know nothing about where it came from.
"""

import hashlib
import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

from app.models.historical_import import HistoricalRecordType
from app.schemas.outside_database import HoursMapping
from app.services import shift_history_import_engine as shift_engine
from app.services.integration_services.outside_database import (
    ForeignKey,
    OutsideColumn,
    OutsideTable,
    text_value,
)

# The ledger's source_id column holds 100 characters, and a step may add a
# suffix of its own to a row's id.
MAX_SOURCE_ID_CHARS = 90

ROW_ID = "Row ID"
MEMBERSHIP_NUMBER = "Membership Number"
MEMBER_NAME = "Member Name"
FIRST_NAME = "First Name"
LAST_NAME = "Last Name"
EMAIL = "Email"
DATE = "Date"
START_TIME = "Start Time"
END_TIME = "End Time"
UNIT = "Unit"
POSITION = "Position"
SUBJECT = "Training Subject"
ACTIVITY = "Activity"
DESCRIPTION = "Description"

_FIXED_HEADERS = (
    ROW_ID,
    MEMBERSHIP_NUMBER,
    MEMBER_NAME,
    FIRST_NAME,
    LAST_NAME,
    EMAIL,
    DATE,
    START_TIME,
    END_TIME,
    UNIT,
    POSITION,
    SUBJECT,
    ACTIVITY,
    DESCRIPTION,
)

MEMBER_FIELDS = (
    "membership_number",
    "member_name",
    "first_name",
    "last_name",
    "email",
)

# ``engine.FIELDS`` name -> the header above that feeds it.
COLUMN_MAPPING = {
    "source_id": ROW_ID,
    "membership_number": MEMBERSHIP_NUMBER,
    "member_name": MEMBER_NAME,
    "first_name": FIRST_NAME,
    "last_name": LAST_NAME,
    "email": EMAIL,
    "date": DATE,
    "start_time": START_TIME,
    "end_time": END_TIME,
    "unit": UNIT,
    "position": POSITION,
}

_HOURS_HEADER = {
    HistoricalRecordType.SHIFT.value: "Shift Hours",
    HistoricalRecordType.ON_CALL.value: "On-Call Hours",
    HistoricalRecordType.TRAINING.value: "Training Hours",
    HistoricalRecordType.ADMIN.value: "Administrative Hours",
}

# What a member is called can change there without their hours changing.
_MEMBER_HEADERS = (MEMBERSHIP_NUMBER, MEMBER_NAME, FIRST_NAME, LAST_NAME, EMAIL)

# An integer this large in a time column is seconds since 1970, which is how
# many custom applications store a moment.
_FIRST_EPOCH_SECONDS = 100_000_000


def kind_key(value: str) -> str:
    """One key per activity name, whatever its case and spacing."""
    return " ".join(value.split()).casefold()


def hours_header(mapping: HoursMapping, kind: str, activity: str) -> str:
    """The hours column a row's hours go in.

    Administrative hours get a column per activity, because the import sets a
    category for each hours column: meetings and fundraising can then be given
    different ones.
    """
    header = _HOURS_HEADER[kind]
    if kind == HistoricalRecordType.ADMIN.value and mapping.kind_column:
        name = next(
            (k for k in mapping.kinds if kind_key(k) == kind_key(activity)), activity
        )
        return f"{header}: {' '.join(name.split()) or '(blank)'}"
    return header


def hour_columns(mapping: HoursMapping) -> dict[str, str]:
    """``{header: record type}`` for every kind of hour the mapping can give."""
    if mapping.fixed_kind:
        return {hours_header(mapping, mapping.fixed_kind, ""): mapping.fixed_kind}
    return {
        hours_header(mapping, kind, activity): kind
        for activity, kind in mapping.kinds.items()
        if kind != HistoricalRecordType.IGNORE.value
    }


def headers(mapping: HoursMapping) -> list[str]:
    return [*_FIXED_HEADERS, *hour_columns(mapping)]


@dataclass(frozen=True)
class PulledRow:
    source_id: str
    raw: dict[str, str]
    content_hash: str
    kind: str
    local_date: date


@dataclass(frozen=True)
class SkippedRow:
    """A row not pulled, and why.

    ``ignored``: the mapping leaves its activity, or its status, out.
    ``before_start``: older than the first date asked for.
    ``unfinished``: no hours on it yet; it is pulled once it has them.
    ``new_activity``: an activity the mapping has no answer for (``detail``).
    ``unreadable``: its date or times cannot be read (``detail``).
    """

    reason: str
    source_id: str
    detail: str = ""


@dataclass(frozen=True)
class _Moment:
    day: Optional[date]
    clock: Optional[time]


def _from_utc(moment: datetime, tz: ZoneInfo) -> _Moment:
    local = moment.replace(tzinfo=timezone.utc).astimezone(tz)
    return _Moment(local.date(), local.time().replace(tzinfo=None))


def read_moment(value: Any, *, utc: bool, tz: ZoneInfo) -> Optional[_Moment]:
    """A date, a time of day or both, however the column stores them.

    ``utc`` says a date with a time is UTC. A date alone or a time alone has
    nothing to convert and is taken as written. None for an empty cell;
    ``ValueError`` for one that holds something else.
    """
    if value is None:
        return None
    if isinstance(value, datetime):
        if utc:
            return _from_utc(value, tz)
        return _Moment(value.date(), value.time().replace(tzinfo=None))
    if isinstance(value, date):
        return _Moment(value, None)
    if isinstance(value, timedelta):
        seconds = int(value.total_seconds())
        if not 0 <= seconds < 86_400:
            raise ValueError(f"'{text_value(value)}' is not a time of day")
        return _Moment(None, (datetime.min + value).time())
    text = text_value(value).strip()
    if not text:
        return None
    if text.isdigit() and int(text) >= _FIRST_EPOCH_SECONDS and len(text) <= 10:
        return _from_utc(
            datetime.fromtimestamp(int(text), timezone.utc).replace(tzinfo=None), tz
        )
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        parsed = None
    if parsed is not None and len(text) > 10:
        if parsed.tzinfo is not None:
            return _from_utc(parsed.astimezone(timezone.utc).replace(tzinfo=None), tz)
        if utc:
            return _from_utc(parsed, tz)
        return _Moment(parsed.date(), parsed.time())
    day = shift_engine.parse_date(text)
    if day is not None:
        return _Moment(day, None)
    clock = shift_engine.parse_clock(text)
    if clock is not None:
        return _Moment(None, clock)
    raise ValueError(f"'{text[:40]}' is not a date or time")


def _hours(value: Any, unit: str) -> Optional[float]:
    text = text_value(value).strip()
    if not text:
        return None
    try:
        amount = float(text)
    except ValueError:
        if isinstance(value, timedelta):
            amount = value.total_seconds() / 3600
            return amount
        raise ValueError(f"'{text[:40]}' is not a number of hours") from None
    return amount / 60 if unit == "minutes" else amount


def source_row_id(table: str, value: str) -> str:
    plain = f"{table}:{value}"
    if len(plain) <= MAX_SOURCE_ID_CHARS:
        return plain
    return f"row:{hashlib.sha256(plain.encode()).hexdigest()[:48]}"


def read_row(
    cells: Mapping[str, Any],
    mapping: HoursMapping,
    tz: ZoneInfo,
    utc_columns: frozenset[str] = frozenset(),
) -> PulledRow | SkippedRow:
    """One row of the other database as the import will hold it.

    ``cells`` is keyed by the mapping's own field names. ``utc_columns`` are
    the fields whose column type MySQL itself keeps in UTC.
    """
    source_id = source_row_id(mapping.table, text_value(cells.get("id_column")))

    if mapping.only_column:
        wanted = {kind_key(v) for v in mapping.only_values}
        if kind_key(text_value(cells.get("only_column"))) not in wanted:
            return SkippedRow("ignored", source_id)

    activity = text_value(cells.get("kind_column")).strip()
    if mapping.fixed_kind:
        kind: Optional[str] = mapping.fixed_kind
    else:
        kinds = {kind_key(k): v for k, v in mapping.kinds.items()}
        kind = kinds.get(kind_key(activity))
    if kind is None:
        return SkippedRow("new_activity", source_id, activity or "(blank)")
    if kind == HistoricalRecordType.IGNORE.value:
        return SkippedRow("ignored", source_id)

    def moment(name: str) -> Optional[_Moment]:
        return read_moment(
            cells.get(name),
            utc=mapping.times_in == "utc" or name in utc_columns,
            tz=tz,
        )

    try:
        day = moment("date_column")
        start = moment("start_column")
        end = moment("end_column")
        hours = _hours(cells.get("hours_column"), mapping.hours_unit)
    except (ValueError, OverflowError) as exc:
        return SkippedRow("unreadable", source_id, str(exc))

    # The start's own date is the day the work began; a separate date column
    # matters only when the start is a time of day.
    local_date = (start.day if start else None) or (day.day if day else None)
    if local_date is None:
        return SkippedRow("unreadable", source_id, "it has no date")
    if mapping.start_from and local_date < mapping.start_from:
        return SkippedRow("before_start", source_id)

    start_clock = start.clock if start else None
    end_clock = end.clock if end else None
    if hours is None:
        if start_clock is None or end_clock is None:
            return SkippedRow("unfinished", source_id)
        begins = datetime.combine(local_date, start_clock)
        ends = datetime.combine((end.day if end else None) or local_date, end_clock)
        if ends <= begins and not (end and end.day):
            ends += timedelta(days=1)
        if ends <= begins:
            return SkippedRow("unreadable", source_id, "it ends before it starts")
        hours = (ends - begins).total_seconds() / 3600
    if hours == 0:
        return SkippedRow("unfinished", source_id)
    if hours < 0:
        return SkippedRow("unreadable", source_id, "its hours are below zero")

    raw = dict.fromkeys(headers(mapping), "")
    raw.update(
        {
            ROW_ID: source_id,
            MEMBERSHIP_NUMBER: text_value(cells.get("membership_number")),
            MEMBER_NAME: text_value(cells.get("member_name")),
            FIRST_NAME: text_value(cells.get("first_name")),
            LAST_NAME: text_value(cells.get("last_name")),
            EMAIL: text_value(cells.get("email")),
            DATE: local_date.isoformat(),
            START_TIME: start_clock.strftime("%H:%M") if start_clock else "",
            END_TIME: end_clock.strftime("%H:%M") if end_clock else "",
            UNIT: text_value(cells.get("unit_column")).strip()
            or (mapping.default_unit or ""),
            POSITION: text_value(cells.get("position_column")),
            SUBJECT: (
                text_value(cells.get("subject_column")).strip()
                # Without one, every imported class would be named the same.
                or text_value(cells.get("description_column")).strip() or activity
                if kind == HistoricalRecordType.TRAINING.value
                else ""
            ),
            ACTIVITY: activity,
            DESCRIPTION: text_value(cells.get("description_column")),
            hours_header(mapping, kind, activity): f"{round(hours, 4):g}",
        }
    )
    return PulledRow(
        source_id=source_id,
        raw=raw,
        content_hash=_content_hash(raw, text_value(cells.get("member_link"))),
        kind=kind,
        local_date=local_date,
    )


def _content_hash(raw: Mapping[str, str], member_link: str) -> str:
    content: dict[str, str] = {
        k: v.strip() for k, v in raw.items() if k not in _MEMBER_HEADERS
    }
    # Who the hours belong to is part of them: the link when there is one, and
    # otherwise the name on the row itself.
    content["member"] = member_link or "|".join(raw[h].strip() for h in _MEMBER_HEADERS)
    return hashlib.sha256(
        json.dumps(content, sort_keys=True, ensure_ascii=True).encode("ascii")
    ).hexdigest()


def mapping_digest(mapping: HoursMapping) -> str:
    """Changes when rows already pulled would read differently.

    Which rows to leave out does not change how the others read.
    """
    reading = mapping.model_dump(
        mode="json", exclude={"start_from", "only_column", "only_values"}
    )
    return hashlib.sha256(json.dumps(reading, sort_keys=True).encode()).hexdigest()


# ---------------------------------------------------------------------------
# A first guess
# ---------------------------------------------------------------------------

_START_NAMES = (
    r"^(start|begin|began|clock_?in|time_?in|check_?in|sign_?in|in|from)(_|$)",
    r"(^|_)(start|begin|began|in)(_?(time|at|date|datetime))?$",
)
_END_NAMES = (
    r"^(end|finish|stop|clock_?out|time_?out|check_?out|sign_?out|out)(_|$)",
    r"(^|_)(end|ended|finish|stop|out)(_?(time|at|date|datetime))?$",
)
_DATE_NAMES = (
    r"^(date|day|work_?date|activity_?date|entry_?date|shift_?date)$",
    r"_date$",
)
_HOURS_NAMES = (
    r"^(total_?)?(hours|hrs|hour)(_|$)",
    r"_(hours|hrs)$",
    r"^duration$",
    r"^(total_?)?minutes$|_minutes$|_mins$",
)
_KIND_NAMES = (
    r"^(activity|category|type|kind)(_(type|name|category))?$",
    r"_(type|category|kind)$",
    r"activity",
)
_NUMBER_NAMES = (
    r"^(membership|member|volunteer|employee|badge|personnel)_?(no|num|number|id|code)$",
    r"^(badge|vid|emp_?id|employee_?no|radio_?number)$",
)
_FIRST_NAMES = (r"^(first|given)_?name$", r"^fname$")
_LAST_NAMES = (r"^(last|family)_?name$", r"^(lname|surname)$")
_FULL_NAMES = (r"^(full|display|member|volunteer|employee)_?name$", r"^name$")
_EMAIL_NAMES = (r"^e_?mail(_?address)?$", r"email")
_TEXT_NAMES = (r"^(description|notes?|comments?|details?|remarks?)$",)
_UNIT_NAMES = (r"^(unit|apparatus|vehicle|truck|rig|engine)(_?(name|number|id))?$",)
_POSITION_NAMES = (r"^(position|seat|role|duty)(_?name)?$",)
_SUBJECT_NAMES = (r"^(course|class|subject|topic|training)(_?(name|title|subject))?$",)
_MEMBER_TABLES = re.compile(
    r"(^|_)(members?|users?|people|persons?|personnel|volunteers?|employees?|staff)$",
    re.IGNORECASE,
)
_HOURS_TABLES = re.compile(
    r"hour|time_?(log|sheet|card|entr)|activit|duty|shift|standby|attendance|work_?log",
    re.IGNORECASE,
)
_MOMENT_TYPES = frozenset({"datetime", "timestamp", "date", "time"})


def snake_case(name: str) -> str:
    return re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", name).lower().replace(" ", "_")


def find_column(
    columns: Sequence[OutsideColumn],
    patterns: Sequence[str],
    types: Optional[frozenset[str]] = None,
    taken: Sequence[Optional[str]] = (),
) -> Optional[str]:
    for pattern in patterns:
        for column in columns:
            if column.name in taken or (types and column.data_type not in types):
                continue
            if re.search(pattern, snake_case(column.name)):
                return column.name
    return None


def suggest_hours_mapping(
    tables: Sequence[OutsideTable], foreign_keys: Sequence[ForeignKey]
) -> Optional[dict[str, Any]]:
    """A starting point for the mapping form, from names and types alone.

    Returns the fields it could guess, or None when no table looks like one
    that holds hours. Everything here is shown to a person before it is used.
    """
    best: Optional[tuple[int, dict[str, Any]]] = None
    for table in tables:
        if table.is_view or _MEMBER_TABLES.search(snake_case(table.name)):
            continue
        guess = _suggest_from(table, tables, foreign_keys)
        score = (
            3 * bool(_HOURS_TABLES.search(snake_case(table.name)))
            + 2 * bool(guess["hours_column"])
            + 2 * bool(guess["start_column"] and guess["end_column"])
            + 2 * bool(guess["link_column"])
            + bool(guess["date_column"])
        )
        if not (
            guess["hours_column"] or (guess["start_column"] and guess["end_column"])
        ):
            continue
        # An event or a schedule has times too, but belongs to no one member.
        if not (guess["link_column"] or guess["membership_number"] or guess["email"]):
            continue
        if best is None or score > best[0]:
            best = (score, guess)
    return best[1] if best else None


def member_link(
    table: OutsideTable,
    tables: Sequence[OutsideTable],
    foreign_keys: Sequence[ForeignKey],
) -> tuple[Optional[str], Optional[OutsideTable], Optional[str]]:
    """The column naming a member, the table it points to, and the key there."""
    by_name = {t.name: t for t in tables}
    for key in foreign_keys:
        target = by_name.get(key.referenced_table)
        if key.table == table.name and target:
            if _MEMBER_TABLES.search(snake_case(target.name)):
                return key.column, target, key.referenced_column
    # Many applications never declare the link; their names give it away.
    for target in tables:
        if target.name == table.name or not _MEMBER_TABLES.search(
            snake_case(target.name)
        ):
            continue
        ids = [c.name for c in target.columns if c.primary_key]
        if len(ids) != 1:
            continue
        stem = snake_case(target.name).split("_")[-1]
        singular = {"people": "person"}.get(stem, stem.rstrip("s"))
        link = find_column(
            table.columns,
            (rf"^{singular}_?(id|no|num|number)$", r"^(member|user|person)_?id$"),
        )
        if link:
            return link, target, ids[0]
    return None, None, None


def member_fields(columns: Sequence[OutsideColumn]) -> dict[str, Optional[str]]:
    first, last = find_column(columns, _FIRST_NAMES), find_column(columns, _LAST_NAMES)
    return {
        "membership_number": find_column(columns, _NUMBER_NAMES),
        "first_name": first,
        "last_name": last,
        "member_name": None if first and last else find_column(columns, _FULL_NAMES),
        "email": find_column(columns, _EMAIL_NAMES),
    }


def _suggest_from(
    table: OutsideTable,
    tables: Sequence[OutsideTable],
    foreign_keys: Sequence[ForeignKey],
) -> dict[str, Any]:
    columns = [c for c in table.columns if c.readable]
    ids = [c.name for c in columns if c.primary_key]
    link, target, key = member_link(table, tables, foreign_keys)
    start = find_column(columns, _START_NAMES, _MOMENT_TYPES, ids)
    end = find_column(columns, _END_NAMES, _MOMENT_TYPES, [*ids, start])
    hours = find_column(columns, _HOURS_NAMES, None, [*ids, start, end])
    people = member_fields(target.columns if target else columns)
    if not target and people["membership_number"] in ids:
        people["membership_number"] = None
    return {
        "table": table.name,
        "id_column": ids[0] if len(ids) == 1 else None,
        "link_column": link,
        "member_table": target.name if target else None,
        "member_key": key,
        **people,
        "date_column": find_column(columns, _DATE_NAMES, _MOMENT_TYPES, [start, end]),
        "start_column": start,
        "end_column": end,
        "hours_column": hours,
        "hours_unit": "minutes" if hours and "min" in hours.lower() else "hours",
        "kind_column": find_column(columns, _KIND_NAMES, None, ids),
        "unit_column": find_column(columns, _UNIT_NAMES),
        "position_column": find_column(columns, _POSITION_NAMES),
        "subject_column": find_column(columns, _SUBJECT_NAMES),
        "description_column": find_column(columns, _TEXT_NAMES),
    }
