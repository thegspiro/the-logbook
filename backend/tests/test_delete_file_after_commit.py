"""Deleting an applicant document or an email attachment removes its file
only once the row's delete has committed, through the durable queue.

Both deletes used to remove the stored file first and then delete the row and
commit, so that a removal failure left the row as the record of a file still
to remove. When the COMMIT itself failed (the connection or the server lost
mid-commit, MySQL 2013 / 2006, or the process killed), the row survived and
named a file that was already gone: the applicant's document no longer
downloaded, and the email template's send path broke, until someone deleted
it again.

Now the row delete and a ``pending_file_deletions`` row commit together, and
the file is removed after the commit. A failed commit changes nothing; a
removal that fails after the commit leaves the queued row, which a later
``process`` run (the hourly sweep) finishes. The queued row is what keeps the
old guarantee that a PII file is never left with nothing recording it.

Against a real database and real files in a temporary upload root. The
``db_session`` fixture rolls back every row a test writes, and ``tmp_path``
holds every file.
"""

import os
import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import select
from sqlalchemy.exc import OperationalError

from app.api.v1.endpoints.email_templates import delete_attachment
from app.models.email_template import (
    EmailAttachment,
    EmailTemplate,
    EmailTemplateType,
)
from app.models.membership_pipeline import ProspectDocument
from app.models.pending_file_deletion import PendingDeletionReason, PendingFileDeletion
from app.services import file_storage_service, pending_file_deletions
from app.services.membership_pipeline_service import MembershipPipelineService

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
def uploads(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    return tmp_path


def _write(path) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"%PDF-1.4 member document")
    return str(path)


def _commit_fails(monkeypatch, session) -> None:
    # Stands in for any failure of the COMMIT itself: a connection or server
    # lost mid-commit (MySQL 2013 / 2006) raises this same exception type.
    async def commit():
        raise OperationalError(
            "COMMIT", {}, Exception(2013, "Lost connection to MySQL server")
        )

    monkeypatch.setattr(session, "commit", commit)


def _removal_fails(monkeypatch) -> None:
    def refuse(path):
        raise PermissionError(13, "Permission denied", path)

    monkeypatch.setattr(os, "remove", refuse)


async def _queued(db, org_id: str) -> list[PendingFileDeletion]:
    result = await db.execute(
        select(PendingFileDeletion)
        .where(PendingFileDeletion.organization_id == org_id)
        .execution_options(populate_existing=True)
    )
    return list(result.scalars().all())


# ---------------------------------------------------------------------------
# Applicant documents
# ---------------------------------------------------------------------------


async def _prospect_document(db, org_id: str, admin_id: str, path: str):
    svc = MembershipPipelineService(db)
    pipeline = await svc.create_pipeline(organization_id=org_id, name="P")
    prospect = await svc.create_prospect(
        organization_id=org_id,
        data={
            "first_name": "App",
            "last_name": "Licant",
            "email": f"a-{_uid()[:8]}@example.com",
            "pipeline_id": pipeline.id,
        },
    )
    doc = ProspectDocument(
        id=_uid(),
        prospect_id=prospect.id,
        document_type="application",
        file_name="doc.pdf",
        file_path=path,
        uploaded_by=admin_id,
    )
    db.add(doc)
    await db.commit()
    return svc, prospect.id, doc.id


async def _document_exists(db, doc_id: str) -> bool:
    result = await db.execute(
        select(ProspectDocument.id).where(ProspectDocument.id == doc_id)
    )
    return result.first() is not None


class TestProspectDocumentDelete:
    async def test_a_failed_commit_keeps_the_row_and_the_file(
        self, db_session, setup_org_and_admin, uploads, monkeypatch
    ):
        org_id, admin_id = setup_org_and_admin
        path = _write(uploads / org_id / "applicants" / _uid() / "doc.pdf")
        svc, prospect_id, doc_id = await _prospect_document(
            db_session, org_id, admin_id, path
        )
        _commit_fails(monkeypatch, db_session)

        with pytest.raises(OperationalError):
            await svc.delete_prospect_document(doc_id, prospect_id, org_id, admin_id)
        # What get_db does with the request's transaction after an error.
        monkeypatch.undo()
        await db_session.rollback()

        assert await _document_exists(db_session, doc_id)
        assert os.path.isfile(path), "the file was removed before the commit failed"
        assert await _queued(db_session, org_id) == []

    async def test_a_delete_removes_the_row_and_the_file(
        self, db_session, setup_org_and_admin, uploads
    ):
        org_id, admin_id = setup_org_and_admin
        path = _write(uploads / org_id / "applicants" / _uid() / "doc.pdf")
        svc, prospect_id, doc_id = await _prospect_document(
            db_session, org_id, admin_id, path
        )

        assert (
            await svc.delete_prospect_document(doc_id, prospect_id, org_id, admin_id)
            is True
        )

        assert not await _document_exists(db_session, doc_id)
        assert not os.path.exists(path)
        assert await _queued(db_session, org_id) == []

    async def test_a_failed_removal_deletes_the_row_and_queues_the_file(
        self, db_session, setup_org_and_admin, uploads, monkeypatch
    ):
        org_id, admin_id = setup_org_and_admin
        path = _write(uploads / org_id / "applicants" / _uid() / "doc.pdf")
        svc, prospect_id, doc_id = await _prospect_document(
            db_session, org_id, admin_id, path
        )
        _removal_fails(monkeypatch)

        assert (
            await svc.delete_prospect_document(doc_id, prospect_id, org_id, admin_id)
            is True
        )
        monkeypatch.undo()
        monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(uploads))

        assert not await _document_exists(db_session, doc_id)
        assert os.path.isfile(path)
        (queued,) = await _queued(db_session, org_id)
        assert queued.reason == PendingDeletionReason.PROSPECT_DOCUMENT_DELETED.value
        assert queued.attempts == 1

        removal = await pending_file_deletions.process(db_session, org_id, [queued.id])
        await db_session.commit()

        assert removal.deleted == 1
        assert not os.path.exists(path)
        assert await _queued(db_session, org_id) == []

    async def test_a_path_outside_the_organization_is_neither_removed_nor_queued(
        self, db_session, setup_org_and_admin, uploads
    ):
        org_id, admin_id = setup_org_and_admin
        theirs = _write(uploads / _uid() / "applicants" / _uid() / "doc.pdf")
        svc, prospect_id, doc_id = await _prospect_document(
            db_session, org_id, admin_id, theirs
        )

        assert (
            await svc.delete_prospect_document(doc_id, prospect_id, org_id, admin_id)
            is True
        )

        assert not await _document_exists(db_session, doc_id)
        assert os.path.isfile(theirs)
        assert await _queued(db_session, org_id) == []


