"""An organizer's notice does not tell a member something untrue about them
(app review B17 pass 10, EV2-92).

The Notifications panel offers every kind of notice with every audience at
any time. "Missed Event Notice" to all members told the members who were
there that they had missed it, and sent before the event it told everybody
so. "Check-In Confirmation" to all members told members who never checked
in that their check-in was confirmed. DB mocked; no MySQL.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.models.event import RSVPStatus
from app.services import event_service
from app.services.event_service import EventService

pytestmark = pytest.mark.unit


def _event(ended: bool):
    now = datetime.now(timezone.utc)
    start = now - timedelta(hours=3) if ended else now + timedelta(days=2)
    return SimpleNamespace(
        id="event-1",
        title="Pump Drill",
        organization_id="org-1",
        is_cancelled=False,
        is_draft=False,
        is_restricted=False,
        event_type="training",
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        actual_start_time=None,
        actual_end_time=None,
    )


def _rsvp(user_id, checked_in, status=RSVPStatus.GOING):
    return SimpleNamespace(user_id=user_id, checked_in=checked_in, status=status)


ROSTER = [_rsvp("came", True), _rsvp("absent", False)]
MEMBERS = ["came", "absent", "silent"]


@pytest.fixture
def send(monkeypatch):
    told: list[str] = []

    async def log_notification(organization_id, log_data):
        told.append(log_data["recipient_id"])
        return object(), None

    notifications = MagicMock()
    notifications.return_value.log_notification = log_notification
    monkeypatch.setattr(event_service, "NotificationsService", notifications)

    async def _send(event, notification_type, target):
        members = MagicMock()
        members.all.return_value = [(member,) for member in MEMBERS]
        rsvps = MagicMock()
        rsvps.scalars.return_value.all.return_value = ROSTER
        event_row = MagicMock()
        event_row.scalar_one_or_none.return_value = event
        db = MagicMock()
        db.execute = AsyncMock(side_effect=[event_row, members, rsvps])
        # The suspension switches: an organization with none saved.
        db.get = AsyncMock(return_value=None)
        service = EventService(db)
        service._email_event_notification = AsyncMock()
        told.clear()
        count, _ = await service.send_event_notification(
            "event-1", "org-1", notification_type, target
        )
        emailed = service._email_event_notification.await_args.args[1]
        assert sorted(emailed) == sorted(told)
        return count, sorted(told)

    return _send


async def test_a_missed_notice_is_refused_before_the_event_has_ended(send):
    with pytest.raises(
        ValueError,
        match=r"^A missed event notice can be sent once the event has ended\.$",
    ):
        await send(_event(ended=False), "missed_event", "all")


async def test_a_missed_notice_to_everyone_leaves_out_the_members_who_came(send):
    count, told = await send(_event(ended=True), "missed_event", "all")

    assert told == ["absent", "silent"]
    assert count == 2


async def test_a_notice_nobody_would_receive_is_refused_not_reported_sent(send):
    # A send that reached nobody came back as a success, and the panel
    # cleared the organizer's message on it.
    with pytest.raises(
        ValueError,
        match=r"^Nobody in that audience would receive this notice\.$",
    ):
        await send(_event(ended=True), "missed_event", "checked_in")


async def test_a_check_in_confirmation_goes_only_to_members_who_checked_in(send):
    count, told = await send(_event(ended=True), "check_in_confirmation", "all")

    assert told == ["came"]
    assert count == 1


async def test_an_announcement_to_everyone_still_reaches_everyone(send):
    count, told = await send(_event(ended=False), "announcement", "all")

    assert told == ["absent", "came", "silent"]
    assert count == 3
