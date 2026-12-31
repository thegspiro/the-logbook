"""
Tests for the certification expiration alert service
(app/services/cert_alert_service.py).

Covers config resolution, the member email-preference gate, and the tiered
alert date logic (which tier fires, per-tier dedup, expired-cert escalation).
The notification and email integrations are mocked. DB mocked; no MySQL.

A never-alerted cert already inside an urgent window jumps straight to the
most urgent applicable tier and suppresses the skipped earlier tiers
(test_late_added_cert_jumps_to_most_urgent_tier).
"""

from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.services.cert_alert_service import CertAlertService
from app.services.email_policy import EmailKind
from tests.clearance_support import _nobody_warned_today

__all__ = ["_nobody_warned_today"]

pytestmark = pytest.mark.usefixtures("_nobody_warned_today")


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


def _scalars(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    return r


def _org(config=None):
    settings = {"cert_alert_config": config} if config is not None else {}
    # UTC so the service's department-local "today" matches the date.today()
    # the records below are built from.
    return SimpleNamespace(id="org-1", settings=settings, timezone="UTC")


def _record(days_until, **fields):
    base = {
        "id": "rec-1",
        "user_id": "u1",
        "course_name": "Firefighter I",
        "certification_number": None,
        "issuing_agency": None,
        "expiration_date": date.today() + timedelta(days=days_until),
        "alert_90_sent_at": None,
        "alert_60_sent_at": None,
        "alert_30_sent_at": None,
        "alert_7_sent_at": None,
        "expiry_alert_in_app_tier": None,
        "expiry_alert_email_attempts": 0,
        "escalation_sent_at": None,
        "escalation_in_app_sent_at": None,
        "escalation_email_attempts": 0,
    }
    base.update(fields)
    return SimpleNamespace(**base)


def _member(email="m@x.org", email_enabled=True, **kw):
    prefs = None if email_enabled else {"email_notifications": False}
    return SimpleNamespace(
        id="u1",
        first_name="Jane",
        preferred_name=kw.get("preferred_name"),
        full_name="Jane Smith",
        display_name=kw.get("display_name", "Jane Smith"),
        email=email,
        personal_email=kw.get("personal_email"),
        notification_preferences=prefs,
    )


@pytest.fixture(autouse=True)
def _stub_integrations(monkeypatch):
    """Replace the notification + email integrations with no-op mocks."""
    # These tests script the database lookups in order; the Training module
    # switch is read through its own service, so report it on.
    monkeypatch.setattr(
        "app.services.organization_service.OrganizationService.get_enabled_modules",
        AsyncMock(return_value=SimpleNamespace(enabled_modules=["training"])),
    )
    monkeypatch.setattr(
        "app.services.cert_alert_service.NotificationsService",
        lambda db: SimpleNamespace(log_notification=AsyncMock()),
    )
    monkeypatch.setattr(
        "app.services.cert_alert_service.EmailService",
        lambda org: SimpleNamespace(send_email=AsyncMock(return_value=(1, None))),
    )
    # The shell reads the organization's logo, footer and colourway; these
    # tests are about who gets alerted, so the body passes through as is.
    monkeypatch.setattr(
        "app.services.cert_alert_service.wrap_email_body",
        lambda org, title, body, **_kwargs: body,
    )
    # The reminder renders the Cert Expiration template. These tests script
    # the session's reads in order, so the template lookups are answered here:
    # never switched off, and the shipped default rendered without an
    # organization (whose logo and footer these stubs do not carry).
    monkeypatch.setattr(
        "app.services.cert_alert_service.EmailTemplateService",
        _ShippedCertTemplate,
    )
    # The run lock is a write these scripted reads do not answer; the lock
    # itself is proved against MySQL in test_cert_alert_concurrent_runs.py.
    monkeypatch.setattr(
        "app.services.cert_alert_service.lock_organization_scope", AsyncMock()
    )


class _ShippedCertTemplate:
    def __init__(self, _db):
        pass

    async def is_switched_off(self, *_args):
        return False

    async def render_stored_or_default(
        self, _org, template_type, context, appendix_html=None, appendix_text=None
    ):
        from app.services.email_template_service import EmailTemplateService

        return EmailTemplateService.render_default(
            template_type,
            context,
            appendix_html=appendix_html,
            appendix_text=appendix_text,
        )


class TestGetAlertConfig:
    async def test_org_missing_disabled(self):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(None))
        assert await CertAlertService(db).get_alert_config("org-1") == {
            "enabled": False
        }

    async def test_returns_config(self):
        cfg = {"enabled": True, "escalation_roles": ["chief"]}
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(_org(cfg)))
        assert await CertAlertService(db).get_alert_config("org-1") == cfg

    async def test_no_config_key_disabled(self):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(_org()))
        assert await CertAlertService(db).get_alert_config("org-1") == {
            "enabled": False
        }


