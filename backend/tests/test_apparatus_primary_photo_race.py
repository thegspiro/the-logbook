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

import asyncio
import io
import uuid

import pytest
from sqlalchemy import select, text
from starlette.datastructures import Headers, UploadFile

from app.api.v1.endpoints import apparatus as apparatus_endpoints
from app.core.database import database_manager
from app.models.apparatus import Apparatus, ApparatusPhoto
from app.models.user import User
from app.services import file_storage_service, module_documents, upload_scanning
from app.services.apparatus_service import ApparatusService
from app.services.documents_service import DocumentsService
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


# Two vehicles whose ids sort last and next to each other, so no other
# vehicle's photos sit between them in idx_apparatus_photos_is_primary
# (apparatus_id, is_primary) and the gap after the first vehicle's entries is
# the one before the second's.
_ADJACENT = (
    "ffffffff-ffff-4fff-8fff-fffffffffff0",
    "ffffffff-ffff-4fff-8fff-fffffffffff1",
)


@pytest.fixture
async def two_vehicles(_initialize_database):
    """Two vehicles with no photos yet, their folders already made, and an
    officer, committed; removed afterwards. With no entries in the index, both
    vehicles' primary reads lock the same gap: the one after the pair."""
    setup = database_manager.session_factory()
    try:
        org = await _org(setup)
        first = await _apparatus(setup, org)
        second = Apparatus(
            id=_ADJACENT[1],
            organization_id=org.id,
            unit_number="Engine 2",
            apparatus_type_id=first.apparatus_type_id,
            status_id=first.status_id,
        )
        setup.add(second)
        await setup.flush()
        # Re-key the first vehicle so the pair sorts last and together.
        await setup.execute(
            text("UPDATE apparatus SET id = :new WHERE id = :old"),
            {"new": _ADJACENT[0], "old": first.id},
        )
        officer = await _user(setup, org, "apparatus.view", "apparatus.edit")
        for vehicle_id, unit in zip(_ADJACENT, ("Engine 1", "Engine 2")):
            # Made now, so neither upload takes the organization-locked slow
            # path that creates a vehicle's folder: that lock would serialize
            # the two uploads before the photo rows and hide what is tested.
            await DocumentsService(setup).ensure_apparatus_folder(
                org.id, vehicle_id, unit
            )
        await setup.commit()
        ids = {"org_id": str(org.id), "user_id": str(officer.id)}
    finally:
        await setup.close()
    try:
        yield ids
    finally:
        await _teardown(ids)


async def test_primary_uploads_to_two_vehicles_at_once_both_succeed(
    two_vehicles, uploads, monkeypatch
):
    """The primary read is a locking range read, which also locks the gap
    after the vehicle's entries: the gap the next vehicle's entries sit in.
    Two uploads to neighbouring vehicles each held a gap the other had to
    insert into, and InnoDB killed one with a deadlock (1213). Both uploads
    are held at their commit until both have read, which is the overlap."""
    both_read = asyncio.Barrier(2)

    async def _upload(vehicle_id: str):
        session = database_manager.session_factory()
        real_commit = session.commit
        held = False

        async def _commit_after_both_have_read():
            nonlocal held
            if not held:
                held = True
                try:
                    # The one that is serialized behind the other never
                    # arrives; give up waiting rather than hang.
                    await asyncio.wait_for(both_read.wait(), timeout=3)
                except TimeoutError:
                    pass
            await real_commit()

        session.commit = _commit_after_both_have_read
        try:
            user = (
                await session.execute(
                    select(User).where(User.id == two_vehicles["user_id"])
                )
            ).scalar_one()
            await session.refresh(user, ["positions"])
            await apparatus_endpoints.upload_apparatus_photo(
                vehicle_id,
                file=UploadFile(
                    file=io.BytesIO(PNG),
                    filename="new.png",
                    headers=Headers({"content-type": "image/png"}),
                ),
                title=None,
                description=None,
                photo_type="exterior",
                taken_at=None,
                is_primary=True,
                db=session,
                current_user=user,
            )
        finally:
            await session.close()

    outcomes = await asyncio.gather(
        *(_upload(vehicle_id) for vehicle_id in _ADJACENT), return_exceptions=True
    )

    assert outcomes == [None, None]
    for vehicle_id in _ADJACENT:
        assert await _primaries(vehicle_id) == ["new.png"]


async def test_deleting_an_apparatus_locks_it_before_its_photos(fleet):
    """create_photo locks the apparatus, then its photos. delete_apparatus
    cascaded to the photos first and reached the apparatus row last, the
    reverse order, so one racing a primary upload deadlocked. With the row
    held, the delete must wait on it before touching any photo."""
    holder = database_manager.session_factory()
    deleter = database_manager.session_factory()
    deleting = None
    try:
        await holder.execute(
            select(Apparatus.id)
            .where(Apparatus.id == fleet["apparatus_id"])
            .with_for_update()
        )
        deleting = asyncio.create_task(
            ApparatusService(deleter).delete_apparatus(
                fleet["apparatus_id"], fleet["org_id"]
            )
        )
        await asyncio.sleep(1)
        assert not deleting.done()

        probe = database_manager.session_factory()
        try:
            await probe.execute(text("SET SESSION innodb_lock_wait_timeout = 1"))
            locked = (
                await probe.execute(
                    select(ApparatusPhoto.id)
                    .where(ApparatusPhoto.id == fleet["primary_id"])
                    .with_for_update()
                )
            ).scalar_one_or_none()
        finally:
            await probe.rollback()
            await probe.close()
        assert locked == fleet["primary_id"]

        await holder.rollback()
        assert await asyncio.wait_for(deleting, timeout=10) is True
    finally:
        # Let a delete still waiting on the row finish, so the teardown does
        # not queue behind the photo locks it holds.
        await holder.rollback()
        await holder.close()
        if deleting is not None:
            await asyncio.gather(deleting, return_exceptions=True)
        await deleter.close()
