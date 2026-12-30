"""When the next screening falls due (owner decisions, 2026-12-22).

Each requirement says how its due date is worked out (``due_basis``):

* ``after_visit`` -- the frequency counted from the last visit;
* ``calendar`` -- the same date for everyone, or the last day of a month when
  no day is set;
* ``birth_month`` -- the last day of the month the person was born in. Never
  the birthday itself, which a due date on a shared list would give away.

Under the last two a visit counts for the next due date when it is at most
:data:`EARLY_VISIT_MONTHS` before it, so going a few months early does not
move the date; an earlier visit counts for the date before.

Pure functions: no database, and nothing here decides who is compliant.
"""

import calendar
from datetime import date
from typing import Any, NamedTuple, Optional

from dateutil.relativedelta import relativedelta

from app.models.medical_screening import ScreeningDueBasis

#: How early a visit may be and still count for the coming due date.
EARLY_VISIT_MONTHS = 6

#: How far past the frequency the first gap after an applicant's entry
#: screening may run before the Chief has to allow it: 13 months for an annual.
ENTRY_GAP_EXTRA_MONTHS = 1


class NextDue(NamedTuple):
    """``due`` is None when nothing falls due, or when it cannot be said yet:
    ``missing_birthday`` tells the two apart."""

    due: Optional[date]
    missing_birthday: bool = False


def due_basis(requirement: Any) -> str:
    """The requirement's basis; ``after_visit`` for anything unreadable."""
    raw = getattr(requirement, "due_basis", None)
    value = getattr(raw, "value", raw)
    try:
        return ScreeningDueBasis(value).value
    except ValueError:
        return ScreeningDueBasis.AFTER_VISIT.value


def positive_months(months: Optional[int]) -> Optional[int]:
    # The column accepts any int32; a zero or negative frequency describes no
    # recurrence, so it falls back to "no expiration" rather than a past date.
    return months if isinstance(months, int) and months > 0 else None


class DueRuleError(ValueError):
    """A due-date setting that cannot be used, naming the field at fault.

    The requirement endpoints answer it as a 422 on that field, so the form
    can show it there.
    """

    def __init__(self, field: str, message: str) -> None:
        super().__init__(message)
        self.field = field


class DueRule(NamedTuple):
    """The three columns that say when a requirement falls due, together."""

    due_basis: str
    due_month: Optional[int]
    due_day: Optional[int]


def settle_due_rule(
    basis: str,
    month: Optional[int],
    day: Optional[int],
    frequency_months: Optional[int],
) -> DueRule:
    """The rule to store, or ``DueRuleError``.

    A month or day the basis does not use is dropped, so switching back later
    starts blank rather than from a forgotten date.
    """
    if basis == ScreeningDueBasis.AFTER_VISIT.value:
        return DueRule(basis, None, None)
    months = positive_months(frequency_months)
    if months is None:
        raise DueRuleError(
            "due_basis",
            "A one-time screening has no yearly due date. Make it recurring, or "
            "count from the last visit.",
        )
    if months % 12:
        raise DueRuleError(
            "due_basis",
            "A yearly due date needs a frequency in whole years, such as 12 or "
            "24 months.",
        )
    if basis == ScreeningDueBasis.BIRTH_MONTH.value:
        return DueRule(basis, None, None)
    if month is None:
        raise DueRuleError("due_month", "Choose the month it is due.")
    # A leap year, so February 29 can be chosen; other years use the 28th.
    if day is not None and day > calendar.monthrange(2028, month)[1]:
        raise DueRuleError("due_day", f"{calendar.month_name[month]} has no day {day}.")
    return DueRule(basis, month, day)


def settle_hard_limit(
    hard_limit_months: Optional[int], frequency_months: Optional[int]
) -> Optional[int]:
    """The hard limit to store, or ``DueRuleError``.

    One shorter than the frequency would end a clearance before the next visit
    is asked for.
    """
    months = positive_months(frequency_months)
    if hard_limit_months is not None and months and hard_limit_months < months:
        raise DueRuleError(
            "hard_limit_months",
            f"The hard limit can't be shorter than the frequency ({months} months).",
        )
    return hard_limit_months


def hard_limit_day(cleared_on: Optional[date], requirement: Any) -> Optional[date]:
    """The last day a physical that ended in clearance on ``cleared_on`` can
    count, or None when the requirement sets no limit or it is past the
    calendar's end."""
    months = positive_months(getattr(requirement, "hard_limit_months", None))
    if months is None or cleared_on is None:
        return None
    try:
        return cleared_on + relativedelta(months=months)
    except (OverflowError, ValueError):
        return None


def _on(year: int, month: int, day: Optional[int]) -> date:
    last = calendar.monthrange(year, month)[1]
    return date(year, month, min(day, last) if day else last)


def next_due(
    visit: date, requirement: Any, birth_month: Optional[int] = None
) -> NextDue:
    """When the screening after a visit on ``visit`` falls due.

    Raises ``OverflowError`` or ``ValueError`` past the end of the calendar;
    ``screening_deadline`` reads that as "never".
    """
    months = positive_months(getattr(requirement, "frequency_months", None))
    if months is None:
        return NextDue(None)
    basis = due_basis(requirement)
    month: Optional[int]
    day: Optional[int]
    if basis == ScreeningDueBasis.CALENDAR.value:
        month, day = requirement.due_month, requirement.due_day
    elif basis == ScreeningDueBasis.BIRTH_MONTH.value:
        if birth_month is None:
            return NextDue(None, missing_birthday=True)
        month, day = birth_month, None
    else:
        month, day = None, None
    if not month:
        return NextDue(visit + relativedelta(months=months))

    coming = _on(visit.year, month, day)
    if coming < visit:
        coming = _on(visit.year + 1, month, day)
    counts_for = coming.year
    if visit + relativedelta(months=EARLY_VISIT_MONTHS) < coming:
        counts_for -= 1
    # The schema keeps a dated requirement's frequency to whole years.
    return NextDue(_on(counts_for + max(1, months // 12), month, day))


def longest_entry_gap(visit: date, requirement: Any) -> Optional[date]:
    """The latest due date after an entry screening without the Chief's say."""
    months = positive_months(getattr(requirement, "frequency_months", None))
    if months is None or due_basis(requirement) == ScreeningDueBasis.AFTER_VISIT.value:
        return None
    return visit + relativedelta(months=months + ENTRY_GAP_EXTRA_MONTHS)
