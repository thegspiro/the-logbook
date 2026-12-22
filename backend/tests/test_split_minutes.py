"""A session split between hours categories keeps every minute.

Each share used to be cut down to a whole minute on its own, so 45 minutes
split 50/50 credited 22 and 22 and the member lost a minute on every such
event.
"""

import random

import pytest

from app.utils.hours import split_minutes_by_percentage

pytestmark = pytest.mark.unit


class TestSplitMinutes:
    def test_an_odd_minute_goes_to_the_first_of_two_equal_shares(self):
        assert split_minutes_by_percentage(45, [50, 50]) == [23, 22]

    def test_the_left_over_minute_goes_to_the_share_that_lost_most(self):
        # 75 minutes at 30/70 is 22.5 and 52.5; at 33/67 it is 24.75 and
        # 50.25, so the first share is the one cut hardest.
        assert split_minutes_by_percentage(75, [33, 67]) == [25, 50]

    def test_a_single_full_share_is_the_session(self):
        assert split_minutes_by_percentage(52, [100]) == [52]

    def test_an_exact_split_is_unchanged(self):
        assert split_minutes_by_percentage(60, [70, 30]) == [42, 18]

    def test_a_share_is_never_under_a_minute(self):
        assert split_minutes_by_percentage(1, [50, 50]) == [1, 1]

    def test_the_minimum_minute_comes_out_of_the_largest_share(self):
        # 37.62 and 0.38: the mapped category still gets its minute, and the
        # two still add up to the 38 attended.
        assert split_minutes_by_percentage(38, [99, 1]) == [37, 1]

    def test_an_exact_tie_goes_to_the_earlier_share(self):
        # 7.35, 21.35 and 6.30: the first two lose the same 0.35.
        assert split_minutes_by_percentage(35, [21, 61, 18]) == [8, 21, 6]

    def test_shares_short_of_the_whole_do_not_grow_to_fill_it(self):
        assert split_minutes_by_percentage(45, [50]) == [22]

    def test_shares_add_up_to_the_session_whenever_they_total_100(self):
        rng = random.Random(20261222)
        for _ in range(5000):
            parts = rng.randint(1, 4)
            cuts = sorted(rng.randint(1, 99) for _ in range(parts - 1))
            percentages = [b - a for a, b in zip([0, *cuts], [*cuts, 100])]
            if 0 in percentages:
                continue
            minutes = rng.randint(parts, 1440)
            shares = split_minutes_by_percentage(minutes, percentages)
            assert sum(shares) == minutes, (minutes, percentages, shares)
            assert min(shares) >= 1
