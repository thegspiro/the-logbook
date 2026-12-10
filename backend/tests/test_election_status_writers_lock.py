"""ELEC2-44: writers that decide on an election's status read it locked.

Open, close, rollback and nominations open/close all lock the election row.
These writers read it plainly and then acted on the status they saw:

- editing the election, or deleting it without a reason because it "is a
  draft", while Open Voting was committing;
- adding, editing or removing a candidate while voting opened;
- a nomination, or a nominee's decline, landing after Close Nominations had
  frozen the slate — the window the owner closed on 2026-10-08 (W50-38).

A plain read does not wait for the lock, so each could act on a status that
had already changed. Each now reads the election with a locking read, which
waits for an in-flight transition and sees what it committed.

The database is mocked: every test stops at "Election not found", and what is
checked is the statement each writer used to read the election.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints import elections as endpoints
from app.schemas.election import CandidateCreate, CandidateUpdate, ElectionUpdate
from app.services.election_service import ElectionService

pytestmark = [pytest.mark.unit]

ELECTION_ID = uuid.uuid4()
CANDIDATE_ID = uuid.uuid4()
ORG_ID = str(uuid.uuid4())
USER_ID = str(uuid.uuid4())


class _RecordingSession:
    """Answers every query with no row, and keeps the statements."""

    def __init__(self):
        self.statements = []

    async def execute(self, statement, *args, **kwargs):
        self.statements.append(statement)
        result = MagicMock()
        result.scalar_one_or_none.return_value = None
        result.scalar.return_value = 0
        result.scalars.return_value.all.return_value = []
        return result


def _user():
    return SimpleNamespace(id=USER_ID, organization_id=ORG_ID)


def _first_election_read(db: _RecordingSession):
    for statement in db.statements:
        froms = getattr(statement, "get_final_froms", lambda: [])()
        if any(getattr(f, "name", None) == "elections" for f in froms):
            return statement
    raise AssertionError("the election was never read")


async def _call_endpoint(name: str, db):
    user = _user()
    calls = {
        "update_election": lambda: endpoints.update_election(
            election_id=ELECTION_ID,
            election_update=ElectionUpdate(title="New title"),
            db=db,
            current_user=user,
        ),
        "delete_election": lambda: endpoints.delete_election(
            election_id=ELECTION_ID, delete_data=None, db=db, current_user=user
        ),
        "create_candidate": lambda: endpoints.create_candidate(
            election_id=ELECTION_ID,
            candidate=CandidateCreate(election_id=ELECTION_ID, name="Casey"),
            db=db,
            current_user=user,
        ),
        "update_candidate": lambda: endpoints.update_candidate(
            election_id=ELECTION_ID,
            candidate_id=CANDIDATE_ID,
            candidate_update=CandidateUpdate(statement="Hello"),
            db=db,
            current_user=user,
        ),
        "delete_candidate": lambda: endpoints.delete_candidate(
            election_id=ELECTION_ID,
            candidate_id=CANDIDATE_ID,
            db=db,
            current_user=user,
        ),
    }
    with pytest.raises(HTTPException) as caught:
        await calls[name]()
    assert caught.value.status_code == 404


@pytest.mark.parametrize(
    "endpoint_name",
    [
        "update_election",
        "delete_election",
        "create_candidate",
        "update_candidate",
        "delete_candidate",
    ],
)
async def test_endpoint_reads_the_election_locked(endpoint_name):
    db = _RecordingSession()

    await _call_endpoint(endpoint_name, db)

    assert _first_election_read(db)._for_update_arg is not None


async def test_a_nomination_reads_the_election_locked():
    db = _RecordingSession()

    candidate, error = await ElectionService(db).create_nomination(
        election_id=ELECTION_ID,
        organization_id=ORG_ID,
        nominator_id=USER_ID,
        position="Chief",
    )

    assert candidate is None
    assert error == "Election not found"
    assert _first_election_read(db)._for_update_arg is not None


@pytest.mark.parametrize("accept", [True, False])
async def test_a_nominee_response_reads_the_election_locked(accept):
    db = _RecordingSession()

    ok, error = await ElectionService(db).respond_to_nomination(
        election_id=ELECTION_ID,
        organization_id=ORG_ID,
        candidate_id=CANDIDATE_ID,
        user_id=USER_ID,
        accept=accept,
    )

    assert not ok
    assert error == "Election not found"
    assert _first_election_read(db)._for_update_arg is not None


class _MergeSession(_RecordingSession):
    """Answers the election read with an open election and the candidate
    reads with a write-in variant and its target."""

    def __init__(self, election, candidates):
        super().__init__()
        self._election = election
        self._candidates = candidates

    async def execute(self, statement, *args, **kwargs):
        result = await super().execute(statement, *args, **kwargs)
        tables = {t.name for t in statement.get_final_froms()}
        if "elections" in tables:
            result.scalar_one_or_none.return_value = self._election
        elif "candidates" in tables and len(self.statements) == 2:
            result.scalars.return_value.all.return_value = self._candidates
        return result

    async def commit(self):
        return None


async def test_a_write_in_merge_reads_everything_it_decides_on_locked():
    # Devin, on this pull request: two merges at once (bob -> Bob B while Bob B
    # -> Bob Baker) could each validate against the state before the other
    # committed, leaving bob merged into a write-in that was itself merged,
    # whose votes then count for no one. Every read the merge decides on must
    # wait for the other: the election lock serializes them, and the candidate
    # reads are locking reads so they see what the first merge committed.
    election = SimpleNamespace(
        id=str(ELECTION_ID), organization_id=ORG_ID, status="open"
    )
    variant = SimpleNamespace(
        id="v",
        name="bob",
        is_write_in=True,
        merged_into_candidate_id=None,
        position="Chief",
    )
    target = SimpleNamespace(
        id="t",
        name="Bob B",
        is_write_in=True,
        merged_into_candidate_id=None,
        position="Chief",
    )
    db = _MergeSession(election, [variant, target])
    service = ElectionService(db)
    service._audit = MagicMock(side_effect=lambda *a, **k: _done())

    merged, err = await service.merge_write_in_candidates(
        ELECTION_ID, ORG_ID, ["v"], "t", USER_ID
    )

    assert err is None
    assert merged == 1
    assert len(db.statements) == 3
    unlocked = [s for s in db.statements if s._for_update_arg is None]
    assert unlocked == []


async def _done():
    return None
