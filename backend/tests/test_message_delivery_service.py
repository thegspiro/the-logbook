"""Tests for department message delivery/escalation
(app/services/message_delivery_service.py).

Covers channel routing by priority/ack and the in-app fan-out. DB and the
email/SMS services are mocked; no MySQL, no network — except
TestPublishScheduledMessagesCommitFailureIsSurvivable, marked `integration`
because it needs a real connection to reproduce PendingRollbackError.
"""

import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from loguru import logger

from app.models.user import Organization
from app.services.consent_service import ConsentService
from app.services.message_delivery_service import (
    MessageDeliveryService,
    _MessageFacts,
    _RecipientFacts,
)
from app.services.messaging_service import MessagingService


def _facts(priority="normal", requires_ack=False):
    """The plain-value snapshot deliver() builds and hands to each channel."""
    return _MessageFacts(
        id="m1",
        organization_id="org1",
        title="Roof collapse drill",
        body="Report to the training tower at 0900.",
        expires_at=None,
        priority=priority,
        requires_acknowledgment=requires_ack,
    )


def _msg(priority="normal", requires_ack=False, posted_by="author"):
    return SimpleNamespace(
        id="m1",
        organization_id="org1",
        posted_by=posted_by,
        title="Roof collapse drill",
        body="Report to the training tower at 0900.",
        priority=priority,
        requires_acknowledgment=requires_ack,
        expires_at=None,
    )


def _user(uid, email=None, mobile=None, phone=None, prefs=None):
    return SimpleNamespace(
        id=uid,
        email=email,
        mobile=mobile,
        phone=phone,
        notification_preferences=prefs,
    )


def _db():
    db = MagicMock()
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.rollback = AsyncMock()
    db.flush = AsyncMock()
    # run_publish_scheduled_messages refreshes a pre-fetched message after a
    # prior one rolled back, so this has to await like the real session's does.
    db.refresh = AsyncMock()
    nested = MagicMock()
    nested.__aenter__ = AsyncMock()
    nested.__aexit__ = AsyncMock(return_value=False)
    db.begin_nested = MagicMock(return_value=nested)
    # Covers both reads deliver() makes: the org lookup during escalation
    # (scalar_one_or_none) and the recipient re-read before the SMS channel
    # (scalars().all()). The re-read exists because an earlier channel's
    # rollback expires the instances resolve_sms_recipients has to read.
    result = MagicMock(
        scalar_one_or_none=MagicMock(
            return_value=SimpleNamespace(name="Falls Church FD")
        )
    )
    result.scalars = MagicMock(return_value=MagicMock(all=MagicMock(return_value=[])))
    db.execute = AsyncMock(return_value=result)
    return db


def _patch_recipients(recipients):
    return patch.object(
        MessagingService,
        "_targeted_users",
        new=AsyncMock(return_value=recipients),
    )


def _patch_sms_consent(*consented_ids):
    """Pretend the given member ids granted SMS consent (TCPA gate).

    Anyone omitted is treated as never-asked, which the service must handle
    as a refusal.
    """
    return patch.object(
        ConsentService,
        "granted_user_ids",
        new=AsyncMock(return_value=set(consented_ids)),
    )


class TestInAppFanOut:
    async def test_expired_message_is_not_delivered(self):
        db = _db()
        message = _msg()
        message.expires_at = datetime.now() - timedelta(minutes=1)
        with _patch_recipients([_user("u1")]) as recipients:
            await MessageDeliveryService(db).deliver(message)
        recipients.assert_not_awaited()
        db.add.assert_not_called()

    async def test_creates_one_notification_per_recipient_excluding_author(self):
        db = _db()
        recipients = [_user("u1"), _user("author"), _user("u2")]
        svc = MessageDeliveryService(db)
        with _patch_recipients(recipients):
            await svc.deliver(_msg(posted_by="author"))
        # The author is excluded; the other two each get an in-app row.
        assert db.add.call_count == 2
        db.commit.assert_awaited()
        notifications = [call.args[0] for call in db.add.call_args_list]
        assert [item.action_url for item in notifications] == [
            "/messages/m1",
            "/messages/m1",
        ]

    async def test_no_recipients_is_a_noop(self):
        db = _db()
        svc = MessageDeliveryService(db)
        # Only the author is targeted -> nobody left after excluding them.
        with _patch_recipients([_user("author")]):
            await svc.deliver(_msg(posted_by="author"))
        db.add.assert_not_called()

    async def test_deliver_never_raises_on_targeting_failure(self):
        # A message that errors mid-fan-out must not propagate: in the publish
        # task it would otherwise halt delivery of the other due messages.
        db = _db()
        svc = MessageDeliveryService(db)
        with patch.object(
            MessagingService,
            "_targeted_users",
            new=AsyncMock(side_effect=RuntimeError("boom")),
        ):
            # Must not raise.
            await svc.deliver(_msg())

    async def test_a_failed_fan_out_is_logged_by_message_not_by_its_text(self):
        """Pitfall #33: an exception's text can carry a member's address."""
        db = _db()
        svc = MessageDeliveryService(db)
        lines: list[str] = []
        sink = logger.add(lambda m: lines.append(str(m)), level="WARNING")
        try:
            with patch.object(
                MessagingService,
                "_targeted_users",
                new=AsyncMock(side_effect=RuntimeError("no row for a@b.example")),
            ):
                await svc.deliver(_msg())
        finally:
            logger.remove(sink)

        logged = "".join(lines)
        assert "m1" in logged
        assert "RuntimeError" in logged
        assert "a@b.example" not in logged


