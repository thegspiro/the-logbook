"""An interrupted worker must not suppress a department message for good.

`MessageDeliveryService._claim_delivery` writes one `pending` row per
recipient and commits it *before* the send. That is what makes a delivery
auditable and stops two workers emailing the same member twice, and it costs a
window: a worker that dies between claiming and recording the result leaves
rows nothing revisits, while the unique idempotency key makes every later
attempt skip those members. Nobody is emailed and the audit row says an
attempt is still in flight — on the channel of record (CLAUDE.md pitfall #18).

Sending the batch through one connection widened that window from a single
member to a whole department, which is what makes recovery necessary rather
than merely tidy. Two halves: an abandoned claim can be taken over, and
something goes looking for them.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.notification import (
    DepartmentMessage,
    DepartmentMessageDelivery,
)
from app.models.user import Organization, User
from app.services.message_delivery_service import MessageDeliveryService

pytestmark = [pytest.mark.integration]


async def _org(db):
    org = Organization(name="Claim FD", slug=f"claim-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _user(db, org):
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"member-{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex[:8]}@example.test",
        first_name="Sam",
        last_name="Reed",
        password_hash="x",
    )
    db.add(user)
    await db.flush()
    return user


async def _message(db, org, user):
    message = DepartmentMessage(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        title="Roof collapse drill",
        body="0700 Saturday",
        target_type="all",
        posted_by=user.id,
    )
    db.add(message)
    await db.flush()
    return message


async def _claim_row(db, message, user, status="pending", age_minutes=90):
    row = DepartmentMessageDelivery(
        id=str(uuid.uuid4()),
        message_id=message.id,
        recipient_id=user.id,
        channel="email",
        status=status,
        idempotency_key=f"department-message:{message.id}:{user.id}:email",
        attempted_at=datetime.now(timezone.utc) - timedelta(minutes=age_minutes),
    )
    db.add(row)
    # Committed, not just flushed: `_claim_delivery` rolls back on the unique
    # violation it is *expected* to hit here, and under the savepoint-based
    # session fixture that rollback would otherwise discard this row along
    # with the rest of the setup — leaving the reclaim nothing to find and
    # every assertion below passing for the wrong reason.
    await db.commit()
    return row


class TestAnAbandonedClaimCanBeTakenOver:
    async def test_a_stale_pending_claim_is_handed_back(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        message = await _message(db_session, org, user)
        stranded = await _claim_row(db_session, message, user)

        claimed = await MessageDeliveryService(db_session)._claim_delivery(
            message.id, user.id, "email"
        )

        assert claimed is not None, (
            "an abandoned claim that nothing can take over suppresses this "
            "member's copy of the message permanently"
        )
        assert claimed.id == stranded.id
        # Re-stamped, so a second worker scanning the same row finds it fresh
        # and leaves it alone rather than sending a third copy.
        assert claimed.attempted_at > datetime.now(timezone.utc) - timedelta(minutes=1)

    async def test_a_fresh_pending_claim_is_left_alone(self, db_session):
        """Another worker is mid-send; taking its claim would double-send."""
        org = await _org(db_session)
        user = await _user(db_session, org)
        message = await _message(db_session, org, user)
        await _claim_row(db_session, message, user, age_minutes=1)

        claimed = await MessageDeliveryService(db_session)._claim_delivery(
            message.id, user.id, "email"
        )

        assert claimed is None

    @pytest.mark.parametrize("status", ["delivered", "failed"])
    async def test_a_resolved_claim_is_never_reclaimed(self, db_session, status):
        """Delivered is done. Failed carries a recorded outcome, and a retry
        that nobody asked for would overwrite it."""
        org = await _org(db_session)
        user = await _user(db_session, org)
        message = await _message(db_session, org, user)
        await _claim_row(db_session, message, user, status=status)

        claimed = await MessageDeliveryService(db_session)._claim_delivery(
            message.id, user.id, "email"
        )

        assert claimed is None


class TestTheSweepFindsThem:
    async def test_a_stranded_claim_is_re_delivered_to_that_member_only(
        self, db_session, monkeypatch
    ):
        from app.services import scheduled_tasks

        org = await _org(db_session)
        author = await _user(db_session, org)
        stranded_member = await _user(db_session, org)
        message = await _message(db_session, org, author)
        await _claim_row(db_session, message, stranded_member)

        # A second member whose claim resolved: the sweep must not re-notify
        # somebody who already received it.
        delivered_member = await _user(db_session, org)
        await _claim_row(db_session, message, delivered_member, status="delivered")

        calls = []

        async def _capture(self, msg, only_user_ids=None):
            calls.append((str(msg.id), set(only_user_ids or ())))

        # The task imports the class from its own module and instantiates it,
        # so patching the method on the class is what the sweep will call.
        monkeypatch.setattr(MessageDeliveryService, "deliver", _capture)

        result = await scheduled_tasks.run_recover_stranded_message_deliveries(
            db_session
        )

        assert result["messages"] == 1
        assert calls == [(str(message.id), {str(stranded_member.id)})]

    async def test_a_deactivated_message_is_not_re_delivered(
        self, db_session, monkeypatch
    ):
        """Recovering a claim is no reason to mail out a notice leadership
        took down. The normal entry point requires an active message; the
        sweep has to apply the same rule."""
        from app.services import scheduled_tasks

        org = await _org(db_session)
        author = await _user(db_session, org)
        member = await _user(db_session, org)
        message = await _message(db_session, org, author)
        message.is_active = False
        await _claim_row(db_session, message, member)

        calls = []

        async def _capture(self, msg, only_user_ids=None):
            calls.append(str(msg.id))

        monkeypatch.setattr(MessageDeliveryService, "deliver", _capture)

        result = await scheduled_tasks.run_recover_stranded_message_deliveries(
            db_session
        )

        assert result["messages"] == 0
        assert calls == []

    async def test_an_undeliverable_claim_is_retired_rather_than_skipped(
        self, db_session, monkeypatch
    ):
        """Skipping left it `pending` forever, and the scan is oldest-first and
        bounded — so one deactivated message with enough stranded claims fills
        the window on every sweep and starves the recoverable ones behind it.
        A fix for one suppressed message must not suppress others.

        The scan limit is lowered to one here rather than writing five hundred
        rows: the starvation is a property of the cap, not of its size.
        """
        from app.services import scheduled_tasks

        monkeypatch.setattr(scheduled_tasks, "_STRANDED_CLAIM_SCAN_LIMIT", 1)

        org = await _org(db_session)
        author = await _user(db_session, org)

        # Older, and undeliverable: first in line for an oldest-first scan.
        dead_member = await _user(db_session, org)
        dead_message = await _message(db_session, org, author)
        dead_message.is_active = False
        dead_claim = await _claim_row(
            db_session, dead_message, dead_member, age_minutes=120
        )

        live_member = await _user(db_session, org)
        live_message = await _message(db_session, org, author)
        await _claim_row(db_session, live_message, live_member, age_minutes=60)

        calls = []

        async def _capture(self, msg, only_user_ids=None):
            calls.append(str(msg.id))

        monkeypatch.setattr(MessageDeliveryService, "deliver", _capture)

        result = await scheduled_tasks.run_recover_stranded_message_deliveries(
            db_session
        )

        assert result["retired"] == 1
        await db_session.refresh(dead_claim)
        assert dead_claim.status == "failed"
        assert "no longer active" in (dead_claim.error or "")
        # And the live message got the window, rather than losing it to a claim
        # that can never be delivered.
        assert calls == [str(live_message.id)]

    async def test_a_claim_for_somebody_no_longer_targeted_is_retired(
        self, db_session, monkeypatch
    ):
        """`deliver()` drops members no longer in the audience, which is right,
        and leaves their claim `pending`, which is not: the sweep would
        re-select the same rows on every pass, report the message recovered
        without changing anything, and eventually fill the bounded window with
        claims that can never resolve.

        Narrowing an audience after publication is ordinary — an officer fixes
        the targeting on a notice that went to the wrong crew — so this is not
        a corner case.
        """
        from app.services import scheduled_tasks

        org = await _org(db_session)
        author = await _user(db_session, org)
        kept = await _user(db_session, org)
        dropped = await _user(db_session, org)

        message = await _message(db_session, org, author)
        # The audience as it stands now: `dropped` was claimed before an
        # officer narrowed it and is no longer in it.
        message.target_type = "members"
        message.target_member_ids = [kept.id]
        dropped_claim = await _claim_row(db_session, message, dropped)
        await _claim_row(db_session, message, kept)

        calls = []

        async def _capture(self, msg, only_user_ids=None):
            calls.append(set(only_user_ids or ()))

        monkeypatch.setattr(MessageDeliveryService, "deliver", _capture)

        result = await scheduled_tasks.run_recover_stranded_message_deliveries(
            db_session
        )

        await db_session.refresh(dropped_claim)
        assert dropped_claim.status == "failed"
        assert "no longer in the message audience" in (dropped_claim.error or "")
        assert result["retired"] == 1
        # And the member who is still targeted is the only one re-delivered to.
        assert calls == [{str(kept.id)}]

    async def test_a_fresh_claim_is_not_swept(self, db_session, monkeypatch):
        from app.services import scheduled_tasks

        org = await _org(db_session)
        author = await _user(db_session, org)
        member = await _user(db_session, org)
        message = await _message(db_session, org, author)
        await _claim_row(db_session, message, member, age_minutes=2)

        calls = []

        async def _capture(self, msg, only_user_ids=None):
            calls.append(str(msg.id))

        monkeypatch.setattr(MessageDeliveryService, "deliver", _capture)

        result = await scheduled_tasks.run_recover_stranded_message_deliveries(
            db_session
        )

        assert result["messages"] == 0
        assert calls == []

    async def test_a_deactivated_orgs_message_is_not_re_delivered(
        self, db_session, monkeypatch
    ):
        """Same reasoning as the deactivated-message case: a decommissioned
        department is no reason to keep mailing its members (CRON3-31-1, the
        same latent CRON-2 shape CRON2-31-11/CRON-31-5 found in other
        org-keyed loops in this file — nothing sets Organization.active =
        False today, so this only guards against a future regression)."""
        from app.services import scheduled_tasks

        org = await _org(db_session)
        org.active = False
        author = await _user(db_session, org)
        member = await _user(db_session, org)
        message = await _message(db_session, org, author)
        await _claim_row(db_session, message, member)

        calls = []

        async def _capture(self, msg, only_user_ids=None):
            calls.append(str(msg.id))

        monkeypatch.setattr(MessageDeliveryService, "deliver", _capture)

        result = await scheduled_tasks.run_recover_stranded_message_deliveries(
            db_session
        )

        assert result["messages"] == 0
        assert calls == []

    async def test_a_deactivated_orgs_stranded_claim_is_retired_not_left_pending(
        self, db_session, monkeypatch
    ):
        """Excluding a decommissioned org's claim from the stranded scan alone
        would leave it `pending` forever, sitting at the front of every
        oldest-first scan without ever being processed. It must be retired,
        the same as a deleted/deactivated message's claim."""
        from app.services import scheduled_tasks

        org = await _org(db_session)
        org.active = False
        author = await _user(db_session, org)
        member = await _user(db_session, org)
        message = await _message(db_session, org, author)
        claim = await _claim_row(db_session, message, member)

        calls = []

        async def _capture(self, msg, only_user_ids=None):
            calls.append(str(msg.id))

        monkeypatch.setattr(MessageDeliveryService, "deliver", _capture)

        result = await scheduled_tasks.run_recover_stranded_message_deliveries(
            db_session
        )

        assert result["retired"] == 1
        assert calls == []
        await db_session.refresh(claim)
        assert claim.status == "failed"

    async def test_a_failure_recovering_a_claim_logs_the_exception_type_not_its_text(
        self, db_session, monkeypatch
    ):
        """The per-message loop calls ``_targeted_users`` directly — unlike
        ``MessageDeliveryService.deliver()``'s own call to it, which already
        logs type-only (see ``test_a_failed_fan_out_is_logged_by_message_not_
        by_its_text`` in ``test_message_delivery_service.py``) — so whatever
        it raises past this loop's ``except`` reached the log as raw text. A
        member's own email address stands in for the kind of text a session
        or driver failure can carry (pitfall #33).
        """
        from loguru import logger as loguru_logger

        from app.services import scheduled_tasks

        org = await _org(db_session)
        author = await _user(db_session, org)
        member = await _user(db_session, org)
        message = await _message(db_session, org, author)
        await _claim_row(db_session, message, member)
        # Captured now: the handler's own rollback on the raised exception
        # expires these ORM instances, and refreshing them needs an await
        # this synchronous assertion code cannot give.
        message_id = str(message.id)
        member_email = member.email

        async def _boom(self, msg, org_id):
            raise RuntimeError(f"lookup failed for {member_email}")

        monkeypatch.setattr(
            "app.services.messaging_service.MessagingService._targeted_users",
            _boom,
        )

        lines: list[str] = []
        sink = loguru_logger.add(lambda m: lines.append(str(m)), level="WARNING")
        try:
            result = await scheduled_tasks.run_recover_stranded_message_deliveries(
                db_session
            )
        finally:
            loguru_logger.remove(sink)

        assert result["failed"] == 1
        logged = "".join(lines)
        assert message_id in logged
        assert "RuntimeError" in logged
        assert member_email not in logged


