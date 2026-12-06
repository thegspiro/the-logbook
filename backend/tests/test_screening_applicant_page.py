"""The physicals page by an applicant's private link (owner, 2026-12-05).

An applicant with a scheduled screening is emailed a link that opens the page
and downloads its forms, and nothing else. It stops working when they leave
the pipeline, when it expires, or when the department switches the module
off; and it shows forms only while the folder is still open to every member.
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException, Response
from sqlalchemy import text

from app.api.public import screening_info as ep
from app.models.document import (
    MEDICAL_SCREENING_FOLDER_SLUG,
    Document,
    DocumentFolder,
    DocumentStatus,
    DocumentType,
    FolderVisibility,
    system_folder_fields,
)
from app.models.medical_screening import (
    ScreeningInfoPage,
    ScreeningRecord,
    ScreeningStatus,
    ScreeningType,
)
from app.models.membership_pipeline import ProspectiveMember, ProspectStatus
from app.services import file_storage_service
from app.services import screening_info_links as links
from app.services.screening_schedule_notice_service import (
    NoticeOutcome,
    ScreeningScheduleNotices,
)

pytestmark = pytest.mark.integration

TODAY = date(2026, 12, 2)


def _uid() -> str:
    return str(uuid.uuid4())


async def _org(db, module_on: bool = True) -> str:
    org_id = _uid()
    settings = {"modules": {"medical_screening": module_on, "_user_configured": True}}
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Dept', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"ap-{org_id[:8]}", "settings": json.dumps(settings)},
    )
    return org_id


async def _applicant(db, org_id, status=ProspectStatus.ACTIVE) -> ProspectiveMember:
    prospect = ProspectiveMember(
        id=_uid(),
        organization_id=org_id,
        first_name="Pat",
        last_name="Applicant",
        email=f"{uuid.uuid4().hex[:10]}@applicant.test",
        status=status,
    )
    db.add(prospect)
    await db.flush()
    return prospect


async def _forms_folder(db, org_id, **overrides) -> DocumentFolder:
    fields = system_folder_fields(MEDICAL_SCREENING_FOLDER_SLUG)
    fields.update(overrides)
    folder = DocumentFolder(id=_uid(), organization_id=org_id, **fields)
    db.add(folder)
    await db.flush()
    return folder


def _stored(tmp_path, org_id, name="history.pdf"):
    directory = tmp_path / org_id / "documents"
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / name
    path.write_bytes(b"%PDF-1.4 form")
    return path


async def _form(db, org_id, folder_id, path, status=DocumentStatus.ACTIVE) -> Document:
    document = Document(
        id=_uid(),
        organization_id=org_id,
        folder_id=folder_id,
        name="Medical History",
        file_name="medical-history.pdf",
        file_path=str(path),
        file_type="application/pdf",
        document_type=DocumentType.UPLOADED,
        status=status,
    )
    db.add(document)
    await db.flush()
    return document


async def _scene(db, tmp_path, monkeypatch, **folder_overrides):
    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    org_id = await _org(db)
    page_id = _uid()
    db.add(
        ScreeningInfoPage(
            id=page_id, organization_id=org_id, office_name="Northside Health"
        )
    )
    applicant = await _applicant(db, org_id)
    folder = await _forms_folder(db, org_id, **folder_overrides)
    form = await _form(db, org_id, folder.id, _stored(tmp_path, org_id))
    return SimpleNamespace(
        org_id=org_id,
        page_id=page_id,
        applicant=applicant,
        folder=folder,
        form=form,
        token=links.sign(org_id, applicant.id),
    )


async def _page(db, token):
    return await ep.get_applicant_info_page(response=Response(), token=token, db=db)


async def _refused(call) -> int:
    with pytest.raises(HTTPException) as refused:
        await call
    return refused.value.status_code


class TestThePage:
    async def test_a_live_link_opens_the_page_and_lists_the_forms(
        self, db_session, tmp_path, monkeypatch
    ):
        scene = await _scene(db_session, tmp_path, monkeypatch)

        page = await _page(db_session, scene.token)

        assert page.office_name == "Northside Health"
        assert [d.name for d in page.documents] == ["Medical History"]
        # The folder's id is a members' Documents detail, not the applicant's.
        assert page.documents_folder_id is None

    @pytest.mark.parametrize(
        "status",
        [
            ProspectStatus.WITHDRAWN,
            ProspectStatus.REJECTED,
            ProspectStatus.INACTIVE,
            ProspectStatus.TRANSFERRED,
        ],
    )
    async def test_it_stops_working_once_the_applicant_leaves(
        self, db_session, tmp_path, monkeypatch, status
    ):
        scene = await _scene(db_session, tmp_path, monkeypatch)
        scene.applicant.status = status
        await db_session.flush()

        assert await _refused(_page(db_session, scene.token)) == 404

    async def test_an_expired_link_is_refused(self, db_session, tmp_path, monkeypatch):
        scene = await _scene(db_session, tmp_path, monkeypatch)
        stale = links.sign(
            scene.org_id,
            scene.applicant.id,
            now=datetime.now(timezone.utc) - timedelta(days=91),
        )

        assert await _refused(_page(db_session, stale)) == 404

    async def test_a_link_naming_another_departments_applicant_is_refused(
        self, db_session, tmp_path, monkeypatch
    ):
        scene = await _scene(db_session, tmp_path, monkeypatch)
        other_org = await _org(db_session)
        crossed = links.sign(other_org, scene.applicant.id)

        assert await _refused(_page(db_session, crossed)) == 404

    async def test_nothing_opens_with_the_module_off(
        self, db_session, tmp_path, monkeypatch
    ):
        monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
        org_id = await _org(db_session, module_on=False)
        applicant = await _applicant(db_session, org_id)

        token = links.sign(org_id, applicant.id)

        assert await _refused(_page(db_session, token)) == 404

    async def test_a_formatted_page_reaches_the_applicant_formatted(
        self, db_session, tmp_path, monkeypatch
    ):
        scene = await _scene(db_session, tmp_path, monkeypatch)
        stored = await db_session.get(ScreeningInfoPage, scene.page_id)
        stored.content_format = "html"
        stored.preparation_instructions = "<p>Bring <strong>photo ID</strong>.</p>"
        await db_session.flush()

        page = await _page(db_session, scene.token)

        assert page.content_format == "html"
        assert page.preparation_instructions == stored.preparation_instructions

    async def test_a_restricted_forms_folder_shows_no_forms(
        self, db_session, tmp_path, monkeypatch
    ):
        scene = await _scene(
            db_session,
            tmp_path,
            monkeypatch,
            visibility=FolderVisibility.LEADERSHIP,
        )

        page = await _page(db_session, scene.token)

        assert page.documents == []


class TestTheForms:
    async def test_a_listed_form_downloads(self, db_session, tmp_path, monkeypatch):
        scene = await _scene(db_session, tmp_path, monkeypatch)

        served = await ep.download_applicant_form(
            token=scene.token, document_id=scene.form.id, db=db_session
        )

        assert served.path == scene.form.file_path
        assert served.headers["cache-control"] == "no-store"

    async def test_a_document_in_another_folder_is_refused(
        self, db_session, tmp_path, monkeypatch
    ):
        scene = await _scene(db_session, tmp_path, monkeypatch)
        elsewhere = DocumentFolder(
            id=_uid(), organization_id=scene.org_id, name="Leadership", slug="lead"
        )
        db_session.add(elsewhere)
        await db_session.flush()
        private = await _form(
            db_session,
            scene.org_id,
            elsewhere.id,
            _stored(tmp_path, scene.org_id, "private.pdf"),
        )

        assert (
            await _refused(
                ep.download_applicant_form(
                    token=scene.token, document_id=private.id, db=db_session
                )
            )
            == 404
        )

    async def test_an_archived_form_is_refused(self, db_session, tmp_path, monkeypatch):
        scene = await _scene(db_session, tmp_path, monkeypatch)
        scene.form.status = DocumentStatus.ARCHIVED
        await db_session.flush()

        assert (
            await _refused(
                ep.download_applicant_form(
                    token=scene.token, document_id=scene.form.id, db=db_session
                )
            )
            == 404
        )

    async def test_a_restricted_folder_serves_nothing(
        self, db_session, tmp_path, monkeypatch
    ):
        scene = await _scene(
            db_session, tmp_path, monkeypatch, allowed_roles=["position-x"]
        )

        assert (
            await _refused(
                ep.download_applicant_form(
                    token=scene.token, document_id=scene.form.id, db=db_session
                )
            )
            == 404
        )

    async def test_a_departed_applicants_link_serves_nothing(
        self, db_session, tmp_path, monkeypatch
    ):
        scene = await _scene(db_session, tmp_path, monkeypatch)
        scene.applicant.status = ProspectStatus.WITHDRAWN
        await db_session.flush()

        assert (
            await _refused(
                ep.download_applicant_form(
                    token=scene.token, document_id=scene.form.id, db=db_session
                )
            )
            == 404
        )


@pytest.fixture
def mailer(monkeypatch):
    send_email = AsyncMock(return_value=(1, 0))
    module = "app.services.screening_schedule_notice_service"
    monkeypatch.setattr(
        f"{module}.EmailService", lambda org: SimpleNamespace(send_email=send_email)
    )
    monkeypatch.setattr(f"{module}.org_today", lambda org: TODAY)
    return send_email


async def _scheduled_for(db, org_id, prospect_id) -> ScreeningRecord:
    record = ScreeningRecord(
        id=_uid(),
        organization_id=org_id,
        prospect_id=prospect_id,
        screening_type=ScreeningType.PHYSICAL_EXAM,
        status=ScreeningStatus.SCHEDULED,
        scheduled_date=TODAY + timedelta(days=10),
    )
    db.add(record)
    await db.commit()
    return record


class TestTheApplicantsEmail:
    async def test_an_applicant_is_emailed_their_private_link(self, db_session, mailer):
        org_id = await _org(db_session)
        applicant = await _applicant(db_session, org_id)
        record = await _scheduled_for(db_session, org_id, applicant.id)

        outcome = await ScreeningScheduleNotices(db_session).notify(record)

        assert outcome is NoticeOutcome.SENT
        kwargs = mailer.await_args.kwargs
        assert kwargs["to_emails"] == [applicant.email]
        assert "Hello Pat," in kwargs["text_body"]
        # The members' page needs a sign-in the applicant does not have.
        token = kwargs["text_body"].split("/physicals/", 1)[1].split()[0]
        claim = links.verify(token)
        assert claim is not None
        assert (claim.organization_id, claim.prospect_id) == (org_id, applicant.id)

    async def test_an_applicant_who_has_left_is_not_emailed(self, db_session, mailer):
        org_id = await _org(db_session)
        applicant = await _applicant(db_session, org_id, ProspectStatus.WITHDRAWN)
        record = await _scheduled_for(db_session, org_id, applicant.id)

        outcome = await ScreeningScheduleNotices(db_session).notify(record)

        assert outcome is NoticeOutcome.NO_MEMBER
        mailer.assert_not_awaited()


async def test_an_applicants_calendar_invite_links_to_their_private_page(
    db_session, mailer
):
    """The invite's link must open for someone with no account: the members'
    page needs a sign-in, so it carries the applicant's private link."""
    bodies = []

    async def send(**kwargs):
        bodies.extend(
            open(path, encoding="utf-8").read()
            for path in kwargs.get("attachment_paths") or []
        )
        return (1, 0)

    mailer.side_effect = send
    org_id = await _org(db_session)
    applicant = await _applicant(db_session, org_id)
    record = await _scheduled_for(db_session, org_id, applicant.id)

    await ScreeningScheduleNotices(db_session).notify(record)

    ics = bodies[0].replace("\r\n ", "")
    assert "/physicals/" in ics
    assert "/medical-screening/info" not in ics
