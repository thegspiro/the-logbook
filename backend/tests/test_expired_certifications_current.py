"""An expired certificate is listed only while it is still the member's current
one, and only for a member still on the roster.

The Expiring Certs list and the admin hub's "already expired" row both read
every completed record whose expiry had passed. A member who renewed their CPR
card kept showing "Expired" for the old card for good, and a member who had
left the department stayed on the list with every card they ever held.
"""

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest

from app.api.v1.endpoints.training import get_expiring_certifications_detailed
from app.models.training import (
    TrainingCourse,
    TrainingRecord,
    TrainingStatus,
    TrainingType,
)
from app.models.user import Organization, User, UserStatus
from app.services.admin_hub_service import MODULE_REGISTRY, AdminHubService
from tests.clock_support import reread_each_test

pytestmark = [pytest.mark.integration]


def _clock() -> dict[str, Any]:
    """Read as each test starts (tests/clock_support.py), not at import."""
    return {"TODAY": datetime.now(timezone.utc).date()}


(TODAY,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


async def _org(db_session) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Certificate Currency Test Department",
        slug=f"certcur-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _member(
    db_session, org, last_name: str, *, status: UserStatus = UserStatus.ACTIVE
) -> User:
    handle = uuid.uuid4().hex[:10]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"member-{handle}",
        email=f"{handle}@certcur.test",
        first_name="Test",
        last_name=last_name,
        password_hash="x",
        status=status,
        membership_type="active",
    )
    user.positions = []
    db_session.add(user)
    await db_session.flush()
    return user


async def _course(db_session, org, name: str) -> TrainingCourse:
    course = TrainingCourse(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=name,
        training_type=TrainingType.CERTIFICATION,
        active=True,
    )
    db_session.add(course)
    await db_session.flush()
    return course


async def _card(
    db_session, org, user, *, expires_in: int, course=None, name: str = "CPR"
) -> TrainingRecord:
    record = TrainingRecord(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        user_id=user.id,
        course_id=course.id if course else None,
        course_name=course.name if course else name,
        training_type=TrainingType.CERTIFICATION,
        completion_date=TODAY + timedelta(days=expires_in) - timedelta(days=730),
        expiration_date=TODAY + timedelta(days=expires_in),
        hours_completed=4,
        status=TrainingStatus.COMPLETED,
    )
    db_session.add(record)
    await db_session.flush()
    return record


async def _listed(db_session, officer) -> list[dict]:
    return await get_expiring_certifications_detailed(
        days=90, db=db_session, current_user=officer
    )


async def _expired_row(db_session, user):
    ctx = await AdminHubService(db_session)._context(user)
    ctx.today = TODAY
    items = await MODULE_REGISTRY["training"].attention(ctx)
    return next((i for i in items if i.key == "expired_certifications"), None)


class TestExpiringCertificationsList:
    async def test_a_renewed_card_is_not_listed_as_expired(self, db_session):
        org = await _org(db_session)
        officer = await _member(db_session, org, "Officer")
        member = await _member(db_session, org, "Smithers")
        cpr = await _course(db_session, org, "CPR / BLS Provider")
        old = await _card(db_session, org, member, expires_in=-41, course=cpr)
        await _card(db_session, org, member, expires_in=700, course=cpr)

        listed = await _listed(db_session, officer)

        assert [row["requirement_id"] for row in listed] == []
        assert old.id not in {row["requirement_id"] for row in listed}

    async def test_an_unrenewed_card_is_still_listed(self, db_session):
        org = await _org(db_session)
        officer = await _member(db_session, org, "Officer")
        member = await _member(db_session, org, "Smithers")
        cpr = await _course(db_session, org, "CPR / BLS Provider")
        await _card(db_session, org, member, expires_in=-41, course=cpr)
        await _card(db_session, org, member, expires_in=26, name="EMT")

        listed = await _listed(db_session, officer)

        assert sorted((r["requirement_name"], r["status"]) for r in listed) == [
            ("CPR / BLS Provider", "expired"),
            ("EMT", "expiring_soon"),
        ]

    async def test_a_card_renewed_under_the_same_name_is_not_listed(self, db_session):
        org = await _org(db_session)
        officer = await _member(db_session, org, "Officer")
        member = await _member(db_session, org, "Park")
        await _card(db_session, org, member, expires_in=-10, name="EMT")
        await _card(db_session, org, member, expires_in=720, name="EMT")

        assert await _listed(db_session, officer) == []

    async def test_a_departed_members_cards_are_not_listed(self, db_session):
        org = await _org(db_session)
        officer = await _member(db_session, org, "Officer")
        gone = await _member(
            db_session, org, "Former", status=UserStatus.DROPPED_VOLUNTARY
        )
        await _card(db_session, org, gone, expires_in=-90, name="CPR")

        assert await _listed(db_session, officer) == []


class TestHubExpiredRow:
    async def test_counts_only_current_cards_of_current_members(self, db_session):
        org = await _org(db_session)
        officer = await _member(db_session, org, "Officer")
        renewed = await _member(db_session, org, "Smithers")
        lapsed = await _member(db_session, org, "Park")
        gone = await _member(
            db_session, org, "Former", status=UserStatus.DROPPED_VOLUNTARY
        )
        await _card(db_session, org, renewed, expires_in=-41, name="CPR")
        await _card(db_session, org, renewed, expires_in=700, name="CPR")
        await _card(db_session, org, lapsed, expires_in=-12, name="CPR")
        await _card(db_session, org, gone, expires_in=-90, name="CPR")

        row = await _expired_row(db_session, officer)

        assert row is not None
        assert row.count == 1
        assert row.oldest_age_days == 12
