"""Deleted members are left out of a position's holders (ORU2-9, 2026-12-15)."""

import uuid
from datetime import datetime, timezone

import pytest

from app.models.user import Organization, Position, User, UserStatus
from app.services.role_service import RoleManagementService

pytestmark = [pytest.mark.integration]


def _user(org, position, *, deleted=False) -> User:
    tag = uuid.uuid4().hex[:10]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"u-{tag}",
        email=f"{tag}@holders.test",
        first_name="Pat",
        last_name="Lee",
        password_hash="x",
        status=UserStatus.ARCHIVED if deleted else UserStatus.ACTIVE,
        deleted_at=datetime.now(timezone.utc) if deleted else None,
    )
    user.positions = [position]
    return user


async def test_counts_holders_and_the_delete_warning_leave_out_deleted_members(
    db_session, monkeypatch
):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Holders FD",
        slug=f"hold-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        settings={},
    )
    position = Position(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Safety Officer",
        slug=f"safety_{uuid.uuid4().hex[:6]}",
        permissions=[],
    )
    db_session.add_all([org, position])
    await db_session.flush()
    current = _user(org, position)
    db_session.add_all([current, _user(org, position, deleted=True)])
    await db_session.flush()

    service = RoleManagementService()
    holders = await service.get_users_with_role(db_session, position.id, org.id)
    assert [u.id for u in holders] == [current.id]

    count = (await db_session.execute(service._holder_count(position.id))).scalar_one()
    assert count == 1
    listed = await service.list_roles(db_session, org.id, include_user_count=True)
    assert [r["user_count"] for r in listed if r["id"] == position.id] == [1]
