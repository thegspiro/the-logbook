"""Files and signatures given as form answers (FORM2-4).

They are stored as documents behind the form's own rights, with a link as the
answer, on every path a form is submitted through, and they go with their
submission.
"""

import base64
import json
import uuid
from datetime import datetime, timedelta, timezone
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from PIL import Image
from sqlalchemy import func, select, update

from app.api.v1.endpoints import membership_pipeline as pipeline_endpoints
from app.models.document import (
    FORM_DOCUMENT_SOURCE_TYPE,
    Document,
    DocumentFolder,
)
from app.models.event_request import EventRequestFeedback
from app.models.forms import FieldType, FormField, FormSubmission
from app.models.membership_pipeline import ProspectStatus
from app.models.pending_file_deletion import PendingFileDeletion
from app.models.user import Organization
from app.services import file_storage_service, form_files, upload_scanning
from app.services.documents_service import DocumentsService
from app.services.follow_up_form_service import FollowUpFormError, FollowUpFormService
from app.services.forms_service import FormsService
from app.services.malware_scan_service import ScanResult
from app.services.membership_pipeline_service import MembershipPipelineService
from app.services.outreach_feedback_service import OutreachFeedbackService
from app.services.prospect_access import ProspectAccess
from app.services.retention_service import RetentionService
from tests import test_follow_up_forms as follow_up
from tests import test_form_sensitive_fields as sensitive
from tests import test_outreach_feedback as outreach
from tests import test_upload_photo_metadata as photos

pytestmark = pytest.mark.integration

bench = sensitive.bench
mail = follow_up.mail

PDF = b"%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"


def _data_url(content: bytes, mime: str) -> str:
    return f"data:{mime};base64,{base64.b64encode(content).decode()}"


def _png() -> bytes:
    out = BytesIO()
    Image.new("RGB", (40, 20), "white").save(out, "PNG")
    return out.getvalue()


def _file(content: bytes = PDF, name: str = "O'Brien résumé.pdf") -> str:
    """A file answer as the form's file control sends it."""
    return json.dumps(
        {
            "name": name,
            "size": len(content),
            "type": "application/pdf",
            "data": _data_url(content, "application/pdf"),
        }
    )


SIGNATURE = _data_url(_png(), "image/png")

FIELDS = [
    {"label": "Name", "field_type": "text"},
    {"label": "Resume", "field_type": "file", "required": True},
    {"label": "Sign here", "field_type": "signature", "is_sensitive": True},
]


