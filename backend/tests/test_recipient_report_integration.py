"""The recipient report reads the two delivery logs, from the database.

Only a real database proves the loading half: that an encrypted address is
matched to its member through the stored fingerprint, that a CC counts, that
another department's rows and a failed send are left out, and that the period
is held to what the log still keeps.
"""

import json
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.message_history import get_recipient_report
from app.core.security import email_fingerprint
from app.models.audit import AuditLog
from app.models.email_template import MessageHistory, MessageHistoryStatus
from app.models.member_position_term import MemberPositionTerm
from app.models.notification import NotificationChannel, NotificationLog
from app.models.user import Organization, Position
from app.services.email_service import EmailService

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


def _ago(**delta) -> datetime:
    return datetime.now(timezone.utc) - timedelta(**delta)


async def _org(db: AsyncSession, settings=None) -> str:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, "
            "timezone, settings) "
            "VALUES (:id, 'Test Dept', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {
            "id": org_id,
            "slug": f"test-{org_id[:8]}",
            "settings": json.dumps(settings) if settings is not None else None,
        },
    )
    return org_id


async def _member(db: AsyncSession, org_id: str, last_name: str) -> tuple[str, str]:
    user_id = _uid()
    address = f"{user_id[:8]}@test.com"
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Jo', :last, :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"u{user_id[:8]}",
            "last": last_name,
            "em": address,
        },
    )
    return user_id, address


def _email(org_id, to, *, template="shift_decline", cc=None, sent_at=None, **extra):
    return MessageHistory(
        id=_uid(),
        organization_id=org_id,
        to_email=", ".join(to),
        recipient_fingerprints=[email_fingerprint(a) for a in to],
        cc_emails=cc,
        bcc_emails=extra.get("bcc"),
        subject=extra.get("subject", "Subject"),
        template_type=template,
        status=extra.get("status", MessageHistoryStatus.SENT),
        recipient_count=extra.get("recipient_count", len(to)),
        sent_by=extra.get("sent_by"),
        sent_at=sent_at or _ago(days=2),
    )


async def _position(db: AsyncSession, org_id: str, name: str) -> str:
    position = Position(id=_uid(), organization_id=org_id, name=name, slug=name.lower())
    db.add(position)
    await db.flush()
    return str(position.id)


def _held(org_id, user_id, position_id, name, started_at, ended_at=None):
    return MemberPositionTerm(
        id=_uid(),
        organization_id=org_id,
        user_id=user_id,
        position_id=position_id,
        position_name=name,
        started_at=started_at,
        ended_at=ended_at,
    )


async def _report(db, org_id, channel="email", days=30, reads_send_log=True):
    with patch(
        "app.api.v1.endpoints.message_history.user_has_permission",
        return_value=reads_send_log,
    ) as has_permission:
        report = await get_recipient_report(
            channel=channel,
            days=days,
            db=db,
            current_user=SimpleNamespace(
                id="admin", username="admin", organization_id=org_id
            ),
        )
    assert has_permission.call_args.args[1] == "notifications.manage"
    return report


def _message(report, key):
    return next(m for m in report["messages"] if m["key"] == key)


async def test_an_email_is_matched_to_its_member_by_fingerprint_to_and_cc(
    db_session: AsyncSession,
):
    org_id = await _org(db_session)
    other_org = await _org(db_session)
    chief, chief_address = await _member(db_session, org_id, "Alvarez")
    deputy, deputy_address = await _member(db_session, org_id, "Okafor")
    _, stranger_address = await _member(db_session, other_org, "Stranger")
    chief_position = await _position(db_session, org_id, "Chief")
    db_session.add_all(
        [
            _held(org_id, chief, chief_position, "Chief", _ago(days=400)),
            # To the deputy, copied to the Chief and to an outside address.
            _email(
                org_id,
                [deputy_address],
                cc=[chief_address.upper(), "vendor@example.com"],
            ),
            # The Chief in both To and CC of one message received it once.
            _email(org_id, [chief_address], cc=[chief_address]),
            _email(org_id, [chief_address], status=MessageHistoryStatus.FAILED),
            _email(org_id, [chief_address], sent_at=_ago(days=45)),
            _email(org_id, [chief_address], template=None),
            _email(other_org, [stranger_address]),
        ]
    )
    await db_session.flush()

    report = await _report(db_session, org_id)

    decline = _message(report, "shift_decline")
    assert decline["total"] == 4
    assert decline["non_member_count"] == 1
    assert {r["user_id"]: r["count"] for r in decline["recipients"]} == {
        chief: 2,
        deputy: 1,
    }
    assert [r["name"] for r in decline["recipients"]] == ["Jo Alvarez", "Jo Okafor"]
    assert decline["recipients"][0]["positions"] == ["Chief"]
    assert [(p["name"], p["count"]) for p in decline["positions"]] == [("Chief", 2)]
    assert _message(report, "other")["total"] == 1
    assert report["total"] == 5
    assert report["member_count"] == 2

    (position,) = report["positions"]
    assert position["position_id"] == chief_position
    assert position["total"] == 3
    assert position["holders"] == [{"user_id": chief, "name": "Jo Alvarez"}]


