"""The physicals department must hold the numbers Script 21 says out loud."""

import sys
from datetime import date
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "demo"))

import seed_physicals as seed  # noqa: E402

GRACE_DAYS = 30


def test_forty_one_of_forty_five_are_current():
    late = {
        *(name for name, days in seed.LAPSED.items() if days < -GRACE_DAYS),
        seed.UNLINKED,
        seed.NOTHING,
        seed.HEARING_LATE,
    }

    # The administrator who set the department up is the forty-fifth member.
    assert len(seed.MEMBERS) + 1 == 45
    assert len(seed.MEMBERS) + 1 - len(late) == 41


def test_every_special_case_is_a_member():
    names = {seed.username(first, last) for first, last, _, _ in seed.MEMBERS}

    assert len(names) == len(seed.MEMBERS)
    assert {
        *seed.RUNS_OUT_IN,
        *seed.LAPSED,
        *seed.SELF_RECORDED,
        seed.COORDINATOR,
        seed.UNLINKED,
        seed.NOTHING,
        seed.HEARING_LATE,
    } <= names


def test_only_the_past_due_member_in_grace_is_still_current():
    past_due = {name: days for name, days in seed.RUNS_OUT_IN.items() if days < 0}

    assert list(past_due) == ["gtanaka"]
    assert -GRACE_DAYS <= past_due["gtanaka"] < 0


@pytest.mark.parametrize(
    ("day", "visit"),
    [
        (date(2027, 1, 8), date(2027, 1, 8)),
        (date(2027, 1, 9), date(2027, 1, 11)),
        (date(2027, 1, 10), date(2027, 1, 11)),
        (date(2027, 1, 11), date(2027, 1, 11)),
    ],
)
def test_a_weekend_visit_moves_to_monday(day, visit):
    assert seed.weekday(day) == visit


def test_a_leap_day_visit_was_a_day_earlier_the_year_before():
    assert seed.years_before(date(2028, 2, 29)) == date(2027, 2, 28)
