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
    db.delete = AsyncMock()
    db.flush = AsyncMock()
    return db


async def _remove(election, votes, candidate_id: str) -> MagicMock:
    """Remove ``candidate_id``'s test votes from an election holding
    ``votes``; returns the session so a test can read what was deleted."""
    db = _session_returning(votes)
    await ElectionService(db).remove_candidate_test_votes(election, candidate_id)
    return db


def _deleted(db) -> list:
    return [call.args[0] for call in db.delete.await_args_list]


def _rehearsal(count: int) -> list:
    votes = _chained(count)
    for vote in votes:
        vote.is_test = True
    return votes


def _election(tail) -> SimpleNamespace:
    return SimpleNamespace(id="election-1", last_chain_hash=tail)


class TestRemovingACandidateWithTestBallots:
    """Removing a candidate deletes its test ballots, which were chained
    like real ones. The chain is re-sealed so the integrity check does not
    report their removal as tampering."""

    async def test_removing_the_last_test_votes_moves_the_tail(self):
        votes = _rehearsal(3)
        votes[2].candidate_id = "cand-2"
        election = _election(votes[-1].chain_hash)

        db = await _remove(election, votes, "cand-2")

        assert _deleted(db) == [votes[2]]
        assert election.last_chain_hash == votes[1].chain_hash
        assert (await _check(election, votes[:-1]))["integrity_status"] == "PASS"

    async def test_removing_every_test_vote_clears_the_tail(self):
        votes = _rehearsal(2)
        election = _election(votes[-1].chain_hash)

        await _remove(election, votes, "cand-1")

        assert election.last_chain_hash is None
        assert (await _check(election, []))["integrity_status"] == "PASS"

    async def test_a_gap_in_a_rehearsal_chain_is_chained_again(self):
        votes = _rehearsal(3)
        votes[1].candidate_id = "cand-2"
        election = _election(votes[-1].chain_hash)
        remaining = [votes[0], votes[2]]

        await _remove(election, votes, "cand-2")

        assert (await _check(election, remaining))["integrity_status"] == "PASS"

    async def test_real_votes_are_never_rechained(self):
        """An election rolled back to draft can hold real votes. A gap
        beside them is left for the integrity check to report rather than
        rewriting a real vote's hash."""
        votes = _chained(3)
        votes[1].is_test = True
        votes[1].candidate_id = "cand-2"
        real_hash = votes[2].chain_hash
        election = _election(real_hash)

        await _remove(election, votes, "cand-2")

        assert votes[2].chain_hash == real_hash
        assert election.last_chain_hash == real_hash

    async def test_a_chain_already_missing_votes_is_left_broken(self):
        """A real ballot gone from the end of the chain before the removal
        is evidence. Re-sealing would make the shorter chain pass, so the
        tail stays where it was and the check still reports the loss."""
        votes = _chained(3)
        votes[0].is_test = True
        votes[0].candidate_id = "cand-2"
        election = _election(votes[2].chain_hash)
        present = votes[:2]

        await _remove(election, present, "cand-2")

        assert election.last_chain_hash == votes[2].chain_hash
        assert (await _check(election, [votes[1]]))[
            "integrity_status"
        ] == "CHAIN_BROKEN"

    async def test_a_rehearsal_chain_already_missing_votes_is_left_broken(self):
        votes = _rehearsal(3)
        votes[0].candidate_id = "cand-2"
        election = _election(votes[2].chain_hash)

        await _remove(election, votes[:2], "cand-2")

        assert election.last_chain_hash == votes[2].chain_hash

    async def test_a_candidate_without_votes_changes_nothing(self):
        votes = _chained(3)
        election = _election(votes[2].chain_hash)

        db = await _remove(election, votes[:2], "cand-2")

        assert _deleted(db) == []
        assert election.last_chain_hash == votes[2].chain_hash

    async def test_the_votes_are_read_under_a_lock(self):
        """A plain SELECT answers from the snapshot the request's first read
        took (REPEATABLE READ), which can predate a rehearsal ballot that
        committed before this request locked the election. The reseal must
        see that ballot, so the read locks."""
        votes = _rehearsal(1)
        db = await _remove(_election(votes[0].chain_hash), votes, "cand-1")

        statement = db.execute.await_args.args[0]
        assert statement._for_update_arg is not None


def test_candidate_removal_reseals_the_chain():
    """The endpoint removes the test votes and re-seals the chain before the
    candidate (whose relationship would otherwise cascade them away
    unsealed) is deleted, and before it commits."""
    import inspect

    from app.api.v1.endpoints import elections

    source = inspect.getsource(elections.delete_candidate)
    remove_at = source.index("remove_candidate_test_votes(election,")
    assert remove_at < source.index("await db.delete(candidate)")
    assert remove_at < source.index("await db.commit()")
    assert "reseal_chain_after_test_vote_removal" not in source


class TestDecliningANomination:
    """A nominee's decline deletes their candidate row too, so it removes
    the candidate's test ballots and re-seals the chain the same way."""

    @staticmethod
    def _service(real_votes: int):
        from app.models.election import ElectionStatus

        election = SimpleNamespace(
            id="election-1", status=ElectionStatus.DRAFT, last_chain_hash=None
        )
        candidate = SimpleNamespace(
            id="cand-1",
            user_id="user-1",
            is_write_in=False,
            position="Chief",
            name="Dana Okafor",
        )
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                MagicMock(scalar_one_or_none=MagicMock(return_value=election)),
                MagicMock(scalar_one_or_none=MagicMock(return_value=candidate)),
                MagicMock(scalar=MagicMock(return_value=real_votes)),
            ]
        )
        order = MagicMock()
        db.delete = AsyncMock(side_effect=lambda row: order.delete(row))
        db.commit = AsyncMock()
        service = ElectionService(db)
        service.slate_frozen = MagicMock(return_value=False)
        service.release_merged_write_ins = AsyncMock()
        service._audit = AsyncMock()
        service.remove_candidate_test_votes = AsyncMock(
            side_effect=lambda e, c: order.remove(e, c)
        )
        return service, election, candidate, order

    async def test_a_decline_reseals_before_the_candidate_is_deleted(self):
        service, election, candidate, order = self._service(real_votes=0)

        ok, error = await service.respond_to_nomination(
            uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), "user-1", accept=False
        )

        assert (ok, error) == (True, None)
        assert [c[0] for c in order.mock_calls] == ["remove", "delete"]
        assert order.mock_calls[0].args == (election, "cand-1")
        assert order.mock_calls[1].args == (candidate,)

    async def test_a_nomination_with_recorded_votes_cannot_be_declined(self):
        """Deleting the candidate would erase real ballots with it, voided
        ones included; the manager's removal refuses the same case."""
        service, _, _, order = self._service(real_votes=1)

        ok, error = await service.respond_to_nomination(
            uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), "user-1", accept=False
        )

        assert ok is False
        assert "recorded votes" in (error or "")
        assert order.mock_calls == []
