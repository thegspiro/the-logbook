"""Life members and the "No longer rides" box (owner decisions 2026-12-26).

- A life member is a life member whatever their class, so a rule that names
  life members reaches an administrative one.
- The shipped Life tier excuses from training only members who do not ride:
  administrative and social members, and those marked No longer rides.
- A member marked No longer rides stays operational and is left out of shift
  signup.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.v1.endpoints.users import update_user_profile
from app.models.compliance_config import ComplianceProfile
from app.models.training import TrainingType
from app.schemas.organization import MembershipTierSettings
from app.schemas.user import UserUpdate
from app.services.inventory_service import InventoryService
from app.services.shift_eligibility_service import ShiftEligibilityService
from app.services.training_compliance import (
    TierExemptions,
    matching_profiles,
    requirement_applies_to_user,
)
from app.utils.membership import member_rides, membership_words
from tests.clearance_support import _everyone_cleared
from tests.fake_request import fake_request

__all__ = ["_everyone_cleared"]

pytestmark = pytest.mark.unit


def _member(member_class="operational", status="life", type_="life", **fields):
    return SimpleNamespace(
        id="m1",
        member_class=member_class,
        member_status=status,
        membership_type=type_,
        rank="captain",
        positions=[],
        hire_date=None,
        **fields,
    )


RIDING = _member()
STOPPED = _member(no_longer_rides=True)
ADMINISTRATIVE = _member("administrative", type_="administrative")
SOCIAL = _member("social", type_="honorary")


class TestWhoRides:
    @pytest.mark.parametrize(
        ("member", "rides"),
        [
            (RIDING, True),
            (STOPPED, False),
            (ADMINISTRATIVE, False),
            (SOCIAL, False),
            # No class on file is no reason to excuse anyone.
            (_member(None, None, None), True),
        ],
    )
    def test_member_rides(self, member, rides):
        assert member_rides(member) is rides


class TestWordsThatNameAMember:
    @pytest.mark.parametrize(
        ("member", "words"),
        [
            (RIDING, {"life"}),
            (ADMINISTRATIVE, {"administrative", "life"}),
            (SOCIAL, {"honorary", "life"}),
            (
                _member("administrative", "regular", "administrative"),
                {"administrative"},
            ),
            (
                _member("operational", "junior", "probationary"),
                {"probationary", "junior"},
            ),
            (_member(None, None, None), {"active"}),
        ],
    )
    def test_membership_words(self, member, words):
        assert membership_words(member) == words

    @pytest.mark.parametrize("member", [RIDING, ADMINISTRATIVE, SOCIAL])
    def test_a_requirement_for_life_members_reaches_every_class(self, member):
        req = SimpleNamespace(
            applies_to_all=False,
            required_membership_types=["life"],
            required_roles=None,
            required_positions=None,
        )
        assert requirement_applies_to_user(req, member) is True

    def test_a_compliance_profile_for_life_members_reaches_every_class(self):
        profile = ComplianceProfile(
            id="p1", name="Life", is_active=True, priority=1, membership_types=["life"]
        )
        for member in (RIDING, ADMINISTRATIVE, SOCIAL):
            assert matching_profiles(member, [profile], {}) == [profile]


class TestLifeTierExemption:
    REQ = SimpleNamespace(training_type=TrainingType.CONTINUING_EDUCATION)

    def _shipped(self) -> TierExemptions:
        return TierExemptions.from_settings(
            {"membership_tiers": MembershipTierSettings().model_dump()}, "org"
        )

    @pytest.mark.parametrize(
        ("member", "exempt"),
        [(RIDING, False), (STOPPED, True), (ADMINISTRATIVE, True), (SOCIAL, True)],
    )
    def test_the_shipped_tier_excuses_only_members_who_do_not_ride(
        self, member, exempt
    ):
        assert self._shipped().exempts(member, self.REQ) is exempt

    def test_the_tier_as_a_whole_is_not_exempt(self):
        """An event for this requirement still suggests the Life tier: its
        riding members are graded on it."""
        assert self._shipped().tier_exempts("life", self.REQ) is False

    def test_a_tier_without_the_limit_excuses_everyone_on_it(self):
        rule = TierExemptions.from_settings(
            {
                "membership_tiers": {
                    "tiers": [{"id": "life", "benefits": {"training_exempt": True}}]
                }
            },
            "org",
        )
        assert rule.exempts(RIDING, self.REQ) is True
        assert rule.tier_exempts("life", self.REQ) is True


@pytest.mark.usefixtures("_everyone_cleared")
class TestShiftSignup:
    ORG = SimpleNamespace(id="org-1", settings={})
    SHIFT = SimpleNamespace(
        id="sh1",
        organization_id="org-1",
        positions=[{"position": "firefighter", "required": True}],
        open_to_all_members=True,
        apparatus_id=None,
    )

    def _db(self, *results):
        db = AsyncMock()
        db.execute.side_effect = results
        return db

    @staticmethod
    def _one(value):
        result = MagicMock()
        result.scalar_one_or_none.return_value = value
        return result

    async def test_an_open_shift_takes_a_riding_life_member_only(self):
        for member, seats in ((RIDING, ["firefighter"]), (STOPPED, [])):
            db = self._db(self._one(self.ORG), self._one(self.SHIFT))
            assert (
                await ShiftEligibilityService(db).get_eligible_positions(
                    member, "org-1", shift_id="sh1"
                )
                == seats
            )

    async def test_the_shift_list_agrees(self):
        shifts = MagicMock()
        shifts.scalars.return_value.all.return_value = [self.SHIFT]
        # Rank, qualification and position lookups that find nothing.
        nothing = MagicMock()
        nothing.all.return_value = []
        for member, seats in ((RIDING, ["firefighter"]), (STOPPED, [])):
            db = self._db(self._one(self.ORG), shifts, *[nothing] * 6)
            assert await ShiftEligibilityService(db).get_eligible_positions_bulk(
                member, "org-1", ["sh1"]
            ) == {"sh1": seats}

    async def test_the_officer_seat_is_refused(self):
        db = self._db(self._one(self.ORG))
        service = ShiftEligibilityService(db)
        assert await service.can_serve_as_shift_officer(STOPPED, "org-1") is False


class TestImpactPlanner:
    async def test_life_members_of_any_class_are_selected(self):
        nobody = MagicMock()
        nobody.scalars.return_value.all.return_value = []
        db = AsyncMock()
        db.execute.return_value = nobody
        await InventoryService(db).analyze_impact(
            organization_id=str(uuid4()), filters={"membership_types": ["life"]}
        )
        sql = str(
            db.execute.await_args_list[0]
            .args[0]
            .compile(compile_kwargs={"literal_binds": True})
        )
        assert (
            "users.membership_type IN ('life') OR users.member_status = 'life'" in sql
        )


class TestWhoMaySetTheBox:
    async def test_a_member_cannot_mark_themselves(self):
        member_id = uuid4()
        caller = _profile_caller(member_id)
        db = AsyncMock()
        loaded = MagicMock()
        loaded.scalar_one_or_none.return_value = caller
        db.execute.return_value = loaded

        with pytest.raises(HTTPException) as exc:
            await update_user_profile(
                member_id,
                UserUpdate(no_longer_rides=True),
                db,
                caller,
                request=fake_request(),
            )

        assert exc.value.status_code == 403
        assert "still rides" in exc.value.detail
        db.commit.assert_not_awaited()

    def test_a_null_is_refused(self):
        with pytest.raises(ValidationError):
            UserUpdate(no_longer_rides=None)


def _profile_caller(member_id):
    return SimpleNamespace(
        id=str(member_id),
        organization_id=str(uuid4()),
        username="member",
        positions=[SimpleNamespace(permissions=["users.edit"])],
        rank=None,
    )
