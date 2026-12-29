"""Ordering History's partial dates.

A date known only to its year or month is stored as the first day of that
period (``normalize_partial_date``), which is right for sorting and decade
filters but wrong for deciding whether a span runs backwards: "closed in 1972"
covers every day of 1972, so it can follow "opened 15 June 1972". A span is
refused only when the latest day its end could be falls before the earliest
day its start could be.
"""

import calendar
from datetime import date
from typing import Optional

from app.models.history import DatePrecision


def first_day(value: date, precision: Optional[DatePrecision]) -> date:
    if precision == DatePrecision.YEAR:
        return date(value.year, 1, 1)
    if precision == DatePrecision.MONTH:
        return date(value.year, value.month, 1)
    return value


def last_day(value: date, precision: Optional[DatePrecision]) -> date:
    if precision == DatePrecision.YEAR:
        return date(value.year, 12, 31)
    if precision == DatePrecision.MONTH:
        return date(
            value.year,
            value.month,
            calendar.monthrange(value.year, value.month)[1],
        )
    return value


def ends_before_it_starts(
    start: Optional[date],
    start_precision: Optional[DatePrecision],
    end: Optional[date],
    end_precision: Optional[DatePrecision],
) -> bool:
    """Whether a span cannot be right whatever days its partial dates mean.
    A missing precision reads as a year, as the stored columns default."""
    if start is None or end is None:
        return False
    return last_day(end, end_precision or DatePrecision.YEAR) < first_day(
        start, start_precision or DatePrecision.YEAR
    )


def partial_date_text(
    day: date, precision: Optional[DatePrecision], circa: bool
) -> str:
    """The date as it is known: "2001", "June 2001", "about June 5, 2001"."""
    if precision == DatePrecision.DAY:
        text = f"{day:%B} {day.day}, {day.year}"
    elif precision == DatePrecision.MONTH:
        text = f"{day:%B} {day.year}"
    else:
        text = str(day.year)
    return f"about {text}" if circa else text