class TestChannelRouting:
    async def _route(self, message):
        db = _db()
        svc = MessageDeliveryService(db)
        svc._create_in_app = AsyncMock()
        svc._send_email = AsyncMock()
        svc._send_sms = AsyncMock()
        with _patch_recipients([_user("u1", email="a@b.co", mobile="+15551234567")]):
            await svc.deliver(message)
        return svc

    async def test_every_message_is_emailed(self):
        # Email is the channel of record: a normal, no-ack message still goes
        # out by email so a member can never say they were not told.
        svc = await self._route(_msg(priority="normal"))
        svc._create_in_app.assert_awaited_once()
        svc._send_email.assert_awaited_once()
        svc._send_sms.assert_not_awaited()

    async def test_ack_required_escalates_email_only(self):
        svc = await self._route(_msg(priority="normal", requires_ack=True))
        svc._send_email.assert_awaited_once()
        svc._send_sms.assert_not_awaited()

    async def test_urgent_escalates_both_email_and_sms(self):
        svc = await self._route(_msg(priority="urgent"))
        svc._send_email.assert_awaited_once()
        svc._send_sms.assert_awaited_once()

    async def test_member_without_sms_consent_is_still_emailed(self):
        # The invariant that makes consent enforcement safe: suppressing a
        # member's text must never mean they go uninformed. Email is sent for
        # an urgent message even when the SMS path drops every recipient for
        # want of consent.
        db = _db()
        svc = MessageDeliveryService(db)
        svc._create_in_app = AsyncMock()
        svc._send_email = AsyncMock()
        fake_sms = MagicMock()
        fake_sms.enabled = True
        fake_sms.send_bulk_sms = AsyncMock()
        recipient = _user("u1", email="a@fd.co", mobile="+15551234567")
        with _patch_recipients([recipient]), patch(
            "app.services.sms_service.SMSService", return_value=fake_sms
        ), _patch_sms_consent():  # nobody consented
            await svc.deliver(_msg(priority="urgent"))
        svc._send_email.assert_awaited_once()
        fake_sms.send_bulk_sms.assert_not_awaited()


class TestNarrowedDelivery:
    """Widening a published message's audience tells only the members added.

    `reconcile_recipients` used to add their rows and stop: no email, no
    bell, no SMS. They then showed in the acknowledgment report as owing an
    acknowledgment, and counted against `total_targeted`, for a notice that
    had never reached them by the channel of record.
    """

    @staticmethod
    async def _deliver(only_user_ids):
        svc = MessageDeliveryService(_db())
        svc._create_in_app = AsyncMock()
        svc._send_email = AsyncMock()
        svc._send_sms = AsyncMock()
        audience = [
            _user("original", email="orig@fd.co"),
            _user("added", email="added@fd.co"),
        ]
        with _patch_recipients(audience):
            await svc.deliver(_msg(priority="normal"), only_user_ids=only_user_ids)
        return svc

    async def test_only_the_added_members_are_told(self):
        svc = await self._deliver({"added"})

        told = [p.id for p in svc._create_in_app.await_args.args[1]]
        assert told == ["added"]
        assert [p.id for p in svc._send_email.await_args.args[1]] == ["added"]

    async def test_the_whole_audience_is_told_when_no_narrowing_is_asked_for(self):
        svc = await self._deliver(None)

        assert [p.id for p in svc._create_in_app.await_args.args[1]] == [
            "original",
            "added",
        ]

    async def test_an_empty_narrowing_delivers_to_nobody(self):
        """Not "everybody": an empty set is an answer, not a missing one."""
        svc = await self._deliver(set())

        svc._create_in_app.assert_not_awaited()
        svc._send_email.assert_not_awaited()


