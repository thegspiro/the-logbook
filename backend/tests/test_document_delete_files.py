"""Deleting a document or folder durably queues and retries backing-file cleanup.

``DocumentsService.delete_document`` and ``delete_folder`` enqueue confined
``StorageArea.DOCUMENTS`` references on ``pending_file_deletions`` in the same
transaction as the record delete, then process them after the commit. If
storage is unavailable or a crash interrupts post-commit cleanup, the durable
queue row remains and ``PendingFileDeletionSweep`` (``run_pending_file_deletions``)
removes the file once storage recovers, while preserving any file still
referenced by another document row.
"""

import uuid
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import select, text

from app.models.document import (
    HISTORY_DOCUMENT_SOURCE_TYPE,
    Document,
    DocumentFolder,
)
from app.models.pending_file_deletion import PendingDeletionReason, PendingFileDeletion
from app.services import file_storage_service, scheduled_tasks
from app.services.documents_service import DocumentsService
from app.services.file_storage_service import StorageArea

pytestmark = [pytest.mark.integration]


@pytest.fixture
def root(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    monkeypatch.setattr(
        file_storage_service, "_load_settings", AsyncMock(return_value={})
    )
    return tmp_path


def _stored(root, org_id, content: bytes = b"%PDF-1.4 sensitive document"):
    directory = root / str(org_id) / "documents" / uuid.uuid4().hex
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{uuid.uuid4().hex}.pdf"
    path.write_bytes(content)
    return path


async def _folder(db, org_id, *, name="General", parent_id=None, is_system=False):
    folder = DocumentFolder(
        organization_id=str(org_id),
        name=name,
        parent_id=parent_id,
        is_system=is_system,
    )
    db.add(folder)
    await db.flush()
    return folder


async def _document(
    db,
    org_id,
    file_path,
    *,
    name="Policy",
    folder_id=None,
    source_type=None,
):
    doc = Document(
        organization_id=str(org_id),
        folder_id=folder_id,
        name=name,
        file_name="policy.pdf",
        file_path=str(file_path) if file_path is not None else None,
        source_type=source_type,
    )
    db.add(doc)
    await db.flush()
    return doc


async def _queued_rows(db, org_id):
    return (
        await db.execute(
            select(
                PendingFileDeletion.path,
                PendingFileDeletion.area,
                PendingFileDeletion.reason,
                PendingFileDeletion.attempts,
                PendingFileDeletion.last_error,
            )
            .where(PendingFileDeletion.organization_id == str(org_id))
            .order_by(PendingFileDeletion.path.asc())
        )
    ).all()


async def _age_pending_rows(db, org_id):
    await db.execute(
        text(
            "UPDATE pending_file_deletions "
            "SET created_at = created_at - INTERVAL 1 HOUR "
            "WHERE organization_id = :org_id"
        ),
        {"org_id": str(org_id)},
    )
    await db.commit()


class TestDeletingOneDocument:
    async def test_its_file_is_removed_and_queue_cleared(
        self, db_session, setup_org_and_admin, root
    ):
        org, _admin = setup_org_and_admin
        stored = _stored(root, org)
        doc = await _document(db_session, org, stored)
        await db_session.commit()

        assert await DocumentsService(db_session).delete_document(doc.id, org)

        assert not stored.exists()
        assert await db_session.get(Document, doc.id) is None
        assert await _queued_rows(db_session, org) == []

    async def test_a_file_another_document_names_is_kept(
        self, db_session, setup_org_and_admin, root
    ):
        org, _admin = setup_org_and_admin
        shared = _stored(root, org)
        first = await _document(db_session, org, shared, name="Original")
        await _document(db_session, org, shared, name="Copy")
        await db_session.commit()

        assert await DocumentsService(db_session).delete_document(first.id, org)

        assert shared.exists()
        assert await _queued_rows(db_session, org) == []

    async def test_unavailable_storage_records_pending_deletion_and_sweep_removes_it(
        self, db_session, setup_org_and_admin, root, monkeypatch
    ):
        org, _admin = setup_org_and_admin
        stuck = _stored(root, org)
        doc = await _document(db_session, org, stuck)
        await db_session.commit()

        real_delete = file_storage_service.delete
        monkeypatch.setattr(
            file_storage_service, "delete", AsyncMock(return_value=False)
        )

        assert await DocumentsService(db_session).delete_document(doc.id, org)

        assert await db_session.get(Document, doc.id) is None
        assert stuck.exists()
        assert await _queued_rows(db_session, org) == [
            (
                str(stuck.resolve()),
                StorageArea.DOCUMENTS.value,
                PendingDeletionReason.DOCUMENT_DELETED.value,
                1,
                "storage delete failed",
            )
        ]

        # Storage recovers; the scheduled sweep removes the file and clears the row.
        monkeypatch.setattr(file_storage_service, "delete", real_delete)
        await _age_pending_rows(db_session, org)

        result = await scheduled_tasks.run_pending_file_deletions(db_session)

        assert result["deleted"] >= 1
        assert not stuck.exists()
        assert await _queued_rows(db_session, org) == []

    async def test_storage_exception_records_pending_deletion_and_sweep_removes_it(
        self, db_session, setup_org_and_admin, root, monkeypatch
    ):
        org, _admin = setup_org_and_admin
        stuck = _stored(root, org)
        doc = await _document(db_session, org, stuck)
        await db_session.commit()

        real_delete = file_storage_service.delete
        monkeypatch.setattr(
            file_storage_service,
            "delete",
            AsyncMock(side_effect=RuntimeError("remote backend unreachable")),
        )

        assert await DocumentsService(db_session).delete_document(doc.id, org)

        assert stuck.exists()
        assert await _queued_rows(db_session, org) == [
            (
                str(stuck.resolve()),
                StorageArea.DOCUMENTS.value,
                PendingDeletionReason.DOCUMENT_DELETED.value,
                1,
                "storage delete failed",
            )
        ]

        monkeypatch.setattr(file_storage_service, "delete", real_delete)
        await _age_pending_rows(db_session, org)

        result = await scheduled_tasks.run_pending_file_deletions(db_session)

        assert result["deleted"] >= 1
        assert not stuck.exists()
        assert await _queued_rows(db_session, org) == []

    async def test_a_refused_delete_queues_nothing(
        self, db_session, setup_org_and_admin, root
    ):
        org, _admin = setup_org_and_admin
        kept = _stored(root, org)
        doc = await _document(
            db_session,
            org,
            kept,
            source_type=HISTORY_DOCUMENT_SOURCE_TYPE,
        )
        await db_session.commit()

        with pytest.raises(ValueError, match="catalogued in History"):
            await DocumentsService(db_session).delete_document(doc.id, org)

        assert kept.exists()
        assert await _queued_rows(db_session, org) == []

    async def test_unconfined_path_is_never_queued_or_removed(
        self, db_session, setup_org_and_admin, root
    ):
        org, _admin = setup_org_and_admin
        other_org = str(uuid.uuid4())
        other_file = _stored(root, other_org)
        doc = await _document(db_session, org, other_file)
        await db_session.commit()

        assert await DocumentsService(db_session).delete_document(doc.id, org)

        assert other_file.exists()
        assert await _queued_rows(db_session, org) == []


class TestDeletingAFolder:
    async def test_subtree_files_are_removed_and_queue_cleared(
        self, db_session, setup_org_and_admin, root
    ):
        org, _admin = setup_org_and_admin
        parent = await _folder(db_session, org, name="Parent")
        child = await _folder(db_session, org, name="Child", parent_id=parent.id)
        f1 = _stored(root, org)
        f2 = _stored(root, org)
        await _document(db_session, org, f1, name="Parent Doc", folder_id=parent.id)
        await _document(db_session, org, f2, name="Child Doc", folder_id=child.id)
        await db_session.commit()

        assert await DocumentsService(db_session).delete_folder(parent.id, org)

        assert not f1.exists()
        assert not f2.exists()
        assert await _queued_rows(db_session, org) == []

    async def test_unavailable_storage_queues_subtree_files_and_sweep_removes_them(
        self, db_session, setup_org_and_admin, root, monkeypatch
    ):
        org, _admin = setup_org_and_admin
        parent = await _folder(db_session, org, name="Parent")
        child = await _folder(db_session, org, name="Child", parent_id=parent.id)
        f1 = _stored(root, org)
        f2 = _stored(root, org)
        d1 = await _document(db_session, org, f1, name="Doc 1", folder_id=parent.id)
        d2 = await _document(db_session, org, f2, name="Doc 2", folder_id=child.id)
        await db_session.commit()

        real_delete = file_storage_service.delete
        monkeypatch.setattr(
            file_storage_service, "delete", AsyncMock(return_value=False)
        )

        assert await DocumentsService(db_session).delete_folder(parent.id, org)

        assert await db_session.get(Document, d1.id) is None
        assert await db_session.get(Document, d2.id) is None
        assert f1.exists()
        assert f2.exists()
        expected_paths = sorted([str(f1.resolve()), str(f2.resolve())])
        assert await _queued_rows(db_session, org) == [
            (
                path,
                StorageArea.DOCUMENTS.value,
                PendingDeletionReason.DOCUMENT_DELETED.value,
                1,
                "storage delete failed",
            )
            for path in expected_paths
        ]

        monkeypatch.setattr(file_storage_service, "delete", real_delete)
        await _age_pending_rows(db_session, org)

        result = await scheduled_tasks.run_pending_file_deletions(db_session)

        assert result["deleted"] >= 2
        assert not f1.exists()
        assert not f2.exists()
        assert await _queued_rows(db_session, org) == []

    async def test_shared_file_in_deleted_folder_is_kept_when_referenced_outside(
        self, db_session, setup_org_and_admin, root
    ):
        org, _admin = setup_org_and_admin
        doomed = await _folder(db_session, org, name="Doomed")
        kept_folder = await _folder(db_session, org, name="Kept")
        shared = _stored(root, org)
        await _document(
            db_session, org, shared, name="Doomed Copy", folder_id=doomed.id
        )
        await _document(
            db_session, org, shared, name="Kept Copy", folder_id=kept_folder.id
        )
        await db_session.commit()

        assert await DocumentsService(db_session).delete_folder(doomed.id, org)

        assert shared.exists()
        assert await _queued_rows(db_session, org) == []

    async def test_refused_system_folder_delete_queues_nothing(
        self, db_session, setup_org_and_admin, root
    ):
        org, _admin = setup_org_and_admin
        system_folder = await _folder(
            db_session, org, name="Member Files", is_system=True
        )
        kept = _stored(root, org)
        await _document(db_session, org, kept, name="Doc", folder_id=system_folder.id)
        await db_session.commit()

        with pytest.raises(PermissionError, match="Cannot delete a system folder"):
            await DocumentsService(db_session).delete_folder(system_folder.id, org)

        assert kept.exists()
        assert await _queued_rows(db_session, org) == []


class TestCleanupRollbackPreservesAudit:
    async def test_document_delete_endpoint_still_audits_when_cleanup_commit_fails(
        self, db_session, setup_org_and_admin, root, monkeypatch
    ):
        from sqlalchemy.orm import selectinload

        from app.api.v1.endpoints import documents as documents_endpoint
        from app.models.user import User

        org, admin_id = setup_org_and_admin
        doc_file = _stored(root, org)
        folder = DocumentFolder(organization_id=org, name="Policies")
        db_session.add(folder)
        await db_session.flush()
        doc = await _document(
            db_session, org, doc_file, name="Audit Target", folder_id=folder.id
        )
        await db_session.commit()

        admin = (
            await db_session.execute(
                select(User)
                .options(selectinload(User.positions))
                .where(User.id == admin_id)
            )
        ).scalar_one()
        expected_user_id = str(admin.id)
        expected_username = admin.username

        real_commit = db_session.commit
        commit_calls = 0

        async def _flaky_commit():
            nonlocal commit_calls
            commit_calls += 1
            if commit_calls == 2:
                raise RuntimeError("transient cleanup commit failure")
            return await real_commit()

        audit_mock = AsyncMock()
        monkeypatch.setattr(db_session, "commit", _flaky_commit)
        monkeypatch.setattr(documents_endpoint, "log_audit_event", audit_mock)

        await documents_endpoint.delete_document(
            document_id=doc.id,
            db=db_session,
            current_user=admin,
        )

        assert commit_calls == 2
        audit_mock.assert_awaited_once()
        kwargs = audit_mock.await_args.kwargs
        assert kwargs["event_type"] == "document_deleted"
        assert kwargs["user_id"] == expected_user_id
        assert kwargs["username"] == expected_username

    async def test_folder_delete_endpoint_still_audits_when_cleanup_commit_fails(
        self, db_session, setup_org_and_admin, root, monkeypatch
    ):
        from sqlalchemy.orm import selectinload

        from app.api.v1.endpoints import documents as documents_endpoint
        from app.models.user import User

        org, admin_id = setup_org_and_admin
        folder = await _folder(db_session, org, name="Audit Folder")
        doc_file = _stored(root, org)
        await _document(db_session, org, doc_file, name="Inside", folder_id=folder.id)
        await db_session.commit()

        admin = (
            await db_session.execute(
                select(User)
                .options(selectinload(User.positions))
                .where(User.id == admin_id)
            )
        ).scalar_one()
        expected_user_id = str(admin.id)
        expected_username = admin.username

        real_commit = db_session.commit
        commit_calls = 0

        async def _flaky_commit():
            nonlocal commit_calls
            commit_calls += 1
            if commit_calls == 2:
                raise RuntimeError("transient cleanup commit failure")
            return await real_commit()

        audit_mock = AsyncMock()
        monkeypatch.setattr(db_session, "commit", _flaky_commit)
        monkeypatch.setattr(documents_endpoint, "log_audit_event", audit_mock)

        await documents_endpoint.delete_folder(
            folder_id=folder.id,
            db=db_session,
            current_user=admin,
        )

        assert commit_calls == 2
        audit_mock.assert_awaited_once()
        kwargs = audit_mock.await_args.kwargs
        assert kwargs["event_type"] == "folder_deleted"
        assert kwargs["user_id"] == expected_user_id
        assert kwargs["username"] == expected_username
