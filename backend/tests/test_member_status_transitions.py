"""Unit tests for the member-status lifecycle state machine.

The admin status-change endpoint previously allowed any-to-any transitions
(module audit, roles #5). These tests pin the transition graph's invariants
and the validator's error behavior.
"""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints.member_status import (
    ALLOWED_STATUS_TRANSITIONS,
    _send_property_return_email,
    assert_transition_allowed,
)
from app.core.permissions import DEFAULT_POSITIONS
from app.models.user import CURRENT_MEMBER_STATUSES, UserStatus
from app.services.email_template_service import EmailTemplateService


class TestTransitionGraph:

    def test_every_status_has_an_entry(self):
        assert set(ALLOWED_STATUS_TRANSITIONS) == set(UserStatus)

    def test_archived_is_fully_isolated(self):
        """Archive/reactivate have dedicated endpoints — the status-change
        endpoint must not move members in or out of ARCHIVED."""
        assert ALLOWED_STATUS_TRANSITIONS[UserStatus.ARCHIVED] == frozenset()
        for targets in ALLOWED_STATUS_TRANSITIONS.values():
            assert UserStatus.ARCHIVED not in targets

    def test_no_self_transitions(self):
        for source, targets in ALLOWED_STATUS_TRANSITIONS.items():
            assert source not in targets

    def test_a_death_can_be_recorded_from_every_current_status(self):
        for source in CURRENT_MEMBER_STATUSES:
            assert UserStatus.DECEASED in ALLOWED_STATUS_TRANSITIONS[source]

    def test_nobody_rejoins_from_deceased(self):
        assert ALLOWED_STATUS_TRANSITIONS[UserStatus.DECEASED] == frozenset()

    def test_drops_reachable_from_every_membership_state(self):
        for source in CURRENT_MEMBER_STATUSES:
            targets = ALLOWED_STATUS_TRANSITIONS[source]
            assert UserStatus.DROPPED_VOLUNTARY in targets
            assert UserStatus.DROPPED_INVOLUNTARY in targets

    def test_reinstatement_paths_exist(self):
        for source in (
            UserStatus.DROPPED_VOLUNTARY,
            UserStatus.DROPPED_INVOLUNTARY,
        ):
            assert UserStatus.ACTIVE in ALLOWED_STATUS_TRANSITIONS[source]


class TestAssertTransitionAllowed:

    def test_allowed_transition_passes(self):
        assert_transition_allowed(UserStatus.ACTIVE, UserStatus.SUSPENDED)

    def test_blocked_transition_raises_400_with_allowed_list(self):
        with pytest.raises(HTTPException) as exc:
            assert_transition_allowed(
                UserStatus.DROPPED_VOLUNTARY, UserStatus.SUSPENDED
            )
        assert exc.value.status_code == 400
        assert "dropped_voluntary" in exc.value.detail
        assert "suspended" in exc.value.detail
        # The error teaches the caller what IS allowed.
        assert "active" in exc.value.detail

    def test_archiving_redirects_to_archive_endpoint(self):
        with pytest.raises(HTTPException) as exc:
            assert_transition_allowed(UserStatus.ACTIVE, UserStatus.ARCHIVED)
        assert exc.value.status_code == 400
        assert "archive endpoint" in exc.value.detail

    def test_archived_source_redirects_to_reactivate_endpoint(self):
        with pytest.raises(HTTPException) as exc:
            assert_transition_allowed(UserStatus.ARCHIVED, UserStatus.ACTIVE)
        assert exc.value.status_code == 400
        assert "reactivate" in exc.value.detail

    def test_deceased_source_points_to_the_undo(self):
        with pytest.raises(HTTPException) as exc:
            assert_transition_allowed(UserStatus.DECEASED, UserStatus.ACTIVE)
        assert exc.value.status_code == 400
        assert "undo it on their profile" in exc.value.detail


class TestMemberBaselinePermissions:

    def test_member_position_holds_equipment_check_submit(self):
        """EC-7 gated the check-flow reads with view-OR-submit; the default
        member position must carry submit or members lose the check flow
        (migration 20260801_0010 backfills existing orgs)."""
        member = DEFAULT_POSITIONS["member"]
        assert "inventory.check_submit" in member["permissions"]
        # view stays leadership-only: it also opens compliance/failure
        # reports, which are not baseline member material.
        assert "inventory.check_view" not in member["permissions"]


