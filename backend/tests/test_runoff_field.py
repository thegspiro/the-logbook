"""Which candidates advance to a runoff (``_runoff_field``).

Under a majority, supermajority or threshold rule, a race with no winner
need not be flagged as a tie: two candidates level below the bar, or a
4-2 split short of two thirds, mark nobody ``is_tied``, because only
candidates who clear the bar can tie. Eliminate Lowest then dropped the
last of two and drafted a runoff with one candidate on the ballot, chosen
by ballot order, who would be elected unopposed.
"""

from types import SimpleNamespace

import pytest

from app.services.election_service import _runoff_field

pytestmark = pytest.mark.unit


def _field(*names: str) -> list:
    return [SimpleNamespace(id=name, name=name) for name in names]


def _names(field: list) -> list:
    return [c.name for c in field]


class TestEliminateLowest:
    def test_an_unflagged_two_way_race_keeps_both(self):
        """3-3 under majority, or 4-2 under two thirds: no winner, no tie
        flag. The runoff must still be a contest between the two."""
        assert _names(
            _runoff_field(_field("A", "B"), set(), 1, "eliminate_lowest")
        ) == [
            "A",
            "B",
        ]

    def test_a_two_seat_race_of_three_keeps_three(self):
        assert _names(
            _runoff_field(_field("A", "B", "C"), set(), 2, "eliminate_lowest")
        ) == ["A", "B", "C"]

    def test_drops_the_last_when_a_contest_remains(self):
        assert _names(
            _runoff_field(_field("A", "B", "C"), set(), 1, "eliminate_lowest")
        ) == ["A", "B"]

    def test_a_flagged_tie_reruns_between_the_tied(self):
        assert _names(
            _runoff_field(_field("A", "B"), {"A", "B"}, 1, "eliminate_lowest")
        ) == ["A", "B"]


class TestTopTwo:
    def test_keeps_the_top_two(self):
        assert _names(_runoff_field(_field("A", "B", "C"), set(), 1, "top_two")) == [
            "A",
            "B",
        ]

    def test_no_runoff_when_the_field_fits_the_seats(self):
        assert _runoff_field(_field("A"), set(), 1, "top_two") == []