class TestMemberEmailEnabled:
    def _svc(self):
        return CertAlertService(MagicMock())

    def test_no_prefs_defaults_enabled(self):
        assert self._svc()._member_has_email_enabled(_member(), frozenset()) is True

    def test_email_notifications_off(self):
        m = SimpleNamespace(notification_preferences={"email_notifications": False})
        assert self._svc()._member_has_email_enabled(m, frozenset()) is False

    def test_a_leftover_email_key_no_longer_suppresses_mail(self):
        # `email` was a second master switch that only this sender read, while
        # the member's own settings screen wrote `email_notifications`.
        # Migration 20260816_0007 folds it in; a blob still carrying the dead
        # key (written by an old client mid-deploy) must be inert, not a
        # silent opt-out nobody can see or clear from the UI.
        m = SimpleNamespace(
            notification_preferences={"email_notifications": True, "email": False}
        )
        assert self._svc()._member_has_email_enabled(m, frozenset()) is True

    def test_training_reminders_off(self):
        # Cert expiration alerts are training reminders; disabling that
        # category must stop the email even with the master switch on.
        m = SimpleNamespace(
            notification_preferences={
                "email_notifications": True,
                "training_reminders": False,
            }
        )
        assert self._svc()._member_has_email_enabled(m, frozenset()) is False

    def test_training_reminders_on(self):
        m = SimpleNamespace(
            notification_preferences={
                "email_notifications": True,
                "training_reminders": True,
            }
        )
        assert self._svc()._member_has_email_enabled(m, frozenset()) is True

    def test_a_department_that_requires_training_reminders_overrides_the_member(
        self,
    ):
        m = SimpleNamespace(notification_preferences={"email_notifications": False})
        required = frozenset({EmailKind.TRAINING_REMINDERS})
        assert self._svc()._member_has_email_enabled(m, required) is True


class TestProcessAlertsGuards:
    async def test_disabled_config_returns_zeros(self):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(_org({"enabled": False})))
        out = await CertAlertService(db).process_alerts("org-1")
        assert out == {
            "alerts_sent": 0,
            "escalations_sent": 0,
            "in_app_sent": 0,
            "errors": 0,
        }

    async def test_org_missing_returns_zeros(self):
        # get_alert_config sees enabled config, then org lookup returns None.
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                _one(_org({"enabled": True})),
                _scalars([]),  # no notification rules -> enabled
                _one(None),
            ]
        )
        out = await CertAlertService(db).process_alerts("org-1")
        assert out["in_app_sent"] == 0


