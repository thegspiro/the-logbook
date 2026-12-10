"""The primary photo deleted while a new primary is being uploaded.

An apparatus photo uploaded as primary clears the current primary first. The
upload reads, scans and converts its file before any lock, because a HEIC
conversion can take 25 seconds, and that clearing read was a plain SELECT.
Under InnoDB's REPEATABLE READ it answered from the snapshot the request's
first read opened, so a primary another officer deleted in the meantime was
still found, set to not-primary, and the flush's UPDATE matched no row:
StaleDataError, a 500, and the new photo thrown away.

REAL, independently committing sessions: the savepoint-based ``db_session``
fixture never commits, so it cannot show one transaction a row another has
deleted. Everything created is removed explicitly.
"""

import io
import uuid

import pytest
from sqlalchemy import select, text
from starlette.datastructures import Headers, UploadFile

from app.api.v1.endpoints import apparatus as apparatus_endpoints
from app.core.database import database_manager
from app.models.apparatus import ApparatusPhoto
from app.models.user import User
from app.services import file_storage_service, module_documents, upload_scanning
from app.services.apparatus_service import ApparatusService
from tests.audit_cleanup import discard_committed_audit_rows
from tests.test_apparatus_files import PNG, _apparatus, _org, _user

pytestmark = pytest.mark.integration


@pytest.fixture
def uploads(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    monkeypatch.setattr(upload_scanning, "is_malware_scan_enabled", lambda: False)
    return tmp_path


@pytest.fixture
async def fleet(_initialize_database):
    """An apparatus with a primary photo and an officer, committed; removed
    afterwards."""
    setup = database_manager.session_factory()
    try:
        org = await _org(setup)
        vehicle = await _apparatus(setup, org)
        officer = await _user(setup, org, "apparatus.view", "apparatus.edit")
        primary = ApparatusPhoto(
            organization_id=org.id,
            apparatus_id=vehicle.id,
            file_path="https://example.com/engine-1.jpg",
            file_name="engine-1.jpg",
            is_primary=True,
        )
        setup.add(primary)
        await setup.commit()
        ids = {
            "org_id": str(org.id),
            "apparatus_id": str(vehicle.id),
            "user_id": str(officer.id),
            "primary_id": str(primary.id),
        }
    finally:
        await setup.close()
    try:
        yield ids
    finally:
        await _teardown(ids)


async def _teardown(ids: dict) -> None:
    await discard_committed_audit_rows("user_id = :user", {"user": ids["user_id"]})
    cleanup = database_manager.session_factory()
    try:
        for statement in (
            "DELETE FROM apparatus_photos WHERE organization_id = :org",
            "DELETE FROM documents WHERE organization_id = :org",
            "DELETE FROM document_folders WHERE organization_id = :org",
            "DELETE FROM apparatus WHERE organization_id = :org",
            "DELETE FROM apparatus_statuses WHERE organization_id = :org",
            "DELETE FROM apparatus_types WHERE organization_id = :org",
            "DELETE FROM user_positions WHERE user_id = :user",
            "DELETE FROM users WHERE organization_id = :org",
            "DELETE FROM positions WHERE organization_id = :org",
            "DELETE FROM organizations WHERE id = :org",
        ):
            await cleanup.execute(
                text(statement), {"org": ids["org_id"], "user": ids["user_id"]}
            )
        await cleanup.commit()
    finally:
        await cleanup.close()


async def _primaries(apparatus_id: str) -> list[str]:
    reader = database_manager.session_factory()
    try:
        rows = await reader.execute(
            select(ApparatusPhoto.file_name).where(
                ApparatusPhoto.apparatus_id == apparatus_id,
                ApparatusPhoto.is_primary.is_(True),
            )
        )
        return list(rows.scalars().all())
    finally:
        await reader.close()


async def test_a_primary_deleted_during_the_upload_does_not_fail_it(
    fleet, uploads, monkeypatch
):
    real_prepare = module_documents.prepare_document_upload

    async def _prepare_then_delete(*args, **kwargs):
        prepared = await real_prepare(*args, **kwargs)
        other = database_manager.session_factory()
        try:
            assert await ApparatusService(other).delete_photo(
                fleet["primary_id"], fleet["org_id"]
            )
        finally:
            await other.close()
        return prepared

    monkeypatch.setattr(
        module_documents, "prepare_document_upload", _prepare_then_delete
    )

    request = database_manager.session_factory()
    try:
        # What get_current_user does first: a plain read, which fixes the
        # request transaction's REPEATABLE READ snapshot before the delete.
        user = (
            await request.execute(select(User).where(User.id == fleet["user_id"]))
        ).scalar_one()
        await request.refresh(user, ["positions"])

        photo = await apparatus_endpoints.upload_apparatus_photo(
            fleet["apparatus_id"],
            file=UploadFile(
                file=io.BytesIO(PNG),
                filename="IMG_2291.png",
                headers=Headers({"content-type": "image/png"}),
            ),
            title="Officer side",
            description=None,
            photo_type="exterior",
            taken_at=None,
            is_primary=True,
            db=request,
            current_user=user,
        )
        new_id = str(photo.id)
    finally:
        await request.close()

    assert uuid.UUID(new_id)
    assert await _primaries(fleet["apparatus_id"]) == ["IMG_2291.png"]