class TestEmailRecipientFiltering:
    async def test_email_ignores_opt_out_and_reaches_everyone_with_an_address(self):
        # Email is the record-of-notice channel, so the email_notifications
        # preference does NOT suppress it — a member must not be able to opt
        # out of the evidence that they were told. Only a missing address
        # removes someone.
        db = _db()
        recipients = [
            _user("u1", email="in@fd.co"),
            _user("u2", email="out@fd.co", prefs={"email_notifications": False}),
            _user("u3", email=None),  # no address
        ]
        sent = {}

        class _FakeEmail:
            def __init__(self, organization=None):
                pass

            async def send_email(self, to_emails, **kwargs):
                sent.setdefault("to", []).extend(to_emails)
                return (len(to_emails), 0)

        svc = MessageDeliveryService(db)
        with patch("app.services.email_service.EmailService", _FakeEmail), patch(
            "app.services.email_service.wrap_email_body",
            return_value="<html></html>",
        ):
            await svc._send_email(_msg(priority="urgent"), recipients, org=None)

        # Both addressable members are emailed, including the opted-out one.
        assert sent["to"] == ["in@fd.co", "out@fd.co"]


class TestEmailGoesOutInOneBatch:
    """One SMTP connection for the department, one claim per member.

    A claim per member is what makes a delivery auditable and retryable, but
    sending per member routed each one down EmailService's single-message
    path: connect and quit per person, with none of the batch path's RSET,
    0.25s pacing or reconnect-and-retry. Against a relay that caps
    connections per interval, a 300-member department starts being refused
    partway through and the back half is never emailed — on the channel of
    record.
    """

    @staticmethod
    def _svc_with(email_cls):
        svc = MessageDeliveryService(_db())
        claimed = []

        async def _claim(message_id, user_id, channel):
            attempt = SimpleNamespace(
                status="pending",
                error=None,
                delivered_at=None,
                channel=channel,
                user_id=user_id,
                attempt_count=1,
                next_attempt_at=None,
            )
            claimed.append(attempt)
            return attempt

        svc._claim_delivery = _claim
        return svc, claimed

    @staticmethod
    async def _run(svc, recipients, email_cls):
        with patch("app.services.email_service.EmailService", email_cls), patch(
            "app.services.email_service.wrap_email_body",
            return_value="<html></html>",
        ):
            await svc._send_email(_facts(priority="urgent"), recipients, org=None)

    async def test_one_send_carries_the_whole_department(self):
        calls = []

        class _Batching:
            def __init__(self, organization=None):
                pass

            async def send_email(self, to_emails, results_out=None, **kwargs):
                calls.append(list(to_emails))
                if results_out is not None:
                    results_out.extend([True] * len(to_emails))
                return (len(to_emails), 0)

        svc, claimed = self._svc_with(_Batching)
        people = [_RecipientFacts(id=f"u{n}", email=f"m{n}@fd.co") for n in range(3)]

        await self._run(svc, people, _Batching)

        assert len(calls) == 1
        assert calls[0] == ["m0@fd.co", "m1@fd.co", "m2@fd.co"]
        # Still one auditable claim each.
        assert [a.user_id for a in claimed] == ["u0", "u1", "u2"]
        assert {a.status for a in claimed} == {"delivered"}

    async def test_a_per_address_failure_lands_on_that_member(self):
        class _PartlyFailing:
            def __init__(self, organization=None):
                pass

            async def send_email(self, to_emails, results_out=None, **kwargs):
                if results_out is not None:
                    results_out.extend([True, False, True])
                return (2, 1)

        svc, claimed = self._svc_with(_PartlyFailing)
        people = [_RecipientFacts(id=f"u{n}", email=f"m{n}@fd.co") for n in range(3)]

        await self._run(svc, people, _PartlyFailing)

        assert [a.status for a in claimed] == ["delivered", "retrying", "delivered"]

    async def test_a_raise_leaves_every_claim_retryable(self):
        class _Exploding:
            def __init__(self, organization=None):
                pass

            async def send_email(self, to_emails, results_out=None, **kwargs):
                raise RuntimeError("relay refused the connection")

        svc, claimed = self._svc_with(_Exploding)
        people = [_RecipientFacts(id=f"u{n}", email=f"m{n}@fd.co") for n in range(2)]

        await self._run(svc, people, _Exploding)

        assert [a.status for a in claimed] == ["retrying", "retrying"]
        assert all(a.delivered_at is None for a in claimed)

    async def test_a_short_results_list_is_not_read_as_delivered(self):
        """Fewer answers than addresses means unanswered, not sent."""

        class _Terse:
            def __init__(self, organization=None):
                pass

            async def send_email(self, to_emails, results_out=None, **kwargs):
                if results_out is not None:
                    results_out.append(True)
                return (1, 0)

        svc, claimed = self._svc_with(_Terse)
        people = [_RecipientFacts(id=f"u{n}", email=f"m{n}@fd.co") for n in range(3)]

        await self._run(svc, people, _Terse)

        assert [a.status for a in claimed] == ["delivered", "retrying", "retrying"]


