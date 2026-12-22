"""Owner decisions on the membership pipeline, against real rows.

MP2-19: only a new, decided ballot undoes a "not elected" vote.
MP2-20: an interview stage counts interviewers, each with a good enough
recommendation.
MP2-23: closing or moving back an application leaves nothing behind that still
counts, one member signs one position, and a shared name is only a warning.
"""

import json
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select, text

from app.models.election import Candidate, Election, ElectionStatus, Vote
from app.models.membership_pipeline import (
    ProspectActivityLog,
    ProspectElectionPackage,
    ProspectStatus,
)
from app.services.election_service import ElectionService
from app.services.membership_pipeline_service import MembershipPipelineService
from tests import test_election_vote_stage_gate as gate
from tests import test_interviewer_positions as people

pytestmark = [pytest.mark.integration]

org_and_admin = gate.org_and_admin


async def _applicant_on(db, org_id, step_type, config, *, before=(), after=()):
    """An applicant standing on a stage of ``step_type``."""
    svc = MembershipPipelineService(db)
    pipeline = await svc.create_pipeline(organization_id=org_id, name="Membership")
    ids = []
    stages = [*before, ("Stage", step_type, config), *after]
    for name, kind, settings in stages:
        step = await svc.add_step(
            pipeline.id,
            org_id,
            {
                "name": name,
                "step_type": kind,
                "config": settings,
                "required": False,
            },
        )
        ids.append(str(step.id))
    prospect = await gate._prospect_on_the_vote(svc, org_id, pipeline.id)
    return svc, prospect, ids


class TestARevoteIsWhatUndoesAFailedVote:
    async def _refused_applicant(self, db, org_id):
        svc, prospect, ids = await _applicant_on(
            db, org_id, "election_vote", {}, after=[("Done", "checkbox", {})]
        )
        failed = await gate._package(
            db, prospect.id, prospect.pipeline_id, ids[0], "not_elected"
        )
        await db.execute(
            text(
                "UPDATE prospect_election_packages SET created_at = "
                "'2026-01-01 00:00:00' WHERE id = :id"
            ),
            {"id": failed.id},
        )
        return svc, prospect, ids

    @pytest.mark.parametrize("new_status", ["draft", "ready"])
    async def test_a_new_package_alone_does_not_pass(
        self, db_session, org_and_admin, new_status
    ):
        org_id, admin_id = org_and_admin
        svc, prospect, ids = await self._refused_applicant(db_session, org_id)
        await gate._package(
            db_session, prospect.id, prospect.pipeline_id, ids[0], new_status
        )

        with pytest.raises(ValueError, match="has not been voted on yet"):
            await svc.advance_prospect(prospect.id, org_id, admin_id)
        converted = await svc.transfer_to_membership(prospect.id, org_id, admin_id)

        assert converted["success"] is False
        assert "has not been voted on yet" in converted["message"]

    async def test_a_new_ballot_that_elects_them_does(self, db_session, org_and_admin):
        org_id, admin_id = org_and_admin
        svc, prospect, ids = await self._refused_applicant(db_session, org_id)
        await gate._package(
            db_session, prospect.id, prospect.pipeline_id, ids[0], "elected"
        )

        moved = await svc.advance_prospect(prospect.id, org_id, admin_id)

        assert str(moved.current_step_id) == ids[1]