class TestTieredAlerts:
    def _db(self, record, member):
        # config org, TRAINING_EXPIRY rules, process org, expiring [record],
        # member, expired []
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                _one(_org({"enabled": True})),
                _scalars([]),  # no notification rules -> trigger stays enabled
                _one(_org({"enabled": True})),
                _scalars([record] if record else []),
                _one(member),
                _scalars([]),
            ]
        )
        db.commit = AsyncMock()
        return db

    async def test_ninety_day_tier_fires_and_marks_field(self):
        record = _record(90)
        member = _member(email_enabled=False)  # in-app only, simpler path
        out = await CertAlertService(self._db(record, member)).process_alerts("org-1")
        assert out["in_app_sent"] == 1
        assert record.alert_90_sent_at is not None
        assert record.alert_60_sent_at is None

    async def test_the_alert_opens_a_page_that_exists(self):
        """NOTIF2-8: the alert linked to /training/records, which is not a
        frontend route, so "View Training" on a certification-expiry alert
        opened the Not Found page. The alert goes to the member themselves."""
        record = _record(90)
        member = _member(email_enabled=False)
        service = CertAlertService(self._db(record, member))
        logged = AsyncMock()
        with patch.object(service, "_log_in_app_notification", logged):
            await service.process_alerts("org-1")

        assert [c.kwargs["action_url"] for c in logged.await_args_list] == [
            "/training/my-training"
        ]

    async def test_already_sent_tier_is_deduped(self):
        # 90 days out, 90-tier already sent; 60-tier not yet applicable (90>60).
        record = _record(90, alert_90_sent_at=datetime.now(timezone.utc))
        member = _member(email_enabled=False)
        out = await CertAlertService(self._db(record, member)).process_alerts("org-1")
        assert out["in_app_sent"] == 0

    async def test_normal_pipeline_fires_30_day_tier(self):
        # Daily-tracked cert: 90/60 already sent, now 30 days out -> the
        # 30-day tier (CCs training officers) is the most urgent applicable
        # unsent tier and fires.
        now = datetime.now(timezone.utc)
        record = _record(30, alert_90_sent_at=now, alert_60_sent_at=now)
        member = _member(email_enabled=False)
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                _one(_org({"enabled": True})),  # config
                _scalars([]),  # no notification rules -> enabled
                _one(_org({"enabled": True})),  # process org
                _scalars([record]),  # expiring
                _one(member),  # member
                _scalars([]),  # training officers (in-app)
                _scalars([]),  # expired
            ]
        )
        db.commit = AsyncMock()
        out = await CertAlertService(db).process_alerts("org-1")
        assert out["in_app_sent"] == 1
        assert record.alert_30_sent_at is not None
        assert record.alert_7_sent_at is None

    async def test_late_added_cert_jumps_to_most_urgent_tier(self):
        # A never-alerted cert 5 days out fires the 7-day tier (most urgent)
        # and suppresses the skipped 90/60/30 tiers so they don't fire
        # backwards on later runs. The 7-tier CCs officers, so the in-app
        # officer lookups (training + compliance) execute.
        record = _record(5)
        member = _member(email_enabled=False)
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                _one(_org({"enabled": True})),  # config
                _scalars([]),  # no notification rules -> enabled
                _one(_org({"enabled": True})),  # process org
                _scalars([record]),  # expiring
                _one(member),  # member
                _scalars([]),  # training officers (in-app)
                _scalars([]),  # compliance officers (in-app)
                _scalars([]),  # expired
            ]
        )
        db.commit = AsyncMock()
        await CertAlertService(db).process_alerts("org-1")
        assert record.alert_7_sent_at is not None
        # Skipped earlier tiers are marked sent (suppressed).
        assert record.alert_90_sent_at is not None
        assert record.alert_30_sent_at is not None


class TestOfficerNoticesAreNotDoubled:
    async def test_an_officer_in_both_roles_is_notified_once(self):
        """App review B18 pass 7: the 7-day tier appended the training and
        compliance officer lists without removing duplicates, so someone who
        holds both got two bell entries (and two CCs) for one certificate."""
        record = _record(5)
        member = _member(email_enabled=False)
        both = SimpleNamespace(
            id="officer-1",
            positions=[
                SimpleNamespace(slug="training_officer"),
                SimpleNamespace(slug="compliance_officer"),
            ],
            email=None,
        )
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                _one(_org({"enabled": True})),  # config
                _scalars([]),  # no notification rules -> enabled
                _one(_org({"enabled": True})),  # process org
                _scalars([record]),  # expiring
                _one(member),  # member
                _scalars([both]),  # training officers (in-app)
                _scalars([both]),  # compliance officers (in-app)
                _scalars([]),  # expired
            ]
        )
        db.commit = AsyncMock()
        service = CertAlertService(db)
        logged = AsyncMock()
        with patch.object(service, "_log_in_app_notification", logged):
            await service.process_alerts("org-1")

        recipients = [c.kwargs["recipient_id"] for c in logged.await_args_list]
        assert recipients.count("officer-1") == 1


