"""Leave prorates a year-crossing requirement over the months it names.

A requirement configured November to January keeps last winter's window open
through the following October (``_get_custom_annual_window``), so a late
completion still counts. Leave and waivers used to prorate the target over
that stretched window too: a member on leave for December owed 8 of 12 hours
on January 31 and 11 of 12 on February 1, and went from met to short
overnight with nothing else changed. The target is now prorated over the
configured cycle in both graders (CLAUDE.md pitfall #29).

No database: the inputs are the in-memory shapes both graders accept.
"""

from datetime import date
from types import SimpleNamespace

import pytest

from app.models.training import TrainingStatus
from app.services.training_compliance import (
    evaluate_member_requirement_detail,
    proration_window,
)
from app.services.training_service import TrainingService
from app.services.training_waiver_service import WaiverPeriod

pytestmark = pytest.mark.unit

DECEMBER_LEAVE = [WaiverPeriod(date(2025, 12, 1), date(2025, 12, 31))]


def _req(**kwargs):
    fields = {
        "id": "req-winter",
        "name": "Winter Operations",
        "description": None,
        "requirement_type": SimpleNamespace(value="hours"),
        "training_type": None,
        "frequency": SimpleNamespace(value="annual"),
        "year": None,
        "due_date_type": None,
        "rolling_period_months": None,
        "required_hours": 12.0,
        "required_courses": None,
        "required_shifts": None,
        "required_calls": None,
        "required_call_types": None,
        "category_ids": None,
        "applies_to_all": True,
        "required_roles": None,
        "required_membership_types": None,
        "required_positions": None,
        "start_date": None,
        "due_date": None,
        "period_start_month": 11,
        "period_start_day": None,
        "period_end_month": 1,
        "period_end_day": None,
        "include_current_month": None,
        "name_match_until": None,
        "registry_code": None,
        "registry_name": None,
        "recency_days": None,
    }
    fields.update(kwargs)
    return SimpleNamespace(**fields)


def _record(when: date, hours: float):
    return SimpleNamespace(
        id="rec",
        course_id=None,
        course_name="Drill",
        course_code=None,
        training_type=None,
        status=TrainingStatus.COMPLETED,
        completion_date=when,
        expiration_date=None,
        hours_completed=hours,
        credit_hours=hours,
        certification_number=None,
        issuing_agency=None,
        category_id=None,
        category_ids=None,
        created_at=None,
        source_event_id=None,
        match_key=None,
        certification_key=None,
    )


RECORDS = [_record(date(2026, 1, 20), 8.0)]


@pytest.mark.parametrize("today", [date(2026, 1, 31), date(2026, 2, 1)])
def test_the_grader_keeps_the_same_target_once_the_window_closes(today):
    ev = evaluate_member_requirement_detail(
        _req(), RECORDS, today, waivers=DECEMBER_LEAVE
    )
    assert ev.progress_required == 8.0
    assert ev.status == TrainingStatus.COMPLETED.value
    assert ev.waived_months == 1
    assert ev.monthly_needed == 4.0


@pytest.mark.parametrize("today", [date(2026, 1, 31), date(2026, 2, 1)])
def test_my_training_keeps_the_same_target_once_the_window_closes(today):
    detail = TrainingService.evaluate_requirement_detail(
        _req(), RECORDS, today, waivers=DECEMBER_LEAVE
    )
    assert detail["required_hours"] == 8.0
    assert detail["is_met"] is True


def test_leave_in_the_gap_reduces_nothing():
    # March is not a month the requirement names, so leave then is not a
    # month excused from it.
    march_leave = [WaiverPeriod(date(2026, 3, 1), date(2026, 3, 31))]
    ev = evaluate_member_requirement_detail(
        _req(), [], date(2026, 4, 15), waivers=march_leave
    )
    assert ev.progress_required == 12.0
    assert ev.waived_months == 0


def test_a_late_completion_in_the_gap_still_counts():
    ev = evaluate_member_requirement_detail(
        _req(), [_record(date(2026, 3, 10), 12.0)], date(2026, 4, 15)
    )
    assert ev.status == TrainingStatus.COMPLETED.value
    assert ev.window_end == "2026-10-31"


class TestProrationWindow:
    def test_a_stretched_window_ends_at_the_configured_month(self):
        assert proration_window(_req(), date(2025, 11, 1), date(2026, 10, 31)) == (
            date(2025, 11, 1),
            date(2026, 1, 31),
        )

    def test_an_open_window_is_unchanged(self):
        assert proration_window(_req(), date(2025, 11, 1), date(2026, 1, 31)) == (
            date(2025, 11, 1),
            date(2026, 1, 31),
        )

    def test_a_same_year_window_is_unchanged(self):
        req = _req(period_start_month=3, period_end_month=6)
        assert proration_window(req, date(2026, 3, 1), date(2026, 6, 30)) == (
            date(2026, 3, 1),
            date(2026, 6, 30),
        )

    def test_a_rolling_window_is_unchanged(self):
        req = _req(due_date_type="rolling", rolling_period_months=12)
        assert proration_window(req, date(2025, 11, 1), date(2026, 10, 31)) == (
            date(2025, 11, 1),
            date(2026, 10, 31),
        )
