"""Send reminders reaches the members it worked out, not a wider audience
(app review B17 pass 10, EV2-95).

``EventService.send_event_reminders`` decides who is due a reminder and
leaves out a member on leave for the event who has not answered Going or
Maybe (owner decision 2026-12-01). The route then discarded that list and
sent through the organizer-notice path with the audience "all", which is
every active member, so "Remind everyone" reminded the members on leave.
DB mocked; no MySQL.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints import events as events_endpoint
from app.models.event import RSVPStatus
from app.services import event_service
from app.services.event_service import EventService

pytestmark = pytest.mark.unit


def _officer():
    return SimpleNamespace(id="officer-1", username="officer", organization_id="org-1")


async def _press(due, reminder_type="all"):
    service = MagicMock()
    service.send_event_reminders = AsyncMock(return_value=(due, None))
    service.send_event_notification = AsyncMock(return_value=(len(due), "sent"))
    with (
        patch.object(events_endpoint, "EventService", return_value=service),
        patch.object(events_endpoint, "log_audit_event", new=AsyncMock()),
    ):
        response = await events_endpoint.send_event_reminders(
            event_id=uuid4(),
            body=events_endpoint.SendRemindersRequest(reminder_type=reminder_type),
            db=MagicMock(),
            current_user=_officer(),
        )
    return response, service.send_event_notification


async def test_the_reminder_goes_to_the_members_worked_out_as_due():
    response, send = await _press(["here-1", "here-2"])

    assert send.await_args.kwargs["recipients"] == ["here-1", "here-2"]
    assert response.sent_count == 2


async def test_nobody_due_is_said_plainly_and_nothing_is_sent():
    with pytest.raises(HTTPException) as refusal:
        await _press([], reminder_type="non_respondents")

    assert refusal.value.status_code == 400
    assert refusal.value.detail == (
        "There is nobody to remind: every member has already responded."
    )


async def test_a_notice_given_its_recipients_reaches_only_those_members(monkeypatch):
    told: list[str] = []

    async def log_notification(organization_id, log_data):
        told.append(log_data["recipient_id"])
        return object(), None

    notifications = MagicMock()
    notifications.return_value.log_notification = log_notification
    monkeypatch.setattr(event_service, "NotificationsService", notifications)
    start = datetime.now(timezone.utc) + timedelta(days=2)
    event = SimpleNamespace(
        id="event-1",
        title="Pump Drill",
        organization_id="org-1",
        is_cancelled=False,
        is_draft=False,
        is_restricted=False,
        event_type="training",
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        actual_end_time=None,
    )
    event_row = MagicMock()
    event_row.scalar_one_or_none.return_value = event
    members = MagicMock()
    members.all.return_value = [("here",), ("on-leave",)]
    rsvps = MagicMock()
    rsvps.scalars.return_value.all.return_value = [
        SimpleNamespace(user_id="here", checked_in=False, status=RSVPStatus.GOING)
    ]
    db = MagicMock()
    db.execute = AsyncMock(side_effect=[event_row, members, rsvps])
    # The suspension switches: an organization with none saved.
    db.get = AsyncMock(return_value=None)
    service = EventService(db)
    service._email_event_notification = AsyncMock()

    count, _ = await service.send_event_notification(
        "event-1", "org-1", "reminder", "all", recipients=["here", "left-the-dept"]
    )

    assert told == ["here"]
    assert count == 1
    assert service._email_event_notification.await_args.args[1] == ["here"]
