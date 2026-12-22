"""A session split between hours categories keeps every minute.

Each share used to be cut down to a whole minute on its own, so 45 minutes
split 50/50 credited 22 and 22 and the member lost a minute on every such
event.
"""

import math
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

    def test_a_tie_goes_to_the_larger_percentage_whatever_the_order(self):
        # 52.5 and 22.5 minutes: the odd minute goes to the 70% share.
        assert split_minutes_by_percentage(75, [70, 30]) == [53, 22]
        assert split_minutes_by_percentage(75, [30, 70]) == [22, 53]

    def test_the_order_of_the_categories_does_not_change_the_shares(self):
        # The event card's preview and the crediting read the mappings in
        # different orders and must add up the same.
        rng = random.Random(7)
        for _ in range(2000):
            percentages = [rng.randint(1, 60) for _ in range(rng.randint(2, 4))]
            minutes = rng.randint(1, 600)
            shares = split_minutes_by_percentage(minutes, percentages)
            order = list(range(len(percentages)))
            rng.shuffle(order)
            shuffled = split_minutes_by_percentage(
                minutes, [percentages[i] for i in order]
            )
            assert sorted(zip(percentages, shares)) == sorted(
                zip([percentages[i] for i in order], shuffled)
            )

    def test_an_exact_share_is_not_given_an_extra_minute(self):
        # 22, 13.2, 4.4 and 4.4: the 50% share is owed exactly 22.
        shares = split_minutes_by_percentage(44, [50, 30, 10, 10])
        assert shares[0] == 22
        assert sum(shares) == 44

    def test_the_last_minute_goes_to_the_share_furthest_short(self):
        # 7.8 and 31.2 minutes are owed.
        assert split_minutes_by_percentage(39, [20, 80]) == [8, 31]

    def test_a_two_way_split_is_each_share_rounded_to_the_nearest_minute(self):
        for first in range(1, 100):
            for minutes in range(2, 300):
                shares = split_minutes_by_percentage(minutes, [first, 100 - first])
                exact = minutes * first / 100
                assert sum(shares) == minutes
                if 1 <= exact <= minutes - 1:
                    assert abs(shares[0] - exact) <= 0.5 + 1e-9, (minutes, first)

    def test_no_share_passes_its_exact_figure_rounded_up(self):
        rng = random.Random(11)
        for _ in range(3000):
            percentages = [rng.randint(1, 60) for _ in range(rng.randint(2, 4))]
            minutes = rng.randint(len(percentages), 600)
            shares = split_minutes_by_percentage(minutes, percentages)
            assert sum(shares) == minutes * sum(percentages) // 100 or (
                minutes * sum(percentages) // 100 < len(percentages)
            )
            for share, pct in zip(shares, percentages):
                assert share == 1 or share <= math.ceil(minutes * pct / 100 - 1e-9)

    def test_a_longer_session_never_lowers_a_share(self):
        # 74 to 75 minutes at 45/45/10 took the 10% share from 8 to 7 when
        # the left-over minutes went to the largest remainders.
        for percentages in ([45, 45, 10], [50, 30, 20], [21, 61, 18], [70, 30]):
            previous = split_minutes_by_percentage(1, percentages)
            for minutes in range(2, 481):
                shares = split_minutes_by_percentage(minutes, percentages)
                assert all(b >= a for a, b in zip(previous, shares)), minutes
                previous = shares

    def test_every_share_stays_within_a_minute_of_its_exact_figure(self):
        for percentages in ([45, 45, 10], [50, 30, 20], [21, 61, 18], [70, 30]):
            for minutes in range(100, 481):
                shares = split_minutes_by_percentage(minutes, percentages)
                for share, pct in zip(shares, percentages):
                    assert abs(share - minutes * pct / 100) < 1, (minutes, shares)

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
