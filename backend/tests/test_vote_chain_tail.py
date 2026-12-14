"""An integrity check notices votes removed from the end of the chain.

``verify_vote_integrity`` rebuilds the vote chain from GENESIS, so a vote
taken out of the middle leaves its successor unlinked and reads
CHAIN_BROKEN. Removing the last vote, or the last several, leaves a shorter
chain that still links from GENESIS to its new end, and the check passed.
The election records the hash of the last vote it chained
(``last_chain_hash``), so a walk that ends anywhere else has lost votes.
"""

import uuid
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services import election_service as election_service_module
from app.services.election_service import ElectionService, vote_signing_key_id
from tests.test_signing_key_cutover import _DEDICATED, _T0, _seal, _vote

pytestmark = pytest.mark.unit


def _service(election, votes) -> ElectionService:
    db = MagicMock()
    db.execute = AsyncMock(
        side_effect=[
            MagicMock(scalar_one_or_none=MagicMock(return_value=election)),
            MagicMock(
                scalars=MagicMock(
                    return_value=MagicMock(all=MagicMock(return_value=votes))
                )
            ),
        ]
    )
    return ElectionService(db)


def _chained(count: int) -> list:
    votes = [_vote(_T0 + timedelta(minutes=i)) for i in range(count)]
    signer = ElectionService(MagicMock())
    key = (_DEDICATED, vote_signing_key_id(_DEDICATED))
    _seal(signer, votes, [key] * count)
    return votes


@pytest.fixture(autouse=True)
def _signing_key(monkeypatch):
    monkeypatch.setattr(
        election_service_module.settings, "VOTE_SIGNING_KEY", _DEDICATED
    )


async def _check(election, votes) -> dict:
    return await _service(election, votes).verify_vote_integrity(
        uuid.uuid4(), uuid.uuid4(), audit=False
    )


async def test_an_intact_chain_passes():
    votes = _chained(3)
    election = SimpleNamespace(last_chain_hash=votes[-1].chain_hash)

    result = await _check(election, votes)

    assert result["integrity_status"] == "PASS"
    assert result["chain_verified"] is True


async def test_removing_the_last_vote_breaks_the_chain():
    votes = _chained(3)
    election = SimpleNamespace(last_chain_hash=votes[-1].chain_hash)

    result = await _check(election, votes[:-1])

    assert result["integrity_status"] == "CHAIN_BROKEN"
    assert result["chain_verified"] is False


async def test_removing_every_vote_breaks_the_chain():
    votes = _chained(2)
    election = SimpleNamespace(last_chain_hash=votes[-1].chain_hash)

    result = await _check(election, [])

    assert result["integrity_status"] == "CHAIN_BROKEN"


async def test_an_election_with_no_recorded_tail_is_walked_as_before():
    """Votes cast before the chain existed leave ``last_chain_hash`` empty;
    there is nothing to compare the end of the walk with."""
    votes = _chained(2)
    election = SimpleNamespace(last_chain_hash=None)

    result = await _check(election, votes[:-1])

    assert result["integrity_status"] == "PASS"
