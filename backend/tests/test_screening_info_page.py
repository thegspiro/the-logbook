"""The physicals information page (owner decision 2026-12-02).

One page per department: the office where screenings take place, how to book
one, what to bring, an FAQ, and the forms in the Medical Screening documents
folder. Every member reads it; ``medical_screening.manage`` replaces it. The
files listed are only those the caller could open in Documents.
"""

import re
import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.api.v1.endpoints import medical_screening as ep
from app.models.audit import AuditLog
from app.models.document import (
    MEDICAL_SCREENING_FOLDER_SLUG,
    SYSTEM_FOLDERS,
    Document,
    DocumentFolder,
    DocumentStatus,
    DocumentType,
    system_folder_fields,
)
from app.models.email_template import EmailTemplate, EmailTemplateType
from app.schemas.medical_screening import (
    FAQ_MAX_ENTRIES,
    FAQ_QUESTION_MAX,
    INFO_RICH_MAX,
    INFO_TEXT_MAX,
    ScreeningInfoPageResponse,
    ScreeningInfoPageUpdate,
)
from app.services.email_template_service import (
    NO_TEMPLATE_COPY_TYPES,
    EmailTemplateService,
    is_never_copied,
    template_copies_apply,
)
from app.services.email_templates_medical_screening import (
    office_details,
    office_variables,
)
from app.services.screening_info_page_service import _stored_faq


def _caller(org_id, user_id, *grants):
    return SimpleNamespace(
        id=user_id,
        organization_id=org_id,
        username="caller",
        positions=[SimpleNamespace(permissions=list(grants))],
        roles=[SimpleNamespace(permissions=list(grants))],
        rank=None,
    )


@pytest.mark.unit
class TestThePageSchema:
    def test_blank_text_is_stored_as_null(self):
        data = ScreeningInfoPageUpdate(office_name="   ", hours="", city=" Anytown ")
        assert data.office_name is None
        assert data.hours is None
        assert data.city == "Anytown"

    def test_an_empty_faq_row_is_dropped(self):
        data = ScreeningInfoPageUpdate(
            faq_entries=[
                {"question": "Do I fast?", "answer": "Yes, 8 hours."},
                {"question": " ", "answer": ""},
            ]
        )
        assert [e.question for e in data.faq_entries] == ["Do I fast?"]

    def test_a_question_without_an_answer_is_refused(self):
        with pytest.raises(ValidationError):
            ScreeningInfoPageUpdate(faq_entries=[{"question": "Do I fast?"}])

    def test_too_many_faq_entries_are_refused(self):
        entries = [{"question": f"Q{i}", "answer": "A"} for i in range(51)]
        assert len(entries) > FAQ_MAX_ENTRIES
        with pytest.raises(ValidationError):
            ScreeningInfoPageUpdate(faq_entries=entries)

    @pytest.mark.parametrize(
        "email", ["not-an-email", "a@b", "x@y.com?cc=z@w.com", "<a@b.com>"]
    )
    def test_an_implausible_office_email_is_refused(self, email):
        with pytest.raises(ValidationError):
            ScreeningInfoPageUpdate(email=email)

    def test_a_plain_office_email_is_accepted(self):
        assert ScreeningInfoPageUpdate(email="clinic@example.org").email == (
            "clinic@example.org"
        )

    @pytest.mark.parametrize("email", ["o'brien@clinic.org", "a&b@clinic.org"])
    def test_an_address_with_an_apostrophe_or_ampersand_is_accepted(self, email):
        # Both are legal in the local part and carry no meaning in a mailto:
        # path; only "?" starts the header section a link could be bent with.
        assert ScreeningInfoPageUpdate(email=email).email == email


