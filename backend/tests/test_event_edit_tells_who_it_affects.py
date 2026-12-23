"""An edit that moves an event tells the members it affects (app review B17
pass 10, EV2-93).

Two gaps in the notice ``PATCH /events/{id}`` sends:

* A waitlisted member was not told. A cancellation or postponement tells
  them (EV2-88); an edit that moved the start by a day did not, and they
  are the members a freed seat confirms into the new time.
* Only the typed location counted as a change. The edit form's location
  picker writes ``location_id``, so moving an event to another station
  told nobody.

DB mocked; no MySQL.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from fastapi import BackgroundTasks

from app.api.v1.endpoints import events as events_endpoint
from app.models.event import RSVPStatus
from app.schemas.event import EventUpdate

pytestmark = pytest.mark.unit

START = datetime(2026, 11, 3, 23, 0, tzinfo=timezone.utc)
STATION_1 = "11111111-1111-4111-8111-111111111111"
STATION_2 = "22222222-2222-4222-8222-222222222222"


def _event(**changed):
    values = {
        "id": "e1",
        "title": "Hose Advancement Drill",
        "organization_id": "org-1",
        "start_datetime": START,
        "end_datetime": START + timedelta(hours=2),
        "location": None,
        "location_id": STATION_1,
        "is_draft": False,
        "is_restricted": False,
        "rsvps": [
            SimpleNamespace(user_id="going", status=RSVPStatus.GOING),
            SimpleNamespace(user_id="maybe", status=RSVPStatus.MAYBE),
            SimpleNamespace(user_id="waiting", status=RSVPStatus.WAITLISTED),
            SimpleNamespace(user_id="declined", status=RSVPStatus.NOT_GOING),
        ],
    }
    return SimpleNamespace(**{**values, **changed})


def _officer():
    return SimpleNamespace(
        id="officer-1",
        username="officer",
        organization_id="org-1",
        positions=[SimpleNamespace(permissions=["events.manage"])],
    )


async def _edit(update: EventUpdate, after):
    service = MagicMock()
    service.get_event = AsyncMock(return_value=(_event(), None))
    service.update_event = AsyncMock(return_value=after)
    service.email_event_change = AsyncMock(return_value=1)
    service.current_member_ids = AsyncMock(
        side_effect=lambda ids, _org, **_audience: list(ids)
    )
    notifications = MagicMock()
    notifications.log_notification = AsyncMock(return_value=(object(), None))
    with (
        patch.object(events_endpoint, "EventService", return_value=service),
        patch.object(
            events_endpoint, "NotificationsService", return_value=notifications
        ),
        patch.object(events_endpoint, "log_audit_event", new=AsyncMock()),
        patch.object(
            events_endpoint, "_audit_training_details_updated", new=AsyncMock()
        ),
        patch.object(events_endpoint, "_build_event_response", return_value="ok"),
        patch.object(events_endpoint, "user_has_permission", return_value=True),
    ):
        await events_endpoint.update_event(
            background_tasks=BackgroundTasks(),
            event_id=uuid4(),
            event_data=update,
            db=MagicMock(),
            current_user=_officer(),
        )
    belled = [
        call.kwargs["log_data"]["recipient_id"]
        for call in notifications.log_notification.await_args_list
    ]
    return service.email_event_change, belled


async def test_a_waitlisted_member_is_told_the_event_moved():
    later = START + timedelta(days=1)
    email, belled = await _edit(
        EventUpdate(start_datetime=later, end_datetime=later + timedelta(hours=2)),
        _event(start_datetime=later, end_datetime=later + timedelta(hours=2)),
    )

    assert belled == ["going", "maybe", "waiting"]
    assert email.await_args.args[1] == ["going", "maybe", "waiting"]


async def test_a_change_of_the_picked_location_is_told():
    email, belled = await _edit(
        EventUpdate(location_id=STATION_2), _event(location_id=STATION_2)
    )

    assert belled == ["going", "maybe", "waiting"]
    assert email.await_args.args[3] == "location"


async def test_a_location_typed_and_picked_in_one_edit_is_named_once():
    email, _ = await _edit(
        EventUpdate(location="Parking lot", location_id=STATION_2),
        _event(location="Parking lot", location_id=STATION_2),
    )

    assert email.await_args.args[3] == "location"


async def test_changes_are_named_in_the_order_a_member_reads_an_event():
    later = START + timedelta(days=1)
    email, _ = await _edit(
        EventUpdate(
            location_id=STATION_2,
            end_datetime=later + timedelta(hours=2),
            start_datetime=later,
            title="Hose Drill",
        ),
        _event(
            title="Hose Drill",
            start_datetime=later,
            end_datetime=later + timedelta(hours=2),
            location_id=STATION_2,
        ),
    )

    assert email.await_args.args[3] == "title, start time, end time, location"


async def test_an_edit_that_resends_the_same_values_tells_nobody():
    email, belled = await _edit(
        EventUpdate(location_id=STATION_1, start_datetime=START), _event()
    )

    assert belled == []
    email.assert_not_awaited()


async def test_an_event_saved_as_a_draft_sends_no_notice():
    # Members cannot open a draft, and /notify and Send reminders refuse one.
    # An edit that returned a published event to draft and moved it told the
    # members who had answered about an event that then answered them 404.
    later = START + timedelta(days=1)
    email, belled = await _edit(
        EventUpdate(start_datetime=later, is_draft=True),
        _event(start_datetime=later, is_draft=True),
    )

    assert belled == []
    email.assert_not_awaited()
