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


def _session_returning(votes) -> MagicMock:
    db = MagicMock()
    db.execute = AsyncMock(
        return_value=MagicMock(
            scalars=MagicMock(return_value=MagicMock(all=MagicMock(return_value=votes)))
        )
    )
    return db


async def _reseal(election, remaining) -> None:
    service = ElectionService(_session_returning(remaining))
    await service.reseal_chain_after_test_vote_removal(election)


def _rehearsal(count: int) -> list:
    votes = _chained(count)
    for vote in votes:
        vote.is_test = True
    return votes


class TestRemovingACandidateWithTestBallots:
    """Removing a candidate deletes its test ballots with it (the
    relationship cascades), and those ballots were chained like real ones.
    The chain is re-sealed so the integrity check does not report their
    removal as tampering."""

    async def test_removing_the_last_test_votes_moves_the_tail(self):
        votes = _rehearsal(3)
        election = SimpleNamespace(
            id="election-1", last_chain_hash=votes[-1].chain_hash
        )

        await _reseal(election, votes[:-1])

        assert election.last_chain_hash == votes[1].chain_hash
        assert (await _check(election, votes[:-1]))["integrity_status"] == "PASS"

    async def test_removing_every_test_vote_clears_the_tail(self):
        votes = _rehearsal(2)
        election = SimpleNamespace(
            id="election-1", last_chain_hash=votes[-1].chain_hash
        )

        await _reseal(election, [])

        assert election.last_chain_hash is None
        assert (await _check(election, []))["integrity_status"] == "PASS"

    async def test_a_gap_in_a_rehearsal_chain_is_chained_again(self):
        votes = _rehearsal(3)
        election = SimpleNamespace(
            id="election-1", last_chain_hash=votes[-1].chain_hash
        )
        remaining = [votes[0], votes[2]]

        await _reseal(election, remaining)

        assert (await _check(election, remaining))["integrity_status"] == "PASS"

    async def test_real_votes_are_never_rechained(self):
        """An election rolled back to draft can hold real votes. A gap
        beside them is left for the integrity check to report rather than
        rewriting a real vote's hash."""
        votes = _chained(3)
        votes[1].is_test = True
        real_hash = votes[2].chain_hash
        election = SimpleNamespace(id="election-1", last_chain_hash=real_hash)

        await _reseal(election, [votes[0], votes[2]])

        assert votes[2].chain_hash == real_hash
        assert election.last_chain_hash == real_hash


def test_candidate_removal_reseals_the_chain():
    """The endpoint is what deletes the votes; it must re-seal after the
    cascade has run and before it commits."""
    import inspect

    from app.api.v1.endpoints import elections

    source = inspect.getsource(elections.delete_candidate)
    delete_at = source.index("await db.delete(candidate)")
    reseal_at = source.index("reseal_chain_after_test_vote_removal(election)")
    assert delete_at < source.index("await db.flush()") < reseal_at
    assert reseal_at < source.index("await db.commit()")
