"""PP2-10 and PP2-11: the portal API's logo is an address, and its apparatus
count leaves out what the department has sold or disposed of."""

import uuid
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.public.portal import get_organization_info, get_organization_stats
from app.core.config import settings
from app.models.apparatus import Apparatus, ApparatusStatus, ApparatusType
from app.models.public_portal import (
    PublicPortalAPIKey,
    PublicPortalConfig,
    PublicPortalDataWhitelist,
)
from app.models.user import Organization
from app.services.branding_service import logo_digest

pytestmark = pytest.mark.integration

UPLOADED = "data:image/png;base64,iVBORw0KGgo="


async def _portal(db: AsyncSession, logo: str | None = None) -> PublicPortalAPIKey:
    org = Organization(
        name="Portal VFD", slug=f"portal-{uuid.uuid4().hex[:8]}", logo=logo
    )
    db.add(org)
    await db.flush()
    config = PublicPortalConfig(organization_id=org.id, enabled=True)
    db.add(config)
    await db.flush()
    for category, field in (("organization", "logo"), ("stats", "apparatus")):
        db.add(
            PublicPortalDataWhitelist(
                organization_id=org.id,
                config_id=config.id,
                data_category=category,
                field_name=field,
                is_enabled=True,
            )
        )
    key = PublicPortalAPIKey(
        organization_id=org.id,
        config_id=config.id,
        key_hash="unused",
        key_prefix=f"logbook_{uuid.uuid4().hex[:8]}",
        name="Department website",
    )
    db.add(key)
    await db.flush()
    return key


async def _ask(route, db: AsyncSession, key: PublicPortalAPIKey):
    # The access-log write commits; the row it records is not under test.
    with patch("app.api.public.portal.log_public_api_request", AsyncMock()):
        return await route(request=MagicMock(), api_key=key, db=db)


class TestLogo:
    async def test_an_uploaded_logo_is_given_as_its_address(
        self, db_session, monkeypatch
    ):
        monkeypatch.setattr(settings, "FRONTEND_URL", "https://logbook.example.org/")
        key = await _portal(db_session, UPLOADED)
        info = await _ask(get_organization_info, db_session, key)
        assert info.logo == (
            "https://logbook.example.org/api/public/v1/branding/email-logo"
            f"?v={logo_digest(UPLOADED)}"
        )

    async def test_a_logo_stored_as_an_address_is_given_as_it_is(self, db_session):
        key = await _portal(db_session, "https://example.org/crest.png")
        info = await _ask(get_organization_info, db_session, key)
        assert info.logo == "https://example.org/crest.png"

    async def test_no_logo_is_null(self, db_session):
        key = await _portal(db_session)
        info = await _ask(get_organization_info, db_session, key)
        assert info.logo is None


class TestApparatusCount:
    async def test_archived_apparatus_is_left_out(self, db_session):
        key = await _portal(db_session)
        kind = ApparatusType(
            organization_id=key.organization_id, name="Engine", code="E"
        )
        status = ApparatusStatus(
            organization_id=key.organization_id, name="In Service", code="IS"
        )
        db_session.add_all([kind, status])
        await db_session.flush()
        for unit, archived in (("E1", False), ("E2", False), ("E9", True)):
            db_session.add(
                Apparatus(
                    organization_id=key.organization_id,
                    unit_number=unit,
                    apparatus_type_id=kind.id,
                    status_id=status.id,
                    is_archived=archived,
                )
            )
        await db_session.flush()
        stats = await _ask(get_organization_stats, db_session, key)
        assert stats.apparatus == 2
