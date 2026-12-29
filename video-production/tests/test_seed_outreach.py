"""The demo year's finished work must be over on whatever day it is seeded."""

import sys
from datetime import date, timedelta
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "demo"))

import seed_outreach  # noqa: E402
from seed_outreach import Seeder, earlier_this_year  # noqa: E402

FINISHED = sorted(
    {row[0] for row in Seeder.HISTORY}
    | {row[3] for row in Seeder.VISITS}
    | {row[0] for row in Seeder.CRR}
)


def test_the_last_finished_day_is_the_latest_one_listed():
    assert seed_outreach.LAST_FINISHED == FINISHED[-1]


@pytest.mark.parametrize(
    "today", [date(2026, 3, 3), date(2026, 6, 1), date(2026, 12, 12), date(2028, 3, 2)]
)
def test_finished_work_is_before_today_and_in_order(today):
    days = [earlier_this_year(*asked, today) for asked in FINISHED]

    assert days == sorted(days)
    assert all(day.year == today.year for day in days)
    assert days[-1] <= today - timedelta(days=1)


def test_late_december_keeps_the_days_as_written():
    today = date(2026, 12, 21)

    assert [earlier_this_year(*asked, today) for asked in FINISHED] == [
        date(2026, *asked) for asked in FINISHED
    ]


def test_too_early_in_the_year_is_refused():
    with pytest.raises(SystemExit, match="March or later"):
        earlier_this_year(3, 27, date(2026, 1, 15))