class TestReportedFailuresAreNotRecordedAsDelivered:
    """A provider that reports failure instead of raising must not read as sent.

    ``EmailService.send_email`` returns ``(sent, failed)`` and
    ``SMSService.send_bulk_sms`` returns a count; neither raises when the
    channel is disabled or the provider rejects a recipient. Marking those
    attempts "delivered" is not just a wrong audit row — the idempotency key
    then suppresses every later retry, so the member never gets the message and
    the record says they did. Email is the channel of record, which is exactly
    what this would silently drop.
    """

    async def test_email_reporting_zero_sent_is_recorded_for_retry(self):
        db = _db()
        recipients = [_user("u1", email="nobody@fd.co")]

        class _FailingEmail:
            def __init__(self, organization=None):
                pass

            async def send_email(self, to_emails, **kwargs):
                return (0, len(to_emails))  # disabled provider / rejected recipient

        svc = MessageDeliveryService(db)
        claimed = []

        async def _claim(message, user, channel):
            attempt = SimpleNamespace(
                status="pending",
                error=None,
                delivered_at=None,
                channel=channel,
                attempt_count=1,
                next_attempt_at=None,
            )
            claimed.append(attempt)
            return attempt

        svc._claim_delivery = _claim
        with patch("app.services.email_service.EmailService", _FailingEmail), patch(
            "app.services.email_service.wrap_email_body",
            return_value="<html></html>",
        ):
            await svc._send_email(_msg(priority="urgent"), recipients, org=None)

        assert len(claimed) == 1
        assert claimed[0].status == "retrying"
        assert claimed[0].next_attempt_at is not None
        assert claimed[0].delivered_at is None

    async def test_sms_reporting_zero_sent_is_recorded_for_retry(self):
        db = _db()
        recipients = [_user("u1", mobile="+15551234567")]
        svc = MessageDeliveryService(db)
        claimed = []

        async def _claim(message, user, channel):
            attempt = SimpleNamespace(
                status="pending",
                error=None,
                delivered_at=None,
                channel=channel,
                attempt_count=1,
                next_attempt_at=None,
            )
            claimed.append(attempt)
            return attempt

        svc._claim_delivery = _claim
        fake_sms = MagicMock()
        fake_sms.enabled = True
        fake_sms.send_bulk_sms = AsyncMock(return_value=0)  # Twilio rejected it
        with patch(
            "app.services.sms_service.SMSService", return_value=fake_sms
        ), _patch_sms_consent("u1"):
            await svc._send_sms(
                _msg(priority="urgent"),
                recipients,
                org=SimpleNamespace(name="FD"),
            )

        fake_sms.send_bulk_sms.assert_awaited_once()
        assert len(claimed) == 1
        assert claimed[0].status == "retrying"
        assert claimed[0].next_attempt_at is not None
        assert claimed[0].delivered_at is None