class TestInterviewPanel:
    async def _panel(self, db, org_id, minimum="recommend", count=2):
        return await _applicant_on(
            db,
            org_id,
            "interview_requirement",
            {"required_count": count, "required_recommendation": minimum},
            after=[("Done", "checkbox", {})],
        )

    async def _log(self, db, svc, org_id, prospect, *entries):
        """Each entry is (interviewer id, recommendation), oldest first."""
        for index, (interviewer, recommendation) in enumerate(entries):
            interview = await svc.create_interview(
                prospect_id=prospect.id,
                organization_id=org_id,
                interviewer_id=interviewer,
                recommendation=recommendation,
            )
            await db.execute(
                text("UPDATE prospect_interviews SET created_at = :at WHERE id = :id"),
                {"at": f"2026-01-0{index + 1} 12:00:00", "id": interview.id},
            )
        db.expire_all()

    async def _progress(self, svc, org_id, prospect_id, step_id):
        prospect = await svc.get_prospect(prospect_id, org_id)
        step = next(s for s in prospect.pipeline.steps if str(s.id) == step_id)
        return await svc.interview_requirement_progress(prospect, step)

    async def test_one_interviewer_twice_is_one_interviewer(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        svc, prospect, ids = await self._panel(db_session, org_id)
        prospect_id = str(prospect.id)
        await self._log(
            db_session,
            svc,
            org_id,
            prospect,
            (admin_id, "recommend"),
            (admin_id, "recommend"),
        )

        progress = await self._progress(svc, org_id, prospect_id, ids[0])
        with pytest.raises(ValueError, match="different member"):
            await svc.advance_prospect(prospect_id, org_id, admin_id)

        assert progress["recorded_count"] == 1
        assert progress["complete"] is False

    async def test_every_counted_interviewer_has_to_recommend(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        second = (await people._person(db_session, org_id, "second")).id
        svc, prospect, ids = await self._panel(db_session, org_id)
        prospect_id = str(prospect.id)
        await self._log(
            db_session,
            svc,
            org_id,
            prospect,
            (admin_id, "recommend"),
            (second, "do_not_recommend"),
        )

        progress = await self._progress(svc, org_id, prospect_id, ids[0])
        with pytest.raises(ValueError, match="only 1 so far"):
            await svc.advance_prospect(prospect_id, org_id, admin_id)

        assert progress["recorded_count"] == 2
        assert progress["recommended_count"] == 1

    async def test_an_interviewers_latest_recommendation_stands(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        svc, prospect, ids = await self._panel(db_session, org_id, count=1)
        prospect_id = str(prospect.id)
        await self._log(
            db_session,
            svc,
            org_id,
            prospect,
            (admin_id, "do_not_recommend"),
            (admin_id, "recommend"),
            (admin_id, None),
        )

        progress = await self._progress(svc, org_id, prospect_id, ids[0])

        assert progress["recommended_count"] == 1
        assert progress["complete"] is True

    async def test_a_better_recommendation_than_the_minimum_counts(
        self, db_session, org_and_admin
    ):
        """The stage editor has always said "or better"."""
        org_id, admin_id = org_and_admin
        svc, prospect, ids = await self._panel(
            db_session, org_id, minimum="recommend_with_reservations", count=1
        )
        prospect_id = str(prospect.id)
        await self._log(db_session, svc, org_id, prospect, (admin_id, "recommend"))

        progress = await self._progress(svc, org_id, prospect_id, ids[0])

        assert progress["complete"] is True


class TestAClosedApplicationLeavesTheBallot:
    async def _on_a_ballot(self, db, org_id, admin_id):
        svc, prospect, ids = await _applicant_on(db, org_id, "election_vote", {})
        package = await gate._package(
            db, prospect.id, prospect.pipeline_id, ids[0], "ready"
        )
        now = datetime.now(timezone.utc).replace(microsecond=0)
        election = Election(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            title="March Meeting",
            election_type="general",
            start_date=now - timedelta(hours=1),
            end_date=now + timedelta(days=1),
            status=ElectionStatus.DRAFT,
            anonymous_voting=False,
            voting_method="simple_majority",
            victory_condition="most_votes",
            voter_anonymity_salt="salt",
            created_by=admin_id,
            ballot_items=[
                {
                    "id": "budget",
                    "type": "general_vote",
                    "title": "Budget",
                    "vote_type": "approval",
                    "eligible_voter_types": ["all"],
                }
            ],
        )
        db.add(election)
        await db.flush()
        await svc.assign_package_to_election(
            prospect.id, org_id, election.id, assigned_by=admin_id
        )
        return svc, str(prospect.id), str(package.id), str(election.id)

    async def _open(self, db, org_id, election_id):
        opened, error = await ElectionService(db).open_election(
            uuid.UUID(election_id), org_id
        )
        assert error is None
        return opened

    async def _read(self, db, model, row_id):
        return await db.get(model, row_id, populate_existing=True)

    @pytest.mark.parametrize("status", ["withdrawn", "rejected"])
    async def test_before_voting_opens_it_is_removed(
        self, db_session, org_and_admin, status
    ):
        org_id, admin_id = org_and_admin
        svc, prospect_id, package_id, election_id = await self._on_a_ballot(
            db_session, org_id, admin_id
        )

        await svc.set_prospect_status(prospect_id, org_id, status, admin_id)

        election = await self._read(db_session, Election, election_id)
        package = await self._read(db_session, ProspectElectionPackage, package_id)
        assert [i["id"] for i in election.ballot_items] == ["budget"]
        assert (package.status, package.election_id) == ("ready", None)
        actions = await db_session.execute(
            select(ProspectActivityLog.action).where(
                ProspectActivityLog.prospect_id == prospect_id
            )
        )
        assert "election_package_withdrawn" in actions.scalars().all()

    @pytest.mark.parametrize("status", ["on_hold", "inactive"])
    async def test_a_paused_application_stays_on_it(
        self, db_session, org_and_admin, status
    ):
        org_id, admin_id = org_and_admin
        svc, prospect_id, _, election_id = await self._on_a_ballot(
            db_session, org_id, admin_id
        )

        await svc.set_prospect_status(prospect_id, org_id, status, admin_id)

        election = await self._read(db_session, Election, election_id)
        assert len(election.ballot_items) == 2

    async def test_once_open_it_is_left_out_of_the_tally(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        svc, prospect_id, package_id, election_id = await self._on_a_ballot(
            db_session, org_id, admin_id
        )
        await db_session.execute(
            text(
                "UPDATE elections SET ballot_items = JSON_SET(ballot_items, "
                "'$[1].require_attendance', false, "
                "'$[1].eligible_voter_types', JSON_ARRAY('all')) WHERE id = :id"
            ),
            {"id": election_id},
        )
        db_session.expire_all()
        opened = await self._open(db_session, org_id, election_id)
        item_id = opened.ballot_items[1]["id"]
        elections = ElectionService(db_session)
        _, error = await elections.submit_member_ballot(
            admin_id,
            uuid.UUID(election_id),
            org_id,
            [
                {"ballot_item_id": "budget", "choice": "approve"},
                {"ballot_item_id": item_id, "choice": "approve"},
            ],
        )
        assert error is None

        # The general update reaches the status column too.
        await svc.update_prospect(
            prospect_id, org_id, {"status": "withdrawn"}, admin_id
        )

        election = await self._read(db_session, Election, election_id)
        assert [i["id"] for i in election.ballot_items] == ["budget", item_id]
        assert election.ballot_items[1]["withdrawn_at"]
        kept = await db_session.execute(
            select(Vote.id).where(Vote.election_id == election_id)
        )
        assert len(kept.scalars().all()) == 2

        refusal = await elections.check_voter_eligibility(
            admin_id, uuid.UUID(election_id), org_id, position=item_id
        )
        assert refusal.is_eligible is False
        assert "called off" in refusal.reason
        ballot, _ = await elections.get_member_ballot(
            admin_id, uuid.UUID(election_id), org_id
        )
        assert [i["id"] for i in ballot["ballot_items"]] == ["budget"]

        await elections.close_election(uuid.UUID(election_id), org_id)
        results = await elections.get_election_results(election_id, org_id)
        assert [r.ballot_item_id for r in results.results_by_position] == ["budget"]
        assert results.overall_results == []
        package = await self._read(db_session, ProspectElectionPackage, package_id)
        assert package.status == "ready"

    async def _called_off_after_one_answer(self, db, org_id, admin_id):
        """The only ballot in answers just the applicant's vote, then that
        vote is called off."""
        svc, prospect_id, _, election_id = await self._on_a_ballot(db, org_id, admin_id)
        await db.execute(
            text(
                "UPDATE elections SET quorum_type = 'count', quorum_value = 1, "
                "ballot_items = JSON_SET(ballot_items, "
                "'$[1].require_attendance', false, "
                "'$[1].eligible_voter_types', JSON_ARRAY('all')) WHERE id = :id"
            ),
            {"id": election_id},
        )
        db.expire_all()
        opened = await self._open(db, org_id, election_id)
        item_id = opened.ballot_items[1]["id"]
        elections = ElectionService(db)
        _, error = await elections.submit_member_ballot(
            admin_id,
            uuid.UUID(election_id),
            org_id,
            [
                {"ballot_item_id": "budget", "choice": "abstain"},
                {"ballot_item_id": item_id, "choice": "approve"},
            ],
        )
        assert error is None
        await svc.update_prospect(
            prospect_id, org_id, {"status": "withdrawn"}, admin_id
        )
        db.expire_all()
        return elections, election_id, item_id

    async def test_an_answer_to_a_called_off_vote_is_not_turnout(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        elections, election_id, _ = await self._called_off_after_one_answer(
            db_session, org_id, admin_id
        )

        stats = await elections.get_election_stats(uuid.UUID(election_id), org_id)
        election = await self._read(db_session, Election, election_id)
        votes, voters, _ = await elections.get_vote_totals(election, org_id)
        assert (stats.total_votes_cast, stats.total_voters) == (0, 0)
        assert (votes, voters) == (0, 0)

        await elections.close_election(uuid.UUID(election_id), org_id)
        results = await elections.get_election_results(election_id, org_id)
        assert results.total_votes == 0
        assert results.quorum_met is False

    async def test_a_copy_leaves_a_called_off_votes_choices_behind(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        elections, election_id, item_id = await self._called_off_after_one_answer(
            db_session, org_id, admin_id
        )
        start = datetime.now(timezone.utc) + timedelta(days=30)

        clone, error = await elections.clone_election(
            uuid.UUID(election_id),
            org_id,
            admin_id,
            title="April Meeting",
            start_date=start,
            end_date=start + timedelta(hours=2),
            include_candidates=True,
        )

        assert error is None
        copied = await db_session.execute(
            select(Candidate.position).where(Candidate.election_id == clone.id)
        )
        assert item_id not in copied.scalars().all()
        original = await db_session.execute(
            select(Candidate.id)
            .where(Candidate.election_id == election_id)
            .where(Candidate.position == item_id)
        )
        assert original.scalars().all()

    async def test_a_decided_vote_stands(self, db_session, org_and_admin):
        org_id, admin_id = org_and_admin
        svc, prospect_id, package_id, election_id = await self._on_a_ballot(
            db_session, org_id, admin_id
        )
        await self._open(db_session, org_id, election_id)
        await ElectionService(db_session).close_election(uuid.UUID(election_id), org_id)

        await svc.set_prospect_status(prospect_id, org_id, "withdrawn", admin_id)

        election = await self._read(db_session, Election, election_id)
        package = await self._read(db_session, ProspectElectionPackage, package_id)
        assert "withdrawn_at" not in election.ballot_items[1]
        assert package.status == "not_elected"


class TestMovingBackReopensSignOffs:
    async def test_ticks_and_signatures_are_cleared_from_that_stage_on(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        checklist = {"items": ["Gear issued"], "require_all": True}
        svc, prospect, ids = await _applicant_on(
            db_session,
            org_id,
            "checklist",
            checklist,
            before=[("First", "checklist", checklist)],
            after=[("Done", "checkbox", {})],
        )
        prospect_id = str(prospect.id)
        for step_id in ids[:2]:
            await svc.complete_step(
                prospect_id,
                org_id,
                step_id,
                admin_id,
                action_result={"completed_items": ["Gear issued"], "note": "kept"},
            )

        moved = await svc.regress_prospect(prospect_id, org_id, admin_id)

        stored = {str(p.step_id): p.action_result for p in moved.step_progress}
        assert stored[ids[1]] == {"note": "kept"}
        assert stored[ids[0]]["completed_items"] == ["Gear issued"]
        with pytest.raises(ValueError, match="checklist items must be"):
            await svc.advance_prospect(prospect_id, org_id, admin_id)


class TestOneMemberOnePosition:
    async def test_a_member_holding_both_offices_signs_one(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        offices = [
            await people._position(db_session, org_id, slug, slug.title(), priority=50)
            for slug in ("treasurer", "secretary")
        ]
        both = str((await people._person(db_session, org_id, "both", *offices)).id)
        other = str((await people._person(db_session, org_id, "oth", offices[1])).id)
        svc, prospect, ids = await _applicant_on(
            db_session,
            org_id,
            "multi_approval",
            {"required_approvers": ["treasurer", "secretary"]},
            after=[("Done", "checkbox", {})],
        )
        prospect_id = str(prospect.id)
        await svc.record_step_approval(prospect_id, org_id, ids[0], both, "treasurer")

        with pytest.raises(ValueError, match="already signed this stage"):
            await svc.record_step_approval(
                prospect_id, org_id, ids[0], both, "secretary"
            )
        assert await svc.list_pending_sign_offs(org_id, both) == []

        signed = await svc.record_step_approval(
            prospect_id, org_id, ids[0], other, "secretary"
        )
        assert str(signed.current_step_id) == ids[1]


class TestASharedNameIsAWarning:
    async def _applicant_named(self, db, org_id, **member):
        """An applicant whose name an existing member already has."""
        namesake = await people._person(db, org_id, "jordan")
        await db.execute(
            text("UPDATE users SET status = :status WHERE id = :id"),
            {"status": member.get("status", "active"), "id": namesake.id},
        )
        svc, prospect, _ = await _applicant_on(db, org_id, "checkbox", {})
        prospect.first_name, prospect.last_name = "Jordan", "Member"
        await db.flush()
        return svc, prospect

    @pytest.mark.parametrize("status", ["active", "archived"])
    async def test_an_officer_can_go_ahead(self, db_session, org_and_admin, status):
        org_id, admin_id = org_and_admin
        svc, prospect = await self._applicant_named(db_session, org_id, status=status)
        prospect_id = str(prospect.id)

        asked = await svc.transfer_to_membership(prospect_id, org_id, admin_id)
        assert asked["success"] is False
        assert asked["name_match_only"] is True
        assert "with this name" in asked["message"]
        assert "email" not in asked["message"]

        done = await svc.transfer_to_membership(
            prospect_id, org_id, admin_id, confirm_name_match=True
        )

        assert done["success"] is True
        after = await svc.get_prospect(prospect_id, org_id)
        assert after.status == ProspectStatus.TRANSFERRED

    async def test_the_same_email_is_still_refused(self, db_session, org_and_admin):
        org_id, admin_id = org_and_admin
        svc, prospect = await self._applicant_named(db_session, org_id)
        prospect_id = str(prospect.id)
        # Through the model: the match reads the address's fingerprint.
        from app.models.user import User

        member = await db_session.get(User, admin_id)
        member.email = prospect.email
        await db_session.flush()

        refused = await svc.transfer_to_membership(
            prospect_id, org_id, admin_id, confirm_name_match=True
        )

        assert refused["success"] is False
        assert "name_match_only" not in refused


class TestTheClientCannotCallOffAVote:
    def test_the_mark_comes_from_the_stored_ballot(self):
        from app.api.v1.endpoints.elections import _keep_withdrawn_marks

        sent = json.loads(
            '[{"id": "a", "withdrawn_at": null}, {"id": "b", "withdrawn_at": "x"}]'
        )

        _keep_withdrawn_marks(sent, [{"id": "a", "withdrawn_at": "2026-01-01"}])

        assert sent == [{"id": "a", "withdrawn_at": "2026-01-01"}, {"id": "b"}]
