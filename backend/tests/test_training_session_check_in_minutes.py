"""A training session's check-in window cannot be given negative minutes
(app review B17 pass 10, EV2-75).

``_get_check_in_window`` subtracts "minutes before" from the start and adds
"minutes after" to the end, so a negative number opened check-in after the
session had begun, or closed it before the end. The event schemas already
required 0 or more.
"""

from datetime import datetime, timezone

import pytest
from pydantic import ValidationError

from app.schemas.training_session import (
    RecurringTrainingSessionCreate,
    TrainingSessionCreate,
)

pytestmark = pytest.mark.unit


def _fields(**overrides):
    fields = {
        "title": "Pump Ops",
        "start_datetime": datetime(2027, 1, 29, 19, 0, tzinfo=timezone.utc),
        "end_datetime": datetime(2027, 1, 29, 21, 0, tzinfo=timezone.utc),
        "course_name": "Pump Ops",
        "training_type": "continuing_education",
        "credit_hours": 2,
    }
    fields.update(overrides)
    return fields


def _series(**overrides):
    return RecurringTrainingSessionCreate(
        **_fields(
            recurrence_pattern="weekly",
            recurrence_end_date=datetime(2027, 3, 31, tzinfo=timezone.utc),
            **overrides,
        )
    )


@pytest.mark.parametrize("field", ["check_in_minutes_before", "check_in_minutes_after"])
@pytest.mark.parametrize(
    "build", [lambda **f: TrainingSessionCreate(**_fields(**f)), _series]
)
def test_negative_minutes_are_refused(build, field):
    with pytest.raises(ValidationError) as refused:
        build(**{field: -1})

    assert field in str(refused.value)


@pytest.mark.parametrize("field", ["check_in_minutes_before", "check_in_minutes_after"])
def test_zero_minutes_are_kept(field):
    session = TrainingSessionCreate(**_fields(**{field: 0}))

    assert getattr(session, field) == 0
