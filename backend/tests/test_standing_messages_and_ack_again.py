"""Standing notices follow the roster, clearing is per member, and asking again.

Owner decisions MSG2-14 and MSG2-16: a message kept in the inbox after it is
read is for whoever is on the roster today, and the Dashboard's clear hides it
for one member only; an acknowledgment survives an edit unless the editor asks
again, and members are told when one becomes required.
"""

from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select

from app.models.notification import (
    DepartmentMessage,
    DepartmentMessageDelivery,
    DepartmentMessageRecipient,
    NotificationLog,
)
from app.models.user import Organization, User, UserStatus
from app.services import scheduled_tasks
from app.services.message_delivery_service import (
    ACK_SETTLED_REASON,
    MessageDeliveryService,
)
from app.services.messaging_service import MessagingService
from tests.test_messaging_edit_audience_integration import _org, _user

pytestmark = pytest.mark.integration


class _Dept:
    def __init__(self, db, org_id, author_id, member_id, service):
        self.db = db
        self.org_id = org_id
        self.author_id = author_id
        self.member_id = member_id
        self.service = service

    async def post(self, **fields):
        message, error = await self.service.create_message(
            organization_id=self.org_id,
            posted_by=self.author_id,
            title="New SOP",
            body="Read it.",
            **fields,
        )
        assert error is None, error
        return message.id

    async def edit(self, message_id, **updates):
        return await self.service.update_message(message_id, self.org_id, updates)

    async def acknowledge(self, message_id, user_id=None):
        ok, error, _ = await self.service.acknowledge_message(
            message_id, user_id or self.member_id, self.org_id
        )
        assert ok, error

    async def row(self, message_id, user_id=None):
        return await self.db.scalar(
            select(DepartmentMessageRecipient)
            .where(
                DepartmentMessageRecipient.message_id == message_id,
                DepartmentMessageRecipient.user_id == (user_id or self.member_id),
            )
            .execution_options(populate_existing=True)
        )

    async def dashboard(self, user_id=None):
        inbox = await self.service.get_inbox(
            self.org_id, user_id or self.member_id, include_read=False
        )
        return [entry["id"] for entry in inbox]

    async def ack_emails(self, message_id):
        """(channel, status, error) of each acknowledgment request email."""
        rows = await self.db.execute(
            select(
                DepartmentMessageDelivery.channel,
                DepartmentMessageDelivery.status,
                DepartmentMessageDelivery.error,
            )
            .where(
                DepartmentMessageDelivery.message_id == message_id,
                DepartmentMessageDelivery.channel != "email",
            )
            .order_by(DepartmentMessageDelivery.channel)
        )
        return [tuple(row) for row in rows]


@pytest.fixture
async def dept(db_session):
    org = await _org(db_session)
    author = await _user(db_session, org)
    member = await _user(db_session, org)
    ids = (str(org.id), str(author.id), str(member.id))
    await db_session.commit()
    return _Dept(db_session, *ids, MessagingService(db_session))


@pytest.fixture
def mailed():
    """Everything emailed, as (addresses, subject, body), sending nothing."""
    sent = []

    async def send_email(self, to_emails, subject, html_body, results_out, **_):
        sent.append((list(to_emails), subject, html_body))
        results_out.extend([True] * len(to_emails))
        return len(to_emails), 0

    with (
        patch("app.services.email_service.EmailService.send_email", send_email),
        patch("app.core.security.is_rate_limited", AsyncMock(return_value=False)),
    ):
        yield sent


class TestStandingNoticesFollowTheRoster:
    async def test_a_new_member_is_given_it_and_told_once(self, dept, mailed):
        standing = await dept.post(is_persistent=True)
        ordinary = await dept.post()
        newcomer = await _user(dept.db, await dept.db.get(Organization, dept.org_id))
        newcomer_id, address = str(newcomer.id), newcomer.email
        await dept.db.commit()

        first = await scheduled_tasks.run_sync_standing_messages(dept.db)
        second = await scheduled_tasks.run_sync_standing_messages(dept.db)

        assert (first["members_added"], second["members_added"]) == (1, 0)
        assert await dept.dashboard(newcomer_id) == [standing]
        assert await dept.row(ordinary, newcomer_id) is None
        assert [to for to, _, _ in mailed] == [[address]]

    async def test_a_member_who_left_no_longer_owes_it(self, dept, mailed):
        message_id = await dept.post(is_persistent=True, requires_acknowledgment=True)
        member = await dept.db.get(User, dept.member_id)
        member.status = UserStatus.DROPPED_VOLUNTARY
        await dept.db.commit()

        await scheduled_tasks.run_sync_standing_messages(dept.db)

        report = await dept.service.get_acknowledgment_report(message_id, dept.org_id)
        assert report["total_targeted"] == 0
        assert mailed == []

    async def test_a_leavers_acknowledgment_is_kept(self, dept, mailed):
        message_id = await dept.post(is_persistent=True, requires_acknowledgment=True)
        await dept.acknowledge(message_id)
        member = await dept.db.get(User, dept.member_id)
        member.status = UserStatus.DROPPED_VOLUNTARY
        await dept.db.commit()

        await scheduled_tasks.run_sync_standing_messages(dept.db)
        revoked_at = (await dept.row(message_id)).revoked_at
        await scheduled_tasks.run_sync_standing_messages(dept.db)

        row = await dept.row(message_id)
        assert row.acknowledged_at is not None
        assert revoked_at is not None
        assert row.revoked_at == revoked_at


