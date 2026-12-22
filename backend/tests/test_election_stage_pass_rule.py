"""The membership vote stage's pass rule, and the package's supporting
statement, reach the ballot item.

The election-vote stage lets a coordinator choose how an applicant carries
(majority, supermajority at a percentage, two-thirds). The ballot item that
``assign_package_to_election`` builds read that rule only from
``package_config["recommended_ballot_item"]``, which nothing writes, so the
item went onto the ballot with no rule and the tally fell back to the
election's own victory condition. An applicant whose stage asked for two
thirds could carry on a plurality.
"""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.elections import save_ballot_template, update_election
from app.models.election import Election, ElectionStatus
from app.models.membership_pipeline import ProspectElectionPackage
from app.schemas.election import BallotItem, ElectionUpdate, SavedBallotTemplateCreate
from app.services.membership_pipeline_service import MembershipPipelineService

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def org_and_admin(db_session: AsyncSession):
    org_id = _uid()
    admin_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone)"
            " VALUES (:id, 'Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"d-{org_id[:8]}"},
    )
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Admin', 'User', :em, 'hashed', 'active')"
        ),
        {
            "id": admin_id,
            "org": org_id,
            "un": f"admin-{org_id[:8]}",
            "em": f"admin-{org_id[:8]}@test.example",
        },
    )
    await db_session.flush()
    return org_id, admin_id


async def _assigned_item(
    db_session: AsyncSession,
    org_id: str,
    admin_id: str,
    stage_config: dict,
    package_config: dict | None = None,
    stored_config: dict | None = None,
) -> dict:
    """Stage a package on a vote stage with ``stage_config``, assign it to a
    draft election, and return the ballot item it produced."""
    svc = MembershipPipelineService(db_session)
    pipeline = await svc.create_pipeline(organization_id=org_id, name="P")
    step = await svc.add_step(
        pipeline.id,
        org_id,
        {"name": "Vote", "step_type": "election_vote", "config": stage_config},
    )
    if stored_config is not None:
        # A config saved before the stage-write check existed.
        step.config = stored_config
        await db_session.flush()
    prospect = await svc.create_prospect(
        organization_id=org_id,
        data={
            "first_name": "App",
            "last_name": f"Licant{_uid()[:4]}",
            "email": f"a-{_uid()[:8]}@example.com",
            "pipeline_id": pipeline.id,
        },
        created_by=admin_id,
    )
    await svc.create_election_package(
        prospect.id,
        org_id,
        step_id=step.id,
        package_config=package_config,
        created_by=admin_id,
    )
    await svc.update_election_package(
        prospect.id, org_id, {"status": "ready"}, admin_id
    )
    now = datetime.now(timezone.utc)
    election = Election(
        id=_uid(),
        organization_id=org_id,
        title="Membership Vote",
        election_type="general",
        start_date=now,
        end_date=now + timedelta(days=14),
        status=ElectionStatus.DRAFT,
    )
    db_session.add(election)
    await db_session.flush()

    pkg = await svc.assign_package_to_election(
        prospect.id, org_id, election.id, admin_id
    )
    await db_session.refresh(election)
    items = [
        i for i in election.ballot_items or [] if i.get("prospect_package_id") == pkg.id
    ]
    assert len(items) == 1
    return items[0]


class TestStagePassRuleReachesBallot:
    async def test_two_thirds(self, db_session, org_and_admin):
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session,
            org_id,
            admin_id,
            {"voting_method": "simple_majority", "victory_condition": "two_thirds"},
        )
        assert item["victory_condition"] == "two_thirds"
        assert item["victory_percentage"] is None

    async def test_supermajority_carries_its_percentage(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session,
            org_id,
            admin_id,
            {
                "voting_method": "simple_majority",
                "victory_condition": "supermajority",
                "victory_percentage": 75,
            },
        )
        assert item["victory_condition"] == "supermajority"
        assert item["victory_percentage"] == 75

    async def test_supermajority_without_a_percentage_is_the_67_the_stage_shows(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session,
            org_id,
            admin_id,
            {"voting_method": "simple_majority", "victory_condition": "supermajority"},
        )
        assert item["victory_condition"] == "supermajority"
        assert item["victory_percentage"] == 67

    async def test_majority_carries_no_percentage(self, db_session, org_and_admin):
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session,
            org_id,
            admin_id,
            {
                "voting_method": "simple_majority",
                "victory_condition": "majority",
                "victory_percentage": 80,
            },
        )
        assert item["victory_condition"] == "majority"
        assert item["victory_percentage"] is None

    async def test_an_unknown_rule_leaves_the_election_to_decide(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session,
            org_id,
            admin_id,
            {"victory_condition": "landslide"},
        )
        assert item["victory_condition"] is None

    async def test_a_recommended_rule_on_the_package_still_wins(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session,
            org_id,
            admin_id,
            {"victory_condition": "majority"},
            package_config={
                "recommended_ballot_item": {"victory_condition": "two_thirds"}
            },
        )
        assert item["victory_condition"] == "two_thirds"

    async def test_the_stage_voting_method_is_not_put_on_the_yes_no_item(
        self, db_session, org_and_admin
    ):
        """A Yes/No item is one answer per voter whatever the method, and an
        ``approval`` method on the item would make the paper tally treat the
        whole ballot as multi-select."""
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session,
            org_id,
            admin_id,
            {"voting_method": "approval", "victory_condition": "majority"},
        )
        assert item["voting_method"] is None


