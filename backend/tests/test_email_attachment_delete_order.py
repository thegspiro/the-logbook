"""Deleting an email attachment must not lose the file silently.

The file used to go first, so that a failed unlink refused the delete and the
row survived as the record of a file still to remove (Codex P2 on PR #2446).
That left the opposite hole: a COMMIT that failed after the unlink kept a row
naming a missing file, and the template's sends broke until someone deleted
it again.

So the order is now: queue the file in ``pending_file_deletions`` in the
deleting transaction, delete the row, commit, and only then remove the file.
The queued row is the record a failed removal leaves for the hourly sweep.
These tests pin that order against a stub session; the behaviour against a
real database and real files is in ``test_delete_file_after_commit.py``.
"""

import os
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.api.v1.endpoints import email_templates
from app.api.v1.endpoints.email_templates import delete_attachment
from app.models.pending_file_deletion import PendingDeletionReason, PendingFileDeletion
from app.services import file_storage_service
from app.services.file_storage_service import StorageArea
from app.services.member_files import FileRemoval


@pytest.fixture(autouse=True)
def _attachment_storage(tmp_path, monkeypatch):
    """Attachments live under ``<UPLOADS_ROOT>/<org_id>/email-attachments/``;
    delete only ever queues a path inside the caller's own organization's area."""
    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))


def _attachment(tmp_path):
    path = tmp_path / "org-1" / "email-attachments" / "tpl-1" / "attachment.pdf"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"%PDF-1.4 member document")
    return SimpleNamespace(
        id="att-1",
        template_id="tpl-1",
        filename="member-document.pdf",
        storage_path=str(path),
    )


def _db_returning(attachment, order: list[str]):
    """A db whose SELECTs resolve to an ordinary template and then to
    *attachment*, recording the writes in *order*."""
    template_result = MagicMock()
    template_result.scalar_one_or_none = MagicMock(
        return_value=SimpleNamespace(id="tpl-1", template_type="custom")
    )
    execute_result = MagicMock()
    execute_result.scalar_one_or_none = MagicMock(return_value=attachment)
    db = MagicMock()
    db.execute = AsyncMock(side_effect=[template_result, execute_result])
    db.add = MagicMock(side_effect=lambda row: order.append("queue"))
    db.delete = AsyncMock(side_effect=lambda _: order.append("delete"))
    db.commit = AsyncMock(side_effect=lambda: order.append("commit"))
    db.rollback = AsyncMock()
    return db


def _user():
    return SimpleNamespace(id="user-1", organization_id="org-1")


@pytest.mark.asyncio
class TestDeleteAttachmentOrdering:
    async def test_the_file_is_removed_only_after_the_row_delete_commits(
        self, tmp_path, monkeypatch
    ):
        attachment = _attachment(tmp_path)
        order: list[str] = []
        db = _db_returning(attachment, order)

        async def process(_db, org_id, ids, *, areas=None):
            order.append("remove")
            assert org_id == "org-1"
            assert len(ids) == 1
            assert areas == (StorageArea.EMAIL_ATTACHMENTS,)
            return FileRemoval(deleted=1)

        monkeypatch.setattr(email_templates.pending_file_deletions, "process", process)

        await delete_attachment("tpl-1", "att-1", db=db, current_user=_user())

        assert order == ["queue", "delete", "commit", "remove", "commit"], (
            "the file must be queued in the deleting transaction and removed "
            "only once that transaction has committed"
        )

    async def test_the_queued_row_names_the_confined_file(self, tmp_path, monkeypatch):
        attachment = _attachment(tmp_path)
        db = _db_returning(attachment, [])
        monkeypatch.setattr(
            email_templates.pending_file_deletions,
            "process",
            AsyncMock(return_value=FileRemoval(deleted=1)),
        )

        await delete_attachment("tpl-1", "att-1", db=db, current_user=_user())

        queued = db.add.call_args.args[0]
        assert isinstance(queued, PendingFileDeletion)
        assert queued.organization_id == "org-1"
        assert queued.path == os.path.realpath(attachment.storage_path)
        assert queued.area == StorageArea.EMAIL_ATTACHMENTS.value
        assert queued.reason == PendingDeletionReason.EMAIL_ATTACHMENT_DELETED.value

    async def test_a_removal_left_pending_still_completes_the_delete(
        self, tmp_path, monkeypatch
    ):
        """A removal that fails after the commit is the sweep's to finish:
        the delete has happened and answers 204, and the file stays queued."""
        attachment = _attachment(tmp_path)
        order: list[str] = []
        db = _db_returning(attachment, order)
        monkeypatch.setattr(
            email_templates.pending_file_deletions,
            "process",
            AsyncMock(return_value=FileRemoval(not_deleted=1)),
        )

        await delete_attachment("tpl-1", "att-1", db=db, current_user=_user())

        assert order[:3] == ["queue", "delete", "commit"]
        assert os.path.isfile(attachment.storage_path)