class TestSalutation:
    async def test_member_is_greeted_by_preferred_name(self, monkeypatch):
        """An email to the member greets them by the name they go by; their
        legal first name stays on the training record, not in the greeting."""
        send_email = AsyncMock(return_value=(1, None))
        monkeypatch.setattr(
            "app.services.cert_alert_service.EmailService",
            lambda org: SimpleNamespace(send_email=send_email),
        )
        record = _record(90)
        member = _member(preferred_name="Janie", display_name="Janie Smith")
        db = TestTieredAlerts()._db(record, member)

        out = await CertAlertService(db).process_alerts("org-1")

        assert out["alerts_sent"] == 1
        kwargs = send_email.await_args.kwargs
        assert "Hello Janie," in kwargs["html_body"]
        assert "Hello Janie," in kwargs["text_body"]
        assert "Jane" not in kwargs["text_body"].replace("Janie", "")


def _scripted_db(record, member):
    """config, rules, org, expiring [record], member; anything after is empty."""
    scripted = [
        _one(_org({"enabled": True})),
        _scalars([]),
        _one(_org({"enabled": True})),
        _scalars([record]),
        _one(member),
    ]

    async def _execute(*_args, **_kwargs):
        return scripted.pop(0) if scripted else _scalars([])

    db = MagicMock()
    db.execute = AsyncMock(side_effect=_execute)
    db.commit = AsyncMock()
    return db


class TestTheReminderIsTheTemplate:
    async def test_the_record_details_follow_the_templates_body(self, monkeypatch):
        send_email = AsyncMock(return_value=(1, None))
        monkeypatch.setattr(
            "app.services.cert_alert_service.EmailService",
            lambda org: SimpleNamespace(send_email=send_email),
        )
        record = _record(90, certification_number="FF-<12>", issuing_agency="NFPA")
        db = _scripted_db(record, _member())

        await CertAlertService(db).process_alerts("org-1")

        kwargs = send_email.await_args.kwargs
        html = kwargs["html_body"]
        assert html.index("View Certifications") < html.index("FF-&lt;12&gt;")
        assert "Issuing Agency:</strong> NFPA" in html
        assert "Certification #: FF-<12>" in kwargs["text_body"]
        assert kwargs["template_type"] == "cert_expiration"

    async def test_a_switched_off_template_sends_nothing_and_stamps_the_tier(
        self, monkeypatch
    ):
        send_email = AsyncMock(return_value=(1, None))
        monkeypatch.setattr(
            "app.services.cert_alert_service.EmailService",
            lambda org: SimpleNamespace(send_email=send_email),
        )

        class SwitchedOff(_ShippedCertTemplate):
            async def is_switched_off(self, *_args):
                return True

        monkeypatch.setattr(
            "app.services.cert_alert_service.EmailTemplateService", SwitchedOff
        )
        record = _record(90)
        db = _scripted_db(record, _member())

        out = await CertAlertService(db).process_alerts("org-1")

        send_email.assert_not_awaited()
        assert out["alerts_sent"] == 0
        # Stamped all the same, so tomorrow's run does not try again.
        assert record.alert_90_sent_at is not None


