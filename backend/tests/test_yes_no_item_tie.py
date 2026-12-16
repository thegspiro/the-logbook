"""A tied Yes/No item does not carry, whatever the tie policy.

``co_winners`` seats every candidate tied for a seat, which is right for an
officer race and wrong for a question: Approve and Deny tied both came back
``is_winner``, and ``_sync_package_statuses`` read the winning Approve row as
an elected applicant. An even split on a motion fails. Reachable once a
membership vote stage's "Most Votes" rule reaches its ballot item.

DB mocked; no MySQL.
"""

from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import uuid4

import pytest

from app.services.election_service import ElectionService

pytestmark = pytest.mark.unit


def _candidate(name):
    return SimpleNamespace(id=str(uuid4()), name=name, position="item-1")


def _election():
    return SimpleNamespace(
        voting_method="simple_majority",
        victory_condition="most_votes",
        anonymous_voting=False,
        victory_percentage=None,
        victory_threshold=None,
        tie_policy="co_winners",
        seats_per_position=1,
    )


def _votes(*pairs):
    return [
        SimpleNamespace(
            candidate_id=cand.id, voter_hash=str(uuid4()), voter_id=str(uuid4())
        )
        for cand, count in pairs
        for _ in range(count)
    ]


async def _tally(candidates, votes, item):
    svc = ElectionService(MagicMock())
    return await svc._calculate_candidate_results(
        candidates, votes, _election(), total_eligible=len(votes), item=item
    )


YES_NO_ITEM = {"id": "item-1", "vote_type": "approval", "victory_condition": None}


async def test_a_tied_yes_no_item_elects_nobody():
    approve, deny = _candidate("Approve"), _candidate("Deny")
    results = await _tally(
        [approve, deny], _votes((approve, 3), (deny, 3)), YES_NO_ITEM
    )
    assert [r.is_winner for r in results] == [False, False]
    assert all(r.is_tied for r in results)


async def test_an_untied_yes_no_item_still_carries():
    approve, deny = _candidate("Approve"), _candidate("Deny")
    results = await _tally(
        [approve, deny], _votes((approve, 4), (deny, 3)), YES_NO_ITEM
    )
    winners = [r.candidate_name for r in results if r.is_winner]
    assert winners == ["Approve"]


async def test_a_tied_candidate_race_still_seats_co_winners():
    a, b = _candidate("A"), _candidate("B")
    results = await _tally([a, b], _votes((a, 2), (b, 2)), None)
    assert all(r.is_winner for r in results)
