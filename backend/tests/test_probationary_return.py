"""
A probationary member who comes back is still probationary.

Membership standing drives the account status, but only on a membership write.
A member who went on leave (or was archived, or dropped by mistake) while on
probation has a status that says nothing about probation, so returning them to
"active" made them a full member that nobody had promoted. A department tier
that counts as Probationary had the same problem one step earlier: the flush
listener did not know the tier's setting and undid the change.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import BackgroundTasks

from app.api.v1.endpoints.member_status import (
    MembershipTypeChangeRequest,
    MemberStatusChangeRequest,
    UndoDropRequest,
    change_member_status,
    change_membership_type,
    undo_member_drop,
)
from app.models.user import UserStatus
from app.services.member_archive_service import reactivate_member
from tests.test_undo_member_drop import _dropped, _org, _user

pytestmark = [pytest.mark.integration]

TIERS = {
    "membership_tiers": {
        "tiers": [
            {
                "id": "recruit",
                "name": "Recruit",
                "years_required": 0,
                "sort_order": 0,
                "ranks_as": "probationary",
            },
            {"id": "regular", "name": "Regular", "years_required": 1, "sort_order": 1},
        ]
    }
}


async def _change(db_session, officer, member, new_status):
    await db_session.refresh(officer, ["positions"])
    await db_session.refresh(member, ["positions"])
    return await change_member_status(
        user_id=uuid.UUID(member.id),
        request=MemberStatusChangeRequest(new_status=new_status),
        background_tasks=BackgroundTasks(),
        db=db_session,
        current_user=officer,
        _stepup=officer,
    )


async def _probationary(db_session, org, status, standing="probationary"):
    """A member on probation whose account status was then set by hand."""
    member = await _user(
        db_session, org, member_class="operational", member_status=standing
    )
    member.status = status
    await db_session.flush()
    return member


@pytest.mark.parametrize("away", [UserStatus.LEAVE, UserStatus.INACTIVE])
async def test_returning_from_leave_is_probationary_again(db_session, away):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    member = await _probationary(db_session, org, away)

    result = await _change(db_session, officer, member, "active")

    assert result.new_status == "probationary"
    assert member.status == UserStatus.PROBATIONARY


async def test_an_officer_can_still_move_a_probationary_member_to_active(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    member = await _probationary(db_session, org, UserStatus.PROBATIONARY)

    result = await _change(db_session, officer, member, "active")

    assert result.new_status == "active"


async def test_a_member_off_probation_returns_active(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    member = await _probationary(db_session, org, UserStatus.LEAVE, "regular")

    result = await _change(db_session, officer, member, "active")

    assert result.new_status == "active"


async def test_undoing_a_drop_puts_a_probationary_member_back_on_probation(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    member, _ = await _dropped(db_session, org)
    member.member_class = "operational"
    member.member_status = "probationary"
    await db_session.flush()

    result = await undo_member_drop(
        user_id=uuid.UUID(member.id),
        request=UndoDropRequest(),
        db=db_session,
        current_user=officer,
    )

    assert result.new_status == "probationary"
    assert member.status == UserStatus.PROBATIONARY


async def test_reactivating_an_archived_probationary_member(db_session):
    org = await _org(db_session)
    officer = await _user(db_session, org)
    member = await _probationary(db_session, org, UserStatus.ARCHIVED)
    member.status_changed_at = datetime.now(timezone.utc) - timedelta(days=30)
    await db_session.flush()

    result = await reactivate_member(db_session, member.id, org.id, officer.id)

    assert result["new_status"] == "probationary"
    assert member.status == UserStatus.PROBATIONARY


class TestATierThatCountsAsProbationary:
    async def _tiered(self, db_session):
        org = await _org(db_session)
        org.settings = TIERS
        await db_session.flush()
        return org

    async def test_the_change_membership_action_keeps_the_status_it_sets(
        self, db_session
    ):
        org = await self._tiered(db_session)
        officer = await _user(db_session, org)
        member = await _user(db_session, org)

        await change_membership_type(
            user_id=uuid.UUID(member.id),
            request=MembershipTypeChangeRequest(membership_type="recruit"),
            db=db_session,
            current_user=officer,
        )

        await db_session.refresh(member)
        assert member.status == UserStatus.PROBATIONARY

    async def test_a_profile_save_moves_the_status_too(self, db_session):
        org = await self._tiered(db_session)
        member = await _user(db_session, org)

        member.member_class = "operational"
        member.member_status = "recruit"
        await db_session.flush()
        assert member.status == UserStatus.PROBATIONARY

        member.member_status = "regular"
        await db_session.flush()
        assert member.status == UserStatus.ACTIVE

    async def test_a_member_on_the_tier_returns_from_leave_probationary(
        self, db_session
    ):
        org = await self._tiered(db_session)
        officer = await _user(db_session, org)
        member = await _probationary(db_session, org, UserStatus.LEAVE, "recruit")

        result = await _change(db_session, officer, member, "active")

        assert result.new_status == "probationary"