class TestExpiredEscalation:
    async def test_expired_cert_escalates_and_marks(self):
        record = _record(-10)  # expired 10 days ago
        member = _member(email_enabled=False)
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                _one(_org({"enabled": True})),  # config
                _scalars([]),  # no notification rules -> enabled
                _one(_org({"enabled": True})),  # process org
                _scalars([]),  # expiring: none
                _scalars([record]),  # expired
                _one(member),  # member
                _scalars([]),  # escalation officers
                _scalars([]),  # training officer emails
                _scalars([]),  # compliance officer emails
            ]
        )
        db.commit = AsyncMock()
        out = await CertAlertService(db).process_alerts("org-1")
        # No recipients (email disabled, no officers) -> marked processed, no email.
        assert record.escalation_sent_at is not None
        assert out["escalations_sent"] == 0

    async def _run(self, monkeypatch, record, accepted):
        """One day's run: the bell entries it made and the emails it tried."""
        bell = AsyncMock()
        send_email = AsyncMock(return_value=(accepted, None))
        monkeypatch.setattr(
            "app.services.cert_alert_service.NotificationsService",
            lambda db: SimpleNamespace(log_notification=bell),
        )
        monkeypatch.setattr(
            "app.services.cert_alert_service.EmailService",
            lambda org: SimpleNamespace(send_email=send_email),
        )
        scripted = [
            _one(_org({"enabled": True})),  # config
            _scalars([]),  # no notification rules -> enabled
            _one(_org({"enabled": True})),  # process org
            _scalars([]),  # expiring: none
            _scalars([record]),  # expired
            _one(_member()),
        ]
        if record.escalation_in_app_sent_at is None:
            scripted.append(_scalars([]))  # escalation officers, for the bell
        scripted += [_scalars([]), _scalars([])]  # training, compliance emails
        db = MagicMock()
        db.execute = AsyncMock(side_effect=scripted)
        db.commit = AsyncMock()
        await CertAlertService(db).process_alerts("org-1")
        return bell.await_count, send_email.await_count

    async def test_while_mail_is_down_the_bell_rings_once(self, monkeypatch):
        """It rang every day the email failed (owner decision NOTIF2-12)."""
        record = _record(-10)

        first = await self._run(monkeypatch, record, accepted=0)
        second = await self._run(monkeypatch, record, accepted=0)

        assert first == (1, 1)
        assert second == (0, 1)
        assert record.escalation_sent_at is None

    async def test_the_email_is_given_up_after_three_retries(self, monkeypatch):
        record = _record(-10)

        for _ in range(3):
            await self._run(monkeypatch, record, accepted=0)
            assert record.escalation_sent_at is None
        await self._run(monkeypatch, record, accepted=0)

        assert record.escalation_email_attempts == 4
        # Closed, so the next day's search does not find it again.
        assert record.escalation_sent_at is not None

    async def test_a_retry_that_is_accepted_ends_it(self, monkeypatch):
        record = _record(-10)
        await self._run(monkeypatch, record, accepted=0)

        await self._run(monkeypatch, record, accepted=1)

        assert record.escalation_sent_at is not None
        assert record.escalation_email_attempts == 2


