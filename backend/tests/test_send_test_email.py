"""A template's test send is sent the way the real notice is.

The test send rendered the template but never attached its files, so a
department checking its welcome email with a handbook attached saw a message
without one and could not tell whether the attachment would arrive.
"""

import os
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.api.v1.endpoints.message_history import send_test_email
from app.models.email_template import EmailTemplateType
from app.schemas.email_template import SendTestEmailRequest
from app.services import file_storage_service
from app.services.email_template_service import OFFICE_VARIABLE_NAMES, SAMPLE_CONTEXT

pytestmark = pytest.mark.unit


def _result(value):
    result = MagicMock()
    result.scalar_one_or_none.return_value = value
    return result


def _template(allow_attachments, attachments, template_type=EmailTemplateType.WELCOME):
    return SimpleNamespace(
        id="tpl-1",
        template_type=template_type,
        allow_attachments=allow_attachments,
        attachments=attachments,
    )


async def _send(template, can_send=True, to_email=""):
    org = SimpleNamespace(id="org-1", name="Station 12")
    history = SimpleNamespace(id="hist-1")
    db = MagicMock()
    db.execute = AsyncMock(
        side_effect=[_result(org), _result(template), _result(history)]
    )
    db.commit = AsyncMock()

    email_service = MagicMock()
    email_service.send_email = AsyncMock(return_value=(1, 0))
    email_service.last_message_history_id = "hist-1"
    email_service.can_send = can_send

    user = SimpleNamespace(
        organization_id="org-1",
        id="user-1",
        email="chief@station12.org",
        first_name="Jordan",
        last_name="Reyes",
        username="jreyes",
    )
    with (
        patch(
            "app.api.v1.endpoints.message_history.EmailService",
            return_value=email_service,
        ),
        patch(
            "app.api.v1.endpoints.message_history.OfficerService.overlay_preview_context",
            new=AsyncMock(),
        ),
        patch(
            "app.services.email_template_service.EmailTemplateService.render",
            return_value=("Welcome", "<p>Welcome</p>", "Welcome"),
        ) as render,
        patch(
            "app.services.email_test_records.real_record_context",
            new=AsyncMock(
                side_effect=lambda _db, ttype, _org: (
                    {"event_title": "Pump Ops Drill"}
                    if ttype == "event_reminder"
                    else {}
                )
            ),
        ),
    ):
        await send_test_email(
            SendTestEmailRequest(template_id="tpl-1", to_email=to_email),
            db=db,
            current_user=user,
        )
    return email_service.send_email.await_args.kwargs, render.call_args.args[1]


def _stored(org, name):
    return os.path.join(
        file_storage_service.UPLOADS_ROOT, org, "email-attachments", "tpl-1", name
    )


async def test_the_templates_attachments_ride_along():
    kwargs, _ = await _send(
        _template(
            True,
            [
                SimpleNamespace(
                    id="a",
                    filename="Handbook.pdf",
                    storage_path=_stored("org-1", "handbook.pdf"),
                ),
                SimpleNamespace(
                    id="b", filename="SOP.pdf", storage_path=_stored("org-1", "sop.pdf")
                ),
            ],
        )
    )
    # Sent under the name the uploader gave it, not the UUID it is stored as.
    assert kwargs["attachment_paths"] == [
        (os.path.realpath(_stored("org-1", "handbook.pdf")), "Handbook.pdf"),
        (os.path.realpath(_stored("org-1", "sop.pdf")), "SOP.pdf"),
    ]
    assert kwargs["subject"] == "[TEST] Welcome"


async def test_a_file_outside_the_departments_storage_is_not_attached():
    """A stored path is only sent when it is inside the sender's own
    organization's attachment storage."""
    kwargs, _ = await _send(
        _template(
            True,
            [
                SimpleNamespace(
                    id="a",
                    filename="Handbook.pdf",
                    storage_path=_stored("org-1", "handbook.pdf"),
                ),
                SimpleNamespace(
                    id="b",
                    filename="Theirs.pdf",
                    storage_path=_stored("org-2", "theirs.pdf"),
                ),
                SimpleNamespace(id="c", filename="p", storage_path="/etc/passwd"),
            ],
        )
    )
    assert kwargs["attachment_paths"] == [
        (os.path.realpath(_stored("org-1", "handbook.pdf")), "Handbook.pdf")
    ]


async def test_files_on_a_template_with_attachments_switched_off_are_not_sent():
    """The real send ignores them in that case, so the test does too."""
    kwargs, _ = await _send(
        _template(False, [SimpleNamespace(storage_path="/data/attachments/a.pdf")])
    )
    assert kwargs["attachment_paths"] is None


async def test_a_template_without_attachments_sends_none():
    kwargs, _ = await _send(_template(True, []))
    assert kwargs["attachment_paths"] is None


async def test_the_welcome_test_is_addressed_to_the_admin_sending_it():
    _, context = await _send(_template(True, []))
    assert context["first_name"] == "Jordan"
    assert context["username"] == "jreyes"


async def test_an_event_reminder_test_uses_the_departments_next_event():
    _, context = await _send(
        _template(False, [], template_type=EmailTemplateType.EVENT_REMINDER)
    )
    assert context["event_title"] == "Pump Ops Drill"
    # Still addressed to the admin; the record fills only the event.
    assert context["recipient_name"] == "Jordan Reyes"


@pytest.mark.parametrize("own", ["chief@station12.org", " Chief@Station12.ORG "])
async def test_the_admins_own_address_typed_out_still_gets_real_records(own):
    attachment = SimpleNamespace(
        id="a", filename="SOP.pdf", storage_path=_stored("org-1", "sop.pdf")
    )
    kwargs, context = await _send(
        _template(True, [attachment], template_type=EmailTemplateType.EVENT_REMINDER),
        to_email=own,
    )
    assert context["event_title"] == "Pump Ops Drill"
    assert len(kwargs["attachment_paths"]) == 1
    # A look-alike must not receive them, so the address on file is used.
    assert kwargs["to_emails"] == ["chief@station12.org"]


async def test_a_test_to_another_address_carries_sample_data_only():
    """Any address can be typed, so the department's next event, its officers
    and the template's files go only to the admin who asked (MSG2-23)."""
    attachment = SimpleNamespace(
        id="a", filename="SOP.pdf", storage_path=_stored("org-1", "sop.pdf")
    )
    kwargs, context = await _send(
        _template(True, [attachment], template_type=EmailTemplateType.EVENT_REMINDER),
        to_email="someone@elsewhere.example",
    )
    assert kwargs["to_emails"] == ["someone@elsewhere.example"]
    assert kwargs["attachment_paths"] is None
    sample = SAMPLE_CONTEXT["event_reminder"]
    assert context["event_title"] == sample["event_title"]
    assert context["recipient_name"] == sample["recipient_name"]


async def test_the_officers_are_samples_for_a_type_with_no_sample_data():
    """The renderer fills a missing officer from the live directory, so every
    officer variable is given a sample value."""
    _, context = await _send(
        _template(False, [], template_type="a_type_with_no_samples"),
        to_email="someone@elsewhere.example",
    )
    assert context["chief_name"] == "Robert Hayes"
    assert OFFICE_VARIABLE_NAMES <= context.keys()


async def test_a_test_send_with_email_switched_off_says_so():
    """W57: with email off the send is skipped and writes no history, which
    used to come back as a 500 saying "Email sent but failed to log history"."""
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as refused:
        await _send(_template(False, []), can_send=False)

    assert refused.value.status_code == 400
    assert "Email is not set up on this server" in refused.value.detail