async def test_recipients_a_migrated_row_cannot_name_are_counted_as_outside(
    db_session: AsyncSession,
):
    org_id = await _org(db_session)
    _, address = await _member(db_session, org_id, "Alvarez")
    db_session.add(_email(org_id, [address], recipient_count=40))
    await db_session.flush()

    report = await _report(db_session, org_id)

    decline = _message(report, "shift_decline")
    assert decline["total"] == 40
    assert decline["member_count"] == 1
    assert decline["non_member_count"] == 39


async def test_the_period_is_held_to_what_the_email_log_keeps(
    db_session: AsyncSession,
):
    kept_45 = await _org(db_session, {"retention": {"message_history": 45}})
    default_org = await _org(db_session)

    assert (await _report(db_session, kept_45, days=365))["days"] == 45
    assert (await _report(db_session, kept_45, days=365))["max_days"] == 45
    assert (await _report(db_session, default_org, days=365))["days"] == 90
    assert (await _report(db_session, default_org, days=7))["days"] == 7
    assert (await _report(db_session, default_org, "in_app", days=365))["days"] == 365


async def test_the_period_never_passes_what_the_endpoint_accepts(
    db_session: AsyncSession,
):
    # None is "keep forever"; it used to fall back to 30 days.
    forever = await _org(db_session, {"retention": {"message_history": None}})
    kept_730 = await _org(db_session, {"retention": {"message_history": 730}})

    assert (await _report(db_session, forever, days=365))["days"] == 365
    assert (await _report(db_session, forever, days=365))["max_days"] == 365
    assert (await _report(db_session, kept_730, days=365))["max_days"] == 365


async def test_a_copied_address_receives_every_message_of_a_bulk_send(
    db_session: AsyncSession,
):
    org_id = await _org(db_session)
    chief, chief_address = await _member(db_session, org_id, "Alvarez")
    deputy, deputy_address = await _member(db_session, org_id, "Okafor")
    clerk, clerk_address = await _member(db_session, org_id, "Reyes")
    # One row, two emails: each carries the CC and the BCC.
    db_session.add(
        _email(
            org_id,
            [deputy_address, clerk_address],
            cc=[chief_address, "vendor@example.com"],
            bcc=[deputy_address],
        )
    )
    await db_session.flush()

    decline = _message(await _report(db_session, org_id), "shift_decline")

    assert {r["user_id"]: r["count"] for r in decline["recipients"]} == {
        chief: 2,
        # Their own message, and a blind copy of the clerk's.
        deputy: 2,
        clerk: 1,
    }
    assert decline["non_member_count"] == 2
    assert decline["total"] == 7


async def test_a_recipient_the_mail_server_refused_is_not_counted(
    db_session: AsyncSession,
):
    """A batch that reached some of its recipients is still SENT, but the
    ones refused received nothing: only the delivered are counted, and the
    copies ride only on the messages that went out."""
    org_id = await _org(db_session, settings={"email_service": {"enabled": True}})
    alice, alice_address = await _member(db_session, org_id, "Alvarez")
    bob, bob_address = await _member(db_session, org_id, "Okafor")
    chief, chief_address = await _member(db_session, org_id, "Reyes")
    organization = (
        await db_session.execute(select(Organization).where(Organization.id == org_id))
    ).scalar_one()

    mailer = EmailService(organization=organization)
    mailer._cloudflare_config = None
    mailer._gmail_api_config = None
    mailer._smtp_config = {
        "host": "smtp.test",
        "port": 587,
        "from_email": "no-reply@fd.co",
        "from_name": "Test FD",
        "username": "",
        "password": "",
        "use_tls": False,
    }
    # The server takes Alice's message and refuses Bob's mailbox.
    mailer._smtp_send_batch = MagicMock(return_value=[True, False])
    sent, failed = await mailer.send_email(
        to_emails=[alice_address, bob_address],
        cc_emails=[chief_address],
        subject="Station 2 pump testing",
        html_body="<p>19:00</p>",
        db=db_session,
        template_type="messages",
        apply_template_copies=False,
    )
    assert (sent, failed) == (1, 1)

    messages = _message(await _report(db_session, org_id), "messages")

    assert {r["user_id"]: r["count"] for r in messages["recipients"]} == {
        alice: 1,
        chief: 1,
    }
    assert bob not in {r["user_id"] for r in messages["recipients"]}
    assert messages["total"] == 2


