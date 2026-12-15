"""Voting attendance tallies reported as data, whether the member passes.

``attendance_reason`` says why a member fails an attendance rule and nothing
when they pass; the member's own eligibility card shows the numbers either
way. These tests hold the two readers of one rule to the same answer.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.services.membership_tier_service import RecentAttendance
from app.services.voter_rules import (
    attendance_check,
    attendance_reason,
    type_attendance_checks,
)

pytestmark = pytest.mark.unit

COUNT = {"mode": "count", "min_meetings": 6, "of_last_meetings": 12}
PCT = {"mode": "percent", "min_pct": 50, "period_months": 12}


def _recent(attended, considered, looked_back, waived):
    return RecentAttendance(
        attended=attended,
        considered=considered,
        looked_back=looked_back,
        waived=waived,
    )


def _svc(recent=None, pct=100.0):
    return SimpleNamespace(
        get_recent_meeting_attendance=AsyncMock(return_value=recent),
        get_meeting_attendance_pct=AsyncMock(return_value=pct),
    )


async def test_count_rule_short_reports_the_numbers():
    check = await attendance_check(_svc(_recent(4, 12, 12, 0)), "u", "o", COUNT)
    assert (
        check.mode,
        check.met,
        check.attended,
        check.considered,
        check.required,
    ) == ("count", False, 4, 12, 6)


async def test_count_rule_met_still_reports_the_numbers():
    check = await attendance_check(_svc(_recent(7, 12, 12, 0)), "u", "o", COUNT)
    assert (check.met, check.attended, check.required) == (True, 7, 6)


async def test_a_waived_meeting_shortens_what_is_counted():
    check = await attendance_check(_svc(_recent(5, 11, 12, 1)), "u", "o", COUNT)
    assert (check.considered, check.required, check.waived, check.met) == (
        11,
        6,
        1,
        False,
    )
    # The window is still the last 12; the waiver shortens what is counted.
    assert check.looked_back == 12


async def test_no_meetings_yet_is_met_with_zeroes():
    check = await attendance_check(_svc(_recent(0, 0, 0, 0)), "u", "o", COUNT)
    assert (check.attended, check.considered, check.required, check.met) == (
        0,
        0,
        0,
        True,
    )


async def test_percent_rule_reports_actual_and_minimum():
    check = await attendance_check(_svc(pct=41.7), "u", "o", PCT)
    assert (
        check.mode,
        check.met,
        check.actual_pct,
        check.min_pct,
        check.period_months,
    ) == ("percent", False, 41.7, 50, 12)


async def test_the_meeting_types_of_the_rule_reach_the_tally():
    svc = _svc(_recent(7, 12, 12, 0))
    check = await attendance_check(
        svc, "u", "o", {**COUNT, "meeting_types": ["business"]}
    )
    svc.get_recent_meeting_attendance.assert_awaited_once_with(
        "u", "o", 12, ["business"]
    )
    # Reported too: two rules with the same numbers differ only by which
    # meetings they count, and the member has to be told which is which.
    assert check.meeting_types == ["business"]


@pytest.mark.parametrize("rule", [COUNT, PCT])
async def test_a_rule_counting_every_meeting_reports_no_types(rule):
    check = await attendance_check(_svc(_recent(7, 12, 12, 0), 80.0), "u", "o", rule)
    assert check.meeting_types is None


async def test_a_percent_rule_reports_its_meeting_types():
    check = await attendance_check(
        _svc(pct=80.0), "u", "o", {**PCT, "meeting_types": ["special"]}
    )
    assert check.meeting_types == ["special"]


@pytest.mark.parametrize(
    "rule",
    [
        None,
        "x",
        {"mode": "none"},
        {"mode": "count", "min_meetings": 0, "of_last_meetings": 12},
        {"mode": "percent", "min_pct": True, "period_months": 12},
    ],
)
async def test_a_rule_attendance_reason_skips_is_skipped(rule):
    svc = _svc(_recent(0, 0, 0, 0))
    assert await attendance_check(svc, "u", "o", rule) is None
    assert await attendance_reason(svc, "u", "o", rule) is None


@pytest.mark.parametrize(
    ("attended", "pct"), [(0, 0.0), (5, 49.9), (6, 50.0), (12, 100.0)]
)
@pytest.mark.parametrize("rule", [COUNT, PCT])
async def test_met_agrees_with_attendance_reason(rule, attended, pct):
    svc = _svc(_recent(attended, 12, 12, 0), pct)
    check = await attendance_check(svc, "u", "o", rule)
    assert check.met is ((await attendance_reason(svc, "u", "o", rule)) is None)


async def test_type_checks_follow_the_members_rows():
    member = SimpleNamespace(
        id="u",
        member_class="operational",
        member_status="regular",
        membership_type="regular",
    )
    rules = {
        "version": 2,
        "types": {"regular": {"may_vote": True, "attendance": [COUNT, PCT]}},
    }
    checks = await type_attendance_checks(
        _svc(_recent(7, 12, 12, 0), 80.0), member, "o", rules, {}
    )
    assert [c.mode for c in checks] == ["count", "percent"]


async def test_type_checks_are_empty_without_per_type_rules():
    member = SimpleNamespace(
        id="u",
        member_class="operational",
        member_status="regular",
        membership_type="regular",
    )
    svc = _svc(_recent(0, 12, 12, 0))
    assert await type_attendance_checks(svc, member, "o", {"version": 1}, {}) == []
