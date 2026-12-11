"""
Security, audit & IP — app review B23 pass 9, the database-backed fix.

SEC8-5: ``request_ip_exception`` refused a second live request for the same
address only when it was spelled the same way. Enforcement matches by host
(``host_identity``, SEC8-3), so ``203.0.113.7`` and ``::ffff:203.0.113.7``
are one host, but a member could still file both and put two rows for one
host in the review queue. An approval stored before W74 keeps whatever
spelling was typed, so comparing the canonical strings is not enough either.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ip_security import (
    IPException,
    IPExceptionApprovalStatus,
    IPExceptionType,
)
from app.models.user import Organization, User
from app.services.ip_security_service import IPSecurityService

pytestmark = pytest.mark.integration

DUPLICATE = "An active or pending exception already exists for this IP"


async def _member(db: AsyncSession):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Pass Nine VFD",
        slug=f"p9-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db.add(org)
    await db.flush()
    name = f"p9-{uuid.uuid4().hex[:8]}"
    user = User(
        organization_id=org.id,
        username=name,
        first_name="Robin",
        last_name="Okafor",
        email=f"{name}@example.com",
    )
    db.add(user)
    await db.flush()
    return org, user


async def _request(db, org, user, address):
    return await IPSecurityService().request_ip_exception(
        db=db,
        user_id=user.id,
        organization_id=org.id,
        ip_address=address,
        reason="Deployed overseas",
        requested_duration_days=7,
        use_case="travel",
    )


def _legacy_approval(org, user, stored_spelling):
    """An approval written before W74, holding the address as it was typed."""
    now = datetime.now(timezone.utc)
    return IPException(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        user_id=user.id,
        requested_by=user.id,
        ip_address=stored_spelling,
        exception_type=IPExceptionType.ALLOWLIST,
        reason="Travel",
        requested_duration_days=7,
        approval_status=IPExceptionApprovalStatus.APPROVED,
        valid_from=now - timedelta(days=1),
        valid_until=now + timedelta(days=6),
    )


class TestADuplicateRequestIsTheSameHost:
    @pytest.mark.parametrize(
        ("first", "second"),
        [
            ("203.0.113.7", "::ffff:203.0.113.7"),
            ("::ffff:203.0.113.7", "203.0.113.7"),
            ("2001:db8::1", "2001:0DB8:0:0:0:0:0:1"),
        ],
    )
    async def test_a_second_spelling_of_a_pending_request_is_refused(
        self, db_session, first, second
    ):
        org, user = await _member(db_session)
        await _request(db_session, org, user, first)

        with pytest.raises(ValueError, match=DUPLICATE):
            await _request(db_session, org, user, second)

    async def test_a_legacy_spelling_of_a_live_approval_is_refused(self, db_session):
        org, user = await _member(db_session)
        db_session.add(_legacy_approval(org, user, "0:0:0:0:0:FFFF:CB00:7107"))
        await db_session.flush()

        with pytest.raises(ValueError, match=DUPLICATE):
            await _request(db_session, org, user, "203.0.113.7")

    @pytest.mark.parametrize(
        "other",
        [
            "203.0.113.8",  # the neighbouring address
            "::203.0.113.7",  # IPv4-compatible: another host
            "64:ff9b::203.0.113.7",  # NAT64: another host
        ],
    )
    async def test_another_host_is_still_accepted(self, db_session, other):
        org, user = await _member(db_session)
        await _request(db_session, org, user, "203.0.113.7")

        accepted = await _request(db_session, org, user, other)
        assert accepted.approval_status == IPExceptionApprovalStatus.PENDING

    async def test_another_members_request_for_the_host_is_not_a_duplicate(
        self, db_session
    ):
        org, user = await _member(db_session)
        other = User(
            organization_id=org.id,
            username=f"p9-{uuid.uuid4().hex[:8]}",
            first_name="Sam",
            last_name="Ruiz",
            email=f"p9-{uuid.uuid4().hex[:8]}@example.com",
        )
        db_session.add(other)
        await db_session.flush()
        await _request(db_session, org, user, "203.0.113.7")

        accepted = await _request(db_session, org, other, "::ffff:203.0.113.7")
        assert accepted.approval_status == IPExceptionApprovalStatus.PENDING
