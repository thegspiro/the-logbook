"""Owner decisions of 2026-12-16 on department messages and notifications.

MSG2-12: a retry that sends nothing spends none of the hourly allowance, and a
delivery the member can no longer receive stops being retried.
MSG2-15: a message is not sent to its author.
NOTIF2-14: every in-app notification pushes, whoever wrote it.
NOTIF2-15: pinned notifications come first across every page.
"""

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy import select

from app.models.notification import DepartmentMessageDelivery, NotificationLog
from app.services import notification_push
from app.services.message_delivery_service import (
    UNREACHABLE_REASON,
    MessageDeliveryService,
    _MessageFacts,
    _RecipientFacts,
)
from app.services.messaging_service import MessagingService
from app.services.notifications_service import NotificationsService
from app.utils.cursor_pagination import InvalidCursor, encode_cursor
from tests.test_message_delivery_retries import _message, _org, _reload, _row, _user

pytestmark = pytest.mark.integration


def _facts(message) -> _MessageFacts:
    return _MessageFacts(
        id=message.id,
        organization_id=message.organization_id,
        title=message.title,
        body=message.body,
        expires_at=None,
        priority="normal",
        requires_acknowledgment=False,
    )


class TestTheHourlyAllowance:
    async def test_a_retry_with_nobody_due_does_not_spend_it(self, db_session):
        org = await _org(db_session)
        author = await _user(db_session, org)
        member = await _user(db_session, org)
        message = await _message(db_session, org, author)
        await _row(db_session, message, member, status="delivered")
        limiter = AsyncMock(return_value=False)

        with patch("app.core.security.is_rate_limited", limiter):
            await MessageDeliveryService(db_session)._send_email(
                _facts(message),
                [_RecipientFacts(id=member.id, email=member.email)],
                org,
            )

        limiter.assert_not_awaited()

    async def test_a_member_without_an_address_stops_being_retried(self, db_session):
        org = await _org(db_session)
        author = await _user(db_session, org)
        member = await _user(db_session, org)
        message = await _message(db_session, org, author)
        row = await _row(db_session, message, member, status="retrying")
        limiter = AsyncMock(return_value=False)

        with patch("app.core.security.is_rate_limited", limiter):
            await MessageDeliveryService(db_session)._send_email(
                _facts(message), [_RecipientFacts(id=member.id, email=None)], org
            )

        stored = await _reload(db_session, row.id)
        assert (stored.status, stored.error) == ("failed", UNREACHABLE_REASON)
        assert stored.next_attempt_at is None
        limiter.assert_not_awaited()

    async def test_a_member_who_withdrew_texts_stops_being_retried(self, db_session):
        org = await _org(db_session)
        author = await _user(db_session, org)
        member = await _user(db_session, org)
        message = await _message(db_session, org, author)
        row = await _row(db_session, message, member, status="retrying")
        row.channel = "sms"
        await db_session.commit()

        with patch(
            "app.services.notification_channels.resolve_sms_targets",
            AsyncMock(return_value=[]),
        ):
            await MessageDeliveryService(db_session)._send_sms(
                _facts(message), [member], org
            )

        stored = await _reload(db_session, row.id)
        assert (stored.status, stored.error) == ("failed", UNREACHABLE_REASON)

    async def test_a_delivered_row_is_not_rewritten(self, db_session):
        org = await _org(db_session)
        author = await _user(db_session, org)
        member = await _user(db_session, org)
        message = await _message(db_session, org, author)
        row = await _row(db_session, message, member, status="delivered")

        await MessageDeliveryService(db_session)._retire_unreachable(
            message.id, "email", [member.id]
        )

        assert (await _reload(db_session, row.id)).status == "delivered"


class TestTheAuthor:
    async def test_the_author_is_not_in_the_audience(self, db_session):
        org = await _org(db_session)
        author = await _user(db_session, org)
        member = await _user(db_session, org)
        message = await _message(db_session, org, author)

        targeted = await MessagingService(db_session)._targeted_users(
            message, str(org.id)
        )

        assert [str(u.id) for u in targeted] == [str(member.id)]

    async def test_a_message_to_the_author_alone_is_refused(self, db_session):
        org = await _org(db_session)
        author = await _user(db_session, org)

        created, error = await MessagingService(db_session).create_message(
            organization_id=str(org.id),
            posted_by=str(author.id),
            title="Note",
            body="To me",
            target_type="members",
            target_member_ids=[str(author.id)],
        )

        assert created is None
        assert "not sent to its author" in str(error)


