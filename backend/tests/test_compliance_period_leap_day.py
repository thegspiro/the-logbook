"""The shift-compliance window survives 29 February.

The shift compliance report grades each requirement over
``completion_window`` (pitfall 29: the training grader's own window). A
department year that starts or ends on 29 February has no such day in three
years out of four, and building the date outright raises ValueError, which
would take down the whole report for the day.
"""

from datetime import date
from types import SimpleNamespace

import pytest

from app.models.training import DueDateType, RequirementFrequency, RequirementType
from app.services.training_compliance import completion_window

pytestmark = pytest.mark.unit


def _annual_requirement(**window):
    fields = {
        "requirement_type": RequirementType.SHIFTS,
        "frequency": RequirementFrequency.ANNUAL,
        "due_date_type": DueDateType.CALENDAR_PERIOD,
        "rolling_period_months": None,
        "period_start_month": 1,
        "period_start_day": None,
        "period_end_month": None,
        "period_end_day": None,
        "start_date": None,
        "due_date": None,
        "year": None,
        "time_limit_days": None,
        "include_current_month": True,
    }
    fields.update(window)
    return SimpleNamespace(**fields)


def _march_to_february():
    # A department year of 1 March to 29 February.
    return _annual_requirement(
        period_start_month=3,
        period_start_day=1,
        period_end_month=2,
        period_end_day=29,
    )


def test_an_annual_window_ending_29_february_ends_on_the_28th_otherwise():
    start, end = completion_window(_march_to_february(), date(2026, 10, 24))

    assert start == date(2026, 3, 1)
    assert end == date(2027, 2, 28)


def test_an_annual_window_ending_29_february_keeps_it_in_a_leap_year():
    start, end = completion_window(_march_to_february(), date(2027, 10, 24))

    assert start == date(2027, 3, 1)
    assert end == date(2028, 2, 29)


def test_a_same_year_window_starting_29_february_starts_on_the_28th():
    req = _annual_requirement(
        period_start_month=2,
        period_start_day=29,
        period_end_month=12,
        period_end_day=31,
    )

    start, end = completion_window(req, date(2026, 10, 24))

    assert start == date(2026, 2, 28)
    assert end == date(2026, 12, 31)