@pytest.mark.unit
class TestFormattedText:
    """content_format="html": the server cleans the editor's subset on write."""

    def test_disallowed_markup_is_removed_and_the_words_kept(self):
        data = ScreeningInfoPageUpdate(
            content_format="html",
            preparation_instructions=(
                "<p>Bring <strong>photo ID</strong></p>"
                "<script>steal()</script>"
                '<p><a href="javascript:alert(1)">click</a> '
                '<a href="https://example.org/forms">forms</a></p>'
                '<img src="https://evil.example/x.png">'
            ),
        )
        cleaned = data.preparation_instructions or ""
        assert "<strong>photo ID</strong>" in cleaned
        assert "script" not in cleaned
        assert "steal" not in cleaned
        assert "javascript" not in cleaned
        assert "<img" not in cleaned
        assert 'href="https://example.org/forms"' in cleaned

    def test_faq_answers_are_cleaned_too(self):
        data = ScreeningInfoPageUpdate(
            content_format="html",
            faq_entries=[
                {"question": "Fast?", "answer": "<p>Yes</p><script>x()</script>"}
            ],
        )
        assert data.faq_entries[0].answer == "<p>Yes</p>"

    def test_an_empty_editor_paragraph_is_stored_as_null(self):
        data = ScreeningInfoPageUpdate(
            content_format="html", general_information="<p></p>"
        )
        assert data.general_information is None

    def test_an_answer_with_no_words_is_refused(self):
        with pytest.raises(ValidationError, match="Question 1 needs an answer"):
            ScreeningInfoPageUpdate(
                content_format="html",
                faq_entries=[{"question": "Fast?", "answer": "<p> </p>"}],
            )

    def test_the_word_limit_counts_words_not_markup(self):
        words = "x" * (INFO_TEXT_MAX - 10)
        # Markup pushes the stored length over INFO_TEXT_MAX; the words do not.
        data = ScreeningInfoPageUpdate(
            content_format="html",
            scheduling_instructions=f"<p><strong>{words}</strong></p>" + "<p></p>" * 50,
        )
        assert words in (data.scheduling_instructions or "")
        with pytest.raises(ValidationError, match="too long"):
            ScreeningInfoPageUpdate(
                content_format="html",
                scheduling_instructions=f"<p>{'x' * (INFO_TEXT_MAX + 1)}</p>",
            )

    def test_plain_text_is_stored_as_typed(self):
        data = ScreeningInfoPageUpdate(preparation_instructions="Bring <ID> & glasses")
        assert data.content_format == "text"
        assert data.preparation_instructions == "Bring <ID> & glasses"


@pytest.mark.unit
class TestTheStoredFaq:
    def test_an_oversized_stored_entry_does_not_fail_the_page(self):
        stored = [
            {"question": "Q" * (FAQ_QUESTION_MAX + 1), "answer": "A"},
            # A formatted answer carries markup, so the stored bound is
            # INFO_RICH_MAX; only past that is an entry over the response's
            # limit.
            {"question": "Do I fast?", "answer": "A" * (INFO_RICH_MAX + 1)},
            {"question": "Bring ID?", "answer": "Yes."},
        ]

        page = ScreeningInfoPageResponse(
            is_configured=True, faq_entries=_stored_faq(stored)
        )

        assert [(e.question, e.answer) for e in page.faq_entries] == [
            ("Bring ID?", "Yes.")
        ]


@pytest.mark.unit
class TestTheOfficeBlock:
    def test_no_office_means_an_empty_block(self):
        assert office_details({}) == ("", "")
        assert office_details(None) == ("", "")

    def test_values_are_escaped(self):
        html, text = office_details({"office_name": "<script>x</script>"})
        assert "<script>" not in html
        assert "&lt;script&gt;" in html
        assert "<script>x</script>" in text

    def test_the_address_is_one_line_as_a_variable(self):
        variables = office_variables(
            {
                "address_line1": "1 Main St",
                "city": "Anytown",
                "state": "CA",
                "zip_code": "90210",
            }
        )
        assert variables["office_address"] == "1 Main St, Anytown, CA 90210"


