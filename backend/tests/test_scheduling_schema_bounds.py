"""Scheduling request schemas refuse what the columns behind them cannot hold.

SCH2-96. A template name longer than its column, a colour longer than
``#rrggbb`` or a time of day that is not a time used to pass validation and
reach the database, which refused it as a generic "Unable to create
template." with no field named. A time such as ``25:99`` was stored, and the
template then could not generate a shift.
"""

from datetime import date, datetime, timezone

import pytest
from pydantic import ValidationError

from app.schemas.scheduling import (
    ShiftCreate,
    ShiftPatternCreate,
    ShiftPatternUpdate,
    ShiftTemplateCreate,
    ShiftTemplateUpdate,
    ShiftUpdate,
)

pytestmark = pytest.mark.unit


def _template(**overrides):
    values = {
        "name": "Day shift",
        "start_time_of_day": "07:00",
        "end_time_of_day": "19:00",
        "duration_hours": 12.0,
    }
    values.update(overrides)
    return values


def _refused_field(model, **values) -> str:
    with pytest.raises(ValidationError) as caught:
        model(**values)
    return str(caught.value.errors()[0]["loc"][0])


class TestTemplateBounds:
    def test_an_ordinary_template_is_accepted(self):
        template = ShiftTemplateCreate(**_template(color="#991b1b", min_staffing=0))
        assert template.start_time_of_day == "07:00"

    def test_a_single_digit_hour_is_still_accepted(self):
        assert ShiftTemplateCreate(**_template(start_time_of_day="7:00"))

    @pytest.mark.parametrize("value", ["25:99", "ab:cd", "0700", "07:60", ""])
    def test_a_time_of_day_must_be_a_time(self, value):
        field = _refused_field(ShiftTemplateCreate, **_template(end_time_of_day=value))
        assert field == "end_time_of_day"
        assert (
            _refused_field(ShiftTemplateUpdate, start_time_of_day=value)
            == "start_time_of_day"
        )

    @pytest.mark.parametrize(
        ("field", "value"),
        [
            ("name", "n" * 201),
            ("name", ""),
            ("color", "#991b1b0"),
            ("category", "c" * 21),
            ("apparatus_type", "a" * 51),
            ("duration_hours", -1.0),
            ("min_staffing", -1),
        ],
    )
    def test_a_value_the_column_cannot_hold_is_refused_by_name(self, field, value):
        assert _refused_field(ShiftTemplateCreate, **_template(**{field: value})) == (
            field
        )
        assert _refused_field(ShiftTemplateUpdate, **{field: value}) == field


class TestPatternBounds:
    @pytest.mark.parametrize("name", ["", "n" * 201])
    def test_a_pattern_name_fits_its_column(self, name):
        assert (
            _refused_field(
                ShiftPatternCreate,
                name=name,
                pattern_type="weekly",
                start_date=date(2026, 12, 1),
            )
            == "name"
        )
        assert _refused_field(ShiftPatternUpdate, name=name) == "name"


class TestShiftBounds:
    @pytest.mark.parametrize(
        ("field", "value"), [("color", "#991b1b0"), ("min_staffing", -1)]
    )
    def test_a_shift_value_the_column_cannot_hold_is_refused(self, field, value):
        start = datetime(2026, 12, 1, 12, tzinfo=timezone.utc)
        assert (
            _refused_field(
                ShiftCreate,
                shift_date=date(2026, 12, 1),
                start_time=start,
                **{field: value},
            )
            == field
        )
        assert _refused_field(ShiftUpdate, **{field: value}) == field
