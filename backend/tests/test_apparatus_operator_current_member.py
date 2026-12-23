"""Only a current member can be added as an apparatus operator.

The roster import brings former members in as archived, retired or dropped
accounts. The Add Operator picker hides them, but the endpoint accepted any
member of the organization, so a stale client or a direct API call could still
certify someone who has left the department to drive.

Run against a real database: the guard is a SQL filter on ``User.is_active``,
whose expression form a mocked session would never evaluate.
"""

import uuid
from datetime import datetime, timezone

import pytest

from app.models.apparatus import Apparatus, ApparatusStatus, ApparatusType
from app.models.user import Organization, User, UserStatus
from app.schemas.apparatus import ApparatusOperatorCreate, ApparatusOperatorUpdate
from app.services.apparatus_service import ApparatusService

pytestmark = [pytest.mark.integration]


async def _org(db_session) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Operators",
        slug=f"operators-{uuid.uuid4().hex[:8]}",
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _member(
    db_session,
    org: Organization,
    status: UserStatus = UserStatus.ACTIVE,
    deleted: bool = False,
) -> User:
    suffix = uuid.uuid4().hex[:8]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"member-{suffix}",
        email=f"member-{suffix}@example.org",
        status=status,
        deleted_at=datetime.now(timezone.utc) if deleted else None,
    )
    db_session.add(user)
    await db_session.flush()
    return user


async def _apparatus(db_session, org: Organization) -> Apparatus:
    apparatus_type = ApparatusType(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Ambulance",
        code=f"AMB{uuid.uuid4().hex[:4]}",
    )
    status = ApparatusStatus(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="In Service",
        code=f"IS{uuid.uuid4().hex[:4]}",
    )
    db_session.add_all([apparatus_type, status])
    await db_session.flush()
    apparatus = Apparatus(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        unit_number=f"A-{uuid.uuid4().hex[:5]}",
        apparatus_type_id=apparatus_type.id,
        status_id=status.id,
    )
    db_session.add(apparatus)
    await db_session.flush()
    return apparatus


async def _add_operator(db_session, org: Organization, member: User):
    apparatus = await _apparatus(db_session, org)
    actor = await _member(db_session, org)
    return await ApparatusService(db_session).create_operator(
        ApparatusOperatorCreate(apparatus_id=apparatus.id, user_id=member.id),
        org.id,
        created_by=actor.id,
    )


class TestOperatorMustBeCurrentMember:
    @pytest.mark.parametrize(
        "status", [UserStatus.ACTIVE, UserStatus.PROBATIONARY], ids=lambda s: s.value
    )
    async def test_current_member_is_accepted(self, db_session, status):
        org = await _org(db_session)
        member = await _member(db_session, org, status)

        operator = await _add_operator(db_session, org, member)

        assert operator.user_id == member.id

    @pytest.mark.parametrize(
        "status",
        [
            UserStatus.INACTIVE,
            UserStatus.SUSPENDED,
            UserStatus.LEAVE,
            UserStatus.RETIRED,
            UserStatus.DROPPED_VOLUNTARY,
            UserStatus.DROPPED_INVOLUNTARY,
            UserStatus.ARCHIVED,
        ],
        ids=lambda s: s.value,
    )
    async def test_former_or_inactive_member_is_refused(self, db_session, status):
        org = await _org(db_session)
        member = await _member(db_session, org, status)

        with pytest.raises(ValueError, match="Only current members"):
            await _add_operator(db_session, org, member)

    async def test_deleted_active_member_is_refused(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org, UserStatus.ACTIVE, deleted=True)

        with pytest.raises(ValueError, match="Only current members"):
            await _add_operator(db_session, org, member)


class TestTurningAnOperatorBackOn:
    """AP2-14: setting a record active or certified again puts the member back
    on the driver roster, so it is held to the rule for adding them."""

    async def _former_operator(self, db_session, **state):
        org = await _org(db_session)
        member = await _member(db_session, org)
        operator = await _add_operator(db_session, org, member)
        for field, value in state.items():
            setattr(operator, field, value)
        member.status = UserStatus.RETIRED
        await db_session.flush()
        return org, member, operator

    @pytest.mark.parametrize("field", ["is_active", "is_certified"])
    async def test_a_former_member_is_refused(self, db_session, field):
        org, _member_row, operator = await self._former_operator(
            db_session, **{field: False}
        )

        with pytest.raises(ValueError, match="Only current members"):
            await ApparatusService(db_session).update_operator(
                operator.id, ApparatusOperatorUpdate(**{field: True}), org.id
            )
        assert getattr(operator, field) is False

    async def test_a_returning_member_is_accepted(self, db_session):
        org, member, operator = await self._former_operator(db_session, is_active=False)
        member.status = UserStatus.ACTIVE
        await db_session.flush()

        updated = await ApparatusService(db_session).update_operator(
            operator.id, ApparatusOperatorUpdate(is_active=True), org.id
        )

        assert updated.is_active is True

    async def test_a_former_members_record_can_still_be_corrected(self, db_session):
        org, _member_row, operator = await self._former_operator(
            db_session, is_active=True
        )

        updated = await ApparatusService(db_session).update_operator(
            operator.id,
            ApparatusOperatorUpdate(is_active=True, notes="Left in June"),
            org.id,
        )

        assert updated.notes == "Left in June"
