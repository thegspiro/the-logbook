"""
A by-weekday series whose ordinal a year lacks, and ordinals and skipped
dates no calendar has (app review B17 pass 10, EV2-70 and EV2-71).
"""

from datetime import datetime, timezone
from unittest.mock import MagicMock

import pytest
from pydantic import ValidationError

from app.models.event import RecurrencePattern
from app.schemas.event import RecurringEventCreate
from app.schemas.training_session import RecurringTrainingSessionCreate
from app.services.event_service import EventService

pytestmark = pytest.mark.unit

FRI = 4


def _series(**overrides):
    fields = {
        "title": "Awards night",
        "event_type": "social",
        "start_datetime": datetime(2027, 1, 29, 19, 0, tzinfo=timezone.utc),
        "end_datetime": datetime(2027, 1, 29, 21, 0, tzinfo=timezone.utc),
        "recurrence_pattern": "monthly_weekday",
        "recurrence_end_date": datetime(2028, 1, 31, tzinfo=timezone.utc),
        "recurrence_weekday": FRI,
        "recurrence_week_ordinal": 5,
    }
    fields.update(overrides)
    return RecurringEventCreate(**fields)


def test_annual_fifth_weekday_skips_the_years_that_have_none():
    # January has a fifth Friday in 2027, 2031 and 2032, and none in
    # 2028, 2029 or 2030.
    occurrences = EventService(MagicMock())._generate_recurrence_dates(
        datetime(2027, 1, 29, 19, 0),
        datetime(2027, 1, 29, 21, 0),
        RecurrencePattern.ANNUALLY_WEEKDAY.value,
        datetime(2032, 12, 31),
        weekday=FRI,
        week_ordinal=5,
        month=1,
    )

    assert [start.date().isoformat() for start, _ in occurrences] == [
        "2027-01-29",
        "2031-01-31",
        "2032-01-30",
    ]


@pytest.mark.parametrize("ordinal", [1, 2, 3, 4, 5, -1])
def test_a_real_week_ordinal_is_accepted(ordinal):
    assert _series(recurrence_week_ordinal=ordinal).recurrence_week_ordinal == ordinal


@pytest.mark.parametrize("ordinal", [0, 6, -2])
def test_a_week_ordinal_no_month_has_is_refused(ordinal):
    with pytest.raises(ValidationError) as refused:
        _series(recurrence_week_ordinal=ordinal)

    assert "recurrence_week_ordinal" in str(refused.value)


def test_a_skipped_date_in_calendar_form_is_accepted():
    series = _series(recurrence_exceptions=["2027-02-26"])

    assert series.recurrence_exceptions == ["2027-02-26"]


@pytest.mark.parametrize("skipped", ["02/26/2027", "2027-2-26", "2027-02-30", ""])
def test_a_skipped_date_the_series_could_never_match_is_refused(skipped):
    with pytest.raises(ValidationError) as refused:
        _series(recurrence_exceptions=[skipped])

    assert "recurrence_exceptions" in str(refused.value)


def _training_series(**overrides):
    fields = {
        "title": "Pump Ops",
        "start_datetime": datetime(2027, 1, 29, 19, 0, tzinfo=timezone.utc),
        "end_datetime": datetime(2027, 1, 29, 21, 0, tzinfo=timezone.utc),
        "course_name": "Pump Ops",
        "training_type": "continuing_education",
        "credit_hours": 2,
        "recurrence_pattern": "monthly_weekday",
        "recurrence_end_date": datetime(2028, 1, 31, tzinfo=timezone.utc),
        "recurrence_weekday": FRI,
        "recurrence_week_ordinal": 5,
    }
    fields.update(overrides)
    return RecurringTrainingSessionCreate(**fields)


def test_a_training_series_takes_a_real_ordinal_and_skipped_date():
    series = _training_series(recurrence_exceptions=["2027-02-26"])

    assert series.recurrence_week_ordinal == 5
    assert series.recurrence_exceptions == ["2027-02-26"]


@pytest.mark.parametrize(
    "overrides",
    [{"recurrence_week_ordinal": 0}, {"recurrence_exceptions": ["02/26/2027"]}],
)
def test_a_training_series_refuses_what_an_event_series_does(overrides):
    with pytest.raises(ValidationError) as refused:
        _training_series(**overrides)

    assert next(iter(overrides)) in str(refused.value)
