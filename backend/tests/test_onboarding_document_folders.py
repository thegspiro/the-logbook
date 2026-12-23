"""A department has its Documents folders as soon as setup is complete.

They used to appear only at the first unfiled upload or published minutes. The
physicals Info Page tab sends a coordinator to the Medical Screening folder,
and in a new department there was none to open.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy import select, text

from app.models.document import (
    MEDICAL_SCREENING_FOLDER_SLUG,
    SYSTEM_FOLDERS,
    DocumentFolder,
)
from app.models.user import User
from app.services.document_service import DocumentService
from app.services.onboarding import OnboardingService


@pytest.mark.unit
async def test_completing_setup_creates_the_folders_as_the_system_owner():
    found = [SimpleNamespace(id="org-1"), SimpleNamespace(id="owner-1")]
    db = MagicMock()
    db.execute = AsyncMock(
        side_effect=[MagicMock(**{"scalar_one_or_none.return_value": f}) for f in found]
    )
    hours = AsyncMock(return_value={"categories_count": 0, "mappings_created": 0})
    with (
        patch("app.services.onboarding.seed_admin_hours_data", hours),
        patch.object(
            DocumentService, "add_missing_system_folders", AsyncMock()
        ) as folders,
    ):
        await OnboardingService(db)._seed_default_data(owner_username="chief")
    folders.assert_awaited_once_with("org-1", "owner-1")


@pytest.mark.integration
class TestAddMissingSystemFolders:
    @pytest.fixture
    async def org_id(self, db_session):
        org_id = str(uuid.uuid4())
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug, "
                "timezone) VALUES (:id, 'Folder FD', 'fire_department', :slug, "
                "'America/New_York')"
            ),
            {"id": org_id, "slug": f"folders-{org_id[:8]}"},
        )
        return org_id

    @pytest.fixture
    async def owner_id(self, db_session, org_id):
        owner = User(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            username=f"owner-{org_id[:8]}",
            email=f"owner-{org_id[:8]}@example.org",
            password_hash="x",
        )
        db_session.add(owner)
        await db_session.flush()
        return owner.id

    @staticmethod
    async def _slugs(db_session, org_id):
        rows = await db_session.execute(
            select(DocumentFolder.slug).where(DocumentFolder.organization_id == org_id)
        )
        return sorted(rows.scalars().all())

    async def test_a_new_department_gets_every_folder_once(
        self, db_session, org_id, owner_id
    ):
        service = DocumentService(db_session)
        assert await service.add_missing_system_folders(org_id, owner_id) is True
        slugs = await self._slugs(db_session, org_id)
        assert slugs == sorted(folder["slug"] for folder in SYSTEM_FOLDERS)
        assert MEDICAL_SCREENING_FOLDER_SLUG in slugs

        assert await service.add_missing_system_folders(org_id, owner_id) is False
        assert await self._slugs(db_session, org_id) == slugs

    async def test_the_caller_keeps_its_transaction(self, db_session, org_id, owner_id):
        with patch.object(db_session, "commit", AsyncMock()) as commit:
            await DocumentService(db_session).add_missing_system_folders(
                org_id, owner_id
            )
        commit.assert_not_awaited()