class TestSmsGating:
    async def test_sms_skipped_when_twilio_disabled(self):
        db = _db()
        recipients = [_user("u1", mobile="+15551234567")]
        svc = MessageDeliveryService(db)
        fake_sms = MagicMock()
        fake_sms.enabled = False
        fake_sms.send_bulk_sms = AsyncMock()
        with patch("app.services.sms_service.SMSService", return_value=fake_sms):
            await svc._send_sms(_msg(priority="urgent"), recipients, org=None)
        fake_sms.send_bulk_sms.assert_not_awaited()

    async def test_sms_uses_mobile_then_phone_for_opted_in_members(self):
        db = _db()
        recipients = [
            _user("u1", mobile="+1555mobile"),
            _user("u2", phone="+1555phone"),
            _user("u3", mobile="+1555nope", prefs={"sms_notifications": False}),
            _user("u4"),  # no number
        ]
        svc = MessageDeliveryService(db)
        fake_sms = MagicMock()
        fake_sms.enabled = True
        fake_sms.send_bulk_sms = AsyncMock(return_value=2)
        with patch(
            "app.services.sms_service.SMSService", return_value=fake_sms
        ), _patch_sms_consent("u1", "u2", "u3", "u4"):
            await svc._send_sms(
                _msg(priority="urgent"),
                recipients,
                org=SimpleNamespace(name="FD"),
            )
        assert fake_sms.send_bulk_sms.await_count == 2
        numbers = [call.args[0][0] for call in fake_sms.send_bulk_sms.await_args_list]
        assert numbers == ["+1555mobile", "+1555phone"]

    async def test_a_shared_handset_is_recorded_against_whoever_consented(self):
        """Two members on one number is ordinary in a volunteer department.

        The consent filter returned bare numbers, so the send path rebuilt the
        pairing by matching on the number — and matched the first recipient
        carrying it, who here is the member who never granted TCPA consent.
        The text went out correctly; the delivery record named the wrong
        person, and the one who did consent got no audit row at all.
        """
        db = _db()
        shared = "+15550000000"
        recipients = [
            _user("no-consent", mobile=shared),
            _user("consented", mobile=shared),
        ]
        svc = MessageDeliveryService(db)
        claimed = []

        async def _claim(message, user, channel):
            claimed.append(user)
            return SimpleNamespace(
                status="pending",
                error=None,
                delivered_at=None,
                channel=channel,
                attempt_count=1,
                next_attempt_at=None,
            )

        svc._claim_delivery = _claim
        fake_sms = MagicMock()
        fake_sms.enabled = True
        fake_sms.send_bulk_sms = AsyncMock(return_value=1)
        with patch(
            "app.services.sms_service.SMSService", return_value=fake_sms
        ), _patch_sms_consent("consented"):
            await svc._send_sms(
                _msg(priority="urgent"),
                recipients,
                org=SimpleNamespace(name="FD"),
            )

        assert claimed == ["consented"]

    async def test_sms_requires_consent_even_when_the_channel_is_on(self):
        # TCPA: the recorded consent gates the send independently of the
        # member's channel preference. u2 never granted consent, so despite
        # having a number and no opt-out they must not be texted.
        db = _db()
        recipients = [
            _user("u1", mobile="+1555consented"),
            _user("u2", mobile="+1555noconsent"),
        ]
        svc = MessageDeliveryService(db)
        fake_sms = MagicMock()
        fake_sms.enabled = True
        fake_sms.send_bulk_sms = AsyncMock(return_value=1)
        with patch(
            "app.services.sms_service.SMSService", return_value=fake_sms
        ), _patch_sms_consent("u1"):
            await svc._send_sms(
                _msg(priority="urgent"),
                recipients,
                org=SimpleNamespace(name="FD"),
            )
        numbers = fake_sms.send_bulk_sms.await_args.args[0]
        assert numbers == ["+1555consented"]

    async def test_no_consent_means_no_sms_at_all(self):
        # Fail closed: nobody asked, nobody texted — but deliver() still sent
        # the email, so the members were informed.
        db = _db()
        recipients = [_user("u1", mobile="+15551234567")]
        svc = MessageDeliveryService(db)
        fake_sms = MagicMock()
        fake_sms.enabled = True
        fake_sms.send_bulk_sms = AsyncMock()
        with patch(
            "app.services.sms_service.SMSService", return_value=fake_sms
        ), _patch_sms_consent():
            await svc._send_sms(
                _msg(priority="urgent"),
                recipients,
                org=SimpleNamespace(name="FD"),
            )
        fake_sms.send_bulk_sms.assert_not_awaited()


class TestEscalationRateLimit:
    """When the per-org escalation throttle trips, the costly channel is
    skipped — but the message itself and its in-app notification are unaffected
    (those are handled outside these channel methods)."""

    async def test_email_skipped_when_rate_limited(self):
        db = _db()
        recipients = [_user("u1", email="a@fd.co")]
        sent = {"called": False}

        class _FakeEmail:
            def __init__(self, organization=None):
                pass

            async def send_email(self, **kwargs):
                sent["called"] = True
                return (1, 0)

        svc = MessageDeliveryService(db)
        with patch(
            "app.core.security.is_rate_limited", new=AsyncMock(return_value=True)
        ), patch("app.services.email_service.EmailService", _FakeEmail), patch(
            "app.services.email_service.wrap_email_body", return_value="<html></html>"
        ):
            await svc._send_email(_msg(priority="urgent"), recipients, org=None)

        assert sent["called"] is False

    async def test_sms_skipped_when_rate_limited(self):
        db = _db()
        recipients = [_user("u1", mobile="+15551234567")]
        fake_sms = MagicMock()
        fake_sms.enabled = True
        fake_sms.send_bulk_sms = AsyncMock()
        svc = MessageDeliveryService(db)
        with patch(
            "app.core.security.is_rate_limited", new=AsyncMock(return_value=True)
        ), patch("app.services.sms_service.SMSService", return_value=fake_sms):
            await svc._send_sms(_msg(priority="urgent"), recipients, org=None)

        fake_sms.send_bulk_sms.assert_not_awaited()


