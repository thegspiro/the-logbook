"""A first guess at where another application keeps its event sign-ups."""

import re
from collections.abc import Sequence
from typing import Any, Optional

from app.services.integration_services.outside_database import (
    ForeignKey,
    OutsideTable,
)
from app.services.outside_hours_mapping import (
    find_column,
    member_fields,
    member_link,
    snake_case,
)

_EVENT_TABLES = re.compile(
    r"(^|_)(events?|calendar(_events?)?|activities|activity|drills?|trainings?)$"
)
_SIGNUP_TABLES = re.compile(
    r"sign_?ups?|rsvps?|attend|registrations?|respons|participa|reservation|volunteer"
)
_TITLE_NAMES = (
    r"^(event_?)?(title|name|subject)$",
    r"(title|name)$",
    r"^(description|summary)$",
)
_START_NAMES = (
    r"^(event_?)?(starts?|begins?)(_?(at|time|date|datetime|on))?$",
    r"(^|_)(start|begin)",
    r"^(event_?)?(date_?time|datetime|date|when)$",
)
_ANSWER_NAMES = (
    r"^(answer|response|rsvp|status|reply|attending|going)(_?(status|type|value))?$",
)
_MOMENTS = frozenset({"datetime", "timestamp", "date"})


def suggest_signups_mapping(
    tables: Sequence[OutsideTable], foreign_keys: Sequence[ForeignKey]
) -> Optional[dict[str, Any]]:
    """A starting point for the form, from names and types alone; None when no
    table looks like one that holds sign-ups. A person checks it first."""
    events = [t for t in tables if _EVENT_TABLES.search(snake_case(t.name))]
    best: Optional[tuple[int, dict[str, Any]]] = None
    for table in tables:
        if table.is_view or table in events:
            continue
        link = _event_link(table, events, foreign_keys)
        if link is None:
            continue
        column, event_table, event_key = link
        member_column, member_table, member_key = member_link(
            table, tables, foreign_keys
        )
        readable = [c for c in table.columns if c.readable]
        people = member_fields(member_table.columns if member_table else readable)
        named = bool(_SIGNUP_TABLES.search(snake_case(table.name)))
        if not (member_column or people["membership_number"] or people["email"]):
            continue
        event_columns = [c for c in event_table.columns if c.readable]
        ids = [c.name for c in readable if c.primary_key]
        guess = {
            "table": table.name,
            "id_column": ids[0] if len(ids) == 1 else None,
            "event_column": column,
            "event_table": event_table.name,
            "event_key": event_key,
            "event_title_column": find_column(event_columns, _TITLE_NAMES),
            "event_start_column": find_column(event_columns, _START_NAMES, _MOMENTS),
            "link_column": member_column,
            "member_table": member_table.name if member_table else None,
            "member_key": member_key,
            **people,
            "answer_column": find_column(readable, _ANSWER_NAMES, None, ids),
        }
        score = 2 * named + bool(member_column) + bool(guess["answer_column"])
        if best is None or score > best[0]:
            best = (score, guess)
    return best[1] if best else None


def _event_link(
    table: OutsideTable,
    events: Sequence[OutsideTable],
    foreign_keys: Sequence[ForeignKey],
) -> Optional[tuple[str, OutsideTable, str]]:
    by_name = {t.name: t for t in events}
    for key in foreign_keys:
        target = by_name.get(key.referenced_table)
        if key.table == table.name and target:
            return key.column, target, key.referenced_column
    for target in events:
        ids = [c.name for c in target.columns if c.primary_key]
        if len(ids) != 1:
            continue
        stem = snake_case(target.name).split("_")[-1].rstrip("s")
        column = find_column(
            table.columns, (rf"^{re.escape(stem)}_?(id|no|num|number)$", r"^event_?id$")
        )
        if column:
            return column, target, ids[0]
    return None
