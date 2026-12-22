"""
Tests for security-notification dispatch.

Verifies that a request queues both the in-app notification and the email as a
background task and writes nothing on its own session (why is in
``test_security_notice_lock.py``). Uses a stub DB session so no database is
required.
"""

from unittest.mock import AsyncMock, patch

from fastapi import BackgroundTasks

from app.utils.security_notifications import (
    deliver_security_notice,
    notify_security_event,
)


class _StubDB:
    """Minimal async DB stub: records adds, no-op flush/execute."""

    def __init__(self):
        self.added = []

    def add(self, obj):
        self.added.append(obj)

    async def flush(self):
        return None

    async def execute(self, *args, **kwargs):  # pragma: no cover - unused here
        raise AssertionError("execute() should not run when email is queued")


def _user(email="member@example.com"):
    return type(
        "StubUser",
        (),
        {"id": "u1", "organization_id": "org1", "email": email},
    )()


class TestSecurityNotifications:
    async def test_request_queues_the_notice_and_writes_nothing_itself(self):
        db = _StubDB()
        bg = BackgroundTasks()

        await notify_security_event(
            db,
            _user(),
            subject="Test subject",
            message="Test body",
            action_url="/account",
            background_tasks=bg,
        )

        assert db.added == []
        assert len(bg.tasks) == 1
        task = bg.tasks[0]
        assert task.func is deliver_security_notice
        assert task.args == (
            "org1",
            "u1",
            "member@example.com",
            "Test subject",
            "Test body",
            "/account",
        )

    async def test_to_email_overrides_the_account_address(self):
        """An email change is reported to the address being replaced."""
        bg = BackgroundTasks()

        await notify_security_event(
            _StubDB(),
            _user(),
            subject="x",
            message="y",
            background_tasks=bg,
            to_email="previous@example.com",
        )

        assert [t.args[2] for t in bg.tasks] == ["previous@example.com"]

    async def test_no_email_queued_when_member_has_no_address(self):
        db = _StubDB()
        bg = BackgroundTasks()

        await notify_security_event(
            db,
            _user(email=None),
            subject="x",
            message="y",
            background_tasks=bg,
        )

        # The in-app notice is still delivered, with no address to email.
        assert [t.args[:3] for t in bg.tasks] == [("org1", "u1", None)]

    async def test_send_email_false_delivers_in_app_only(self):
        db = _StubDB()
        bg = BackgroundTasks()

        await notify_security_event(
            db,
            _user(),
            subject="x",
            message="y",
            background_tasks=bg,
            send_email=False,
        )

        assert [t.args[:3] for t in bg.tasks] == [("org1", "u1", None)]

    async def test_inline_fallback_escapes_message_html(self):
        """AUTH-22: no ``background_tasks`` (the scheduled-task caller's shape)
        sends inline, on the caller's own session. ``wrap_email_body``'s own
        contract requires pre-escaped HTML; a message containing
        attacker-reachable or merely coincidental HTML metacharacters must
        not reach the template unescaped.
        """
        db = _StubDB()
        captured = {}

        def fake_wrap_email_body(organization, title, body_html, **kwargs):
            captured["body_html"] = body_html
            return "<html>stub</html>"

        with (
            patch(
                "app.services.email_service.wrap_email_body",
                side_effect=fake_wrap_email_body,
            ),
            patch("app.services.email_service.EmailService") as mock_email_service,
        ):
            mock_email_service.return_value.send_email = AsyncMock(return_value=(1, 0))

            await notify_security_event(
                db,
                _user(),
                subject="Test subject",
                message="<script>alert(1)</script>",
                background_tasks=None,
                org=object(),  # non-None: skips the db.execute() org lookup
            )

        assert len(db.added) == 1
        assert "<script>" not in captured["body_html"]
        assert "&lt;script&gt;" in captured["body_html"]