class TestPublishScheduledMessagesSkipsDeactivatedOrgs:
    """`run_publish_scheduled_messages` shares `DepartmentMessage` with the
    sweep above and had the identical gap (CRON3-31-1): a message due for a
    decommissioned org's members would still be published and escalated.
    Latent today — nothing sets Organization.active = False — but this task
    fans mail/SMS/push out to members the same as every other org-keyed loop
    in this file, and CRON2-31-11/CRON-31-5 already established that shape is
    worth closing before it becomes reachable."""

    async def test_a_deactivated_orgs_due_message_is_not_published(
        self, db_session, monkeypatch
    ):
        from datetime import datetime, timedelta, timezone

        from app.services import scheduled_tasks

        org = await _org(db_session)
        org.active = False
        author = await _user(db_session, org)
        message = await _message(db_session, org, author)
        message.scheduled_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        await db_session.commit()

        calls = []

        async def _capture(self, msg, only_user_ids=None):
            calls.append(str(msg.id))

        monkeypatch.setattr(MessageDeliveryService, "deliver", _capture)

        result = await scheduled_tasks.run_publish_scheduled_messages(db_session)

        assert result["published"] == 0
        assert calls == []
        await db_session.refresh(message)
        # Left alone entirely — still hidden, not silently claimed-but-unsent.
        assert message.scheduled_at is not None


