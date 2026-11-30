"""
Security, audit & IP — app review B23 pass 7, the database-backed fixes.

SEC2-4: an approval past ``valid_until`` still read as live until the daily
sweep marked it expired, so a member's renewal for the same address was
refused and the lapsed one was listed as current.
SEC2-3: alert and download-activity times were sent without an offset, and
the download-activity Member column was empty on every row.
"""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.core.audit import log_audit_event
from app.models.ip_security import (
    IPException,
    IPExceptionApprovalStatus,
    IPExceptionType,
)
from app.models.user import Organization, User
from app.services.ip_security_service import ip_security_service

pytestmark = pytest.mark.integration


async def _seed(db_session):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Pass Seven Dept",
        slug=f"p7-{uuid.uuid4().hex[:8]}",
        organization_type="fire_department",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"p7-{uuid.uuid4().hex[:8]}",
        email=f"p7-{uuid.uuid4().hex[:8]}@test.com",
        first_name="Travel",
        last_name="Member",
        password_hash="x",
    )
    db_session.add(user)
    await db_session.flush()
    return org, user


def _lapsed_approval(org, user, ip):
    now = datetime.now(timezone.utc)
    return IPException(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        user_id=user.id,
        requested_by=user.id,
        ip_address=ip,
        exception_type=IPExceptionType.ALLOWLIST,
        reason="Travel",
        requested_duration_days=7,
        approval_status=IPExceptionApprovalStatus.APPROVED,
        valid_from=now - timedelta(days=8),
        valid_until=now - timedelta(hours=1),
    )


class TestALapsedApprovalIsNotLive:
    async def test_a_renewal_for_the_same_address_is_accepted(self, db_session):
        org, user = await _seed(db_session)
        db_session.add(_lapsed_approval(org, user, "203.0.113.40"))
        await db_session.flush()

        renewal = await ip_security_service.request_ip_exception(
            db_session,
            user_id=user.id,
            organization_id=org.id,
            ip_address="203.0.113.40",
            reason="Still deployed",
            requested_duration_days=7,
            use_case="travel",
        )
        assert renewal.approval_status == IPExceptionApprovalStatus.PENDING

    async def test_it_is_not_listed_as_current(self, db_session):
        org, user = await _seed(db_session)
        db_session.add(_lapsed_approval(org, user, "203.0.113.41"))
        await db_session.flush()

        current = await ip_security_service.get_user_exceptions(db_session, user.id)
        assert current == []
        everything = await ip_security_service.get_user_exceptions(
            db_session, user.id, include_expired=True
        )
        assert [e.ip_address for e in everything] == ["203.0.113.41"]


class TestDownloadActivity:
    async def test_names_the_member_and_carries_a_utc_offset(self, db_session):
        from app.api.v1.endpoints.security_monitoring import list_monitored_exports
        from app.core.constants import AUDIT_EVENT_DATA_EXPORT

        org, user = await _seed(db_session)
        await log_audit_event(
            db_session,
            event_type=AUDIT_EVENT_DATA_EXPORT,
            event_category="data",
            severity="info",
            event_data={"endpoint": "/api/v1/users/export", "method": "GET"},
            user_id=user.id,
            organization_id=org.id,
        )
        await db_session.flush()

        result = await list_monitored_exports(
            limit=50,
            db=db_session,
            current_user=SimpleNamespace(organization_id=org.id),
        )
        row = result["exports"][0]
        assert row["username"] == user.username
        assert row["timestamp"].endswith("+00:00")