@pytest.mark.asyncio
async def test_property_return_email_releases_session_before_delivery(monkeypatch):
    """Slow outbound delivery must not retain a database connection."""
    session_open = False
    session_was_open_during_send = None

    class Result:
        def scalar_one_or_none(self):
            return SimpleNamespace(name="Test Department")

    class Session:
        async def execute(self, _query):
            return Result()

    async def get_session():
        nonlocal session_open
        session_open = True
        try:
            yield Session()
        finally:
            session_open = False

    class TemplateService:
        # The fallback renders the shipped default through the real
        # EmailTemplateService.render_default; only the stored-template
        # lookup is stubbed out.
        render_default = staticmethod(EmailTemplateService.render_default)

        def __init__(self, _session):
            pass

        async def is_switched_off(self, *_args):
            # The department has not switched Member Dropped off.
            return False

        async def get_template(self, *_args):
            return None

    recorded_with_session_open = None

    class EmailService:
        def __init__(self, _organization):
            pass

        async def send_email(self, **kwargs):
            nonlocal session_was_open_during_send
            session_was_open_during_send = session_open
            kwargs["results_out"].extend([True])

        async def record_history(self, _db, **_kwargs):
            # The send is still recorded in Message History, in a session
            # opened after delivery.
            nonlocal recorded_with_session_open
            recorded_with_session_open = session_open

    monkeypatch.setattr(
        "app.api.v1.endpoints.member_status.database_manager.get_session",
        get_session,
    )
    monkeypatch.setattr("app.services.email_service.EmailService", EmailService)
    monkeypatch.setattr(
        "app.services.email_template_service.EmailTemplateService", TemplateService
    )

    await _send_property_return_email(
        organization_id="org-1",
        to_emails=["member@example.com"],
        cc_emails=[],
        report_data={
            "member_name": "Test Member",
            "drop_type_display": "Voluntary",
            "effective_date": "2026-08-12",
            "return_deadline": "2026-08-26",
            "item_count": 0,
            "items": [],
            "total_value": 0,
            "performed_by_name": "Test Admin",
            "performed_by_title": "Chief",
        },
    )
    assert session_was_open_during_send is False
    assert recorded_with_session_open is True


@pytest.mark.asyncio
async def test_default_property_return_email_escapes_html_but_not_text(monkeypatch):
    """USR-9: the fallback (no admin-customized template) HTML body must
    escape free-text context values — `reason`, `member_name`,
    `performed_by_name` — the same way EmailTemplateService.render() does for
    a customized template. Without this, an officer's `reason` text (or a
    member's own stored name) reaches this HTML email, and every CC'd admin's
    inbox, unescaped."""
    captured: dict = {}

    class Result:
        def scalar_one_or_none(self):
            return SimpleNamespace(name="Test Department")

    class Session:
        async def execute(self, _query):
            return Result()

    async def get_session():
        yield Session()

    class TemplateService:
        # The fallback renders the shipped default through the real
        # EmailTemplateService.render_default; only the stored-template
        # lookup is stubbed out.
        render_default = staticmethod(EmailTemplateService.render_default)

        def __init__(self, _session):
            pass

        async def is_switched_off(self, *_args):
            # The department has not switched Member Dropped off.
            return False

        async def get_template(self, *_args):
            # No admin-customized template on file — forces the fallback path.
            return None

    class EmailService:
        def __init__(self, _organization):
            pass

        async def send_email(self, **kwargs):
            captured.update(kwargs)

    monkeypatch.setattr(
        "app.api.v1.endpoints.member_status.database_manager.get_session",
        get_session,
    )
    monkeypatch.setattr("app.services.email_service.EmailService", EmailService)
    monkeypatch.setattr(
        "app.services.email_template_service.EmailTemplateService", TemplateService
    )

    malicious_reason = '<img src=x onerror="alert(1)">Did not return \\1 items'
    await _send_property_return_email(
        organization_id="org-1",
        to_emails=["member@example.com"],
        cc_emails=["chief@example.com"],
        report_data={
            "member_name": "<b>Evil</b> Member",
            "drop_type_display": "Voluntary",
            "reason": malicious_reason,
            "effective_date": "2026-08-12",
            "return_deadline": "2026-08-26",
            "item_count": 0,
            "items": [],
            "total_value": 0,
            "performed_by_name": "Test Admin",
            "performed_by_title": "Chief",
        },
    )

    html_body = captured["html_body"]
    text_body = captured["text_body"]

    # The raw markup must never reach the HTML body unescaped.
    assert "<img src=x onerror=" not in html_body
    assert "<b>Evil</b>" not in html_body
    assert "&lt;img src=x onerror=" in html_body
    assert "&lt;b&gt;Evil&lt;/b&gt;" in html_body
    # A literal backslash-digit sequence in user text must not be
    # misinterpreted by re.sub as a backreference (which raises `re.error`
    # for an out-of-range group, or substitutes the wrong text for an
    # in-range one) — this call must not raise, and the text must survive.
    assert "\\1 items" in html_body

    # The plain-text body is not markup and must not be escaped — an
    # escaped "<b>" would just be visual noise there, not a mitigation.
    assert "<b>Evil</b>" in text_body
    assert "<img src=x onerror=" in text_body


