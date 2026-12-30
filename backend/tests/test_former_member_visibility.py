"""Former members are for those who manage the membership.

Owner decision, 2026-12-20: dropped, retired and archived members have left
the department, and only a caller with ``members.manage`` is sent them. The
member list (``GET /users`` and ``GET /users/with-roles``) leaves them out for
everybody else, and their profile answers 404. ``history.manage`` may ask the
list for them with ``include_former``, because a historian links person
records to the accounts of members who have left.
"""

import uuid
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints.users import (
    get_user_with_roles,
    list_users,
    list_users_with_roles,
)
from app.models.user import Organization, User, UserStatus
from tests.fake_request import fake_request

pytestmark = [pytest.mark.integration]


async def _org(db_session) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Former Members Department",
        slug=f"former-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _member(db_session, org, status: UserStatus) -> User:
    handle = uuid.uuid4().hex[:10]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{handle}",
        email=f"{handle}@former.test",
        first_name="Dana",
        last_name=f"Member-{handle}",
        password_hash="x",
        status=status,
    )
    db_session.add(user)
    await db_session.flush()
    return user


def _caller(org, permissions: list[str]) -> MagicMock:
    # Shaped for `_collect_user_permissions`: permissions come from positions,
    # and a falsy rank skips the rank-default lookup.
    caller = MagicMock()
    caller.id = str(uuid.uuid4())
    caller.username = "caller"
    caller.organization_id = org.id
    position = MagicMock()
    position.permissions = permissions
    caller.positions = [position]
    caller.rank = None
    return caller


async def _roster(db_session):
    org = await _org(db_session)
    current = await _member(db_session, org, UserStatus.LEAVE)
    former = [
        await _member(db_session, org, status)
        for status in (
            UserStatus.DROPPED_VOLUNTARY,
            UserStatus.DROPPED_INVOLUNTARY,
            UserStatus.RETIRED,
            UserStatus.ARCHIVED,
        )
    ]
    return org, current, former


async def _list(
    db_session, caller, include_former=False, modules=frozenset({"history"})
) -> set[str]:
    rows = await list_users(
        db=db_session,
        current_user=caller,
        include_former=include_former,
        enabled_modules=modules,
        at_station=False,
    )
    return {str(r.id) for r in rows}


async def test_member_list_leaves_former_members_out_for_a_member(db_session):
    org, current, former = await _roster(db_session)

    ids = await _list(db_session, _caller(org, ["members.view", "users.view"]))

    assert current.id in ids
    assert not ids & {m.id for m in former}


async def test_member_list_includes_former_members_for_a_manager(db_session):
    org, current, former = await _roster(db_session)

    ids = await _list(db_session, _caller(org, ["members.manage"]))

    assert {current.id, *(m.id for m in former)} <= ids


async def test_history_manage_may_ask_for_former_members(db_session):
    org, current, former = await _roster(db_session)
    historian = _caller(org, ["members.view", "history.manage"])

    assert not (await _list(db_session, historian)) & {m.id for m in former}
    assert {m.id for m in former} <= await _list(
        db_session, historian, include_former=True
    )


async def test_include_former_is_ignored_while_history_is_off(db_session):
    org, _, former = await _roster(db_session)
    historian = _caller(org, ["members.view", "history.manage"])

    ids = await _list(db_session, historian, include_former=True, modules=frozenset())

    assert not ids & {m.id for m in former}


async def test_include_former_is_ignored_without_history_manage(db_session):
    org, _, former = await _roster(db_session)

    ids = await _list(db_session, _caller(org, ["members.view"]), include_former=True)

    assert not ids & {m.id for m in former}


async def test_with_roles_list_leaves_former_members_out_for_a_member(db_session):
    org, current, former = await _roster(db_session)

    rows = await list_users_with_roles(
        db=db_session, current_user=_caller(org, ["users.view"])
    )

    ids = {str(r.id) for r in rows}
    assert current.id in ids
    assert not ids & {m.id for m in former}


async def _profile(db_session, subject: User, caller):
    with patch("app.api.v1.endpoints.users.log_audit_event", new=AsyncMock()):
        return await get_user_with_roles(
            user_id=uuid.UUID(subject.id),
            db=db_session,
            current_user=caller,
            request=fake_request(),
        )


async def test_former_member_profile_is_not_found_for_a_member(db_session):
    org, current, former = await _roster(db_session)
    viewer = _caller(org, ["members.view", "users.view"])

    assert (await _profile(db_session, current, viewer)).id
    for member in former:
        with pytest.raises(HTTPException) as refused:
            await _profile(db_session, member, viewer)
        assert refused.value.status_code == 404


async def test_former_member_profile_is_open_to_a_manager(db_session):
    org, _, former = await _roster(db_session)

    profile = await _profile(db_session, former[0], _caller(org, ["members.manage"]))

    assert str(profile.id) == former[0].id


async def test_former_member_can_still_read_their_own_profile(db_session):
    org, _, former = await _roster(db_session)
    themselves = _caller(org, [])
    themselves.id = former[0].id

    profile = await _profile(db_session, former[0], themselves)

    assert str(profile.id) == former[0].id
