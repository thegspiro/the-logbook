"""A member excused for a whole period reads "Excused" and counts as met
(owner decisions 2026-11-30 and 2026-12-01).

``adjust_required`` once kept at least one active month, so a member a waiver
or leave excused for the entire period still owed a twelfth of an annual
target and showed short. That floor is gone (owner decision 2026-12-15,
TR2-5): a nearly excused period owes only its unexcused share. The grader
reports a fully excused period as met and
``excused``, and My Training's card takes both from the grader rather than
deciding for itself (CLAUDE.md pitfall #29). 2026-11-30 had it "Not
applicable"; the owner changed it to "Excused", counted as met, on
2026-12-01.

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
from app.services.training_waiver_service import (
    WaiverPeriod,
    adjust_required,
    fully_excused,
)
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
    def test_a_whole_year_excused_is_met_and_excused(self, req):
        detail, graded = _both(req, [YEAR])

        assert graded.status == "completed"
        assert graded.excused is True
        assert detail["is_met"] is True
        assert detail["excused"] is True
        assert detail["not_applicable"] is False

    def test_eleven_months_excused_still_owes_the_twelfth(self, req):
        detail, graded = _both(req, [TO_NOVEMBER])

        assert graded.status != NOT_YET_HELD_STATUS
        assert graded.excused is False
        assert detail["excused"] is False
        assert detail["not_applicable"] is False


class TestNoOneMonthFloor:
    """Owner decision 2026-12-15 (TR2-5): leave lowers a target by the time it
    excused, with no floor of one month's share."""

    YEAR_START = date(2026, 1, 1)
    YEAR_END = date(2026, 12, 31)

    def _all_but_half_of_december(self, rule):
        # 1 January to 16 December: 16 of December's 31 days.
        return [
            WaiverPeriod(
                start_date=self.YEAR_START,
                end_date=date(2026, 12, 16),
                month_rule=rule,
            )
        ]

    def test_half_a_month_left_owes_half_a_months_share(self):
        adjusted, waived, active = adjust_required(
            36.0,
            self.YEAR_START,
            self.YEAR_END,
            self._all_but_half_of_december("half"),
        )

        assert waived == 12
        assert active == 0.5
        assert adjusted == 1.5  # 36 x 0.5 / 12, not the 3.0 a month's floor left

    def test_proportional_days_left_owe_their_share(self):
        adjusted, _waived, active = adjust_required(
            36.0,
            self.YEAR_START,
            self.YEAR_END,
            self._all_but_half_of_december("proportional"),
        )

        assert active == 0.48  # 15 of December's 31 days
        assert adjusted == 1.45  # 36 x (15/31) / 12

    def test_a_whole_unit_target_rounds_the_remainder_down(self):
        adjusted, _waived, _active = adjust_required(
            12,
            self.YEAR_START,
            self.YEAR_END,
            self._all_but_half_of_december("half"),
            whole_units=True,
        )

        assert adjusted == 0  # 12 x 0.5 / 12 is half a shift, which nobody owes

    def test_an_hours_target_prorated_to_nothing_is_met(self):
        # One hour a year with half of December left owes 0.04; a quarter of
        # an hour a year owes 0.01. A target small enough rounds to 0.00, and
        # a member cannot be short of nothing.
        req = _req(required_hours=0.1)
        graded = evaluate_member_requirement_detail(
            req, [], TODAY, waivers=self._all_but_half_of_december("half")
        )

        assert graded.progress_required == 0
        assert graded.status == "completed"
        assert graded.excused is False