async def test_a_switched_off_member_dropped_template_sends_nothing(monkeypatch):
    """The officer ticked "email the property report", but the department
    switched the Member Dropped template off, so nothing is mailed."""
    sends: list = []

    class Result:
        def scalar_one_or_none(self):
            return SimpleNamespace(name="Test Department")

    class Session:
        async def execute(self, _query):
            return Result()

    async def get_session():
        yield Session()

    class TemplateService:
        def __init__(self, _session):
            pass

        async def is_switched_off(self, *_args):
            return True

        async def get_template(self, *_args):
            raise AssertionError("a switched-off email is never rendered")

    class EmailService:
        def __init__(self, _organization):
            pass

        async def send_email(self, **kwargs):
            sends.append(kwargs)

    monkeypatch.setattr(
        "app.api.v1.endpoints.member_status.database_manager.get_session",
        get_session,
    )
    monkeypatch.setattr("app.services.email_service.EmailService", EmailService)
    monkeypatch.setattr(
        "app.services.email_template_service.EmailTemplateService", TemplateService
    )

    await _send_property_return_email(
        organization_id="org-1",
        to_emails=["member@example.com"],
        cc_emails=[],
        report_data={
            "member_name": "Test Member",
            "drop_type_display": "Voluntary",
            "effective_date": "2026-08-12",
            "return_deadline": "2026-08-26",
            "item_count": 0,
            "items": [],
            "total_value": 0,
            "performed_by_name": "Test Admin",
            "performed_by_title": "Chief",
        },
    )

    assert sends == []


class TestMemberDroppedAttachments:
    """The Member Dropped template allows attachments, so a department's
    return form or checklist rides with the property-return email."""

    async def _send(self, monkeypatch, tmp_path, allow_attachments):
        from app.services import file_storage_service

        monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
        form = tmp_path / "org-1" / "email-attachments" / "tpl" / "f.pdf"
        form.parent.mkdir(parents=True)
        form.write_bytes(b"%PDF-1.4")
        template = SimpleNamespace(
            allow_attachments=allow_attachments,
            attachments=[
                SimpleNamespace(
                    id="a-1", filename="Return Form.pdf", storage_path=str(form)
                ),
                # Another department's file is never attached.
                SimpleNamespace(
                    id="a-2", filename="Theirs.pdf", storage_path="/etc/passwd"
                ),
            ],
        )
        captured: dict = {}

        class Result:
            def scalar_one_or_none(self):
                return SimpleNamespace(name="Test Department")

        class Session:
            async def execute(self, _query):
                return Result()

        async def get_session():
            yield Session()

        class TemplateService:
            def __init__(self, _session):
                pass

            async def is_switched_off(self, *_args):
                return False

            async def get_template(self, *_args):
                return template

            def render(self, *_args, **_kwargs):
                return ("Edited subject", "<p>Edited</p>", "Edited")

        class EmailService:
            def __init__(self, _organization):
                pass

            async def send_email(self, **kwargs):
                captured.update(kwargs)

        monkeypatch.setattr(
            "app.api.v1.endpoints.member_status.database_manager.get_session",
            get_session,
        )
        monkeypatch.setattr("app.services.email_service.EmailService", EmailService)
        monkeypatch.setattr(
            "app.services.email_template_service.EmailTemplateService",
            TemplateService,
        )

        await _send_property_return_email(
            organization_id="org-1",
            to_emails=["member@example.com"],
            cc_emails=[],
            report_data={
                "member_name": "Test Member",
                "drop_type_display": "Voluntary",
                "effective_date": "2026-08-12",
                "return_deadline": "2026-08-26",
                "item_count": 0,
                "items": [],
                "total_value": 0,
                "performed_by_name": "Test Admin",
                "performed_by_title": "Chief",
            },
        )
        return captured, form

    async def test_the_templates_attachments_are_sent(self, monkeypatch, tmp_path):
        captured, form = await self._send(monkeypatch, tmp_path, True)

        assert captured["subject"] == "Edited subject"
        assert captured["attachment_paths"] == [
            (str(form.resolve()), "Return Form.pdf")
        ]

    async def test_none_when_the_template_does_not_allow_them(
        self, monkeypatch, tmp_path
    ):
        captured, _form = await self._send(monkeypatch, tmp_path, False)

        assert captured["subject"] == "Edited subject"
        assert not captured.get("attachment_paths")
