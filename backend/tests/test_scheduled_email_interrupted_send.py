"""A scheduled email goes out at most once (owner decision MSG2-24).

The task sent an email and then marked it sent. A server that stopped between
the two left it pending, and the next run sent it again. It is now marked
"sending" and committed before the send, and one still marked that way an hour
later is closed as failed, saying it may have gone out.
"""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import select, update

from app.api.v1.endpoints.email_templates import cancel_scheduled_email
from app.models.email_template import (
    EmailTemplate,
    EmailTemplateType,
    ScheduledEmail,
    ScheduledEmailStatus,
)
from app.models.user import Organization
from app.services.scheduled_tasks import _run_scheduled_emails_inner

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def org(db_session) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Send Once Department",
        slug=f"send-once-{uuid.uuid4().hex[:8]}",
        settings={"email_service": {"enabled": True}},
    )
    db_session.add(org)
    await db_session.flush()
    db_session.add(
        EmailTemplate(
            organization_id=org.id,
            template_type=EmailTemplateType.EVENT_REMINDER,
            name="Event Reminder",
            subject="Reminder",
            html_body="<p>Tonight</p>",
        )
    )
    await db_session.flush()
    return org


async def _email(db, org, status=ScheduledEmailStatus.PENDING, touched=None):
    now = datetime.now(timezone.utc)
    email = ScheduledEmail(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        template_type=EmailTemplateType.EVENT_REMINDER,
        to_emails=["member@example.org"],
        context={},
        scheduled_at=now - timedelta(hours=3),
        status=status,
    )
    db.add(email)
    await db.flush()
    if touched is not None:
        await db.execute(
            update(ScheduledEmail)
            .where(ScheduledEmail.id == email.id)
            .values(updated_at=now - touched)
        )
    return email.id


async def _row(db, email_id) -> ScheduledEmail:
    return (
        await db.execute(
            select(ScheduledEmail)
            .where(ScheduledEmail.id == email_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


@pytest.fixture
def mailer(monkeypatch, db_session):
    """Counts sends, noting how the row read, committed, when each began."""
    log = SimpleNamespace(began=[], stops=False)

    class _Service:
        def __init__(self, _org):
            pass

        async def send_email(self, **_kwargs):
            # Anything not committed by now would be lost with the server.
            assert not db_session.dirty
            log.began.append(
                await db_session.scalar(select(ScheduledEmail.status).limit(1))
            )
            if log.stops:
                raise KeyboardInterrupt
            return 1, 0

    monkeypatch.setattr("app.services.email_service.EmailService", _Service)
    return log


async def test_it_is_marked_before_it_is_sent_and_sent_after(db_session, org, mailer):
    email_id = await _email(db_session, org)

    await _run_scheduled_emails_inner(db_session)

    assert mailer.began == [ScheduledEmailStatus.SENDING]
    assert (await _row(db_session, email_id)).status == ScheduledEmailStatus.SENT


async def test_a_server_that_stops_mid_send_does_not_send_it_again(
    db_session, org, mailer
):
    email_id = await _email(db_session, org)
    mailer.stops = True
    with pytest.raises(KeyboardInterrupt):
        await _run_scheduled_emails_inner(db_session)

    mailer.stops = False
    await _run_scheduled_emails_inner(db_session)

    assert len(mailer.began) == 1
    assert (await _row(db_session, email_id)).status == ScheduledEmailStatus.SENDING


async def test_one_left_sending_for_an_hour_is_closed_as_unknown(
    db_session, org, mailer
):
    old = await _email(
        db_session, org, ScheduledEmailStatus.SENDING, timedelta(hours=2)
    )
    recent = await _email(
        db_session, org, ScheduledEmailStatus.SENDING, timedelta(minutes=5)
    )

    await _run_scheduled_emails_inner(db_session)

    assert mailer.began == []
    closed = await _row(db_session, old)
    assert closed.status == ScheduledEmailStatus.FAILED
    assert "may or may not have gone out" in closed.error_message
    assert (await _row(db_session, recent)).status == ScheduledEmailStatus.SENDING


async def test_one_being_sent_cannot_be_cancelled(db_session, org):
    email_id = await _email(db_session, org, ScheduledEmailStatus.SENDING)

    with pytest.raises(HTTPException) as refused:
        await cancel_scheduled_email(
            email_id,
            db=db_session,
            current_user=SimpleNamespace(id="u-1", organization_id=org.id),
        )

    assert refused.value.status_code == 400
    assert "being sent now" in refused.value.detail
    assert (await _row(db_session, email_id)).status == ScheduledEmailStatus.SENDING
