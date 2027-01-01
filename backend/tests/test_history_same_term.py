"""Merging titles or people: when two entries for one title are one term."""

from datetime import date

import pytest

from app.models.history import HistoricalMemberPeriodTitle
from app.services.history_service import same_term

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
    ],
)
def test_known_dates_tell_terms_apart(one, other, same):
    assert same_term(_term(*one), _term(*other)) is same
    assert same_term(_term(*other), _term(*one)) is same