async def test_a_template_test_is_not_reported_as_a_delivery(
    db_session: AsyncSession,
):
    org_id = await _org(db_session)
    admin, address = await _member(db_session, org_id, "Alvarez")
    db_session.add_all(
        [
            _email(
                org_id,
                [address],
                template="welcome",
                subject="[TEST] Welcome",
                sent_by=admin,
            ),
            _email(
                org_id,
                [address],
                template=None,
                subject="Test Email from The Logbook",
                sent_by=admin,
            ),
            _email(org_id, [address], template="welcome", subject="Welcome aboard"),
            # An announcement somebody titled this way is a real send: the
            # mailer records no sender for it.
            _email(
                org_id,
                [address],
                template="messages",
                subject="[TEST] Station 2 pump testing at 19:00",
            ),
        ]
    )
    await db_session.flush()

    report = await _report(db_session, org_id)

    assert report["total"] == 2
    assert _message(report, "welcome")["total"] == 1
    assert _message(report, "messages")["total"] == 1


async def test_opening_the_report_is_audited(db_session: AsyncSession):
    org_id = await _org(db_session)

    await _report(db_session, org_id, "in_app", days=7)

    events = (
        (
            await db_session.execute(
                select(AuditLog).where(AuditLog.event_type == "recipient_report_viewed")
            )
        )
        .scalars()
        .all()
    )
    assert [e.event_data for e in events if e.user_id == "admin"][-1] == {
        "channel": "in_app",
        "days": 7,
    }


async def test_in_app_notifications_are_grouped_by_category(
    db_session: AsyncSession,
):
    org_id = await _org(db_session)
    other_org = await _org(db_session)
    chief, _ = await _member(db_session, org_id, "Alvarez")
    stranger, _ = await _member(db_session, other_org, "Stranger")

    def note(org, recipient, category, subject, channel=NotificationChannel.IN_APP):
        return NotificationLog(
            id=_uid(),
            organization_id=org,
            recipient_id=recipient,
            channel=channel,
            category=category,
            subject=subject,
            sent_at=_ago(days=1),
        )

    db_session.add_all(
        [
            note(org_id, chief, "shift_decline", "Shift declined"),
            note(org_id, chief, "shift_decline", "Shift declined"),
            note(org_id, chief, "leave_request", "Leave request from Jo Okafor"),
            note(org_id, chief, None, "Hello"),
            # The email half of a notification is the email tab's to report.
            note(org_id, chief, "shift_decline", "By email", NotificationChannel.EMAIL),
            note(other_org, stranger, "shift_decline", "Elsewhere"),
        ]
    )
    await db_session.flush()

    report = await _report(db_session, org_id, "in_app")

    assert report["channel"] == "in_app"
    assert report["total"] == 4
    decline = _message(report, "shift_decline")
    assert decline["label"] == "Shift decline"
    assert decline["total"] == 2
    assert decline["subjects"] == [{"subject": "Shift declined", "count": 2}]
    assert [r["user_id"] for r in decline["recipients"]] == [chief]
    leave = _message(report, "leave_request")
    assert leave["sensitive"] is True
    assert leave["total"] == 1
    assert leave["recipients"] == []
    assert leave["subjects"] == []
    assert report["hidden_count"] == 1
    assert _message(report, "other")["label"] == "Other notifications (no category)"
    assert report["subjects_withheld"] is False

    # The department-wide notification log is gated on notifications.manage,
    # and its subject lines are not handed out around that gate.
    withheld = await _report(db_session, org_id, "in_app", reads_send_log=False)
    assert withheld["subjects_withheld"] is True
    assert _message(withheld, "shift_decline")["subjects"] == []
    assert _message(withheld, "shift_decline")["total"] == 2
    assert (await _report(db_session, org_id, reads_send_log=False))[
        "subjects_withheld"
    ] is False
