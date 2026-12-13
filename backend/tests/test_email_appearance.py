"""The department's choice of light/dark for its outgoing mail.

By default a message carries a ``prefers-color-scheme: dark`` stylesheet, so
each reader's device or mail app picks the rendering. A department that sets
"Always light" gets the light rendering only, on every path: both
``EmailService`` send paths and the template preview.
"""

import email
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from pydantic import ValidationError

from app.api.v1.endpoints import email_templates
from app.schemas.email_template import EmailAppearance
from app.services.email_service import EmailService
from app.services.email_theme import (
    apply_email_appearance,
    build_email_document,
    read_email_appearance,
)

pytestmark = pytest.mark.unit

_SMTP = {
    "enabled": True,
    "platform": "selfhosted",
    "smtp_host": "mail.dept.example",
    "from_email": "noreply@dept.example",
    "smtp_user": "noreply@dept.example",
    "smtp_password": "secret",
}


def _org(appearance=None):
    settings = {"email_service": _SMTP}
    if appearance is not None:
        settings["email_appearance"] = appearance
    return SimpleNamespace(
        id="org-1", name="Test FD", email="office@dept.example", settings=settings
    )


def _document() -> str:
    return build_email_document("Drill", '<div class="content"><p>Drill</p></div>')


class TestReadingTheSetting:
    def test_no_choice_follows_the_reader(self):
        assert read_email_appearance(_org()) == "auto"

    def test_light_is_read(self):
        assert read_email_appearance(_org("light")) == "light"

    @pytest.mark.parametrize("junk", ["dark", "", 1, ["light"], None])
    def test_anything_else_follows_the_reader(self, junk):
        assert read_email_appearance(_org(junk)) == "auto"

    def test_no_organization_follows_the_reader(self):
        assert read_email_appearance(None) == "auto"


class TestApplyingIt:
    def test_auto_leaves_the_dark_rendering_in(self):
        html = _document()
        assert apply_email_appearance(html, "auto") == html
        assert "prefers-color-scheme: dark" in html

    def test_light_removes_the_dark_rendering(self):
        html = apply_email_appearance(_document(), "light")

        assert "prefers-color-scheme" not in html
        assert 'content="light only"' in html
        assert "light dark" not in html
        # The light stylesheet the inliner reads is untouched.
        assert ".content" in html

    def test_a_stylesheet_without_a_dark_block_is_unchanged(self):
        html = build_email_document("Drill", "<p>Drill</p>", "p { color: red; }")
        assert apply_email_appearance(html, "light") == html


class TestSending:
    def test_batch_message_follows_the_reader_by_default(self):
        built = EmailService(_org()).build_batch_message(
            to_email="member@dept.example", subject="Drill", html_body=_document()
        )
        assert "prefers-color-scheme: dark" in built.html_body

    def test_batch_message_is_light_only_when_set(self):
        built = EmailService(_org("light")).build_batch_message(
            to_email="member@dept.example", subject="Drill", html_body=_document()
        )
        assert "prefers-color-scheme" not in built.html_body
        assert 'content="light only"' in built.html_body

    async def test_send_email_is_light_only_when_set(self):
        service = EmailService(_org("light"))
        with patch.object(service, "_smtp_send") as smtp:
            sent, failed = await service.send_email(
                to_emails=["member@dept.example"],
                subject="Drill",
                html_body=_document(),
            )

        assert (sent, failed) == (1, 0)
        message = email.message_from_string(smtp.call_args.args[1])
        html = next(
            part.get_payload(decode=True).decode()
            for part in message.walk()
            if part.get_content_type() == "text/html"
        )
        assert "prefers-color-scheme" not in html
        assert 'content="light only"' in html


class TestTheSetting:
    def test_only_the_two_choices_are_accepted(self):
        with pytest.raises(ValidationError):
            EmailAppearance(appearance="dark")

    async def test_saving_stores_the_choice_and_audits_it(self, monkeypatch):
        org = _org()
        db = MagicMock()
        db.commit = AsyncMock()
        audit = AsyncMock()
        monkeypatch.setattr(email_templates, "log_audit_event", audit)
        monkeypatch.setattr(email_templates, "_locked_org", AsyncMock(return_value=org))
        user = SimpleNamespace(id="user-1", username="admin", organization_id="org-1")

        result = await email_templates.update_email_appearance(
            EmailAppearance(appearance="light"), db=db, current_user=user
        )

        assert result.appearance == "light"
        assert org.settings["email_appearance"] == "light"
        # The rest of the settings JSON survives the write.
        assert org.settings["email_service"] == _SMTP
        db.commit.assert_awaited_once()
        assert audit.await_args.kwargs["event_data"] == {
            "before": "auto",
            "after": "light",
        }


class TestTheExternalApprovalEmail:
    """Sent with no organization, so it applies the choice itself."""

    async def _sent_html(self, appearance):
        from app.services.finance_service import FinanceService

        db = MagicMock()
        db.get = AsyncMock(return_value=_org(appearance))
        service = FinanceService(db)
        service.approval_subject = AsyncMock(return_value=None)
        send = AsyncMock(return_value=(1, 0))
        with patch("app.services.email_service.EmailService.send_email", send):
            delivered = await service._deliver_approval_email(
                SimpleNamespace(id="rec-1", entity_type="x", entity_id="y"),
                SimpleNamespace(name="Board"),
                "org-1",
                "board@example.com",
                "token",
            )
        assert delivered is True
        return send.await_args.kwargs["html_body"]

    async def test_it_follows_the_reader_by_default(self):
        assert "prefers-color-scheme: dark" in await self._sent_html(None)

    async def test_it_is_light_only_when_set(self):
        html = await self._sent_html("light")
        assert "prefers-color-scheme" not in html
        assert 'content="light only"' in html
