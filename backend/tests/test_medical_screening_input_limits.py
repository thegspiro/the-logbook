"""MS2-20: a typo in a number or a date is refused, not stored as "never due".

Owner decision 2026-12-15: a frequency of at most 1,200 months, a grace period
of at most 3,650 days, and dates before 2200.
"""

from datetime import date, datetime, timezone

import pytest
from pydantic import ValidationError

from app.schemas.medical_screening import (
    MyAppointmentSet,
    MyScreeningComplete,
    ScreeningRecordCreate,
    ScreeningRecordResponse,
    ScreeningRecordUpdate,
    ScreeningRequirementCreate,
    ScreeningRequirementResponse,
    ScreeningRequirementUpdate,
)

pytestmark = pytest.mark.unit

LAST_ALLOWED = date(2199, 12, 31)
FIRST_REFUSED = date(2200, 1, 1)


@pytest.mark.parametrize(
    ("field", "limit"), [("frequency_months", 1200), ("grace_period_days", 3650)]
)
@pytest.mark.parametrize(
    ("schema", "base"),
    [
        (
            ScreeningRequirementCreate,
            {"name": "Annual Physical", "screening_type": "physical_exam"},
        ),
        (ScreeningRequirementUpdate, {}),
    ],
)
def test_a_requirements_numbers_stop_at_the_limit(schema, base, field, limit):
    assert getattr(schema(**base, **{field: limit}), field) == limit
    with pytest.raises(ValidationError) as refused:
        schema(**base, **{field: limit + 1})
    assert refused.value.errors()[0]["loc"] == (field,)


@pytest.mark.parametrize(
    "field", ["scheduled_date", "completed_date", "expiration_date"]
)
@pytest.mark.parametrize(
    ("schema", "base"),
    [
        (ScreeningRecordCreate, {"user_id": "u", "screening_type": "physical_exam"}),
        (ScreeningRecordUpdate, {}),
    ],
)
def test_a_records_dates_stop_before_2200(schema, base, field):
    assert getattr(schema(**base, **{field: LAST_ALLOWED}), field) == LAST_ALLOWED
    with pytest.raises(ValidationError) as refused:
        schema(**base, **{field: FIRST_REFUSED})
    (error,) = refused.value.errors()
    assert error["loc"] == (field,)
    assert "before the year 2200" in error["msg"]


def test_an_update_can_still_clear_a_date():
    assert ScreeningRecordUpdate(expiration_date=None).expiration_date is None


def test_a_members_own_dates_stop_before_2200():
    with pytest.raises(ValidationError):
        MyAppointmentSet(scheduled_date=FIRST_REFUSED)
    with pytest.raises(ValidationError):
        MyScreeningComplete(completed_date=FIRST_REFUSED)


def test_a_record_already_stored_past_the_limit_still_reads():
    assert ScreeningRecordResponse.model_fields["expiration_date"].metadata == []


def test_a_requirement_saved_before_the_limits_still_reads():
    read = ScreeningRequirementResponse(
        id="r",
        organization_id="o",
        name="Annual Physical",
        screening_type="physical_exam",
        frequency_months=5000,
        grace_period_days=99999,
        created_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        updated_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
    )
    assert (read.frequency_months, read.grace_period_days) == (5000, 99999)