class TestEveryInAppNoticePushes:
    @pytest.fixture
    def pushed(self):
        notification_push.register()
        queue = MagicMock(return_value=True)
        with (
            patch("app.services.push_dispatch.schedule_push", queue),
            patch(
                "app.services.push_service.PushService.is_configured",
                return_value=True,
            ),
        ):
            yield queue

    def _notice(self, org, member, **values):
        return NotificationLog(
            **{
                "organization_id": org.id,
                "recipient_id": member.id,
                "channel": "in_app",
                "subject": "Gear due",
                "message": "Return the radio.",
                "action_url": "/inventory",
                "category": "inventory",
                **values,
            }
        )

    async def test_a_row_added_straight_to_the_session_pushes_on_commit(
        self, db_session, pushed
    ):
        org = await _org(db_session)
        member = await _user(db_session, org)
        db_session.add(self._notice(org, member))
        await db_session.flush()
        pushed.assert_not_called()

        await db_session.commit()

        pushed.assert_called_once_with(
            organization_id=str(org.id),
            user_id=str(member.id),
            title="Gear due",
            body="Return the radio.",
            url="/inventory",
            tag="inventory",
        )

    @pytest.mark.parametrize(
        "values",
        [
            {"channel": "email"},
            {"read": True},
            {"expires_at": datetime(2020, 1, 1, tzinfo=timezone.utc)},
        ],
    )
    async def test_a_row_the_bell_does_not_ring_for_does_not_push(
        self, db_session, pushed, values
    ):
        org = await _org(db_session)
        member = await _user(db_session, org)
        db_session.add(self._notice(org, member, **values))
        await db_session.commit()
        pushed.assert_not_called()

    async def test_a_rolled_back_savepoint_does_not_push(self, db_session, pushed):
        org = await _org(db_session)
        member = await _user(db_session, org)
        savepoint = await db_session.begin_nested()
        db_session.add(self._notice(org, member))
        await db_session.flush()
        await savepoint.rollback()
        await db_session.commit()
        pushed.assert_not_called()

    async def test_a_logged_notification_pushes_once(self, db_session, pushed):
        org = await _org(db_session)
        member = await _user(db_session, org)
        await db_session.commit()

        log, error = await NotificationsService(db_session).log_notification(
            str(org.id),
            {
                "recipient_id": str(member.id),
                "channel": "in_app",
                "subject": "Once",
                "message": "Body",
            },
        )
        await db_session.commit()

        assert error is None
        assert log is not None
        pushed.assert_called_once()


class TestPinnedFirst:
    async def test_every_page_follows_one_order(self, db_session):
        org = await _org(db_session)
        member = await _user(db_session, org)
        base = datetime(2026, 9, 5, 12, 0, 0)
        # The two pinned rows are the oldest, so on the old order they came
        # last, on a page the browser had not fetched.
        for n in range(6):
            db_session.add(
                NotificationLog(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    recipient_id=member.id,
                    channel="in_app",
                    subject=f"n{n}",
                    message="b",
                    # One pair shares a second, which only the id separates.
                    sent_at=base - timedelta(minutes=n if n != 3 else 2),
                    pinned=n in (4, 5),
                )
            )
        await db_session.commit()

        service = NotificationsService(db_session)
        seen, cursor = [], None
        while True:
            rows, total, cursor = await service.get_user_notifications(
                str(org.id), str(member.id), limit=2, cursor=cursor
            )
            seen.append([r.subject for r in rows])
            if cursor is None:
                break

        assert total == 6
        assert seen[0] == ["n4", "n5"]
        assert seen[1] == ["n0", "n1"]
        assert sorted(seen[2]) == ["n2", "n3"]

    async def test_a_cursor_from_the_other_order_is_refused(self, db_session):
        org = await _org(db_session)
        member = await _user(db_session, org)
        with pytest.raises(InvalidCursor):
            await NotificationsService(db_session).get_user_notifications(
                str(org.id),
                str(member.id),
                cursor=encode_cursor(datetime(2026, 1, 1), str(uuid.uuid4())),
            )


async def test_the_send_still_records_each_member(db_session):
    """The claim now comes before the allowance check; a send still goes out."""
    org = await _org(db_session)
    author = await _user(db_session, org)
    member = await _user(db_session, org)
    message = await _message(db_session, org, author)
    await db_session.commit()

    async def _send(self, to_emails, *args, results_out=None, **kwargs):
        if results_out is not None:
            results_out.extend([True] * len(to_emails))
        return len(to_emails), 0

    with (
        patch("app.core.security.is_rate_limited", AsyncMock(return_value=False)),
        patch("app.services.email_service.EmailService.send_email", _send),
    ):
        await MessageDeliveryService(db_session)._send_email(
            _facts(message), [_RecipientFacts(id=member.id, email=member.email)], org
        )

    status = await db_session.scalar(
        select(DepartmentMessageDelivery.status).where(
            DepartmentMessageDelivery.message_id == message.id
        )
    )
    assert status == "delivered"
