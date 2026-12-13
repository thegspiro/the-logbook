"""An upload removes its stored file only on a failure before its rows commit.

Each upload stores its file, writes the rows that link it, and removes the
file if that write fails. The removal wrapped the whole service call, and the
service committed and then refreshed (or, for an applicant document, went on
to auto-advance the applicant). A failure after the commit therefore deleted
the file of a document and record that were already committed, leaving rows
that point at nothing. The commit now ends the guarded part: a failure up to
and including it still removes the file and leaves no rows, one after it
keeps both. A failure the commit itself reports still removes the file, which
includes a lost reply to a COMMIT the server applied; that window is not
closed here.
"""

import io
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException, UploadFile
from sqlalchemy import select, text
from sqlalchemy.exc import OperationalError

from app.api.v1.endpoints import (
    apparatus,
    facilities,
    membership_pipeline,
    training_enhancements,
    training_submissions,
)
from app.models.apparatus import ApparatusDocument, ApparatusPhoto
from app.models.document import Document
from app.models.facilities import FacilityDocument, FacilityPhoto
from app.models.membership_pipeline import ProspectDocument
from app.services import file_storage_service, upload_scanning
from app.services.documents_service import DocumentsService
from app.services.membership_pipeline_service import MembershipPipelineService
from tests import test_apparatus_files as fleet
from tests import test_documents_always_filed as library
from tests import test_facility_file_upload as stations
from tests.test_pipeline_stage_auto_advance import _pipeline_parked_on