class TestTheEmailStepSurvivesARolledBackClaim:
    """A claim that loses its key rolls the session back, and a rollback
    expires every instance in it. The message and the recipients are passed to
    the channels as plain values for that reason; the organization was still an
    ORM instance, and the email step read it afterwards from sync code, which
    raised MissingGreenlet ("greenlet_spawn has not been called") inside the
    step's catch-all. The members whose claims had just been taken were then
    never emailed, and their rows stayed pending.
    """

    async def test_the_other_members_are_still_emailed(self, db_session):
        from unittest.mock import patch

        from app.services.message_delivery_service import (
            _MessageFacts,
            _RecipientFacts,
        )

        org = await _org(db_session)
        author = await _user(db_session, org)
        already_told = await _user(db_session, org)
        waiting = await _user(db_session, org)
        message = await _message(db_session, org, author)
        # A delivered row for one member: their claim hits the unique key,
        # rolls back, and finds nothing to reclaim.
        await _claim_row(db_session, message, already_told, status="delivered")
        # Plain values, read now: the instances are expired by the time the
        # assertions below run.
        waiting_email = waiting.email
        waiting_id = str(waiting.id)
        facts = _MessageFacts(
            id=str(message.id),
            organization_id=str(org.id),
            title=message.title,
            body=message.body,
            expires_at=None,
            priority="normal",
            requires_acknowledgment=False,
        )
        people = [
            _RecipientFacts(id=str(already_told.id), email=already_told.email),
            _RecipientFacts(id=waiting_id, email=waiting_email),
        ]
        sent = {}

        async def smtp(self, to_emails, subject, html_body, **kwargs):
            # What the real send does first: read the department's own mail
            # settings and name off the organization it was built with.
            sent["org_name"] = self.organization.name
            sent["settings"] = self.organization.settings
            sent["to"] = list(to_emails)
            kwargs["results_out"].extend([True] * len(to_emails))
            return len(to_emails), 0

        with patch("app.services.email_service.EmailService.send_email", smtp):
            await MessageDeliveryService(db_session)._send_email(facts, people, org)

        assert sent.get("to") == [waiting_email]
        assert sent["org_name"] == "Claim FD"
        row = (
            await db_session.execute(
                select(DepartmentMessageDelivery).where(
                    DepartmentMessageDelivery.recipient_id == waiting_id,
                    DepartmentMessageDelivery.channel == "email",
                )
            )
        ).scalar_one()
        assert row.status == "delivered"

    async def test_a_failed_send_is_recorded_for_the_claims_already_taken(
        self, db_session
    ):
        """The order that was seen on a stack with no mail server.

        The first member's claim is taken, the second's rolls back, and the
        send then reports the first as not sent. Recording that reads the
        claim row, which the rollback had expired: the read raised, and the
        row stayed pending with no retry scheduled.
        """
        from unittest.mock import patch

        from app.services.message_delivery_service import (
            _MessageFacts,
            _RecipientFacts,
        )

        org = await _org(db_session)
        author = await _user(db_session, org)
        waiting = await _user(db_session, org)
        already_told = await _user(db_session, org)
        message = await _message(db_session, org, author)
        await _claim_row(db_session, message, already_told, status="delivered")
        facts = _MessageFacts(
            id=str(message.id),
            organization_id=str(org.id),
            title=message.title,
            body=message.body,
            expires_at=None,
            priority="normal",
            requires_acknowledgment=False,
        )
        # The member who can be claimed comes first, so their claim row is in
        # the session when the next claim rolls it back.
        people = [
            _RecipientFacts(id=str(waiting.id), email=waiting.email),
            _RecipientFacts(id=str(already_told.id), email=already_told.email),
        ]
        waiting_id = str(waiting.id)

        async def not_sent(self, to_emails, subject, html_body, **kwargs):
            kwargs["results_out"].extend([False] * len(to_emails))
            return 0, len(to_emails)

        with patch("app.services.email_service.EmailService.send_email", not_sent):
            await MessageDeliveryService(db_session)._send_email(facts, people, org)

        row = (
            await db_session.execute(
                select(DepartmentMessageDelivery).where(
                    DepartmentMessageDelivery.recipient_id == waiting_id,
                    DepartmentMessageDelivery.channel == "email",
                )
            )
        ).scalar_one()
        assert row.status == "retrying"
        assert row.error == "email reported not sent"
        assert row.next_attempt_at is not None
