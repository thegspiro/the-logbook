"""Owner decisions on election outcomes and voter rolls, against real rows.

ELEC2-20: a runoff settles a tie or a missing majority, never a failed quorum,
and voiding a vote after close runs the runoff check and package sync again.
ELEC2-32: the quorum count leaves out members short of their tier's attendance.
ELEC2-41: a motion decided without quorum was not a valid vote.
ELEC2-47: a paper batch with every attestation on file is confirmed.
ELEC2-49: the slate is final once voting opens or nominations close.
"""

import json
import uuid
from io import BytesIO
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text

from app.api.v1.endpoints import elections as endpoints
from app.models.election import (
    Election,
    ElectionStatus,
    ManualBallotAttestation,
    ManualBallotBatch,
    Vote,
)
from app.models.meeting import MeetingType
from app.models.user import User
from app.schemas.election import CandidateCreate
from app.services.election_service import ElectionService
from tests import test_election_nominations as nominations
from tests import test_election_voting_flow as flow
from tests import test_tier_attendance_meeting_types as tiers

pytestmark = [pytest.mark.integration]


async def _update_election(db, election_id, **values):
    sets = ", ".join(f"{column} = :{column}" for column in values)
    await db.execute(
        text(f"UPDATE elections SET {sets} WHERE id = :id"),
        {**values, "id": election_id},
    )


async def _runoffs(db, election_id) -> int:
    rows = await db.execute(
        select(Election.id).where(Election.parent_election_id == election_id)
    )
    return len(rows.scalars().all())


async def _vote(svc, data, user_key, candidate_key):
    vote, err = await svc.cast_vote(
        user_id=uuid.UUID(data[user_key]),
        election_id=uuid.UUID(data["election_id"]),
        candidate_id=uuid.UUID(data[candidate_key]),
        position="Chief",
        organization_id=uuid.UUID(data["org_id"]),
    )
    assert err is None
    return vote


async def _close(svc, data):
    closed, err = await svc.close_election(
        uuid.UUID(data["election_id"]), uuid.UUID(data["org_id"])
    )
    assert err is None
    return closed


class TestRunoffAfterClose(flow.TestElectionSetup):
    async def test_a_failed_quorum_starts_no_runoff(self, db_session, setup_election):
        data = setup_election
        await _update_election(
            db_session,
            data["election_id"],
            enable_runoffs=1,
            victory_condition="majority",
            quorum_type="count",
            quorum_value=3,
        )
        svc = ElectionService(db_session)
        await _vote(svc, data, "user1_id", "candidate_a_id")
        await _vote(svc, data, "user2_id", "candidate_b_id")

        await _close(svc, data)

        assert await _runoffs(db_session, data["election_id"]) == 0

    async def test_voiding_a_vote_after_close_runs_the_runoff_check_again(
        self, db_session, setup_election
    ):
        """2 to 1 is a majority; with one winning vote voided it is 1 to 1."""
        data = setup_election
        await _update_election(
            db_session,
            data["election_id"],
            enable_runoffs=1,
            victory_condition="majority",
        )
        svc = ElectionService(db_session)
        vote = await _vote(svc, data, "user1_id", "candidate_a_id")
        await _vote(svc, data, "user3_id", "candidate_a_id")
        await _vote(svc, data, "user2_id", "candidate_b_id")
        await _close(svc, data)
        assert await _runoffs(db_session, data["election_id"]) == 0

        voided = await svc.soft_delete_vote(
            uuid.UUID(vote.id),
            data["user3_id"],
            "Cast in error, confirmed with the member",
            data["org_id"],
            uuid.UUID(data["election_id"]),
        )

        assert voided is not None
        assert await _runoffs(db_session, data["election_id"]) == 1

    @pytest.mark.parametrize("method", ["simple_majority", "ranked_choice"])
    async def test_voiding_the_only_ballot_after_close_starts_no_runoff(
        self, db_session, setup_election, method
    ):
        """With no votes left the seat is unfilled, not tied."""
        data = setup_election
        await _update_election(
            db_session,
            data["election_id"],
            enable_runoffs=1,
            voting_method=method,
            victory_condition="majority",
        )
        svc = ElectionService(db_session)
        vote, err = await svc.cast_vote(
            user_id=uuid.UUID(data["user1_id"]),
            election_id=uuid.UUID(data["election_id"]),
            candidate_id=uuid.UUID(data["candidate_a_id"]),
            position="Chief",
            organization_id=uuid.UUID(data["org_id"]),
            vote_rank=1 if method == "ranked_choice" else None,
        )
        assert err is None
        await _close(svc, data)

        await svc.soft_delete_vote(
            uuid.UUID(vote.id),
            data["user3_id"],
            "Cast in error, confirmed with the member",
            data["org_id"],
            uuid.UUID(data["election_id"]),
        )

        assert await _runoffs(db_session, data["election_id"]) == 0

    async def test_voiding_while_voting_is_open_settles_nothing(
        self, db_session, setup_election
    ):
        data = setup_election
        await _update_election(
            db_session,
            data["election_id"],
            enable_runoffs=1,
            victory_condition="majority",
        )
        svc = ElectionService(db_session)
        vote = await _vote(svc, data, "user1_id", "candidate_a_id")

        await svc.soft_delete_vote(
            uuid.UUID(vote.id),
            data["user3_id"],
            "Cast in error, confirmed with the member",
            data["org_id"],
            uuid.UUID(data["election_id"]),
        )

        assert await _runoffs(db_session, data["election_id"]) == 0


