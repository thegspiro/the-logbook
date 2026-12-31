"""A member manager brings back a former officer as a regular member.

Owner decision, 2026-12-21. A member who left keeps their rank and positions on
the account, so a return would put them back in force. Through each way back --
a status change and Reactivate -- the ones that reach beyond the officer's own
access are removed; an officer whose access covers them returns the member
unchanged.
"""

from datetime import date, timedelta
from uuid import UUID

import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import select, text
from sqlalchemy.orm import selectinload

from app.api.dependencies import collect_user_permissions
from app.api.v1.endpoints.member_status import (
    MemberStatusChangeRequest,
    ReactivateMemberRequest,
    change_member_status,
    reactivate_member,
)
from app.core.permissions import DEFAULT_POSITIONS
from app.models.audit import AuditLog
from app.models.user import User, UserStatus
from tests.test_history_module import _org, _position, _user

pytestmark = pytest.mark.integration


@pytest.fixture
async def dept(db_session):
    """An administrator, the Membership Coordinator with the seeded role's own
    permissions, and a function that makes a former member."""
    org_id = await _org(db_session)
    admin_position = await _position(
        db_session, org_id, "Admin", ["*"], slug="it_manager"
    )
    admin = await _user(db_session, org_id, "Ada", admin_position)
    base = await _position(
        db_session,
        org_id,
        "Member",
        DEFAULT_POSITIONS["member"]["permissions"],
        slug="member",
    )
    coordinator_position = await _position(
        db_session,
        org_id,
        "Membership Coordinator",
        DEFAULT_POSITIONS["membership_coordinator"]["permissions"],
        slug="membership_coordinator",
    )
    coordinator = await _user(db_session, org_id, "Mia", base, coordinator_position)
    coordinator.rank = "firefighter"

    async def former(status: UserStatus, *, rank: str, admin_role: bool = False):
        positions = [base, admin_position] if admin_role else [base]
        member = await _user(db_session, org_id, "Sam", *positions)
        member.rank = rank
        member.hire_date = date(2015, 4, 1)
        member.status = status
        await db_session.execute(
            text(
                "INSERT INTO member_service_periods (id, organization_id, user_id, "
                "end_date, counts_toward_service) VALUES (UUID(), :org, :user, :end, 1)"
            ),
            {
                "org": org_id,
                "user": member.id,
                "end": date.today() - timedelta(days=60),
            },
        )
        await db_session.flush()
        return member

    return admin, coordinator, former


async def _bring_back(db, officer, member):
    """By the route the member's status calls for; the response as a dict."""
    if member.status == UserStatus.ARCHIVED:
        return await reactivate_member(
            user_id=UUID(member.id),
            request=ReactivateMemberRequest(),
            db=db,
            current_user=officer,
        )
    response = await change_member_status(
        user_id=UUID(member.id),
        request=MemberStatusChangeRequest(new_status="active"),
        background_tasks=BackgroundTasks(),
        db=db,
        current_user=officer,
        _stepup=officer,
    )
    return response.model_dump()


async def _read(db, member_id: str) -> User:
    return await db.scalar(
        select(User)
        .where(User.id == member_id)
        .options(selectinload(User.positions))
        .execution_options(populate_existing=True)
    )


FORMER = [
    UserStatus.ARCHIVED,
    UserStatus.DROPPED_INVOLUNTARY,
    UserStatus.DROPPED_VOLUNTARY,
]


@pytest.mark.parametrize("status", FORMER)
async def test_a_coordinator_returns_an_officer_as_a_regular_member(
    db_session, dept, status
):
    _, coordinator, former = dept
    member = await former(status, rank="captain", admin_role=True)

    result = await _bring_back(db_session, coordinator, member)

    assert result["access_removed"] is True
    back = await _read(db_session, member.id)
    assert back.status == UserStatus.ACTIVE
    assert back.rank is None
    assert [p.slug for p in back.positions] == ["member"]
    assert "*" not in collect_user_permissions(back)
    entry = await db_session.scalar(
        select(AuditLog)
        .where(AuditLog.event_type == "member_access_removed_on_return")
        .order_by(AuditLog.id.desc())
        .limit(1)
    )
    assert entry.event_data["target_user_id"] == member.id
    assert entry.event_data["rank_removed"] == "captain"
    assert entry.event_data["roles_removed"] == ["Admin"]


@pytest.mark.parametrize("status", FORMER)
async def test_access_the_coordinator_has_too_is_kept(db_session, dept, status):
    _, coordinator, former = dept
    member = await former(status, rank="firefighter")
    result = await _bring_back(db_session, coordinator, member)
    assert result["access_removed"] is False
    back = await _read(db_session, member.id)
    assert back.status == UserStatus.ACTIVE
    assert back.rank == "firefighter"


@pytest.mark.parametrize("status", FORMER)
async def test_an_administrator_returns_an_officer_unchanged(db_session, dept, status):
    admin, _, former = dept
    member = await former(status, rank="captain", admin_role=True)
    result = await _bring_back(db_session, admin, member)
    assert result["access_removed"] is False
    back = await _read(db_session, member.id)
    assert back.rank == "captain"
    assert sorted(p.name for p in back.positions) == ["Admin", "Member"]


async def test_moving_a_former_officer_between_left_statuses_is_still_refused(
    db_session, dept
):
    """Only a return is the exception to the account ceiling."""
    _, coordinator, former = dept
    member = await former(UserStatus.DROPPED_VOLUNTARY, rank="captain", admin_role=True)
    with pytest.raises(HTTPException) as refused:
        await change_member_status(
            user_id=UUID(member.id),
            request=MemberStatusChangeRequest(
                new_status="deceased", send_property_return_email=False
            ),
            background_tasks=BackgroundTasks(),
            db=db_session,
            current_user=coordinator,
            _stepup=coordinator,
        )
    assert refused.value.status_code == 403


async def test_a_member_position_beyond_the_officer_is_refused(db_session, dept):
    """There is no lesser way back, so the return does not go ahead."""
    _, coordinator, former = dept
    member = await former(UserStatus.ARCHIVED, rank="captain")
    await db_session.execute(
        text(
            "UPDATE positions SET permissions = '[\"settings.manage\"]' "
            "WHERE organization_id = :org AND slug = 'member'"
        ),
        {"org": member.organization_id},
    )
    # The coordinator does not hold the changed position.
    await db_session.execute(
        text(
            "DELETE FROM user_positions WHERE user_id = :user AND position_id IN "
            "(SELECT id FROM positions WHERE slug = 'member')"
        ),
        {"user": coordinator.id},
    )
    officer = await _read(db_session, coordinator.id)
    member = await _read(db_session, member.id)
    with pytest.raises(HTTPException) as refused:
        await _bring_back(db_session, officer, member)
    assert refused.value.status_code == 403
