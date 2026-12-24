"""A department message and its bell notice stay in step, and its date is true.

The bell carries the message's whole text. Deleting a message, switching it
off or taking a member out of its audience removed it from the inbox and left
that text in the bell, under a link that then said "Message not found".
"""

import asyncio
import threading
import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from sqlalchemy import select, update

from app.models.notification import (
    DepartmentMessageRecipient,
    NotificationChannel,
    NotificationLog,
)
from app.models.user import Organization, User, UserStatus
from app.services.message_delivery_service import MESSAGE_CATEGORY
from app.services.messaging_service import MessagingService
from app.services.notifications_service import NotificationsService
from app.services.sms_service import SMSService
from tests.clock_support import reread_each_test


def _clock() -> dict[str, Any]:
    return {"NOW": datetime.now(UTC).replace(microsecond=0)}


(NOW,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


async def _org(db):
    org = Organization(name="Bell FD", slug=f"bell-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _user(db, org):
    user = User(
        organization_id=org.id,
        username=f"m-{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex[:8]}@example.test",
        first_name="A",
        last_name="B",
        password_hash="x",
        status=UserStatus.ACTIVE,
    )
    db.add(user)
    await db.flush()
    return user


async def _posted(db, org, author, members, **fields):
    """A published message with the bell notice delivery writes for each."""
    message, error = await MessagingService(db).create_message(
        organization_id=org.id,
        posted_by=author.id,
        title="Station closed",
        body="Use the side door",
        target_type="members",
        target_member_ids=[m.id for m in members],
        **fields,
    )
    assert error is None, error
    for member in members:
        db.add(
            NotificationLog(
                organization_id=org.id,
                recipient_id=member.id,
                department_message_id=message.id,
                channel=NotificationChannel.IN_APP,
                category=MESSAGE_CATEGORY,
                subject=message.title,
                message=message.body,
                action_url=f"/messages/{message.id}",
                delivered=True,
                expires_at=message.expires_at,
                notification_metadata={"message_id": message.id},
            )
        )
    await db.commit()
    return message


async def _bell(db, org, member) -> list[str]:
    rows, *_ = await NotificationsService(db).get_user_notifications(org.id, member.id)
    return [row.subject for row in rows]


@pytest.mark.integration
class TestTheBellFollowsTheMessage:
    async def test_a_deleted_message_leaves_the_bell(self, db_session):
        org = await _org(db_session)
        author, member = await _user(db_session, org), await _user(db_session, org)
        message = await _posted(db_session, org, author, [member])
        assert await _bell(db_session, org, member) == ["Station closed"]

        await MessagingService(db_session).delete_message(message.id, org.id)

        assert await _bell(db_session, org, member) == []

    async def test_a_message_switched_off_leaves_the_bell(self, db_session):
        org = await _org(db_session)
        author, member = await _user(db_session, org), await _user(db_session, org)
        message = await _posted(db_session, org, author, [member])

        await MessagingService(db_session).update_message(
            message.id, org.id, {"is_active": False}
        )

        assert await _bell(db_session, org, member) == []

    async def test_only_the_member_taken_out_of_the_audience_loses_it(self, db_session):
        org = await _org(db_session)
        author, kept, dropped = [await _user(db_session, org) for _ in range(3)]
        message = await _posted(db_session, org, author, [kept, dropped])

        await MessagingService(db_session).update_message(
            message.id,
            org.id,
            {"target_type": "members", "target_member_ids": [kept.id]},
        )

        assert await _bell(db_session, org, kept) == ["Station closed"]
        assert await _bell(db_session, org, dropped) == []

    async def test_a_new_expiry_moves_the_bell_s_with_it(self, db_session):
        org = await _org(db_session)
        author, member = await _user(db_session, org), await _user(db_session, org)
        message = await _posted(
            db_session, org, author, [member], expires_at=NOW + timedelta(days=1)
        )
        later = NOW + timedelta(days=5)

        await MessagingService(db_session).update_message(
            message.id, org.id, {"expires_at": later}
        )

        row = await db_session.scalar(
            select(NotificationLog.expires_at).where(
                NotificationLog.recipient_id == member.id
            )
        )
        assert row.replace(tzinfo=UTC) == later


@pytest.mark.integration
async def test_a_deleted_message_cannot_be_edited_back_to_life(db_session):
    org = await _org(db_session)
    author, member = await _user(db_session, org), await _user(db_session, org)
    message = await _posted(db_session, org, author, [member])
    service = MessagingService(db_session)
    await service.delete_message(message.id, org.id)

    updated, error = await service.update_message(
        message.id, org.id, {"is_active": True}
    )

    assert updated is None
    assert error == "Message not found"


@pytest.mark.integration
async def test_the_inbox_dates_and_sorts_a_message_by_when_it_arrived(db_session):
    """A message written on the 1st to go out on the 20th read "the 1st" and
    sat below everything posted in between."""
    org = await _org(db_session)
    author, member = await _user(db_session, org), await _user(db_session, org)
    scheduled = await _posted(db_session, org, author, [member])
    other = await _posted(db_session, org, author, [member])
    scheduled.created_at = NOW - timedelta(days=20)
    other.created_at = NOW - timedelta(days=5)
    for message, days in ((scheduled, 0), (other, 5)):
        await db_session.execute(
            update(DepartmentMessageRecipient)
            .where(DepartmentMessageRecipient.message_id == message.id)
            .values(created_at=NOW - timedelta(days=days))
        )
    await db_session.commit()
    expected = [scheduled.id, other.id]
    org_id, member_id = org.id, member.id
    db_session.expunge_all()

    inbox = await MessagingService(db_session).get_inbox(org_id, member_id)

    assert [entry["id"] for entry in inbox] == expected
    assert datetime.fromisoformat(inbox[0]["created_at"]) == NOW


@pytest.mark.unit
class TestSendingAText:
    def _service(self, create) -> SMSService:
        service = SMSService()
        service.enabled = True
        service.from_number = "+15550100"
        service._client = SimpleNamespace(messages=SimpleNamespace(create=create))
        return service

    async def test_the_server_keeps_working_while_a_text_is_sent(self):
        """Twilio's client blocks. Called straight from the event loop, one
        slow send stopped every other request until it answered."""
        released = threading.Event()

        def create(**_kwargs):
            assert released.wait(timeout=5), "nothing else ran during the send"
            return SimpleNamespace(sid="SM1")

        sending = asyncio.create_task(self._service(create).send_sms("+15551234", "Hi"))
        await asyncio.sleep(0)
        released.set()

        assert await sending is True

    async def test_the_member_s_phone_number_is_not_logged(self, caplog_loguru):
        def refuse(**_kwargs):
            raise RuntimeError("Unable to create record: +15551234 is not valid")

        assert await self._service(refuse).send_sms("+15551234", "Hi") is False

        text = "\n".join(caplog_loguru)
        assert "Failed to send SMS" in text
        assert "15551234" not in text


@pytest.fixture
def caplog_loguru():
    from loguru import logger

    lines: list[str] = []
    sink = logger.add(lambda m: lines.append(str(m)), level="DEBUG")
    yield lines
    logger.remove(sink)
