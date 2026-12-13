"""A receipt check names the contest the vote was cast in, not an item id.

A vote on an Approve/Deny question with no office of its own is stored under
the item's id, and the receipt check returned that column as-is, so a member
checking their receipt read "Position: item_3_camera".
"""

import uuid
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.api.v1.endpoints.elections import _verify_receipt

pytestmark = pytest.mark.unit

BALLOT_ITEMS = [
    {
        "id": "item_1_president",
        "type": "officer_election",
        "title": "Election for President",
        "position": "President",
    },
    {
        "id": "item_3_camera",
        "type": "general_vote",
        "title": "Purchase a thermal imaging camera",
        "vote_type": "approval",
    },
]


def _db(vote, election):
    results = []
    for row in (vote, election):
        result = MagicMock()
        result.scalar_one_or_none.return_value = row
        results.append(result)
    db = MagicMock()
    db.execute = AsyncMock(side_effect=results)
    return db


def _vote(position):
    return SimpleNamespace(
        position=position,
        deleted_at=None,
        is_test=False,
        voted_at=datetime(2099, 1, 12, 19, 0, tzinfo=timezone.utc),
    )


async def test_a_question_vote_is_named_by_its_title():
    election = SimpleNamespace(ballot_items=BALLOT_ITEMS)
    verdict = await _verify_receipt(
        _db(_vote("item_3_camera"), election), uuid.uuid4(), "r" * 64
    )
    assert verdict["verified"] is True
    assert verdict["position"] == "Purchase a thermal imaging camera"


async def test_an_office_vote_keeps_the_office_name():
    election = SimpleNamespace(ballot_items=BALLOT_ITEMS)
    verdict = await _verify_receipt(
        _db(_vote("President"), election), uuid.uuid4(), "r" * 64
    )
    assert verdict["position"] == "President"
