"""A template a department attaches to a status trigger is the email sent.

Events Settings lets an officer write an email template and choose, say,
"Request scheduled" for it. Only the days-before-event reminder ever looked for
an attached template, so every other one was saved, badged "Auto", and never
sent: the requester got the built-in email. These tests save real template rows
and read what reaches ``send_email``.
"""

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest

from app.api.v1.endpoints.event_requests import update_task_completion
from app.models.event_request import (
    EventRequest,
    EventRequestEmailTemplate,
    EventRequestStatus,
    generate_status_token,
)
from app.models.user import Organization, User
from app.schemas.event_request import TaskCompletionUpdate
from app.services.email_service import EmailService
from app.services.event_request_service import send_request_notification

pytestmark = pytest.mark.integration

CREATED = datetime(2026, 1, 5, 12, 0, tzinfo=timezone.utc)


async def _org(db_session, triggers=None):
    org = Organization(
        name="Reach FD",
        slug=f"reach-{uuid.uuid4().hex[:10]}",
        timezone="America/New_York",
        settings={"events": {"request_pipeline": {"email_triggers": triggers or {}}}},
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _request(db_session, org, status=EventRequestStatus.SCHEDULED, **extra):
    request = EventRequest(
        organization_id=org.id,
        contact_name="Pat Requester",
        contact_email="pat@example.test",
        description="A station tour for a scout troop",
        status=status,
        status_token=generate_status_token(),
        **extra,
    )
    db_session.add(request)
    await db_session.flush()
    return request


async def _template(db_session, org, trigger, subject="Our own words", **extra):
    values = {
        "body_html": "<p>Park behind the station, {{contact_name}}.</p>",
        "created_at": CREATED,
        **extra,
    }
    template = EventRequestEmailTemplate(
        organization_id=org.id, name=subject, subject=subject, trigger=trigger, **values
    )
    db_session.add(template)
    await db_session.flush()
    return template


async def _send(db_session, request, trigger, org, **kwargs):
    send = AsyncMock(return_value=(1, 0))
    with patch.object(EmailService, "send_email", send):
        assert await send_request_notification(
            db_session, request, trigger, org, **kwargs
        )
    return [call.kwargs for call in send.await_args_list]


@pytest.mark.parametrize(
    "status",
    [
        EventRequestStatus.SUBMITTED,
        EventRequestStatus.IN_PROGRESS,
        EventRequestStatus.SCHEDULED,
        EventRequestStatus.POSTPONED,
        EventRequestStatus.COMPLETED,
        EventRequestStatus.DECLINED,
        EventRequestStatus.CANCELLED,
    ],
)
async def test_the_attached_template_replaces_the_built_in_email(db_session, status):
    org = await _org(db_session)
    trigger = f"on_{status.value}"
    await _template(db_session, org, trigger)
    request = await _request(db_session, org, status)

    sent = await _send(db_session, request, trigger, org)

    assert [email["subject"] for email in sent] == ["Our own words"]
    assert sent[0]["to_emails"] == ["pat@example.test"]
    assert "Park behind the station, Pat Requester." in sent[0]["html_body"]


async def test_the_built_in_email_goes_out_when_no_template_applies(db_session):
    """Another trigger's, a switched-off one and another department's are not it."""
    org = await _org(db_session)
    other = await _org(db_session)
    await _template(db_session, org, "on_completed", "Wrong trigger")
    await _template(db_session, org, None, "Manual only")
    await _template(db_session, org, "on_scheduled", "Switched off", is_active=False)
    await _template(db_session, other, "on_scheduled", "Another department")
    request = await _request(db_session, org)

    sent = await _send(db_session, request, "on_scheduled", org)

    assert len(sent) == 1
    assert "Scheduled" in sent[0]["subject"]


async def test_the_newest_of_two_templates_is_the_one_sent(db_session):
    org = await _org(db_session)
    await _template(
        db_session,
        org,
        "on_scheduled",
        "Newer",
        created_at=CREATED + timedelta(days=1),
    )
    await _template(db_session, org, "on_scheduled", "Older")
    request = await _request(db_session, org)

    sent = await _send(db_session, request, "on_scheduled", org)

    assert [email["subject"] for email in sent] == ["Newer"]


async def test_a_trigger_switched_off_sends_no_template_either(db_session):
    org = await _org(db_session, {"on_scheduled": {"enabled": False}})
    await _template(db_session, org, "on_scheduled")
    request = await _request(db_session, org)

    assert await _send(db_session, request, "on_scheduled", org) == []


async def test_a_reminder_with_no_template_for_its_day_stays_built_in(db_session):
    """The reminder task matches by day; a 3-day template is not the 7-day one."""
    org = await _org(db_session)
    await _template(
        db_session, org, "days_before_event", "Three days out", trigger_days_before=3
    )
    request = await _request(db_session, org)

    sent = await _send(
        db_session,
        request,
        "days_before_event",
        org,
        extra_context={"message": "Your event is coming up in 7 days."},
    )

    assert len(sent) == 1
    assert sent[0]["subject"] != "Three days out"


async def test_a_template_can_carry_the_decline_reason(db_session):
    org = await _org(db_session)
    await _template(
        db_session, org, "on_declined", body_html="<p>{{decline_reason}}</p>"
    )
    request = await _request(
        db_session,
        org,
        EventRequestStatus.DECLINED,
        decline_reason="Parade <that day>",
    )

    sent = await _send(db_session, request, "on_declined", org)

    assert "<p>Parade &lt;that day&gt;</p>" in sent[0]["html_body"]


async def test_a_template_can_carry_the_postponement_note(db_session):
    org = await _org(db_session)
    await _template(
        db_session,
        org,
        "on_postponed",
        body_html="<p>{{message}}</p>",
        body_text="{{message}}",
    )
    request = await _request(db_session, org, EventRequestStatus.POSTPONED)

    sent = await _send(
        db_session,
        request,
        "on_postponed",
        org,
        extra_context={"message": "Storm warning"},
    )

    assert "<p>Storm warning</p>" in sent[0]["html_body"]
    assert sent[0]["text_body"] == "Storm warning"


async def test_the_first_ticked_task_sends_the_work_started_template_once(db_session):
    """Ticking a task starts work, so the requester hears it as from Start working."""
    org = await _org(db_session)
    await _template(db_session, org, "on_in_progress", "We're planning your visit")
    request = await _request(db_session, org, EventRequestStatus.SUBMITTED)
    officer = User(
        organization_id=org.id,
        username=f"officer-{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex[:8]}@example.test",
        first_name="Renee",
        last_name="Officer",
        password_hash="unused",
    )
    db_session.add(officer)
    await db_session.flush()

    send = AsyncMock(return_value=(1, 0))
    with patch.object(EmailService, "send_email", send):
        for task_id, completed in (
            ("plan_content", True),
            ("prepare_equipment", True),
            ("plan_content", False),
        ):
            await update_task_completion(
                request.id,
                TaskCompletionUpdate(task_id=task_id, completed=completed),
                db=db_session,
                current_user=officer,
            )

    assert request.status == EventRequestStatus.IN_PROGRESS
    assert [call.kwargs["subject"] for call in send.await_args_list] == [
        "We're planning your visit"
    ]
