"""An IP exception does not outlive the membership it was granted for (SEC7-7).

Owner decision of 2026-12-15: approval is refused for a member who is not
current, and a member's exceptions are closed when they leave.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import BackgroundTasks
from sqlalchemy import select

from app.api.v1.endpoints.member_status import (
    ArchiveMemberRequest,
    MemberStatusChangeRequest,
    archive_member,
    change_member_status,
)
from app.api.v1.endpoints.users import delete_user
from app.models.ip_security import (
    IPException,
    IPExceptionApprovalStatus,
    IPExceptionAuditLog,
    IPExceptionType,
)
from app.models.user import Organization, Position, User, UserStatus
from app.services.ip_security_service import ip_security_service
from tests.fake_request import fake_request

pytestmark = pytest.mark.integration

APPROVED = IPExceptionApprovalStatus.APPROVED
PENDING = IPExceptionApprovalStatus.PENDING


async def _org(db_session) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Exception Department",
        slug=f"ipx-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _user(db_session, org, status=UserStatus.ACTIVE, permissions=()) -> User:
    handle = uuid.uuid4().hex[:10]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"u-{handle}",
        email=f"{handle}@ipx.test",
        first_name="Quinn",
        last_name="Ash",
        password_hash="x",
        status=status,
        positions=(
            [
                Position(
                    organization_id=org.id,
                    name=f"P {handle}",
                    slug=f"p_{handle}",
                    permissions=list(permissions),
                )
            ]
            if permissions
            else []
        ),
    )
    db_session.add(user)
    await db_session.flush()
    return user


async def _exception(db_session, org, user, status, ip="203.0.113.9") -> IPException:
    now = datetime.now(timezone.utc)
    row = IPException(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        user_id=user.id,
        requested_by=user.id,
        ip_address=ip,
        exception_type=IPExceptionType.ALLOWLIST,
        reason="Travel",
        requested_duration_days=30,
        approval_status=status,
        valid_from=now - timedelta(days=1),
        valid_until=now + timedelta(days=29),
    )
    db_session.add(row)
    await db_session.flush()
    return row


async def _audit(db_session, exception) -> list[IPExceptionAuditLog]:
    rows = await db_session.execute(
        select(IPExceptionAuditLog).where(
            IPExceptionAuditLog.exception_id == exception.id
        )
    )
    return list(rows.scalars())


class TestApproval:
    @pytest.mark.parametrize(
        "status", [UserStatus.DROPPED_VOLUNTARY, UserStatus.SUSPENDED]
    )
    async def test_refused_for_a_member_who_is_not_current(self, db_session, status):
        org = await _org(db_session)
        admin = await _user(db_session, org)
        member = await _user(db_session, org, status=status)
        request = await _exception(db_session, org, member, PENDING)

        with pytest.raises(ValueError, match="not active"):
            await ip_security_service.approve_exception(
                db_session, request.id, admin.id, org.id
            )
        assert request.approval_status == PENDING

    async def test_allowed_for_a_probationary_member(self, db_session):
        org = await _org(db_session)
        admin = await _user(db_session, org)
        member = await _user(db_session, org, status=UserStatus.PROBATIONARY)
        request = await _exception(db_session, org, member, PENDING)

        await ip_security_service.approve_exception(
            db_session, request.id, admin.id, org.id
        )
        assert request.approval_status == APPROVED


class TestDeparture:
    async def _drop(self, db_session, officer, member, new_status):
        await change_member_status(
            user_id=uuid.UUID(member.id),
            request=MemberStatusChangeRequest(new_status=new_status, reason="Moved"),
            background_tasks=BackgroundTasks(),
            db=db_session,
            current_user=officer,
        )

    async def test_dropping_a_member_closes_what_they_hold(self, db_session):
        org = await _org(db_session)
        officer = await _user(db_session, org, permissions=["*"])
        member = await _user(db_session, org)
        other = await _user(db_session, org)
        approved = await _exception(db_session, org, member, APPROVED)
        pending = await _exception(db_session, org, member, PENDING, "203.0.113.10")
        kept = await _exception(db_session, org, other, APPROVED, "203.0.113.11")

        await self._drop(db_session, officer, member, "dropped_voluntary")

        assert approved.approval_status == IPExceptionApprovalStatus.REVOKED
        assert approved.revoked_by == officer.id
        assert pending.approval_status == IPExceptionApprovalStatus.REJECTED
        assert kept.approval_status == APPROVED
        assert [row.action for row in await _audit(db_session, approved)] == ["revoked"]
        assert not await ip_security_service.ip_has_active_allowlist_exception(
            db_session, "203.0.113.9"
        )

    async def test_a_member_on_leave_keeps_theirs(self, db_session):
        # Still in the department, so nothing is taken from them.
        org = await _org(db_session)
        officer = await _user(db_session, org, permissions=["*"])
        member = await _user(db_session, org)
        approved = await _exception(db_session, org, member, APPROVED)

        await self._drop(db_session, officer, member, "inactive")

        assert approved.approval_status == APPROVED

    async def test_archiving_closes_one_approved_before_this_rule(self, db_session):
        org = await _org(db_session)
        officer = await _user(db_session, org, permissions=["*"])
        member = await _user(db_session, org, status=UserStatus.DROPPED_VOLUNTARY)
        approved = await _exception(db_session, org, member, APPROVED)

        await archive_member(
            user_id=uuid.UUID(member.id),
            request=ArchiveMemberRequest(reason="Done"),
            db=db_session,
            current_user=officer,
        )

        assert approved.approval_status == IPExceptionApprovalStatus.REVOKED

    async def test_deleting_a_member_closes_theirs(self, db_session):
        org = await _org(db_session)
        officer = await _user(db_session, org, permissions=["*"])
        await _user(db_session, org, permissions=["*"])
        member = await _user(db_session, org)
        approved = await _exception(db_session, org, member, APPROVED)

        await delete_user(
            user_id=uuid.UUID(member.id),
            hard=False,
            db=db_session,
            current_user=officer,
            request=fake_request(),
        )

        assert approved.approval_status == IPExceptionApprovalStatus.REVOKED

    async def test_an_automatic_archive_names_the_member_and_says_so(self, db_session):
        org = await _org(db_session)
        member = await _user(db_session, org)
        approved = await _exception(db_session, org, member, APPROVED)

        closed = await ip_security_service.close_exceptions_for_departed_member(
            db_session, user_id=member.id, organization_id=org.id
        )
        await db_session.flush()

        assert closed == 1
        assert approved.revoked_by is None
        (row,) = await _audit(db_session, approved)
        assert row.performed_by == member.id
        assert '"automatic": true' in row.details


async def test_the_daily_sweep_can_write_its_audit_row(db_session):
    """It wrote "system" into a column that references users.id, so the
    database refused the row and the sweep failed on every lapsed approval."""
    org = await _org(db_session)
    member = await _user(db_session, org)
    lapsed = await _exception(db_session, org, member, APPROVED)
    lapsed.valid_until = datetime.now(timezone.utc) - timedelta(hours=1)
    await db_session.flush()

    assert await ip_security_service.expire_old_exceptions(db_session) >= 1

    assert lapsed.approval_status == IPExceptionApprovalStatus.EXPIRED
    assert [row.action for row in await _audit(db_session, lapsed)] == ["expired"]
