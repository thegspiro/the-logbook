"""Faults found reading the email senders against what their screens say."""

import smtplib
import socket
from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

import pytest

from app.api.v1.email_test_helper import test_smtp_connection as smtp_check
from app.models.email_template import EmailTemplateType
from app.schemas.email_template import EmailTemplateUpdate
from app.services.email_service import EmailService
from app.services.email_template_service import SAMPLE_CONTEXT

pytestmark = pytest.mark.unit


class TestSendersFileUnderTheirTemplate:
    """Copies, sent counts and the Recipients link all look up the template type."""

    async def test_training_approval(self) -> None:
        service = EmailService(None)
        with patch.object(service, "send_email", AsyncMock(return_value=(1, 0))) as m:
            await service.send_training_approval_request(
                to_emails=["officer@dept.example"],
                event_title="Pump drill",
                course_name="Pumps",
                event_date=datetime(2026, 11, 20, 19, 0, tzinfo=timezone.utc),
                approval_url="https://logbook.dept.example/training/approve/t",
                attendee_count=1,
                approval_deadline=datetime(2026, 11, 27, tzinfo=timezone.utc),
            )
        assert (
            m.await_args.kwargs["template_type"]
            == EmailTemplateType.TRAINING_APPROVAL.value
        )

    async def test_it_password_notification(self) -> None:
        service = EmailService(None)
        with patch.object(service, "send_email", AsyncMock(return_value=(1, 0))) as m:
            await service.send_it_password_reset_notification(
                to_emails=["it@dept.example"],
                user_email="member@dept.example",
                user_name="Alex Member",
                organization_name="Station 12",
            )
        assert (
            m.await_args.kwargs["template_type"]
            == EmailTemplateType.IT_PASSWORD_NOTIFICATION.value
        )


class TestPreviewSamples:
    def test_no_sample_shows_an_unfilled_style_name(self) -> None:
        unfilled = [
            (template, name)
            for template, context in SAMPLE_CONTEXT.items()
            for name, value in context.items()
            if "_STYLE}" in str(value)
        ]
        assert unfilled == []

    def test_the_approval_deadline_carries_a_time_as_the_real_one_does(self) -> None:
        sample = SAMPLE_CONTEXT["training_approval"]["approval_deadline"]
        datetime.strptime(sample, "%B %d, %Y at %I:%M %p")


CONFIG = {
    "smtpHost": "mail.dept.example",
    "smtpPort": 587,
    "smtpEncryption": "tls",
    "fromEmail": "logbook@dept.example",
}


class TestConnectionTestSaysWhatWentWrong:
    """smtplib lets the socket's own OSError through, so it needs its own reply."""

    @pytest.mark.parametrize(
        ("error", "expected"),
        [
            (
                ConnectionRefusedError(111, "Connection refused"),
                "Cannot connect to mail server at mail.dept.example:587.",
            ),
            (
                socket.gaierror(-2, "Name or service not known"),
                "Server address 'mail.dept.example' could not be found.",
            ),
            (
                socket.gaierror(-3, "Temporary failure in name resolution"),
                "Server address 'mail.dept.example' could not be found.",
            ),
        ],
    )
    def test_socket_errors(self, error: OSError, expected: str) -> None:
        with patch.object(smtplib, "SMTP", side_effect=error):
            success, message, _ = smtp_check(dict(CONFIG))
        assert not success
        assert message.startswith(expected)
        assert "Unexpected" not in message


class TestBodyFitsItsColumn:
    @pytest.mark.parametrize("field", ["html_body", "text_body"])
    def test_a_body_too_long_to_store_is_refused(self, field: str) -> None:
        # MySQL TEXT holds 65,535 bytes, and each of these takes two.
        with pytest.raises(ValueError, match="too long"):
            EmailTemplateUpdate(**{field: "é" * 32768})
        EmailTemplateUpdate(**{field: "é" * 32767})
