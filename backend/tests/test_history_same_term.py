"""Merging titles or people: when two entries for one title are one term."""

from datetime import date

import pytest

from app.models.history import HistoricalMemberPeriodTitle
from app.services.history_service import repeated_terms, same_term

pytestmark = pytest.mark.unit


def _term(began: int | None, ended: int | None) -> HistoricalMemberPeriodTitle:
    return HistoricalMemberPeriodTitle(
        held_from_date=date(began, 1, 1) if began else None,
        held_to_date=date(ended, 1, 1) if ended else None,
    )


@pytest.mark.parametrize(
    ("one", "other", "same"),
    [
        ((None, 1955), (1960, 1963), False),
        ((None, 1960), (1960, 1963), False),
        ((None, 1962), (1960, 1963), True),
        ((None, None), (1960, 1963), True),
        ((None, 1955), (None, 1963), False),
        ((None, 1955), (None, 1955), True),
        ((None, 1955), (None, None), True),
        ((1952, 1954), (1954, 1958), False),
        ((1952, 1955), (1954, 1958), True),
        ((1952, None), (1952, 1958), True),
        # Nothing says the earlier term lasted until the later one began.
        ((2008, None), (2014, None), False),
        ((2008, None), (2014, 2017), False),
        ((2008, 2015), (2014, None), True),
    ],
)
def test_known_dates_tell_terms_apart(one, other, same):
    assert same_term(_term(*one), _term(*other)) is same
    assert same_term(_term(*other), _term(*one)) is same


@pytest.mark.parametrize("column", ["position_term_id", "rank_term_id"])
def test_terms_from_different_offices_or_ranks_are_never_one(column):
    one, other = _term(1952, None), _term(1952, None)
    setattr(one, column, "term-1")
    setattr(other, column, "term-2")
    assert same_term(one, other) is False
    setattr(other, column, None)
    assert same_term(one, other) is True


@pytest.mark.parametrize(
    ("held", "incoming", "repeats"),
    [
        # One undated entry could be either term, so both stay.
        ([(None, None)], [(1950, 1953), (1960, 1963)], {}),
        ([(1950, 1953), (1960, 1963)], [(None, None)], {}),
        # Alone, it is that term.
        ([(None, None)], [(1950, 1953)], {0: 0}),
        # An exact repeat is settled first and answers for one entry only.
        ([(1950, 1953)], [(1950, 1953), (1950, 1953)], {0: 0}),
        ([(None, None), (1950, 1953)], [(1950, 1953), (1960, 1963)], {0: 1, 1: 0}),
    ],
)
def test_a_held_term_answers_for_one_incoming_term(held, incoming, repeats):
    kept = [_term(*years) for years in held]
    links = [_term(*years) for years in incoming]
    for index, link in enumerate(links):
        link.id = str(index)
    found = repeated_terms(kept, links)
    assert {int(key): kept.index(value) for key, value in found.items()} == repeats