class TestSupportingStatementReachesBallot:
    """The drawer's Supporting Statement box says "Statement shown to voters on
    the ballot", but nothing read it: voters saw a stock sentence instead."""

    async def test_the_statement_is_what_voters_read(self, db_session, org_and_admin):
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session,
            org_id,
            admin_id,
            {"victory_condition": "majority"},
            package_config={"supporting_statement": "  Recommended by the panel.  "},
        )
        assert item["description"] == "Recommended by the panel."
        package = await db_session.get(
            ProspectElectionPackage, item["prospect_package_id"]
        )
        # Anonymizing the member finds the ballot's copy through this.
        assert package.package_config["ballot_statement"] == item["description"]

    async def test_a_recommended_description_still_wins(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session,
            org_id,
            admin_id,
            {"victory_condition": "majority"},
            package_config={
                "supporting_statement": "Recommended by the panel.",
                "recommended_ballot_item": {"description": "Read this instead."},
            },
        )
        assert item["description"] == "Read this instead."

    @pytest.mark.parametrize("blank", [None, "", "   "])
    async def test_without_one_the_ballot_says_what_the_vote_is(
        self, db_session, org_and_admin, blank
    ):
        """An applicant is not a member yet, so not a probationary one."""
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session,
            org_id,
            admin_id,
            {"victory_condition": "majority"},
            package_config={"supporting_statement": blank},
        )
        assert item["description"].startswith("Vote to accept App Licant")
        assert item["description"].endswith("as a regular member.")

    async def test_a_statement_too_long_for_a_ballot_is_refused(
        self, db_session, org_and_admin
    ):
        """Stored, it would fail every later read of the election."""
        org_id, admin_id = org_and_admin
        with pytest.raises(ValueError, match="10,000 characters"):
            await _assigned_item(
                db_session,
                org_id,
                admin_id,
                {"victory_condition": "majority"},
                package_config={"supporting_statement": "x" * 10_001},
            )

    async def test_it_is_refused_while_the_coordinator_can_still_shorten_it(
        self, db_session, org_and_admin
    ):
        """A ready package has no editor, so a refusal at the ballot is too late."""
        org_id, admin_id = org_and_admin
        svc = MembershipPipelineService(db_session)
        pipeline = await svc.create_pipeline(organization_id=org_id, name="P")
        prospect = await svc.create_prospect(
            organization_id=org_id,
            data={
                "first_name": "App",
                "last_name": "Licant",
                "email": f"a-{_uid()[:8]}@example.com",
                "pipeline_id": pipeline.id,
            },
            created_by=admin_id,
        )
        await svc.create_election_package(prospect.id, org_id, created_by=admin_id)

        with pytest.raises(ValueError, match="10,000 characters"):
            await svc.update_election_package(
                prospect.id,
                org_id,
                {"package_config": {"supporting_statement": "x" * 10_001}},
                admin_id,
            )
        pkg = await svc.get_election_package(prospect.id, org_id)
        assert pkg.status == "draft"


class TestEditingTheBallotKeepsTheApplicant:
    """Closing the vote finds the applicant through the question's package link,
    which the ballot editor never sees and so cannot send back."""

    async def test_the_link_survives_a_save_from_the_editor(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session, org_id, admin_id, {"victory_condition": "majority"}
        )
        election = (
            await db_session.execute(
                select(Election).where(Election.organization_id == org_id)
            )
        ).scalar_one()
        shown = BallotItem.model_validate(item).model_dump()
        assert "prospect_package_id" not in shown
        budget = {"id": "budget", "type": "general_vote", "title": "Budget"}

        await update_election(
            election_id=UUID(election.id),
            election_update=ElectionUpdate(ballot_items=[budget, shown]),
            db=db_session,
            current_user=SimpleNamespace(id=admin_id, organization_id=org_id),
        )

        await db_session.refresh(election)
        assert [
            (i["id"], i.get("prospect_package_id")) for i in election.ballot_items
        ] == [("budget", None), (item["id"], item["prospect_package_id"])]

    @pytest.mark.parametrize(
        "change", [{"vote_type": "candidate_selection"}, {"type": "general_vote"}]
    )
    async def test_it_stays_a_yes_or_no_membership_question(
        self, db_session, org_and_admin, change
    ):
        """The applicant's result is the question's Approve answer; any other
        format has none, and would record a winner as not elected."""
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session, org_id, admin_id, {"victory_condition": "majority"}
        )
        election = (
            await db_session.execute(
                select(Election).where(Election.organization_id == org_id)
            )
        ).scalar_one()
        shown = BallotItem.model_validate(item).model_dump()

        with pytest.raises(HTTPException) as refused:
            await update_election(
                election_id=UUID(election.id),
                election_update=ElectionUpdate(ballot_items=[{**shown, **change}]),
                db=db_session,
                current_user=SimpleNamespace(id=admin_id, organization_id=org_id),
            )
        assert refused.value.status_code == 400
        assert item["title"] in refused.value.detail