@pytest.mark.unit
class TestTheEmailIsNeverCopied:
    def test_the_send_layer_refuses_copies(self):
        assert EmailTemplateType.SCREENING_SCHEDULED in NO_TEMPLATE_COPY_TYPES
        assert template_copies_apply(EmailTemplateType.SCREENING_SCHEDULED) is False

    def test_the_editor_is_told_to_offer_none(self):
        assert is_never_copied(EmailTemplateType.SCREENING_SCHEDULED) is True
        assert is_never_copied(EmailTemplateType.PASSWORD_RESET) is True
        # Waiver emails mail their own copies, so their CC fields stay live.
        assert is_never_copied(EmailTemplateType.SESSION_WAIVER_REQUESTED) is False
        assert is_never_copied(EmailTemplateType.CERT_EXPIRATION) is False

    def test_the_default_renders_with_its_samples(self):
        # render_default reads no rows, so no session is needed.
        subject, html, text = EmailTemplateService(MagicMock()).render_default(
            EmailTemplateType.SCREENING_SCHEDULED,
            {
                "recipient_name": "Alex",
                "screening_name": "Annual Physical",
                "scheduled_date": "January 12, 2027",
                "office_details_html": "",
                "office_details_text": "",
                "info_url": "https://example.org/medical-screening/info",
            },
        )
        assert subject == "Your appointment is scheduled for January 12, 2027"
        assert "Annual Physical" in html
        # Only the organization's own variables are left, because no
        # organization was passed; every variable this template adds is filled.
        leftover = set(re.findall(r"\{\{\s*(\w+)\s*\}\}", html + (text or "")))
        assert leftover <= {"organization_name"}


@pytest.mark.unit
class TestTheDocumentsFolder:
    def test_it_is_a_library_folder_every_member_reads(self):
        roots = {folder["slug"]: folder for folder in SYSTEM_FOLDERS}
        assert MEDICAL_SCREENING_FOLDER_SLUG in roots
        fields = system_folder_fields(MEDICAL_SCREENING_FOLDER_SLUG)
        assert fields["required_permissions"] is None
        assert fields["is_system"] is True


# --- Against the database ---------------------------------------------------


@pytest.fixture
async def scene(db_session, setup_org_and_admin):
    org_id, officer_id = setup_org_and_admin
    return SimpleNamespace(
        org_id=org_id,
        officer=_caller(org_id, officer_id, "medical_screening.manage"),
        member=_caller(org_id, officer_id, "documents.view"),
        no_documents=_caller(org_id, officer_id),
    )


async def _folder(db, org_id, *, system=True, slug=MEDICAL_SCREENING_FOLDER_SLUG):
    fields = (
        system_folder_fields(MEDICAL_SCREENING_FOLDER_SLUG)
        if system
        else {"name": "Medical Screening", "slug": slug, "is_system": False}
    )
    folder = DocumentFolder(id=str(uuid.uuid4()), organization_id=org_id, **fields)
    db.add(folder)
    await db.flush()
    return folder


def _doc(org_id, folder_id, name, status=DocumentStatus.ACTIVE):
    return Document(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        folder_id=folder_id,
        name=name,
        file_name=f"{name}.pdf",
        file_type="application/pdf",
        document_type=DocumentType.UPLOADED,
        status=status,
    )


@pytest.mark.integration
class TestReadingAndSavingThePage:
    async def test_before_any_save_the_page_is_unconfigured(self, db_session, scene):
        page = await ep.get_info_page(db=db_session, current_user=scene.member)
        assert page.is_configured is False
        assert page.office_name is None
        assert page.faq_entries == []

    async def test_an_officer_saves_it_and_a_member_reads_it(self, db_session, scene):
        await ep.update_info_page(
            data=ScreeningInfoPageUpdate(
                office_name="Northside Occupational Health",
                phone="555-0100",
                preparation_instructions="Bring photo ID.",
                faq_entries=[{"question": "Do I fast?", "answer": "8 hours."}],
            ),
            db=db_session,
            current_user=scene.officer,
        )

        page = await ep.get_info_page(db=db_session, current_user=scene.member)

        assert page.is_configured is True
        assert page.office_name == "Northside Occupational Health"
        assert page.preparation_instructions == "Bring photo ID."
        assert [e.answer for e in page.faq_entries] == ["8 hours."]

    async def test_a_save_replaces_the_page_so_a_cleared_field_is_cleared(
        self, db_session, scene
    ):
        await ep.update_info_page(
            data=ScreeningInfoPageUpdate(office_name="Old Clinic", phone="555-0100"),
            db=db_session,
            current_user=scene.officer,
        )
        await ep.update_info_page(
            data=ScreeningInfoPageUpdate(office_name="New Clinic", phone=""),
            db=db_session,
            current_user=scene.officer,
        )

        page = await ep.get_info_page(db=db_session, current_user=scene.member)
        assert page.office_name == "New Clinic"
        assert page.phone is None

    async def test_a_formatted_page_is_saved_cleaned_and_read_as_html(
        self, db_session, scene
    ):
        await ep.update_info_page(
            data=ScreeningInfoPageUpdate(
                content_format="html",
                preparation_instructions=(
                    "<ul><li>Photo ID</li><li>Glasses</li></ul><script>x()</script>"
                ),
            ),
            db=db_session,
            current_user=scene.officer,
        )

        page = await ep.get_info_page(db=db_session, current_user=scene.member)

        assert page.content_format == "html"
        assert page.preparation_instructions == (
            "<ul><li>Photo ID</li><li>Glasses</li></ul>"
        )

    async def test_a_page_never_formatted_reads_as_text(self, db_session, scene):
        await ep.update_info_page(
            data=ScreeningInfoPageUpdate(office_name="Clinic"),
            db=db_session,
            current_user=scene.officer,
        )

        page = await ep.get_info_page(db=db_session, current_user=scene.member)

        assert page.content_format == "text"

    async def test_saving_is_audited(self, db_session, scene):
        await ep.update_info_page(
            data=ScreeningInfoPageUpdate(office_name="Clinic"),
            db=db_session,
            current_user=scene.officer,
        )
        rows = await db_session.execute(
            select(AuditLog).where(
                AuditLog.event_type == "medical_screening.info_page_updated",
                AuditLog.user_id == str(scene.officer.id),
            )
        )
        assert rows.scalars().first() is not None