# ---------------------------------------------------------------------------
# Email template attachments
# ---------------------------------------------------------------------------


async def _email_attachment(db, org_id: str, path: str) -> tuple[str, str]:
    template = EmailTemplate(
        id=_uid(),
        organization_id=org_id,
        template_type=EmailTemplateType.CUSTOM,
        name="Welcome packet",
        subject="Welcome",
        html_body="<p>Welcome</p>",
    )
    attachment = EmailAttachment(
        id=_uid(),
        template_id=template.id,
        filename="welcome.pdf",
        content_type="application/pdf",
        storage_path=path,
    )
    db.add(template)
    await db.flush()
    db.add(attachment)
    await db.commit()
    return template.id, attachment.id


async def _attachment_exists(db, attachment_id: str) -> bool:
    result = await db.execute(
        select(EmailAttachment.id).where(EmailAttachment.id == attachment_id)
    )
    return result.first() is not None


def _user(org_id: str, admin_id: str):
    return SimpleNamespace(id=admin_id, organization_id=org_id)


class TestEmailAttachmentDelete:
    async def test_a_failed_commit_keeps_the_row_and_the_file(
        self, db_session, setup_org_and_admin, uploads, monkeypatch
    ):
        org_id, admin_id = setup_org_and_admin
        path = _write(uploads / org_id / "email-attachments" / _uid() / "a.pdf")
        template_id, attachment_id = await _email_attachment(db_session, org_id, path)
        _commit_fails(monkeypatch, db_session)

        with pytest.raises(OperationalError):
            await delete_attachment(
                template_id,
                attachment_id,
                db=db_session,
                current_user=_user(org_id, admin_id),
            )
        monkeypatch.undo()
        await db_session.rollback()

        assert await _attachment_exists(db_session, attachment_id)
        assert os.path.isfile(path), "the file was removed before the commit failed"
        assert await _queued(db_session, org_id) == []

    async def test_a_delete_removes_the_row_and_the_file(
        self, db_session, setup_org_and_admin, uploads
    ):
        org_id, admin_id = setup_org_and_admin
        path = _write(uploads / org_id / "email-attachments" / _uid() / "a.pdf")
        template_id, attachment_id = await _email_attachment(db_session, org_id, path)

        await delete_attachment(
            template_id,
            attachment_id,
            db=db_session,
            current_user=_user(org_id, admin_id),
        )

        assert not await _attachment_exists(db_session, attachment_id)
        assert not os.path.exists(path)
        assert await _queued(db_session, org_id) == []

    async def test_a_failed_removal_deletes_the_row_and_queues_the_file(
        self, db_session, setup_org_and_admin, uploads, monkeypatch
    ):
        org_id, admin_id = setup_org_and_admin
        path = _write(uploads / org_id / "email-attachments" / _uid() / "a.pdf")
        template_id, attachment_id = await _email_attachment(db_session, org_id, path)
        _removal_fails(monkeypatch)

        await delete_attachment(
            template_id,
            attachment_id,
            db=db_session,
            current_user=_user(org_id, admin_id),
        )
        monkeypatch.undo()
        monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(uploads))

        assert not await _attachment_exists(db_session, attachment_id)
        assert os.path.isfile(path)
        (queued,) = await _queued(db_session, org_id)
        assert queued.reason == PendingDeletionReason.EMAIL_ATTACHMENT_DELETED.value
        assert queued.attempts == 1

        removal = await pending_file_deletions.process(db_session, org_id, [queued.id])
        await db_session.commit()

        assert removal.deleted == 1
        assert not os.path.exists(path)
        assert await _queued(db_session, org_id) == []

    async def test_a_path_outside_the_organization_is_neither_removed_nor_queued(
        self, db_session, setup_org_and_admin, uploads
    ):
        org_id, admin_id = setup_org_and_admin
        theirs = _write(uploads / _uid() / "email-attachments" / _uid() / "a.pdf")
        template_id, attachment_id = await _email_attachment(db_session, org_id, theirs)

        await delete_attachment(
            template_id,
            attachment_id,
            db=db_session,
            current_user=_user(org_id, admin_id),
        )

        assert not await _attachment_exists(db_session, attachment_id)
        assert os.path.isfile(theirs)
        assert await _queued(db_session, org_id) == []
