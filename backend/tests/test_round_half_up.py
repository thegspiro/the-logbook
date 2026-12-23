"""Scores round a half up, which ``round()`` on a float does not do."""

from fractions import Fraction

import pytest

from app.services.evaluation_grading import _weighted
from app.services.knowledge_test_grading import score_percent
from app.utils.rounding import round_half_up

pytestmark = pytest.mark.unit


class TestRoundHalfUp:
    @pytest.mark.parametrize(
        ("value", "places", "expected"),
        [
            (0.25, 1, 0.3),
            (4.35, 1, 4.4),
            (1.45, 1, 1.5),
            (2.45, 1, 2.5),
            (4.34, 1, 4.3),
            (3.125, 2, 3.13),
            (87.5, 1, 87.5),
            (0.0, 1, 0.0),
        ],
    )
    def test_named_cases(self, value, places, expected):
        assert round_half_up(value, places) == expected

    def test_every_weighted_mean_of_whole_marks_matches_exact_arithmetic(self):
        # Every score a sheet of up to 40 equally weighted 1-5 marks can
        # produce, against the same rounding done in exact fractions.
        for count in range(1, 41):
            for total in range(count, 5 * count + 1):
                exact = Fraction(total, count)
                want = float(Fraction(int(exact * 10 + Fraction(1, 2)), 10))
                assert round_half_up(total / count, 1) == want, (total, count)


class TestScoresUseIt:
    def test_an_evaluation_mean_on_the_half_rounds_up(self):
        # 87 over 20 is 4.35, which round() gives as 4.3.
        assert _weighted([(1, 4.0)] * 13 + [(1, 5.0)] * 7) == 4.4

    def test_a_knowledge_test_score_on_the_half_rounds_up(self):
        # 1 of 32 points is 3.125%, which round() gives as 3.12.
        assert score_percent(1, 32) == 3.13