class TestTierAttendanceInTheQuorumCount:
    async def test_a_member_short_of_the_attendance_bar_is_not_counted(
        self, db_session
    ):
        org_id = await tiers._org(db_session)
        present = await tiers._voter(db_session, org_id)
        await tiers._voter(db_session, org_id)
        election_id = await tiers._election(db_session, org_id, present)
        meeting = await tiers._meeting(db_session, org_id, MeetingType.BUSINESS, 1)
        await tiers._attend(db_session, org_id, present, meeting)
        election = await db_session.get(Election, election_id)

        count = await ElectionService(db_session)._count_eligible_voters(
            election, org_id
        )

        assert count == 1

    async def test_an_override_puts_the_member_back(self, db_session):
        org_id = await tiers._org(db_session)
        absent = await tiers._voter(db_session, org_id)
        election_id = await tiers._election(db_session, org_id, absent)
        await tiers._meeting(db_session, org_id, MeetingType.BUSINESS, 1)
        await _update_election(
            db_session, election_id, voter_overrides=json.dumps([{"user_id": absent}])
        )
        election = await db_session.get(Election, election_id)

        count = await ElectionService(db_session)._count_eligible_voters(
            election, org_id
        )

        assert count == 1


class TestMotionVerdict:
    def test_without_quorum_it_neither_passed_nor_failed(self):
        contest = SimpleNamespace(
            candidates=[
                SimpleNamespace(
                    candidate_name="Approve", is_winner=False, vote_count=2
                ),
                SimpleNamespace(candidate_name="Deny", is_winner=False, vote_count=1),
            ],
            is_tie=False,
            awaiting_ballot_count=False,
        )

        verdict = ElectionService._motion_verdict(contest, quorum_failed=True)

        assert verdict == "No valid vote (quorum not met)"


