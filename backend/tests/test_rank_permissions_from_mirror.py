"""A rank grants what its stored mirror position lists.

Owner decision of 2026-12-16: the system position mirroring a rank is the
authority for what the rank grants. The rank used to add the registry's
defaults whatever the mirror said, so taking a permission off "Captain" on
Role Management changed nothing for the captains. The registry now answers
only where the organization has no mirror for the rank.
"""

import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.dependencies import _collect_user_permissions
from app.api.v1.endpoints.users import _enforce_rank_grant_ceiling
from app.core.permissions import (
    get_rank_default_permissions,
    member_rank_permissions,
)
from app.models.user import Organization, Position, User
from app.services.admin_continuity_service import (
    LastAdministratorError,
    assert_role_change_retains_administrator,
)
from app.services.rank_permissions import rank_permissions_for


@pytest.mark.unit
class TestMemberRankPermissions:
    def test_a_stored_list_replaces_the_defaults(self):
        member = SimpleNamespace(rank="captain", stored_rank_permissions=["a.view"])
        assert member_rank_permissions(member) == ["a.view"]

    def test_an_emptied_list_grants_nothing(self):
        member = SimpleNamespace(rank="captain", stored_rank_permissions=[])
        assert member_rank_permissions(member) == []

    def test_no_mirror_falls_back_to_the_registry(self):
        member = SimpleNamespace(rank="captain", stored_rank_permissions=None)
        defaults = get_rank_default_permissions("captain")
        assert defaults
        assert member_rank_permissions(member) == defaults

    def test_no_rank_grants_nothing(self):
        member = SimpleNamespace(rank=None, stored_rank_permissions=["a.view"])
        assert member_rank_permissions(member) == []


async def _org(db_session) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Mirror Department",
        slug=f"mirror-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _member(db_session, org, rank=None, positions=()) -> User:
    handle = uuid.uuid4().hex[:10]
    member = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{handle}",
        email=f"{handle}@mirror.test",
        first_name="Robin",
        last_name="Vale",
        password_hash="x",
        rank=rank,
        positions=list(positions),
    )
    db_session.add(member)
    await db_session.flush()
    return member


async def _mirror(db_session, org, rank, permissions, *, is_system=True) -> Position:
    position = Position(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=rank.title(),
        slug=rank,
        permissions=permissions,
        is_system=is_system,
    )
    db_session.add(position)
    await db_session.flush()
    return position


async def _loaded(db_session, member) -> User:
    db_session.expunge_all()
    return (
        await db_session.execute(
            select(User)
            .where(User.id == member.id)
            .options(selectinload(User.positions))
        )
    ).scalar_one()


@pytest.mark.integration
class TestAgainstTheDatabase:
    async def test_a_loaded_member_carries_the_mirrors_list(self, db_session):
        org = await _org(db_session)
        await _mirror(db_session, org, "captain", ["training.view"])
        member = await _loaded(db_session, await _member(db_session, org, "captain"))

        assert _collect_user_permissions(member) == {"training.view"}

    async def test_another_organizations_mirror_is_not_used(self, db_session):
        org, other = await _org(db_session), await _org(db_session)
        await _mirror(db_session, other, "captain", ["*"])
        member = await _loaded(db_session, await _member(db_session, org, "captain"))

        assert "*" not in _collect_user_permissions(member)

    async def test_a_custom_position_of_the_same_slug_is_not_a_mirror(self, db_session):
        org = await _org(db_session)
        await _mirror(db_session, org, "captain", ["*"], is_system=False)
        member = await _loaded(db_session, await _member(db_session, org, "captain"))

        assert "*" not in _collect_user_permissions(member)

    async def test_an_office_of_the_same_name_is_not_a_custom_ranks_mirror(
        self, db_session
    ):
        """The seeded Safety Officer office is a system row too, and a
        department may name a rank "Safety Officer"."""
        org = await _org(db_session)
        await _mirror(db_session, org, "safety_officer", ["training.configure"])
        holder = await _member(db_session, org, "safety_officer")
        caller = await _member(db_session, org)

        assert await rank_permissions_for(db_session, org.id, "safety_officer") == []
        await _enforce_rank_grant_ceiling(caller, "safety_officer", db_session, None)
        member = await _loaded(db_session, holder)
        assert _collect_user_permissions(member) == set()

    async def test_the_grant_ceiling_reads_the_mirror(self, db_session):
        org = await _org(db_session)
        await _mirror(db_session, org, "firefighter", ["settings.manage"])
        caller = await _member(db_session, org)

        assert await rank_permissions_for(db_session, org.id, "firefighter") == [
            "settings.manage"
        ]
        with pytest.raises(HTTPException) as refused:
            await _enforce_rank_grant_ceiling(caller, "firefighter", db_session, None)
        assert refused.value.status_code == 403

    async def test_emptying_the_only_administrators_mirror_is_refused(self, db_session):
        org = await _org(db_session)
        chief = await _mirror(db_session, org, "fire_chief", ["*"])
        await _member(db_session, org, "fire_chief")

        with pytest.raises(LastAdministratorError):
            await assert_role_change_retains_administrator(
                db_session, str(org.id), str(chief.id), ["members.view"], action="edit"
            )
