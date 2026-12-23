"""
A setting that names a position reaches the member who has it as their rank.

Every one of these settings offers the department's whole position list,
Fire Chief and Captain included, while the member screens keep those out of
the position picker because they are set as a rank. So an approval step, a
folder, a message or an evaluation step naming "Fire Chief" reached nobody
(``app/utils/held_positions.py`` has the rule).
"""

import uuid
from types import SimpleNamespace

import pytest

from app.api.v1.endpoints.skills_testing import _user_position_slugs
from app.models.compliance_config import ComplianceConfig, ComplianceProfile
from app.models.document import DocumentFolder, FolderVisibility
from app.models.finance import ApprovalStepType, ApproverType
from app.models.inventory import InventoryCategory, IssuanceAllowance, ItemType
from app.models.suggestion import SuggestionBox, SuggestionBoxReviewer
from app.models.user import UserStatus, user_positions
from app.services.documents_service import DocumentsService
from app.services.evaluation_service import EvaluationService
from app.services.finance_approver_matching import user_matches_step
from app.services.finance_second_approval import office_holders
from app.services.inventory_service import InventoryService
from app.services.medical_screening_service import MedicalScreeningService
from app.services.member_audience import AudienceFilter, resolve_audience
from app.services.messaging_service import MessagingService
from app.services.minutes_signature_service import SignatureSlot, can_sign
from app.services.skill_signoff_service import named_evaluator_decision
from app.services.suggestion_service import SuggestionService
from app.services.training_compliance import load_compliance_grading
from tests.test_rank_counts_as_position import _department


def _user(rank=None, status=UserStatus.ACTIVE, positions=()):
    held = [SimpleNamespace(slug=slug, permissions=[]) for slug in positions]
    return SimpleNamespace(
        id="u1", rank=rank, status=status, positions=held, roles=held, organization=None
    )


@pytest.mark.unit
class TestWithoutTheDatabase:
    def test_a_named_evaluator(self):
        skill = SimpleNamespace(
            allowed_evaluators={"type": "roles", "roles": ["captain"]}
        )
        assert named_evaluator_decision(skill, _user("captain")) == (
            True,
            "Authorized via position(s): captain",
        )
        assert named_evaluator_decision(skill, _user("firefighter"))[0] is False
        suspended = _user("captain", UserStatus.SUSPENDED)
        assert named_evaluator_decision(skill, suspended)[0] is False

    def test_a_signature_slot_on_the_minutes(self):
        slot = SignatureSlot("chief", "Chief", "fire_chief")
        assert can_sign(_user("fire_chief"), slot) is True
        assert can_sign(_user("captain"), slot) is False
        assert can_sign(_user("fire_chief", UserStatus.SUSPENDED), slot) is False


@pytest.fixture
async def dept(db_session):
    d = await _department(db_session)
    d.org_id = str(d.org.id)
    d.post = await d.position("Fire Chief", "fire_chief")
    d.chief = await d.loaded(await d.member("Casey", rank="fire_chief"))
    d.other = await d.loaded(await d.member("Morgan", rank="firefighter"))
    return d