class TestStuckPaperBatch(nominations.TestNominationSetup):
    async def _stuck_batch(self, db, org_id, recorder, officers, *, closed=False):
        """A pending batch that already holds both confirmations, as two
        officers attesting at the same moment used to leave it."""
        attest = nominations.TestAttestations()
        election_id, candidate_id = await attest._open_election_with_candidate(
            db, org_id, recorder
        )
        svc = ElectionService(db)
        _, batch_id, err = await svc.record_manual_ballots(
            election_id=uuid.UUID(election_id),
            organization_id=uuid.UUID(org_id),
            recorded_by=recorder,
            entries=[{"candidate_id": candidate_id, "count": 2}],
        )
        assert err is None
        db.add_all(
            ManualBallotAttestation(
                batch_id=batch_id, organization_id=org_id, attested_by=officer
            )
            for officer in officers
        )
        await db.flush()
        if closed:
            await _update_election(db, election_id, status="closed")
        return election_id, batch_id

    async def _officers(self, db, org_id):
        add = nominations.TestAttestations()._add_member
        return [await add(db, org_id, "Dee", "Ortiz"), await add(db, org_id, "E", "P")]

    async def test_listing_the_batches_confirms_it(
        self, db_session, setup_org_and_users
    ):
        org_id, recorder, _ = setup_org_and_users
        officers = await self._officers(db_session, org_id)
        election_id, batch_id = await self._stuck_batch(
            db_session, org_id, recorder, officers
        )
        svc = ElectionService(db_session)

        batches = await svc.list_manual_ballot_batches(uuid.UUID(election_id), org_id)

        assert [b["status"] for b in batches] == ["confirmed"]
        stats = await svc.get_election_stats(uuid.UUID(election_id), uuid.UUID(org_id))
        assert stats.manual_votes == 2

    async def test_after_close_it_is_recorded_as_a_change_to_the_result(
        self, db_session, setup_org_and_users
    ):
        org_id, recorder, _ = setup_org_and_users
        officers = await self._officers(db_session, org_id)
        election_id, _ = await self._stuck_batch(
            db_session, org_id, recorder, officers, closed=True
        )
        db_session.expire_all()

        await ElectionService(db_session).list_manual_ballot_batches(
            uuid.UUID(election_id), org_id
        )

        election = await db_session.get(Election, election_id, populate_existing=True)
        assert [r["action"] for r in election.results_revisions] == [
            "paper_batch_confirmed"
        ]

    async def test_the_certified_results_count_it(
        self, db_session, setup_org_and_users, monkeypatch
    ):
        """The first download confirms the batch, so it must also tally it."""
        org_id, recorder, _ = setup_org_and_users
        officers = await self._officers(db_session, org_id)
        election_id, _ = await self._stuck_batch(
            db_session, org_id, recorder, officers, closed=True
        )
        rendered = {}

        def _render(data, meta):
            rendered["data"] = data
            return BytesIO(b"%PDF")

        monkeypatch.setattr(
            "app.utils.certified_results_pdf.render_certified_results_pdf", _render
        )
        svc = ElectionService(db_session)

        _, err, _ = await svc.build_certified_results_pdf(
            uuid.UUID(election_id), org_id
        )

        assert err is None
        data = rendered["data"]
        assert [b["status"] for b in data["batches"]] == ["confirmed"]
        assert data["results"]["total_votes"] == 2
        assert data["stats"]["manual_votes"] == 2

    async def test_one_attestation_short_stays_pending(
        self, db_session, setup_org_and_users
    ):
        org_id, recorder, _ = setup_org_and_users
        officers = await self._officers(db_session, org_id)
        election_id, batch_id = await self._stuck_batch(
            db_session, org_id, recorder, officers[:1]
        )

        await ElectionService(db_session).list_manual_ballot_batches(
            uuid.UUID(election_id), org_id
        )

        batch = await db_session.get(ManualBallotBatch, batch_id)
        assert batch.status == "pending"
        counted = await db_session.execute(
            select(Vote.id).where(Vote.election_id == election_id)
        )
        assert len(counted.scalars().all()) == 2


class TestAddingACandidate(flow.TestElectionSetup):
    async def _add(self, db, data, **election_values):
        if election_values:
            await _update_election(db, data["election_id"], **election_values)
        user = await db.get(User, data["user1_id"])
        return await endpoints.create_candidate(
            election_id=uuid.UUID(data["election_id"]),
            candidate=CandidateCreate(
                election_id=uuid.UUID(data["election_id"]),
                name="Casey Late",
                position="Chief",
            ),
            db=db,
            current_user=user,
        )

    @pytest.mark.parametrize("status", ["open", "closed", "cancelled"])
    async def test_refused_once_voting_has_opened(
        self, db_session, setup_election, status
    ):
        with pytest.raises(HTTPException) as caught:
            await self._add(db_session, setup_election, status=status)

        assert caught.value.status_code == 400
        assert "draft or taking nominations" in caught.value.detail

    async def test_refused_once_nominations_closed(self, db_session, setup_election):
        with pytest.raises(HTTPException) as caught:
            await self._add(
                db_session,
                setup_election,
                status="draft",
                nominations_closed_at="2026-01-02 12:00:00",
            )

        assert caught.value.status_code == 400
        assert "the slate is final" in caught.value.detail

    async def test_allowed_while_a_draft(self, db_session, setup_election):
        added = await self._add(
            db_session, setup_election, status=ElectionStatus.DRAFT.value
        )

        assert added.name == "Casey Late"
