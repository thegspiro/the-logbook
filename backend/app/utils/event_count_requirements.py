"""Event count requirements: their stored shape and their periods.

A compliance profile may require members to check in to a number of events
of chosen kinds each period: "3 community outreach events a year" (owner
decisions, 2026-12-19). Each requirement is one entry of
``ComplianceProfile.event_count_requirements``; the counting itself is
``app/services/event_count_requirement_service``.

Stored shape, settled on every write by
:func:`normalize_event_count_requirements` (CLAUDE.md pitfall #20)::

    {
        "id": str,                    # stable: rosters and reports name it
        "name": str,
        "event_types": [str],         # EventType values, in declared order
        "custom_categories": [str],   # the department's category values
        "required_count": int,
        "period": "year" | "half_year" | "quarter" | "month",
        "period_start_month": int,    # 1-12
        "period_start_day": int,      # 1-28, so every month has it
        "proration": "none" | "time_left" | "fixed_percent",
        "proration_percent": int | None,  # 1-100, fixed_percent only
        "quarterly_reminders": bool,  # email unmet members each quarter
    }

An event counts when its type is one of ``event_types`` or its custom
category is one of ``custom_categories``.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Any, Dict, Iterable, List, Tuple

from app.models.event import EventType
from app.schemas.hours_board import PERIOD_MONTHS

__all__ = [
    "PERIOD_MONTHS",
    "normalize_event_count_requirements",
    "period_bounds",
    "periods_overlapping",
    "prorated_target",
    "reminder_quarter",
]

_TYPE_ORDER = {t.value: i for i, t in enumerate(EventType)}


def _unique(values: Iterable[str]) -> List[str]:
    seen: Dict[str, None] = {}
    for value in values:
        text = str(value).strip()
        if text and text not in seen:
            seen[text] = None
    return list(seen)


def normalize_event_count_requirements(
    items: Iterable[Dict[str, Any]] | None,
    taken: Iterable[str] = (),
) -> List[Dict[str, Any]]:
    """The canonical stored list for validated items.

    Keeps a requirement's id when it has one, so editing a profile does not
    orphan the rosters and reports that name it, and gives a new one an id.
    Two entries sent with the same id keep the first and give the second a
    fresh id: an id names exactly one requirement. ``taken`` are ids other
    profiles of the department hold, which are refused the same way.
    """
    out: List[Dict[str, Any]] = []
    used: set[str] = set(taken)
    for item in items or []:
        req_id = str(item.get("id") or "").strip()
        if not req_id or req_id in used:
            req_id = str(uuid.uuid4())
        used.add(req_id)
        proration = str(item.get("proration") or "time_left")
        types = sorted(
            _unique(getattr(t, "value", t) for t in (item.get("event_types") or [])),
            key=lambda t: _TYPE_ORDER.get(t, len(_TYPE_ORDER)),
        )
        out.append(
            {
                "id": req_id,
                "name": str(item.get("name") or "").strip(),
                "event_types": types,
                "custom_categories": _unique(item.get("custom_categories") or []),
                "required_count": int(item.get("required_count") or 0),
                "period": str(item.get("period") or "year"),
                "period_start_month": int(item.get("period_start_month") or 1),
                "period_start_day": int(item.get("period_start_day") or 1),
                "proration": proration,
                "proration_percent": (
                    int(item["proration_percent"])
                    if proration == "fixed_percent" and item.get("proration_percent")
                    else None
                ),
                "quarterly_reminders": bool(item.get("quarterly_reminders")),
            }
        )
    return out


def _add_months(day: date, months: int) -> date:
    """``day`` moved by whole months. Safe because the start day is <= 28."""
    index = day.year * 12 + (day.month - 1) + months
    return date(index // 12, index % 12 + 1, day.day)


def period_bounds(requirement: Dict[str, Any], day: date) -> Tuple[date, date]:
    """The inclusive first and last day of the requirement's period that
    contains ``day``, on the department's calendar."""
    month = int(requirement.get("period_start_month") or 1)
    start_day = int(requirement.get("period_start_day") or 1)
    length = PERIOD_MONTHS.get(str(requirement.get("period") or "year"), 12)
    start = date(day.year, month, start_day)
    if start > day:
        start = date(day.year - 1, month, start_day)
    while _add_months(start, length) <= day:
        start = _add_months(start, length)
    return start, _add_months(start, length) - timedelta(days=1)


def reminder_quarter(requirement: Dict[str, Any], day: date) -> Tuple[date, date]:
    """The quarter of the requirement's year that contains ``day``.

    Quarters run from the requirement's own start month and day, so a year
    starting July 1 is reminded on July 1, October 1, January 1 and April 1,
    whatever its period: a monthly requirement is reminded about its current
    month on those days.
    """
    return period_bounds({**requirement, "period": "quarter"}, day)


#: A range longer than this many periods is refused: a monthly requirement
#: over ten years is already 120 rows per member.
MAX_PERIODS = 120


def periods_overlapping(
    requirement: Dict[str, Any], start: date, end: date
) -> List[Tuple[date, date]]:
    """Every period of the requirement that shares a day with ``start`` to
    ``end`` (inclusive), oldest first. A single day gives the one period
    that contains it."""
    if end < start:
        raise ValueError("The range ends before it starts")
    out: List[Tuple[date, date]] = []
    period = period_bounds(requirement, start)
    while period[0] <= end:
        out.append(period)
        if len(out) > MAX_PERIODS:
            raise ValueError("That range covers too many periods")
        period = period_bounds(requirement, period[1] + timedelta(days=1))
    return out


def prorated_target(
    requirement: Dict[str, Any],
    period_start: date,
    period_end: date,
    joined: date | None,
) -> Tuple[int, bool]:
    """``(target, prorated)`` for a member who joined on ``joined``.

    The department picks how a member who joined after the period began is
    treated (owner decision 2026-12-19):

    * ``none``: they owe the full count;
    * ``time_left``: the share the days left in the period make up, so a
      member who joins with half the year left owes 2 of 3;
    * ``fixed_percent``: ``proration_percent`` of the count, whenever in the
      period they joined.

    Shares are rounded up, so a member who owes anything owes at least one
    event. A member who joined after the period ended owes nothing in it,
    whatever the setting: they were not a member during it.
    """
    required = int(requirement.get("required_count") or 0)
    if joined is None or joined <= period_start:
        return required, False
    if joined > period_end:
        return 0, True
    proration = requirement.get("proration") or "time_left"
    if proration == "none":
        return required, False
    if proration == "fixed_percent":
        percent = int(requirement.get("proration_percent") or 100)
        target = max(1, -(-required * percent // 100))
        return target, target < required
    total = (period_end - period_start).days + 1
    remaining = (period_end - joined).days + 1
    # Integer ceiling: a float division can land a hair above a whole number.
    target = max(1, -(-required * remaining // total))
    # Rounded up to the full count, nothing was reduced.
    return target, target < required