@pytest.fixture(autouse=True)
def uploads(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    return tmp_path


def _files_on_disk(root) -> int:
    return sum(1 for path in root.rglob("*") if path.is_file())


def _ids(form: dict) -> tuple[str, str, str]:
    by_label = {f["label"]: f["id"] for f in form["fields"]}
    return by_label["Name"], by_label["Resume"], by_label["Sign here"]


async def _documents(db, submission_id) -> dict[str, Document]:
    rows = (
        (
            await db.execute(
                select(Document)
                .where(
                    Document.source_type == FORM_DOCUMENT_SOURCE_TYPE,
                    Document.source_id == str(submission_id),
                )
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )
    return {row.name.split(": ", 1)[1]: row for row in rows}


async def _submitted(bench) -> tuple[dict, dict]:
    form = await bench.make_form(FIELDS)
    name_id, resume_id, sign_id = _ids(form)
    submission = await bench.submit(
        form["id"], {name_id: "Pat", resume_id: _file(), sign_id: SIGNATURE}
    )
    return form, submission


class TestStoring:
    async def test_the_answer_is_a_link_to_a_document(self, bench, uploads):
        form, submission = await _submitted(bench)
        name_id, resume_id, sign_id = _ids(form)

        documents = await _documents(bench.db, submission["id"])
        resume = documents["Resume"]
        assert submission["data"] == {
            name_id: "Pat",
            resume_id: {
                "document_id": resume.id,
                "file_name": "O'Brien résumé.pdf",
                "file_size": len(PDF),
                "file_type": "application/pdf",
            },
        }
        assert resume.uploaded_by == str(bench.manager.id)
        assert str(resume.organization_id) == bench.org_id
        assert _files_on_disk(uploads) == 2
        # The signature's question is sensitive, so its link is encrypted.
        signature_id = documents["Sign here"].id
        data, sealed = await bench.raw(submission["id"])
        assert signature_id not in data
        assert sealed is not None

    async def test_each_file_is_behind_the_answers_own_rights(self, bench):
        _form, submission = await _submitted(bench)
        documents = await _documents(bench.db, submission["id"])
        service = DocumentsService(bench.db)
        member = await sensitive._make_user(
            bench.db, bench.org_id, "member", ["documents.view", "documents.manage"]
        )
        for user in (bench.manager, bench.viewer):
            await bench.db.refresh(user)
            await bench.db.refresh(user, ["positions"])

        async def opens(user, label) -> bool:
            return await service.can_access_document(
                documents[label], bench.org_id, user
            )

        assert await opens(bench.manager, "Resume") is True
        assert await opens(bench.manager, "Sign here") is False
        assert await opens(bench.viewer, "Sign here") is True
        assert await opens(member, "Resume") is False

    async def test_a_photo_is_stored_without_its_metadata(self, bench):
        form = await bench.make_form(FIELDS)
        submission = await bench.submit(
            form["id"], {_ids(form)[1]: _file(photos.JPEG, "IMG_1.jpg")}
        )

        photo = (await _documents(bench.db, submission["id"]))["Resume"]
        stored = await file_storage_service.read_bytes(photo.file_path)
        photos._has_no_metadata(stored, photos.JPEG)

    async def test_a_public_submission_has_no_uploader(self, bench):
        form = await bench.make_form(
            FIELDS, is_public=True, require_authentication=False
        )
        name_id, resume_id, _sign = _ids(form)
        await bench.reset()
        slug = (await bench.client.get(f"/forms/{form['id']}")).json()["public_slug"]

        submission, error = await FormsService(bench.db).submit_public_form(
            slug=slug, data={name_id: "Pat", resume_id: _file()}
        )

        assert error is None
        assert submission is not None
        documents = await _documents(bench.db, submission.id)
        assert documents["Resume"].uploaded_by is None
        assert submission.data[resume_id]["document_id"] == documents["Resume"].id

    async def test_a_bot_caught_by_the_honeypot_stores_no_file(self, bench, uploads):
        form = await bench.make_form(
            FIELDS, is_public=True, require_authentication=False
        )
        await bench.reset()
        slug = (await bench.client.get(f"/forms/{form['id']}")).json()["public_slug"]

        result = await FormsService(bench.db).submit_public_form(
            slug=slug, data={_ids(form)[1]: _file()}, honeypot_value="x"
        )

        assert result == (None, None)
        assert _files_on_disk(uploads) == 0

    async def test_a_failed_submission_leaves_no_file(self, bench, uploads):
        form = await bench.make_form(FIELDS)
        await bench.reset()
        service = FormsService(bench.db)

        async def refuse() -> None:
            # The files are written by now; only the row is missing.
            assert _files_on_disk(uploads) == 1
            raise RuntimeError("the database went away")

        with patch.object(bench.db, "commit", refuse):
            submission, error = await service.submit_form(
                form["id"],
                bench.org_id,
                {_ids(form)[1]: _file()},
                submitted_by=str(bench.manager.id),
            )

        assert submission is None
        assert error
        assert _files_on_disk(uploads) == 0


class TestRefusals:
    @pytest.mark.parametrize(
        ("answer", "message"),
        [
            ("just some text", "could not be read"),
            (json.dumps({"name": "x.pdf"}), "could not be read"),
            (json.dumps({"name": "x", "data": "data:x;base64,@@"}), "could not be"),
            (_file(b""), "empty"),
            (_file(b"<html><script>1</script></html>", "x.pdf"), "not allowed"),
        ],
    )
    async def test_an_unusable_file_is_refused_by_name(self, bench, answer, message):
        form = await bench.make_form(FIELDS)
        await bench.reset()
        response = await bench.client.post(
            f"/forms/{form['id']}/submit", json={"data": {_ids(form)[1]: answer}}
        )
        assert response.status_code == 400
        assert "'Resume'" in response.json()["detail"]
        assert message in response.json()["detail"]

    async def test_a_client_cannot_link_an_existing_document(self, bench):
        form = await bench.make_form(FIELDS)
        await bench.reset()
        response = await bench.client.post(
            f"/forms/{form['id']}/submit",
            json={
                "data": {
                    _ids(form)[1]: {
                        "document_id": str(uuid.uuid4()),
                        "file_name": "x.pdf",
                    }
                }
            },
        )
        assert response.status_code == 400

    async def test_the_answer_check_itself_refuses_a_plain_dict(self):
        """The last line of defence, should a path skip ``prepare``."""
        field = FormField(id="f1", label="Resume", field_type=FieldType.FILE)
        data, error = await FormsService.sanitize_submission(
            {"f1": {"document_id": "someone-elses"}}, [field]
        )
        assert data == {}
        assert error == "'Resume' could not be read. Attach it again"

    async def test_a_pattern_left_on_a_file_question_is_not_matched_to_the_file(self):
        """A question changed from text to a file keeps its old pattern."""
        field = FormField(
            id="f1",
            label="Resume",
            field_type=FieldType.FILE,
            validation_pattern="[0-9]+",
        )
        answer = form_files.FileAnswer(document_id="d1", file_name="x.pdf")
        data, error = await FormsService.sanitize_submission({"f1": answer}, [field])
        assert error is None
        assert data == {"f1": answer}

    async def test_a_file_over_the_limit_is_refused_before_it_is_decoded(self, bench):
        form = await bench.make_form(FIELDS)
        await bench.reset()
        too_big = "A" * ((form_files.FORM_FILE_RULES.max_bytes // 3 + 2) * 4)
        manager_id = str(bench.manager.id)
        with patch.object(
            form_files, "base64", SimpleNamespace(b64decode=MagicMock())
        ) as decoder:
            _submission, error = await FormsService(bench.db).submit_form(
                form["id"],
                bench.org_id,
                {
                    _ids(form)[1]: json.dumps(
                        {"name": "x", "data": f"data:x;base64,{too_big}"}
                    )
                },
                submitted_by=manager_id,
            )
        assert error == "The file for 'Resume' is larger than 10 MB"
        decoder.b64decode.assert_not_called()

    async def test_a_scanner_that_is_down_is_a_503(self, bench):
        form = await bench.make_form(FIELDS)
        await bench.reset()
        down = AsyncMock(side_effect=HTTPException(status_code=503, detail="later"))
        with patch.object(file_storage_service, "reject_if_malicious", down):
            response = await bench.client.post(
                f"/forms/{form['id']}/submit", json={"data": {_ids(form)[1]: _file()}}
            )
        assert response.status_code == 503


class TestDownloading:
    async def test_a_manager_downloads_the_file(self, bench):
        form, submission = await _submitted(bench)
        await bench.reset()
        response = await bench.client.get(
            f"/forms/{form['id']}/submissions/{submission['id']}/files/{_ids(form)[1]}"
        )
        assert response.status_code == 200, response.text
        assert response.content == PDF
        assert response.headers["content-type"] == "application/pdf"
        assert response.headers["content-disposition"].startswith("attachment")

    async def test_a_sensitive_file_needs_the_permission_and_is_audited(self, bench):
        form, submission = await _submitted(bench)
        url = (
            f"/forms/{form['id']}/submissions/{submission['id']}/files/{_ids(form)[2]}"
        )
        await bench.reset()
        refused = await bench.client.get(url)
        assert refused.status_code == 403
        assert await bench.audit_rows(bench.manager) == []

        bench.act_as(bench.viewer)
        await bench.reset()
        opened = await bench.client.get(url)
        assert opened.status_code == 200
        assert opened.headers["content-type"] == "image/png"
        assert [r["field_id"] for r in await bench.audit_rows(bench.viewer)] == [
            _ids(form)[2]
        ]

    async def test_an_answer_with_no_file_is_404(self, bench):
        form, submission = await _submitted(bench)
        await bench.reset()
        response = await bench.client.get(
            f"/forms/{form['id']}/submissions/{submission['id']}/files/{_ids(form)[0]}"
        )
        assert response.status_code == 404


class TestLaterChanges:
    async def test_a_question_marked_sensitive_while_its_file_is_scanned(self, bench):
        """The scan can take seconds, and the manager's change commits in them."""
        form = await bench.make_form(FIELDS)
        await bench.reset()
        resume_id = _ids(form)[1]
        prepare = form_files.prepare

        async def prepare_then_change(*args, **kwargs):
            prepared = await prepare(*args, **kwargs)
            await bench.db.execute(
                update(FormField)
                .where(FormField.id == resume_id)
                .values(is_sensitive=True)
                .execution_options(synchronize_session=False)
            )
            return prepared

        with patch.object(form_files, "prepare", prepare_then_change):
            submission = await bench.submit(form["id"], {resume_id: _file()})

        document = (await _documents(bench.db, submission["id"]))["Resume"]
        folder = await bench.db.get(DocumentFolder, document.folder_id)
        assert folder.required_permissions == ["sensitive_answers.view"]

    async def test_marking_the_question_sensitive_moves_the_file(self, bench):
        form, submission = await _submitted(bench)
        changed = await bench.patch_field(
            form["id"], _ids(form)[1], {"is_sensitive": True}
        )
        assert changed.status_code == 200, changed.text

        document = (await _documents(bench.db, submission["id"]))["Resume"]
        folder = await bench.db.get(DocumentFolder, document.folder_id)
        assert folder.required_permissions == ["sensitive_answers.view"]
        await bench.db.refresh(bench.manager, ["positions"])
        assert (
            await DocumentsService(bench.db).can_access_document(
                document, bench.org_id, bench.manager
            )
            is False
        )

    async def test_deleting_the_submission_deletes_its_files(self, bench, uploads):
        form, submission = await _submitted(bench)
        await bench.reset()
        response = await bench.client.delete(
            f"/forms/{form['id']}/submissions/{submission['id']}"
        )
        assert response.status_code == 204
        assert await _documents(bench.db, submission["id"]) == {}
        assert _files_on_disk(uploads) == 0

    async def test_the_documents_screen_cannot_delete_it(self, bench):
        _form, submission = await _submitted(bench)
        document = (await _documents(bench.db, submission["id"]))["Resume"]
        with pytest.raises(ValueError, match="belongs to a form response"):
            await DocumentsService(bench.db).delete_document(
                document.id, bench.org_id, bench.manager
            )

    async def test_retention_takes_the_files_with_the_response(self, bench):
        _form, submission = await _submitted(bench)
        row = await bench.db.get(FormSubmission, submission["id"])
        row.submitted_at = datetime.now(timezone.utc) - timedelta(days=400)
        org = await bench.db.get(Organization, bench.org_id)
        org.settings = {"retention": {"form_submissions": 365}}
        await bench.db.flush()

        await RetentionService(bench.db).enforce("form_submissions")

        assert await _documents(bench.db, submission["id"]) == {}
        queued = await bench.db.scalar(
            select(func.count(PendingFileDeletion.id)).where(
                PendingFileDeletion.organization_id == bench.org_id
            )
        )
        assert queued == 2


class TestOtherModules:
    def test_a_mapped_answer_carries_the_file_name(self):
        link = {"document_id": "d1", "file_name": "resume.pdf"}
        assert form_files.text_answers({"a": link, "b": "Pat"}) == {
            "a": "resume.pdf",
            "b": "Pat",
        }

    async def _follow_up(self, db, mail):
        seed = await follow_up._seed(db)
        for label, kind, is_sensitive in (
            ("Licence", FieldType.FILE, False),
            ("Signature", FieldType.SIGNATURE, True),
        ):
            field = FormField(
                form_id=seed.form_id,
                label=label,
                field_type=kind,
                is_sensitive=is_sensitive,
                sort_order=len(seed.fields),
            )
            db.add(field)
            await db.flush()
            seed.fields[label] = str(field.id)
        await db.commit()
        await follow_up._arrive(db, seed)
        return seed, follow_up._token_from(mail[0])

    async def _download(self, db, seed, request_id, label, *, roles=frozenset()):
        user = SimpleNamespace(
            id="viewer-1", username="viewer", organization_id=seed.org_id
        )
        audit = AsyncMock()
        with (
            patch.object(pipeline_endpoints, "user_has_permission", return_value=False),
            patch.object(pipeline_endpoints, "log_audit_event", audit),
        ):
            response = await pipeline_endpoints.download_interview_follow_up_file(
                prospect_id=seed.prospect_id,
                request_id=request_id,
                field_id=seed.fields[label],
                db=db,
                current_user=user,
                access=ProspectAccess(True, False, frozenset(roles)),
            )
        return response, audit

    async def test_an_applicants_files_reach_the_interview_page(self, db_session, mail):
        seed, token = await self._follow_up(db_session, mail)
        await FollowUpFormService(db_session).submit(
            token, follow_up._answers(seed, Licence=_file(), Signature=SIGNATURE)
        )
        request = await follow_up._request(db_session, seed)
        request_id = str(request.id)

        result = await FollowUpFormService(db_session).submitted_answers(
            seed.prospect_id, request_id, seed.org_id
        )
        shown = {
            a["label"]: (a["answer"], a["has_file"])
            for a in result["answers"]
            if a["label"] in ("Licence", "Signature", "Why now?")
        }
        assert shown == {
            "Licence": ("O'Brien résumé.pdf", True),
            "Signature": ("Signed", True),
            "Why now?": ("I moved to the district.", False),
        }

        licence, audit = await self._download(db_session, seed, request_id, "Licence")
        assert licence.status_code == 200
        audit.assert_not_awaited()
        with pytest.raises(HTTPException) as refused:
            await self._download(db_session, seed, request_id, "Signature")
        assert refused.value.status_code == 403
        signed, audit = await self._download(
            db_session, seed, request_id, "Signature", roles={"interviewer"}
        )
        assert signed.media_type == "image/png"
        assert audit.await_args.kwargs["event_data"]["via"] == "interviewer_assignment"

    async def test_every_file_is_scanned_before_anything_is_written(
        self, db_session, mail, uploads
    ):
        """A detection commits its security alert, so one found once the
        applicant's record has changed would commit that change with it."""
        seed, token = await self._follow_up(db_session, mail)
        letter = FormField(
            form_id=seed.form_id,
            label="Letter",
            field_type=FieldType.FILE,
            sort_order=len(seed.fields),
        )
        db_session.add(letter)
        await db_session.commit()
        seed.fields["Letter"] = str(letter.id)
        flagged = PDF + b"flagged"

        async def scan(content: bytes) -> ScanResult:
            return ScanResult(content == flagged, "Eicar")

        with (
            patch.object(upload_scanning, "is_malware_scan_enabled", return_value=True),
            patch.object(upload_scanning, "scan_bytes", scan),
            pytest.raises(FollowUpFormError, match="'Letter'.*malicious"),
        ):
            await FollowUpFormService(db_session).submit(
                token,
                follow_up._answers(
                    seed,
                    Phone="703-555-0142",
                    Licence=_file(),
                    Signature=SIGNATURE,
                    Letter=_file(flagged),
                ),
            )
        await db_session.rollback()

        assert (await follow_up._prospect(db_session, seed)).phone != "703-555-0142"
        assert (await follow_up._request(db_session, seed)).submitted_at is None
        assert _files_on_disk(uploads) == 0
        filed = select(func.count(Document.id)).where(
            Document.organization_id == seed.org_id,
            Document.source_type == FORM_DOCUMENT_SOURCE_TYPE,
        )
        assert await db_session.scalar(filed) == 0

    async def test_a_draft_does_not_keep_a_cut_off_file(self, db_session, mail):
        seed, token = await self._follow_up(db_session, mail)
        service = FollowUpFormService(db_session)
        await service.save_draft(
            token, {seed.fields["Licence"]: _file(), seed.fields["Phone"]: "555"}
        )
        request = await follow_up._request(db_session, seed)
        assert request.draft_data == {seed.fields["Phone"]: "555"}

    async def test_a_bad_follow_up_file_names_its_question(self, db_session, mail):
        seed, token = await self._follow_up(db_session, mail)
        with pytest.raises(FollowUpFormError, match="'Licence' could not be read"):
            await FollowUpFormService(db_session).submit(
                token, follow_up._answers(seed, Licence="nope")
            )

    async def test_purging_the_applicant_deletes_the_files(self, db_session, mail):
        seed, token = await self._follow_up(db_session, mail)
        await FollowUpFormService(db_session).submit(
            token, follow_up._answers(seed, Licence=_file())
        )
        submission_id = (await follow_up._request(db_session, seed)).submission_id
        assert len(await _documents(db_session, submission_id)) == 1
        prospect = await follow_up._prospect(db_session, seed)
        prospect.status = ProspectStatus.INACTIVE
        pipeline_id = str(prospect.pipeline_id)
        await db_session.commit()

        await MembershipPipelineService(db_session).purge_inactive_prospects(
            pipeline_id, seed.org_id, [seed.prospect_id]
        )

        assert await _documents(db_session, submission_id) == {}

    async def test_outreach_feedback_stores_a_file_too(self, db_session):
        org, _officer = await outreach._org(db_session)
        form, rating, _why, note = await outreach._own_form(db_session, org)
        note.field_type = FieldType.FILE
        await db_session.flush()
        await outreach._use(db_session, org, form, rating)
        event_request, token = await outreach._request(db_session, org)

        await OutreachFeedbackService(db_session).submit(
            token, {str(rating.id): "5", str(note.id): _file()}
        )

        stored = await db_session.scalar(
            select(EventRequestFeedback.form_submission_id).where(
                EventRequestFeedback.request_id == event_request.id
            )
        )
        assert list(await _documents(db_session, stored)) == ["Anything else?"]
        response = await OutreachFeedbackService(db_session).for_request(
            str(org.id), str(event_request.id)
        )
        assert response["answers"][-1] == {
            "question": "Anything else?",
            "answer": "O'Brien résumé.pdf",
        }