class TestChannelsRunOnPlainValues:
    """Each channel rolls back on failure, and a rollback expires every
    instance in the session. Passing ORM objects between channels meant a
    later one read `message.title` off an expired instance, issued a lazy
    refresh from a sync context, and raised MissingGreenlet — inside its own
    `except Exception` handler, so it was logged as a delivery failure. Email
    is the channel of record, so an in-app failure took the email with it.
    """

    async def test_deliver_hands_channels_snapshots_not_orm_instances(self):
        seen: dict = {}
        db = _db()
        db.execute.return_value.scalars.return_value.all.return_value = []

        class Recording(MessageDeliveryService):
            async def _create_in_app(self, message, recipients):
                seen["in_app"] = (message, recipients)

            async def _send_email(self, message, recipients, org):
                seen["email"] = (message, recipients)

        svc = Recording(db)
        target = MessagingService(db)
        target._targeted_users = AsyncMock(return_value=[_user("u1", email="a@b.co")])
        with patch(
            "app.services.messaging_service.MessagingService", return_value=target
        ):
            await svc.deliver(_msg())

        for channel in ("in_app", "email"):
            message, recipients = seen[channel]
            assert isinstance(message, _MessageFacts), channel
            assert all(isinstance(r, _RecipientFacts) for r in recipients), channel
        # The values still have to be right, not merely the right type.
        assert seen["email"][0].title == "Roof collapse drill"
        assert [r.id for r in seen["email"][1]] == ["u1"]

    async def test_claim_delivery_takes_ids(self):
        """It rolls back on a duplicate key, which expires whatever it was
        handed — so it must not be handed anything it would then read."""
        import inspect

        params = list(
            inspect.signature(MessageDeliveryService._claim_delivery).parameters
        )
        assert params == ["self", "message_id", "user_id", "channel"]


class TestSmsAttribution:
    async def test_two_members_sharing_a_number_are_claimed_separately(self):
        """A married couple on one handset is ordinary in a volunteer
        department. Keying the recipients by phone number collapsed them, and
        the delivery row was attributed to whichever came last — including one
        who had never given TCPA consent."""
        shared = "+15550000000"
        recipients = [_user("u1", mobile=shared), _user("u2", mobile=shared)]
        db = _db()
        svc = MessageDeliveryService(db)
        claims: list = []

        async def record(message_id, user_id, channel):
            claims.append((user_id, channel))
            return None  # already claimed; the send itself is not the point

        svc._claim_delivery = record
        fake_sms = MagicMock()
        fake_sms.enabled = True
        fake_sms.send_bulk_sms = AsyncMock(return_value=1)
        with patch(
            "app.services.sms_service.SMSService", return_value=fake_sms
        ), _patch_sms_consent("u1", "u2"):
            await svc._send_sms(
                _facts(priority="urgent"), recipients, org=SimpleNamespace(name="FD")
            )

        assert sorted(claims) == [("u1", "sms"), ("u2", "sms")]