@pytest.mark.integration
class TestTheListedFiles:
    async def test_a_member_with_documents_view_sees_the_active_forms(
        self, db_session, scene
    ):
        folder = await _folder(db_session, scene.org_id)
        db_session.add_all(
            [
                _doc(scene.org_id, folder.id, "Medical History Form"),
                _doc(scene.org_id, folder.id, "Consent"),
                _doc(
                    scene.org_id, folder.id, "Old Form", status=DocumentStatus.ARCHIVED
                ),
            ]
        )
        await db_session.flush()

        page = await ep.get_info_page(db=db_session, current_user=scene.member)

        assert [d.name for d in page.documents] == ["Consent", "Medical History Form"]
        assert page.documents_folder_id == str(folder.id)

    async def test_a_caller_without_documents_view_sees_no_files(
        self, db_session, scene
    ):
        folder = await _folder(db_session, scene.org_id)
        db_session.add(_doc(scene.org_id, folder.id, "Medical History Form"))
        await db_session.flush()

        page = await ep.get_info_page(db=db_session, current_user=scene.no_documents)

        assert page.documents == []
        assert page.documents_folder_id is None

    async def test_a_member_made_folder_sharing_the_slug_is_not_listed(
        self, db_session, scene
    ):
        folder = await _folder(db_session, scene.org_id, system=False)
        db_session.add(_doc(scene.org_id, folder.id, "Somebody's upload"))
        await db_session.flush()

        page = await ep.get_info_page(db=db_session, current_user=scene.member)

        assert page.documents == []


@pytest.mark.integration
class TestTheTemplateRefusesCopies:
    async def test_an_update_adding_a_cc_is_refused(self, db_session, scene):
        template = EmailTemplate(
            id=str(uuid.uuid4()),
            organization_id=scene.org_id,
            template_type=EmailTemplateType.SCREENING_SCHEDULED,
            name="Medical Screening Scheduled",
            subject="Scheduled",
            html_body="<p>x</p>",
            is_active=True,
        )
        db_session.add(template)
        await db_session.flush()

        with pytest.raises(ValueError, match="cannot be copied"):
            await EmailTemplateService(db_session).update_template(
                template.id, scene.org_id, default_cc=["chief@test.com"]
            )

    async def test_an_update_leaving_copies_empty_is_accepted(self, db_session, scene):
        template = EmailTemplate(
            id=str(uuid.uuid4()),
            organization_id=scene.org_id,
            template_type=EmailTemplateType.SCREENING_SCHEDULED,
            name="Medical Screening Scheduled",
            subject="Scheduled",
            html_body="<p>x</p>",
            is_active=True,
        )
        db_session.add(template)
        await db_session.flush()

        updated = await EmailTemplateService(db_session).update_template(
            template.id, scene.org_id, subject="Booked", default_cc=[]
        )
        assert updated is not None
        assert updated.subject == "Booked"