class TestSavedTemplateLeavesTheApplicantOut:
    async def test_the_statement_is_not_saved_with_the_ballot(
        self, db_session, org_and_admin
    ):
        """A ballot loaded from a template has new ids, so a statement saved in
        one could not be found again when the member is anonymized."""
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session,
            org_id,
            admin_id,
            {"victory_condition": "majority"},
            package_config={"supporting_statement": "Recommended by the panel."},
        )
        shown = BallotItem.model_validate(item).model_dump()
        budget = {
            "id": "budget",
            "type": "general_vote",
            "title": "Budget",
            "description": "For 2027",
        }

        saved = await save_ballot_template(
            payload=SavedBallotTemplateCreate(
                name="Membership night", ballot_items=[shown, budget]
            ),
            db=db_session,
            current_user=SimpleNamespace(id=admin_id, organization_id=org_id),
        )

        assert [(i["title"], i.get("description")) for i in saved.ballot_items] == [
            (item["title"], None),
            ("Budget", "For 2027"),
        ]


class TestStagePercentageMustBeWhole:
    """The ballot's percentage is a whole number (``BallotItem``), so a stage
    may not save a fraction, and one stored before this rule is refused at
    assignment rather than silently replaced with 67."""

    async def _vote_stage(self, svc, org_id, config):
        pipeline = await svc.create_pipeline(organization_id=org_id, name="P")
        return pipeline, await svc.add_step(
            pipeline.id,
            org_id,
            {"name": "Vote", "step_type": "election_vote", "config": config},
        )

    @pytest.mark.parametrize("bad", [75.5, 0, 101, "75", True])
    async def test_add_step_refuses_it(self, db_session, org_and_admin, bad):
        org_id, _ = org_and_admin
        svc = MembershipPipelineService(db_session)
        with pytest.raises(ValueError, match="whole number"):
            await self._vote_stage(
                svc,
                org_id,
                {"victory_condition": "supermajority", "victory_percentage": bad},
            )

    async def test_a_leftover_percentage_on_another_rule_is_ignored(
        self, db_session, org_and_admin
    ):
        """The editor keeps a percentage typed under Supermajority when the
        coordinator switches rule, and only Supermajority reads it."""
        org_id, _ = org_and_admin
        svc = MembershipPipelineService(db_session)
        _, step = await self._vote_stage(
            svc,
            org_id,
            {"victory_condition": "majority", "victory_percentage": 75.5},
        )
        assert step is not None

    async def test_update_step_refuses_it(self, db_session, org_and_admin):
        org_id, _ = org_and_admin
        svc = MembershipPipelineService(db_session)
        pipeline, step = await self._vote_stage(
            svc, org_id, {"victory_condition": "supermajority"}
        )
        with pytest.raises(ValueError, match="whole number"):
            await svc.update_step(
                step.id,
                pipeline.id,
                org_id,
                {
                    "config": {
                        "victory_condition": "supermajority",
                        "victory_percentage": 75.5,
                    }
                },
            )

    async def test_a_whole_float_is_accepted(self, db_session, org_and_admin):
        """JSON has one number type; 75.0 is the 75 the editor typed."""
        org_id, admin_id = org_and_admin
        item = await _assigned_item(
            db_session,
            org_id,
            admin_id,
            {"victory_condition": "supermajority", "victory_percentage": 75.0},
        )
        assert item["victory_percentage"] == 75

    async def test_a_stored_fraction_is_refused_at_assignment(
        self, db_session, org_and_admin
    ):
        org_id, admin_id = org_and_admin
        with pytest.raises(ValueError, match="whole number"):
            await _assigned_item(
                db_session,
                org_id,
                admin_id,
                {"victory_condition": "supermajority", "victory_percentage": 70},
                stored_config={
                    "victory_condition": "supermajority",
                    "victory_percentage": 75.5,
                },
            )
