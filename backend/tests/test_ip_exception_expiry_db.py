"""SEC7-6: the daily expiry sweep, against the real schema.

The sweep recorded who expired an exception as the word "system" in a column
that names a member, so the insert failed its foreign key and no exception was
ever marked expired. The mocked tests could not see that.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.ip_security import (
    IPException,
    IPExceptionApprovalStatus,
    IPExceptionAuditLog,
    IPExceptionType,
)
from app.models.user import Organization, User
from app.schemas.ip_security import IPExceptionAuditLogResponse
from app.services.ip_security_service import ip_security_service

pytestmark = pytest.mark.integration


async def test_an_exception_past_its_end_is_expired_by_nobody(db_session):
    org = Organization(name="Expiry FD", slug=f"expiry-{uuid.uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    member = User(
        organization_id=org.id,
        username=f"traveler-{uuid.uuid4().hex[:8]}",
        email=f"traveler-{uuid.uuid4().hex[:8]}@example.org",
        first_name="Robin",
        last_name="Traveler",
    )
    db_session.add(member)
    await db_session.flush()
    now = datetime.now(timezone.utc)
    exception = IPException(
        ip_address="203.0.113.9",
        exception_type=IPExceptionType.ALLOWLIST,
        reason="Out of the country",
        user_id=member.id,
        organization_id=org.id,
        requested_duration_days=5,
        valid_from=now - timedelta(days=6),
        valid_until=now - timedelta(days=1),
        approval_status=IPExceptionApprovalStatus.APPROVED,
        requested_by=member.id,
    )
    db_session.add(exception)
    await db_session.flush()

    assert await ip_security_service.expire_old_exceptions(db=db_session) == 1

    await db_session.refresh(exception)
    assert exception.approval_status == IPExceptionApprovalStatus.EXPIRED
    entry = (
        await db_session.execute(
            select(IPExceptionAuditLog).where(
                IPExceptionAuditLog.exception_id == exception.id
            )
        )
    ).scalar_one()
    assert (entry.action, entry.performed_by) == ("expired", None)
    # The history screen reads the row through this schema.
    assert IPExceptionAuditLogResponse.model_validate(entry).performed_by is None