class TestPublishScheduledMessages:
    """The publish task marks due messages live (clears scheduled_at) and then
    delivers them via the shared escalation path."""

    async def test_publishes_due_messages_and_clears_schedule(self):
        from app.services.scheduled_tasks import run_publish_scheduled_messages

        due = SimpleNamespace(
            scheduled_at=datetime.now(timezone.utc) - timedelta(minutes=1),
            is_active=True,
            deleted_at=None,
        )
        db = MagicMock()
        db.commit = AsyncMock()
        exec_result = MagicMock()
        exec_result.scalars.return_value.all.return_value = [due]
        db.execute = AsyncMock(return_value=exec_result)

        with patch.object(
            MessageDeliveryService, "deliver", new=AsyncMock()
        ) as deliver, patch.object(
            MessagingService, "materialize_recipients", new=AsyncMock()
        ) as materialize:
            result = await run_publish_scheduled_messages(db)

        assert result["published"] == 1
        materialize.assert_awaited_once_with(due)
        # Marked live before delivery so a failure can't cause a re-escalation.
        assert due.scheduled_at is None
        deliver.assert_awaited_once()
        db.commit.assert_awaited()
        claim_statement = db.execute.await_args.args[0]
        assert claim_statement._for_update_arg.skip_locked is True

    async def test_one_bad_message_does_not_abandon_the_rest_of_the_batch(self):
        """The claim (scheduled_at = NULL) is committed for the whole batch
        before any delivery. So an exception mid-loop did not just skip that
        message — every remaining one was already claimed and would never be
        picked up again, going live with no email, ever."""
        from app.services import scheduled_tasks

        good, bad = _msg(), _msg()
        good.id, bad.id = "ok", "boom"
        good.is_active = bad.is_active = True
        good.scheduled_at = bad.scheduled_at = datetime(2020, 1, 1, tzinfo=timezone.utc)
        db = _db()
        db.execute = AsyncMock(
            return_value=MagicMock(
                scalars=MagicMock(
                    return_value=MagicMock(all=MagicMock(return_value=[bad, good]))
                )
            )
        )
        delivered: list = []

        class Delivery:
            def __init__(self, _db):
                pass

            async def deliver(self, message):
                delivered.append(message.id)

        class Messaging:
            def __init__(self, _db):
                pass

            async def materialize_recipients(self, message):
                if message.id == "boom":
                    raise RuntimeError("audience resolution failed")

        # Imported inside the function, so patch them where they are defined.
        with patch(
            "app.services.message_delivery_service.MessageDeliveryService", Delivery
        ), patch("app.services.messaging_service.MessagingService", Messaging):
            result = await scheduled_tasks.run_publish_scheduled_messages(db)

        assert delivered == ["ok"], "the healthy message must still go out"
        assert result["published"] == 1
        assert result["failed"] == 1

    async def test_two_publishers_and_retry_deliver_each_channel_once(self):
        """A second publisher/retry loses the same durable delivery keys."""
        recipient = _user("u1", email="member@fd.co", mobile="+15551234567")
        claimed = set()
        in_app = set()
        channel_sends = {"email": 0, "sms": 0}

        class RacingDelivery(MessageDeliveryService):
            async def _create_in_app(self, message, recipients):
                # Models the notification_logs unique constraint.
                for user in recipients:
                    in_app.add((message.id, user.id, "in_app"))

            async def _send_email(self, message, recipients, org):
                key = (message.id, recipients[0].id, "email")
                if key not in claimed:
                    claimed.add(key)
                    channel_sends["email"] += 1

            async def _send_sms(self, message, recipients, org):
                key = (message.id, recipients[0].id, "sms")
                if key not in claimed:
                    claimed.add(key)
                    channel_sends["sms"] += 1

        first, second = RacingDelivery(_db()), RacingDelivery(_db())
        for worker in (first, second):
            # deliver() re-reads the recipients before the SMS channel; hand
            # the same member back so the racing subclass sees them.
            worker.db.execute.return_value.scalars.return_value.all.return_value = [
                recipient
            ]
        target = MessagingService(first.db)
        target._targeted_users = AsyncMock(return_value=[recipient])
        # One shared patch encloses both workers, avoiding concurrent patch
        # contexts while the deliveries themselves genuinely overlap.
        with patch(
            "app.services.messaging_service.MessagingService", return_value=target
        ):
            await asyncio.gather(
                first.deliver(_msg(priority="urgent")),
                second.deliver(_msg(priority="urgent")),
            )
            # A later task retry must also observe the durable keys.
            await first.deliver(_msg(priority="urgent"))

        assert in_app == {("m1", "u1", "in_app")}
        assert channel_sends == {"email": 1, "sms": 1}

    async def test_deactivates_expired_due_message_without_delivery(self):
        from app.services.scheduled_tasks import run_publish_scheduled_messages

        due = SimpleNamespace(
            scheduled_at=datetime.now(timezone.utc) - timedelta(minutes=2),
            expires_at=datetime.now() - timedelta(minutes=1),
            is_active=True,
            deleted_at=None,
        )
        db = MagicMock(commit=AsyncMock())
        result_set = MagicMock()
        result_set.scalars.return_value.all.return_value = [due]
        db.execute = AsyncMock(return_value=result_set)

        with patch.object(
            MessageDeliveryService, "deliver", new=AsyncMock()
        ) as deliver:
            result = await run_publish_scheduled_messages(db)

        assert result == {
            "task": "publish_scheduled_messages",
            "published": 0,
            "expired": 1,
            "failed": 0,
        }
        assert due.is_active is False
        assert due.scheduled_at is None
        deliver.assert_not_awaited()

    async def test_one_message_failure_does_not_lose_the_rest_of_the_batch(self):
        """A message that fails mid-loop must not propagate and orphan every
        message still left in `due`. (Each message is now claimed in its own
        savepoint, MSG2-11, so a failure leaves only that message scheduled
        for the next run) (same shape as CRON2-31-1/5/6's session-poisoning
        class: a claim/dedup marker must not be stamped independent of
        whether the action it guards actually happened for every item)."""
        from app.services.scheduled_tasks import run_publish_scheduled_messages

        bad = SimpleNamespace(
            id="bad",
            scheduled_at=datetime.now(timezone.utc) - timedelta(minutes=2),
            expires_at=None,
            is_active=True,
            deleted_at=None,
        )
        good = SimpleNamespace(
            id="good",
            scheduled_at=datetime.now(timezone.utc) - timedelta(minutes=1),
            expires_at=None,
            is_active=True,
            deleted_at=None,
        )
        db = MagicMock()
        db.commit = AsyncMock()
        db.rollback = AsyncMock()
        db.refresh = AsyncMock()
        # Each message is claimed in a savepoint of its own (MSG2-11).
        savepoint = MagicMock()
        savepoint.__aenter__ = AsyncMock(return_value=None)
        savepoint.__aexit__ = AsyncMock(return_value=False)
        db.begin_nested = MagicMock(return_value=savepoint)
        result_set = MagicMock()
        result_set.scalars.return_value.all.return_value = [bad, good]
        db.execute = AsyncMock(return_value=result_set)

        with patch.object(
            MessagingService,
            "materialize_recipients",
            new=AsyncMock(side_effect=[Exception("boom"), None]),
        ), patch.object(MessageDeliveryService, "deliver", new=AsyncMock()) as deliver:
            result = await run_publish_scheduled_messages(db)

        assert result["published"] == 1
        assert result["failed"] == 1
        # Only the surviving message is delivered — `good` was not skipped
        # even though `bad` (processed first) raised. (Against a real
        # session, `bad`'s savepoint rollback leaves it scheduled for the
        # next run; test_messaging_publish_failure_integration proves that,
        # which a mock cannot.)
        assert good.scheduled_at is None
        deliver.assert_awaited_once_with(good)
        # The rolled-back savepoint expires every persistent object in the
        # session, so `good` must be refreshed before its attributes are read
        # again.
        db.refresh.assert_awaited_with(good)


