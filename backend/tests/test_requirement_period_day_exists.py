"""A requirement's period starts and ends on a day the month has.

The requirement schemas bounded the period's month to 1-12 and its day to
1-31 separately, so "June 31" or "February 30" was stored as given. The
grader clamps such a day to the month's end (TR2-10), but the requirement
still reads as a date that does not exist, and which day was meant is a
guess (TR2-32). February 29 stays: it is a real date, and the grader holds
it to the 28th in a year without one.
"""

import pytest
from pydantic import ValidationError

from app.schemas.training import TrainingRequirementCreate, TrainingRequirementUpdate

pytestmark = pytest.mark.unit

_CREATE = {
    "name": "Annual hours",
    "requirement_type": "hours",
    "training_type": "continuing_education",
    "frequency": "annual",
    "required_hours": 24,
}


@pytest.mark.parametrize(
    "period",
    [
        {"period_start_month": 6, "period_start_day": 31},
        {"period_start_month": 2, "period_start_day": 30},
        {"period_end_month": 4, "period_end_day": 31},
    ],
)
def test_create_refuses_a_day_the_month_does_not_have(period):
    with pytest.raises(ValidationError, match="has no day"):
        TrainingRequirementCreate(**_CREATE, **period)


@pytest.mark.parametrize(
    "period",
    [
        {"period_start_month": 9, "period_start_day": 31},
        {"period_end_month": 11, "period_end_day": 31},
    ],
)
def test_update_refuses_a_day_the_month_does_not_have(period):
    with pytest.raises(ValidationError, match="has no day"):
        TrainingRequirementUpdate(**period)


@pytest.mark.parametrize(
    "period",
    [
        {"period_start_month": 2, "period_start_day": 29},
        {"period_start_month": 1, "period_start_day": 31},
        {"period_end_month": 12, "period_end_day": 31},
        {"period_end_month": 6, "period_end_day": None},
    ],
)
def test_a_real_day_is_kept(period):
    created = TrainingRequirementCreate(**_CREATE, **period)
    for name, value in period.items():
        assert getattr(created, name) == value