class TestReminderWhileMailIsDown:
    """A reminder whose email failed was stamped as sent, so that email never
    went. It follows the escalation's rule: one bell notice, and the email
    tried again on the next three days (owner decision NOTIF2-12)."""

    async def _run(self, monkeypatch, record, accepted, render_error=None):
        bell = AsyncMock()
        send_email = AsyncMock(return_value=(accepted, None))
        monkeypatch.setattr(
            "app.services.cert_alert_service.NotificationsService",
            lambda db: SimpleNamespace(log_notification=bell),
        )
        monkeypatch.setattr(
            "app.services.cert_alert_service.EmailService",
            lambda org: SimpleNamespace(send_email=send_email),
        )
        if render_error is not None:
            monkeypatch.setattr(
                _ShippedCertTemplate,
                "render_stored_or_default",
                AsyncMock(side_effect=render_error),
            )
        await CertAlertService(_scripted_db(record, _member())).process_alerts("org-1")
        return bell.await_count, send_email.await_count

    async def test_the_email_is_tried_again_and_the_bell_is_not(self, monkeypatch):
        record = _record(60)

        first = await self._run(monkeypatch, record, accepted=0)
        second = await self._run(monkeypatch, record, accepted=1)

        assert first == (1, 1)
        assert second == (0, 1)
        assert record.alert_60_sent_at is not None

    async def test_it_is_given_up_after_three_retries(self, monkeypatch):
        record = _record(60)

        for _ in range(3):
            await self._run(monkeypatch, record, accepted=0)
            assert record.alert_60_sent_at is None
        await self._run(monkeypatch, record, accepted=0)

        assert record.alert_60_sent_at is not None
        assert await self._run(monkeypatch, record, accepted=1) == (0, 0)

    async def test_the_next_reminder_starts_afresh(self, monkeypatch):
        record = _record(31, alert_90_sent_at=datetime.now(timezone.utc))
        await self._run(monkeypatch, record, accepted=0)
        record.expiration_date = date.today() + timedelta(days=30)

        assert await self._run(monkeypatch, record, accepted=0) == (1, 1)
        assert record.expiry_alert_in_app_tier == 30
        assert record.expiry_alert_email_attempts == 1

    async def test_the_officers_are_copied_on_the_retry_too(self, monkeypatch):
        chief = SimpleNamespace(id="o1", email="to@x.org")
        monkeypatch.setattr(
            CertAlertService,
            "_get_officers_with_roles",
            AsyncMock(return_value=[chief]),
        )
        record = _record(30)

        first = await self._run(monkeypatch, record, accepted=0)
        send_email = AsyncMock(return_value=(1, None))
        monkeypatch.setattr(
            "app.services.cert_alert_service.EmailService",
            lambda org: SimpleNamespace(send_email=send_email),
        )
        await CertAlertService(_scripted_db(record, _member())).process_alerts("org-1")

        assert first == (2, 1)
        assert send_email.await_args.kwargs["cc_emails"] == ["to@x.org"]

    async def test_an_email_that_cannot_be_built_does_not_repeat_the_bell(
        self, monkeypatch
    ):
        record = _record(60)
        broken = RuntimeError("template")

        first = await self._run(monkeypatch, record, 1, render_error=broken)
        second = await self._run(monkeypatch, record, 1, render_error=broken)

        assert first == (1, 0)
        assert second == (0, 0)
        assert record.expiry_alert_email_attempts == 2


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))


class TestExpiryWording:
    """The expiring query includes a certificate's final day, so the wording
    must handle 0 and 1 rather than print "in 0 days" / "in 1 days"."""

    @pytest.mark.parametrize(
        ("days", "when", "subject"),
        [
            (0, "today", "Certification Expires Today: Firefighter I"),
            (1, "tomorrow", "Certification Expires Tomorrow: Firefighter I"),
            (2, "in 2 days", "Certification Expiring in 2 Days: Firefighter I"),
            (30, "in 30 days", "Certification Expiring in 30 Days: Firefighter I"),
        ],
    )
    def test_helpers(self, days, when, subject):
        from app.services.cert_alert_service import _expires_when, _expiry_subject

        assert _expires_when(days) == when
        assert _expiry_subject(days, "Firefighter I") == subject

    @pytest.mark.parametrize(("days", "when"), [(0, "today"), (1, "tomorrow")])
    async def test_the_member_email_reads_today_or_tomorrow(
        self, monkeypatch, days, when
    ):
        send_email = AsyncMock(return_value=(1, None))
        monkeypatch.setattr(
            "app.services.cert_alert_service.EmailService",
            lambda org: SimpleNamespace(send_email=send_email),
        )
        record = _record(days)
        scripted = [
            _one(_org({"enabled": True})),  # config
            _scalars([]),  # no notification rules -> enabled
            _one(_org({"enabled": True})),  # process org
            _scalars([record]),  # expiring
            _one(_member()),  # member
        ]

        async def _execute(*_args, **_kwargs):
            # Officer lookups and the expired query all come back empty.
            return scripted.pop(0) if scripted else _scalars([])

        db = MagicMock()
        db.execute = AsyncMock(side_effect=_execute)
        db.commit = AsyncMock()

        await CertAlertService(db).process_alerts("org-1")

        # The email is the Cert Expiration template now (its subject names
        # no count); what must still hold is that the last day and the day
        # before never read "0 days" or "1 days".
        kwargs = send_email.await_args.kwargs
        assert kwargs["subject"].startswith("Certification Expiring: Firefighter I")
        assert f"Expires {when}" in kwargs["html_body"]
        assert f"({when})" in kwargs["text_body"]
        for body in (kwargs["html_body"], kwargs["text_body"]):
            assert " days)" not in body
            assert "0 days" not in body
            assert "1 days" not in body
