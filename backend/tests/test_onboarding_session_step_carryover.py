"""A session minted after a lapse keeps the ids of the rows earlier steps wrote.

App review B25 pass 8, ONB2-12. `/session/stations` and `/session/apparatus`
replace "the rows this step created last time", and know which rows those are
only from the ids the session recorded. A session that idles out mid-setup is
replaced by a fresh one, which carried only the organization id: saving the
stations or apparatus step again after the restart read no previous ids, deleted
nothing and inserted the department's stations (or units) a second time. The
first set was then in no session's list, so no later pass could remove it.

DB-backed: the carry-over reads the earlier session's row.
"""

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import Request

from app.api.v1.onboarding import get_or_create_session
from app.models.onboarding import OnboardingSessionModel
from app.models.user import Organization
from app.services.onboarding import OnboardingService

pytestmark = [pytest.mark.integration, pytest.mark.onboarding]


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/",
            "headers": [],
            "client": ("127.0.0.1", 1),
        }
    )


async def _setup_org_id(db: AsyncSession) -> str:
    """The organization a fresh session adopts: the install's oldest one."""
    org_id = (
        await db.execute(
            select(Organization.id).order_by(Organization.created_at.asc()).limit(1)
        )
    ).scalar_one_or_none()
    if org_id is not None:
        return str(org_id)
    org_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Carryover FD', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"carryover-{org_id[:8]}"},
    )
    return org_id


async def _lapsed_session(db: AsyncSession, data: dict) -> OnboardingSessionModel:
    session = OnboardingSessionModel(
        session_id=f"lapsed-{uuid.uuid4().hex}",
        data=data,
        ip_address="127.0.0.1",
        expires_at=datetime.now(timezone.utc) - timedelta(minutes=5),
    )
    db.add(session)
    await db.flush()
    return session


async def _mint(db: AsyncSession) -> OnboardingSessionModel:
    with patch.object(
        OnboardingService, "needs_onboarding", new=AsyncMock(return_value=True)
    ):
        return await get_or_create_session(_request(), db)


class TestStepBookkeepingSurvivesALapse:
    async def test_the_new_session_carries_the_stations_and_apparatus_ids(
        self, db_session: AsyncSession
    ):
        org_id = await _setup_org_id(db_session)
        facility_id = str(uuid.uuid4())
        apparatus_id = str(uuid.uuid4())
        lapsed = await _lapsed_session(
            db_session,
            {
                "csrf_token": "old-token",
                "department": {"organization_id": org_id},
                "stations": {"facility_ids": [facility_id], "count": 1},
                "apparatus": {"apparatus_ids": [apparatus_id], "count": 1},
            },
        )

        fresh = await _mint(db_session)

        assert fresh.session_id != lapsed.session_id
        assert fresh.data["stations"]["facility_ids"] == [facility_id]
        assert fresh.data["apparatus"]["apparatus_ids"] == [apparatus_id]

    async def test_nothing_else_is_carried(self, db_session: AsyncSession):
        """Only the row bookkeeping: not the old CSRF token, and not the
        encrypted configuration a session holds (that is ONB2-11, an owner
        decision)."""
        org_id = await _setup_org_id(db_session)
        await _lapsed_session(
            db_session,
            {
                "csrf_token": "old-token",
                "department": {"organization_id": org_id},
                "stations": {"facility_ids": [str(uuid.uuid4())], "count": 1},
                "email": {"platform": "gmail", "config_encrypted": "ciphertext"},
            },
        )

        fresh = await _mint(db_session)

        assert "csrf_token" not in fresh.data
        assert "email" not in fresh.data
        assert set(fresh.data) == {"department", "stations"}

    async def test_another_organizations_session_is_not_adopted(
        self, db_session: AsyncSession
    ):
        org_id = await _setup_org_id(db_session)
        await _lapsed_session(
            db_session,
            {
                "department": {"organization_id": str(uuid.uuid4())},
                "stations": {"facility_ids": [str(uuid.uuid4())], "count": 1},
            },
        )

        fresh = await _mint(db_session)

        assert fresh.data["department"]["organization_id"] == org_id
        assert "stations" not in fresh.data