class TestClearing:
    async def test_it_leaves_one_members_dashboard_and_nothing_else(self, dept):
        message_id = await dept.post(is_persistent=True)
        other = await _user(dept.db, await dept.db.get(Organization, dept.org_id))
        other_id = str(other.id)
        await dept.db.commit()
        await scheduled_tasks.run_sync_standing_messages(dept.db)

        ok, error = await dept.service.clear_message(
            message_id, dept.member_id, dept.org_id
        )

        assert ok, error
        assert await dept.dashboard() == []
        assert await dept.dashboard(other_id) == [message_id]
        everything = await dept.service.get_inbox(dept.org_id, dept.member_id)
        assert [m["id"] for m in everything] == [message_id]
        assert await dept.service.get_unread_count(dept.org_id, dept.member_id) == 0

    async def test_not_while_an_acknowledgment_is_owed(self, dept):
        message_id = await dept.post(is_persistent=True, requires_acknowledgment=True)

        ok, error = await dept.service.clear_message(
            message_id, dept.member_id, dept.org_id
        )

        assert (ok, error) == (False, "Acknowledge this message before you clear it")
        assert (await dept.row(message_id)).cleared_at is None

    async def test_not_somebody_elses_message(self, dept):
        message_id = await dept.post(
            is_persistent=True,
            target_type="members",
            target_member_ids=[dept.member_id],
        )

        ok, error = await dept.service.clear_message(
            message_id, dept.author_id, dept.org_id
        )

        assert (ok, error) == (False, "Message not found")


class TestAskingForAnAcknowledgment:
    async def test_an_edit_alone_keeps_the_ones_given(self, dept):
        message_id = await dept.post(requires_acknowledgment=True)
        await dept.acknowledge(message_id)

        updated, error = await dept.edit(message_id, body="Read it all.")

        assert error is None
        assert updated._ack_requested is False
        assert (await dept.row(message_id)).acknowledged_at is not None
        assert await dept.ack_emails(message_id) == []

    async def test_asking_again_sets_them_aside_and_tells_everyone(self, dept, mailed):
        message_id = await dept.post(requires_acknowledgment=True, is_persistent=True)
        await dept.acknowledge(message_id)
        given = (await dept.row(message_id)).acknowledged_at
        await dept.service.clear_message(message_id, dept.member_id, dept.org_id)

        updated, error = await dept.edit(message_id, body="Changed.", ask_again=True)
        assert error is None, error
        assert updated._ack_requested is True
        await MessageDeliveryService(dept.db).deliver_ack_requests(updated)

        row = await dept.row(message_id)
        assert row.acknowledged_at is None
        assert row.previous_acknowledged_at == given
        assert row.cleared_at is None
        assert await dept.dashboard() == [message_id]
        assert await dept.ack_emails(message_id) == [("ack_email_1", "delivered", None)]
        ((_, subject, body),) = mailed
        assert subject == "Please acknowledge: New SOP"
        assert "even if you acknowledged it before" in body
        assert "Changed." in body
        report = await dept.service.get_acknowledgment_report(message_id, dept.org_id)
        (entry,) = report["recipients"]
        assert entry["is_acknowledged"] is False
        assert entry["previous_acknowledged_at"] == given.isoformat()
        assert entry["email_delivery"]["status"] == "delivered"

    async def test_becoming_required_tells_the_members_who_have_it(self, dept, mailed):
        message_id = await dept.post()
        await dept.service.mark_as_read(message_id, dept.member_id, dept.org_id)

        updated, error = await dept.edit(message_id, requires_acknowledgment=True)
        assert error is None, error
        await MessageDeliveryService(dept.db).deliver_ack_requests(updated)

        ((_, _, body),) = mailed
        assert "now needs your acknowledgment" in body
        bell = await dept.db.scalar(
            select(NotificationLog).where(
                NotificationLog.recipient_id == dept.member_id,
                NotificationLog.subject == "Please acknowledge: New SOP",
            )
        )
        assert bell.action_url == f"/messages/{message_id}"

    async def test_each_request_is_sent_once(self, dept, mailed):
        message_id = await dept.post(requires_acknowledgment=True)
        updated, _ = await dept.edit(message_id, ask_again=True)
        delivery = MessageDeliveryService(dept.db)
        await delivery.deliver_ack_requests(updated)
        await dept.db.refresh(updated)
        await delivery.deliver_ack_requests(updated)
        assert len(mailed) == 1

        updated, _ = await dept.edit(message_id, ask_again=True)
        await delivery.deliver_ack_requests(updated)

        assert len(mailed) == 2
        assert [c for c, _, _ in await dept.ack_emails(message_id)] == [
            "ack_email_1",
            "ack_email_2",
        ]

    async def test_the_retry_task_sends_one_the_background_run_missed(
        self, dept, mailed
    ):
        message_id = await dept.post(requires_acknowledgment=True)
        await dept.edit(message_id, ask_again=True)

        await scheduled_tasks.run_retry_message_deliveries(dept.db)

        # The request alone: the retry must not send the message itself too.
        assert [subject for _, subject, _ in mailed] == ["Please acknowledge: New SOP"]

    async def test_a_member_who_answers_first_is_not_emailed(self, dept, mailed):
        message_id = await dept.post(requires_acknowledgment=True)
        updated, _ = await dept.edit(message_id, ask_again=True)
        await dept.acknowledge(message_id)

        await MessageDeliveryService(dept.db).deliver_ack_requests(updated)

        assert mailed == []
        assert await dept.ack_emails(message_id) == [
            ("ack_email_1", "failed", ACK_SETTLED_REASON)
        ]

    async def test_a_message_that_asks_for_none_is_refused(self, dept):
        message_id = await dept.post()

        updated, error = await dept.edit(message_id, title="Edited", ask_again=True)

        assert updated is None
        assert "requires acknowledgment" in error
        stored = await dept.db.scalar(
            select(DepartmentMessage.title).where(DepartmentMessage.id == message_id)
        )
        assert stored == "New SOP"