@pytest.mark.integration
class TestTheChiefByRankIsReached:
    async def test_by_an_approval_step_and_the_second_approval_office(
        self, db_session, dept
    ):
        step = SimpleNamespace(
            approver_type=ApproverType.POSITION,
            approver_value="fire_chief",
            step_type=ApprovalStepType.APPROVAL,
        )
        assert await user_matches_step(db_session, dept.chief, step, dept.org_id)
        assert not await user_matches_step(db_session, dept.other, step, dept.org_id)
        people = [dept.chief.id, dept.other.id]
        assert await office_holders(db_session, dept.org_id, "fire_chief", people) == {
            dept.chief.id
        }

    async def test_by_a_folder_limited_to_the_position(self, db_session, dept):
        folder = DocumentFolder(
            id=str(uuid.uuid4()),
            organization_id=dept.org_id,
            name="Chief only",
            visibility=FolderVisibility.ORGANIZATION,
            allowed_roles=[dept.post.id],
        )
        service = DocumentsService(db_session)
        assert await service.can_access_folder(folder, dept.org_id, dept.chief)
        assert not await service.can_access_folder(folder, dept.org_id, dept.other)
        dept.chief.status = UserStatus.SUSPENDED
        assert not await service.can_access_folder(folder, dept.org_id, dept.chief)

    async def test_by_a_message_to_the_role(self, db_session, dept):
        service = MessagingService(db_session)
        message, error = await service.create_message(
            organization_id=dept.org_id,
            posted_by=dept.other.id,
            title="Budget",
            body="Please read.",
            target_type="roles",
            target_roles=[dept.post.id],
        )
        assert error is None
        targeted = await service._targeted_users(message, dept.org_id)
        assert [u.id for u in targeted] == [dept.chief.id]

    async def test_by_a_suggestion_box(self, db_session, dept):
        box = SuggestionBox(
            id=str(uuid.uuid4()), organization_id=dept.org_id, name="Ideas"
        )
        db_session.add(box)
        await db_session.flush()
        db_session.add(
            SuggestionBoxReviewer(
                organization_id=dept.org_id, box_id=box.id, position_id=dept.post.id
            )
        )
        await db_session.flush()
        service = SuggestionService(db_session)
        assert await service.reviewer_box_ids(dept.org_id, dept.chief.id) == {box.id}
        assert await service.reviewer_box_ids(dept.org_id, dept.other.id) == set()
        assert await service.active_member_ids(dept.org_id, [], [dept.post.id]) == [
            dept.chief.id
        ]

    async def test_and_one_holder_does_not_let_everybody_in(self, db_session, dept):
        """The rule inside another EXISTS has to stay about the member asked
        about: it once matched everybody as soon as one member held it."""
        await db_session.execute(
            user_positions.insert().values(
                user_id=dept.chief.id, position_id=dept.post.id
            )
        )
        assert await SuggestionService(db_session).active_member_ids(
            dept.org_id, [], [dept.post.id]
        ) == [dept.chief.id]
        plan = await InventoryService(db_session).analyze_impact(
            dept.org_id, {"position_ids": [dept.post.id]}
        )
        assert [m["user_id"] for m in plan["members"]] == [dept.chief.id]

    async def test_by_a_screening_requirement(self, db_session, dept):
        service = MedicalScreeningService(db_session)
        keys = await service._position_keys(dept.org_id)
        assert "fire chief" in keys[dept.chief.id]
        assert await service._position_ids(dept.org_id, dept.chief.id) == {
            dept.chief.id: {dept.post.id}
        }

    async def test_by_a_skills_test_result_and_an_evaluation_step(
        self, db_session, dept
    ):
        assert await _user_position_slugs(db_session, dept.chief) == {"fire_chief"}
        service = EvaluationService(db_session)
        assert await service._held_position_ids(dept.chief) == {dept.post.id}
        assert await service._held_position_ids(dept.other) == set()

    async def test_by_a_send_and_the_gear_planner(self, db_session, dept):
        audience = await resolve_audience(
            db_session,
            dept.org,
            dept.org_id,
            AudienceFilter(position_ids=[dept.post.id]),
        )
        assert audience.emails == [dept.chief.email]
        plan = await InventoryService(db_session).analyze_impact(
            dept.org_id, {"position_ids": [dept.post.id]}
        )
        assert [m["user_id"] for m in plan["members"]] == [dept.chief.id]

    async def test_by_a_compliance_profile(self, db_session, dept):
        config = ComplianceConfig(id=str(uuid.uuid4()), organization_id=dept.org_id)
        config.profiles = [
            ComplianceProfile(
                name="Chiefs", role_ids=[dept.post.id], compliant_threshold_override=60
            )
        ]
        db_session.add(config)
        await db_session.flush()
        grading = await load_compliance_grading(db_session, dept.org_id)
        assert grading.for_member(dept.chief, []).compliant_threshold == 60
        assert grading.for_member(dept.other, []).compliant_threshold == 100

    async def test_by_an_issue_limit(self, db_session, dept):
        category = InventoryCategory(
            id=str(uuid.uuid4()),
            organization_id=dept.org_id,
            name="Gloves",
            item_type=ItemType.PPE,
        )
        db_session.add(category)
        await db_session.flush()
        db_session.add(
            IssuanceAllowance(
                organization_id=dept.org_id,
                category_id=category.id,
                role_id=dept.post.id,
                max_quantity=0,
            )
        )
        await db_session.flush()
        service = InventoryService(db_session)
        people = [dept.chief.id, dept.other.id]
        assert await service._get_over_allowance_uids(
            dept.org_id, category.id, people
        ) == {dept.chief.id}
        assert "exceeds allowance" in await service._enforce_issuance_allowance(
            dept.chief.id, category.id, dept.org_id, 1
        )
        assert (
            await service._enforce_issuance_allowance(
                dept.other.id, category.id, dept.org_id, 1
            )
            is None
        )