@pytest.fixture
def uploads(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    monkeypatch.setattr(upload_scanning, "is_malware_scan_enabled", lambda: False)
    return tmp_path


def _stored_files(root) -> list:
    return [p for p in root.rglob("*") if p.is_file()]


def _refresh_fails_for(monkeypatch, session, model) -> None:
    """The refresh of a *model* row fails, as on a connection dropped once
    the commit has gone through."""
    real = session.refresh

    async def refresh(instance, *args, **kwargs):
        if isinstance(instance, model):
            raise RuntimeError("connection lost after the commit")
        return await real(instance, *args, **kwargs)

    monkeypatch.setattr(session, "refresh", refresh)


def _first_commit_fails(monkeypatch, session, error: Exception) -> None:
    real = session.commit
    calls: list = []

    async def commit():
        calls.append(None)
        if len(calls) == 1:
            raise error
        return await real()

    monkeypatch.setattr(session, "commit", commit)


def _deadlock() -> OperationalError:
    return OperationalError(
        "stmt", {}, Exception(1213, "Deadlock found when trying to get lock")
    )


async def _count(session, model, *where) -> int:
    return len((await session.execute(select(model).where(*where))).scalars().all())


@pytest.mark.integration
class TestApparatusPhoto:
    async def _vehicle(self, db_session):
        org = await fleet._org(db_session)
        vehicle = await fleet._apparatus(db_session, org)
        officer = await fleet._user(db_session, org, "apparatus.edit")
        # Committed, so the upload's rollback undoes only the upload.
        await db_session.commit()
        return vehicle, officer, str(vehicle.id)

    async def _upload(self, db_session, vehicle_id, officer):
        return await apparatus.upload_apparatus_photo(
            apparatus_id=vehicle_id,
            file=fleet._file(fleet.PNG, "IMG_2291.png"),
            title="Driver side",
            description=None,
            photo_type="exterior",
            taken_at=None,
            is_primary=False,
            db=db_session,
            current_user=officer,
        )

    async def test_a_failure_after_the_commit_keeps_the_file(
        self, db_session, uploads, monkeypatch
    ):
        _vehicle, officer, vehicle_id = await self._vehicle(db_session)
        _refresh_fails_for(monkeypatch, db_session, ApparatusPhoto)

        with pytest.raises(RuntimeError):
            await self._upload(db_session, vehicle_id, officer)
        # What get_db does with the request's transaction after an error:
        # only what the endpoint committed survives it.
        await db_session.rollback()

        assert await _count(db_session, Document, Document.source_id == vehicle_id) == 1
        assert (
            await _count(
                db_session, ApparatusPhoto, ApparatusPhoto.apparatus_id == vehicle_id
            )
            == 1
        )
        assert len(_stored_files(uploads)) == 1

    async def test_a_failure_at_the_commit_removes_the_file(
        self, db_session, uploads, monkeypatch
    ):
        _vehicle, officer, vehicle_id = await self._vehicle(db_session)
        _first_commit_fails(monkeypatch, db_session, RuntimeError("commit refused"))

        with pytest.raises(RuntimeError):
            await self._upload(db_session, vehicle_id, officer)

        assert await _count(db_session, Document, Document.source_id == vehicle_id) == 0
        assert (
            await _count(
                db_session, ApparatusPhoto, ApparatusPhoto.apparatus_id == vehicle_id
            )
            == 0
        )
        assert _stored_files(uploads) == []

    async def test_a_deadlock_at_the_commit_is_filed_again_once(
        self, db_session, uploads, monkeypatch
    ):
        """The retry of #5104: the deadlocked attempt's file is removed and
        the next attempt files its own, so one of each is left."""
        _vehicle, officer, vehicle_id = await self._vehicle(db_session)
        _first_commit_fails(monkeypatch, db_session, _deadlock())

        photo = await self._upload(db_session, vehicle_id, officer)

        assert photo.uploaded_at is not None
        assert await _count(db_session, Document, Document.source_id == vehicle_id) == 1
        assert (
            await _count(
                db_session, ApparatusPhoto, ApparatusPhoto.apparatus_id == vehicle_id
            )
            == 1
        )
        assert len(_stored_files(uploads)) == 1


@pytest.mark.integration
class TestApparatusDocument:
    async def _vehicle(self, db_session):
        org = await fleet._org(db_session)
        vehicle = await fleet._apparatus(db_session, org)
        officer = await fleet._user(db_session, org, "apparatus.edit")
        await db_session.commit()
        return officer, str(vehicle.id)

    async def _upload(self, db_session, vehicle_id, officer):
        return await apparatus.upload_apparatus_document(
            apparatus_id=vehicle_id,
            file=fleet._file(fleet.PDF, "registration.pdf"),
            title="Registration",
            document_type="registration",
            description=None,
            expiration_date=None,
            document_date=None,
            db=db_session,
            current_user=officer,
        )

    async def test_a_failure_after_the_commit_keeps_the_file(
        self, db_session, uploads, monkeypatch
    ):
        officer, vehicle_id = await self._vehicle(db_session)
        _refresh_fails_for(monkeypatch, db_session, ApparatusDocument)

        with pytest.raises(RuntimeError):
            await self._upload(db_session, vehicle_id, officer)
        # What get_db does with the request's transaction after an error:
        # only what the endpoint committed survives it.
        await db_session.rollback()

        assert await _count(db_session, Document, Document.source_id == vehicle_id) == 1
        assert (
            await _count(
                db_session,
                ApparatusDocument,
                ApparatusDocument.apparatus_id == vehicle_id,
            )
            == 1
        )
        assert len(_stored_files(uploads)) == 1

    async def test_a_failure_at_the_commit_removes_the_file(
        self, db_session, uploads, monkeypatch
    ):
        officer, vehicle_id = await self._vehicle(db_session)
        _first_commit_fails(monkeypatch, db_session, RuntimeError("commit refused"))

        with pytest.raises(RuntimeError):
            await self._upload(db_session, vehicle_id, officer)

        assert await _count(db_session, Document, Document.source_id == vehicle_id) == 0
        assert (
            await _count(
                db_session,
                ApparatusDocument,
                ApparatusDocument.apparatus_id == vehicle_id,
            )
            == 0
        )
        assert _stored_files(uploads) == []


@pytest.mark.integration
class TestFacilityFiles:
    async def _station(self, db_session):
        org = await stations._org(db_session)
        facility = await stations._facility(db_session, org)
        editor = await stations._user(db_session, org, "facilities.edit")
        await db_session.commit()
        return editor, str(facility.id)

    async def _photo(self, db_session, facility_id, editor):
        return await facilities.upload_facility_photo(
            facility_id=facility_id,
            file=stations._file(stations.PNG, "front.png"),
            caption=None,
            db=db_session,
            current_user=editor,
        )

    async def _document(self, db_session, facility_id, editor):
        return await facilities.upload_facility_document(
            facility_id=facility_id,
            file=stations._file(stations.PDF, "lease.pdf"),
            document_type=None,
            description=None,
            db=db_session,
            current_user=editor,
        )

    @pytest.mark.parametrize(
        ("upload", "model"),
        [("_photo", FacilityPhoto), ("_document", FacilityDocument)],
    )
    async def test_a_failure_after_the_commit_keeps_the_file(
        self, db_session, uploads, monkeypatch, upload, model
    ):
        editor, facility_id = await self._station(db_session)
        _refresh_fails_for(monkeypatch, db_session, model)

        with pytest.raises(RuntimeError):
            await getattr(self, upload)(db_session, facility_id, editor)
        # What get_db does with the request's transaction after an error:
        # only what the endpoint committed survives it.
        await db_session.rollback()

        assert (
            await _count(db_session, Document, Document.source_id == facility_id) == 1
        )
        assert await _count(db_session, model, model.facility_id == facility_id) == 1
        assert len(_stored_files(uploads)) == 1

    @pytest.mark.parametrize(
        ("upload", "model"),
        [("_photo", FacilityPhoto), ("_document", FacilityDocument)],
    )
    async def test_a_failure_at_the_commit_removes_the_file(
        self, db_session, uploads, monkeypatch, upload, model
    ):
        editor, facility_id = await self._station(db_session)
        _first_commit_fails(monkeypatch, db_session, RuntimeError("commit refused"))

        with pytest.raises(RuntimeError):
            await getattr(self, upload)(db_session, facility_id, editor)

        assert (
            await _count(db_session, Document, Document.source_id == facility_id) == 0
        )
        assert await _count(db_session, model, model.facility_id == facility_id) == 0
        assert _stored_files(uploads) == []


@pytest.mark.integration
class TestLibraryDocument:
    async def _clerk(self, db_session):
        org = await library._org(db_session)
        clerk = await library._user(
            db_session, org, "documents.view", "documents.manage"
        )
        # Made now: the first upload's system folders commit on their own.
        await DocumentsService(db_session).general_folder(org.id, clerk.id)
        await db_session.commit()
        return clerk, str(org.id)

    async def test_a_failure_after_the_commit_keeps_the_file(
        self, db_session, uploads, monkeypatch
    ):
        clerk, org_id = await self._clerk(db_session)
        _refresh_fails_for(monkeypatch, db_session, Document)

        with pytest.raises(RuntimeError):
            await library._upload(db_session, clerk)
        # What get_db does with the request's transaction after an error:
        # only what the endpoint committed survives it.
        await db_session.rollback()

        assert (
            await _count(db_session, Document, Document.organization_id == org_id) == 1
        )
        assert len(_stored_files(uploads)) == 1

    async def test_a_failure_at_the_commit_removes_the_file(
        self, db_session, uploads, monkeypatch
    ):
        clerk, org_id = await self._clerk(db_session)
        _first_commit_fails(monkeypatch, db_session, RuntimeError("commit refused"))

        with pytest.raises(HTTPException) as refused:
            await library._upload(db_session, clerk)
        # What get_db does with the request's transaction after an error.
        await db_session.rollback()

        assert refused.value.status_code == 400
        assert (
            await _count(db_session, Document, Document.organization_id == org_id) == 0
        )
        assert _stored_files(uploads) == []


@pytest.mark.integration
class TestProspectDocument:
    async def _applicant(self, db_session):
        org_id = str(uuid.uuid4())
        await db_session.execute(
            text(
                "INSERT INTO organizations "
                "(id, name, organization_type, slug, timezone) "
                "VALUES (:id, 'Applicant Dept', 'fire_department', :slug, 'UTC')"
            ),
            {"id": org_id, "slug": f"ap-{org_id[:8]}"},
        )
        await db_session.flush()
        _svc, prospect, stage = await _pipeline_parked_on(
            db_session,
            org_id,
            step_type="document_upload",
            config={"auto_advance": True},
        )
        await db_session.commit()
        user = SimpleNamespace(id=None, organization_id=org_id, username="coordinator")
        return user, str(prospect.id), str(stage.id)

    async def _upload(self, db_session, user, prospect_id, stage_id):
        return await membership_pipeline.add_prospect_document(
            prospect_id=uuid.UUID(prospect_id),
            file=UploadFile(file=io.BytesIO(b"%PDF-1.4 licence"), filename="id.pdf"),
            document_type="id",
            step_id=uuid.UUID(stage_id),
            db=db_session,
            current_user=user,
            access=None,
        )

    async def test_a_failed_auto_advance_keeps_the_document_and_its_file(
        self, db_session, uploads, monkeypatch
    ):
        user, prospect_id, stage_id = await self._applicant(db_session)

        async def fail(*_args, **_kwargs):
            raise RuntimeError("connection lost after the commit")

        monkeypatch.setattr(MembershipPipelineService, "_try_auto_advance_step", fail)

        doc = await self._upload(db_session, user, prospect_id, stage_id)

        assert str(doc.prospect_id) == prospect_id
        assert (
            await _count(
                db_session,
                ProspectDocument,
                ProspectDocument.prospect_id == prospect_id,
            )
            == 1
        )
        assert len(_stored_files(uploads)) == 1

    async def test_a_failure_at_the_commit_removes_the_file(
        self, db_session, uploads, monkeypatch
    ):
        user, prospect_id, stage_id = await self._applicant(db_session)
        _first_commit_fails(monkeypatch, db_session, RuntimeError("commit refused"))

        with pytest.raises(RuntimeError):
            await self._upload(db_session, user, prospect_id, stage_id)
        await db_session.rollback()

        assert (
            await _count(
                db_session,
                ProspectDocument,
                ProspectDocument.prospect_id == prospect_id,
            )
            == 0
        )
        assert _stored_files(uploads) == []


@pytest.mark.unit
class TestTrainingAttachmentLists:
    """The self-report and training-record attachment uploads commit the
    endpoint's own list rewrite; only that commit may remove the file."""

    PATH = "org-1/self-reports/s-1/card.pdf"

    @pytest.fixture
    def removed(self, monkeypatch):
        delete = AsyncMock()
        monkeypatch.setattr(training_submissions.file_storage, "delete_quietly", delete)
        return delete

    def _submission_upload(self, monkeypatch):
        submission = SimpleNamespace(
            id="s-1",
            submitted_by="u-1",
            status=training_submissions.EDITABLE_SUBMISSION_STATUSES[0],
            attachments=[],
        )
        monkeypatch.setattr(
            training_submissions,
            "_load_submission_for_attachment",
            AsyncMock(return_value=submission),
        )
        monkeypatch.setattr(
            training_submissions, "assert_member_may_change", lambda _s: None
        )
        monkeypatch.setattr(
            training_submissions,
            "_store_attachment_file",
            AsyncMock(return_value={"id": "a-1", "file_path": self.PATH}),
        )
        monkeypatch.setattr(training_submissions, "flag_modified", lambda *_a: None)

        def run(db):
            return training_submissions.upload_submission_attachment(
                "s-1",
                file=None,
                db=db,
                current_user=SimpleNamespace(id="u-1", organization_id="org-1"),
            )

        return run

    def _record_upload(self, monkeypatch):
        record = SimpleNamespace(id="rec-1", voided_at=None, attachments=[])
        monkeypatch.setattr(
            training_enhancements,
            "_load_record_for_attachment",
            AsyncMock(return_value=record),
        )
        stored = SimpleNamespace(
            path=self.PATH,
            original_name="card.pdf",
            mime_type="application/pdf",
            size=1,
        )
        monkeypatch.setattr(
            training_enhancements,
            "FileStorageService",
            lambda _db: SimpleNamespace(store_upload=AsyncMock(return_value=stored)),
        )
        monkeypatch.setattr("sqlalchemy.orm.attributes.flag_modified", lambda *_a: None)
        monkeypatch.setattr(
            training_enhancements, "_sanitize_attachments", lambda *_a: []
        )

        def run(db):
            return training_enhancements.upload_record_attachment(
                "rec-1",
                file=None,
                db=db,
                current_user=SimpleNamespace(id="u-1", organization_id="org-1"),
            )

        return run

    @pytest.mark.parametrize("upload", ["_submission_upload", "_record_upload"])
    async def test_a_failure_after_the_commit_keeps_the_file(
        self, monkeypatch, removed, upload
    ):
        run = getattr(self, upload)(monkeypatch)
        db = SimpleNamespace(
            commit=AsyncMock(),
            refresh=AsyncMock(side_effect=RuntimeError("connection lost")),
        )

        with pytest.raises(RuntimeError):
            await run(db)

        db.commit.assert_awaited_once()
        removed.assert_not_awaited()

    @pytest.mark.parametrize("upload", ["_submission_upload", "_record_upload"])
    async def test_a_failure_at_the_commit_removes_the_file(
        self, monkeypatch, removed, upload
    ):
        run = getattr(self, upload)(monkeypatch)
        db = SimpleNamespace(
            commit=AsyncMock(side_effect=RuntimeError("commit refused")),
            refresh=AsyncMock(),
        )

        with pytest.raises(HTTPException) as refused:
            await run(db)

        assert refused.value.status_code == 400
        removed.assert_awaited_once_with(self.PATH)
        db.refresh.assert_not_awaited()