@pytest.mark.integration
class TestPublishScheduledMessagesCommitFailureIsSurvivable:
    """CRON-31-1 addendum (Codex-caught): the mock-based test above proves
    the batch survives materialize_recipients() *raising*, but not the
    narrower case where the risk actually lives — db.commit() itself
    failing (a real flush error, e.g. an FK violation on the just-added
    recipient rows). Against a real connection, *any* attribute read on
    *any* loaded object raises PendingRollbackError until an explicit
    rollback runs — not just on an expired object. The pre-fix except
    block read `getattr(message, "id", "?")` for its own log line
    *before* calling db.rollback(), so that read itself raised and
    propagated out of the whole function, taking every remaining message
    in the batch down with it. This needs a real DB session: a MagicMock
    attribute read never raises on its own."""

    async def test_a_commit_failure_on_one_message_does_not_abort_the_batch(
        self, db_session
    ):
        from app.models.notification import DepartmentMessage
        from app.services.scheduled_tasks import run_publish_scheduled_messages

        org = Organization(name="Commit Failure Org", slug="cron-31-1-commit-fail")
        db_session.add(org)
        await db_session.flush()

        bad = DepartmentMessage(
            organization_id=org.id,
            title="bad",
            body="b",
            scheduled_at=datetime.now(timezone.utc) - timedelta(minutes=2),
        )
        good = DepartmentMessage(
            organization_id=org.id,
            title="good",
            body="b",
            scheduled_at=datetime.now(timezone.utc) - timedelta(minutes=1),
        )
        db_session.add_all([bad, good])
        await db_session.commit()
        # Captured now, not read off `good` after the call: see the
        # `delivered_ids`/`good_id` comment below for why.
        good_id = good.id

        # A user id that doesn't exist violates department_message_recipients'
        # FK on user_id — the commit right after materialize_recipients()
        # fails with a real IntegrityError, not a Python-level raise. Only
        # `bad`'s targeting returns this ghost user; `good`'s returns none,
        # so it must succeed regardless of which message the "due" query
        # (unordered) happens to process first.
        ghost_user = SimpleNamespace(id="ghost-user-does-not-exist")

        async def _targeted_users(self_, message, organization_id):
            return [ghost_user] if message.title == "bad" else []

        # `message.id` is captured here, inside the mock, at call time —
        # not via `deliver.await_args.args[0].id` after the function
        # returns (CRON3-31-1, found while investigating a ~37% flake this
        # exact assertion caused once the org-active filter's added JOIN
        # started reordering the unordered "due" query's rows).
        #
        # When `good` is processed *before* `bad` in that unordered batch,
        # `deliver(good)` runs and returns cleanly — but `bad`'s failure a
        # moment later calls `db.rollback()`, which expires every
        # persistent object in the session, `good` included, not just
        # `bad`'s. Reading `good.id` (or the identical object handed to the
        # mock) *after* the whole function has returned then needs an
        # implicit lazy refresh outside the async greenlet bridge and
        # raises `MissingGreenlet` — intermittently, only on the ~50% of
        # runs where MySQL happens to return `good` first, which is exactly
        # why this looked like a suite-scale flake rather than a
        # deterministic bug: nothing here is expired at the moment
        # `deliver()` actually runs, only later, and only for one of the
        # two possible orderings.
        delivered_ids: list[str] = []

        async def _capture_deliver(message, *args, **kwargs):
            delivered_ids.append(message.id)

        with patch.object(
            MessagingService, "_targeted_users", new=_targeted_users
        ), patch.object(
            MessageDeliveryService,
            "deliver",
            new=AsyncMock(side_effect=_capture_deliver),
        ) as deliver:
            result = await run_publish_scheduled_messages(db_session)

        assert result["failed"] == 1
        assert result["published"] == 1
        deliver.assert_awaited_once()
        assert delivered_ids == [good_id]


if __name__ == "__main__":  # pragma: no cover
    import pytest

    raise SystemExit(pytest.main([__file__, "-v"]))
