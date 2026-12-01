"""A member excused for a whole period reads "Not applicable" (owner decision
2026-11-30).

``adjust_required`` keeps at least one active month, so a member a waiver or
leave excused for the entire period still owed a twelfth of an annual target
and showed short. The grader now says such a period is not graded at all, the
status a session requirement with nothing held yet has, and My Training's card
takes that from the grader rather than deciding for itself (CLAUDE.md pitfall
#29).

No database: the inputs are the in-memory shapes both functions accept.
"""

from datetime import date
from types import SimpleNamespace

import pytest

from app.services.training_compliance import (
    NOT_YET_HELD_STATUS,
    evaluate_member_requirement_detail,
)
from app.services.training_service import TrainingService
from app.services.training_waiver_service import WaiverPeriod, fully_excused
from tests.test_requirement_detail_agrees_with_grader import _record, _req

pytestmark = pytest.mark.unit

TODAY = date(2026, 11, 20)
YEAR = WaiverPeriod(start_date=date(2026, 1, 1), end_date=date(2026, 12, 31))
TO_NOVEMBER = WaiverPeriod(start_date=date(2026, 1, 1), end_date=date(2026, 11, 30))


class TestFullyExcused:
    def test_every_month_excused(self):
        assert fully_excused(date(2026, 1, 1), date(2026, 12, 31), [YEAR])

    def test_a_month_left_is_not(self):
        assert not fully_excused(date(2026, 1, 1), date(2026, 12, 31), [TO_NOVEMBER])

    def test_no_waivers_or_no_window_is_not(self):
        assert not fully_excused(date(2026, 1, 1), date(2026, 12, 31), [])
        assert not fully_excused(None, None, [YEAR])

    def test_a_waiver_for_another_requirement_is_not(self):
        scoped = WaiverPeriod(
            start_date=date(2026, 1, 1),
            end_date=date(2026, 12, 31),
            requirement_ids=["other-req"],
        )
        assert not fully_excused(
            date(2026, 1, 1), date(2026, 12, 31), [scoped], req_id="req-1"
        )


def _both(req, waivers):
    records = [_record(completion_date=date(2026, 3, 15), hours_completed=0.0)]
    detail = TrainingService.evaluate_requirement_detail(
        req, records, TODAY, waivers=waivers
    )
    graded = evaluate_member_requirement_detail(req, records, TODAY, waivers=waivers)
    return detail, graded


@pytest.mark.parametrize(
    "req",
    [
        _req(),
        _req(
            requirement_type=SimpleNamespace(value="shifts"),
            required_hours=None,
            required_shifts=24,
        ),
    ],
    ids=["hours", "shifts"],
)
class TestTheGraderAndTheCardAgree:
    def test_a_whole_year_excused_is_not_applicable(self, req):
        detail, graded = _both(req, [YEAR])

        assert graded.status == NOT_YET_HELD_STATUS
        assert detail["not_applicable"] is True
        assert detail["is_met"] is False

    def test_eleven_months_excused_still_owes_the_twelfth(self, req):
        detail, graded = _both(req, [TO_NOVEMBER])

        assert graded.status != NOT_YET_HELD_STATUS
        assert detail["not_applicable"] is False
