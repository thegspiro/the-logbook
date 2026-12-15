"""Waitlisted members are told when their event is cancelled or postponed
(app review B17 pass 10, EV2-88).

Both notices went to members who answered Going or Maybe. A member on the
waitlist is waiting to hear whether a seat opens, and was told nothing when
the event was called off or moved. DB mocked; no MySQL.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.models.event import RSVPStatus
from app.services import event_service
from app.services.event_service import EventService, members_to_tell_of_a_change

pytestmark = pytest.mark.unit


def _rsvp(user_id, status):
    return SimpleNamespace(user_id=user_id, status=status)


ROSTER = [
    _rsvp("going", RSVPStatus.GOING),
    _rsvp("maybe", RSVPStatus.MAYBE),
    _rsvp("waiting", RSVPStatus.WAITLISTED),
    _rsvp("declined", RSVPStatus.NOT_GOING),
]


def test_everyone_still_holding_a_place_or_waiting_for_one_is_told():
    assert members_to_tell_of_a_change(ROSTER) == ["going", "maybe", "waiting"]


def test_a_member_who_declined_is_not_told():
    assert "declined" not in members_to_tell_of_a_change(ROSTER)


async def test_a_cancellation_tells_the_waitlist(monkeypatch):
    start = datetime.now(timezone.utc) + timedelta(days=3)
    event = SimpleNamespace(
        id="event-1",
        title="Awards night",
        organization_id="org-1",
        is_cancelled=False,
        custom_fields={},
        attendance_finalized_at=None,
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        staffing_shift_id=None,
        rsvps=list(ROSTER),
        cancellation_reason=None,
        cancelled_at=None,
        updated_at=None,
    )
    db = MagicMock()
    db.execute = AsyncMock(
        return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=event))
    )
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    service = EventService(db)
    service._revoke_event_attendance_credit = AsyncMock(return_value=[])
    service._void_waiver_requests = AsyncMock(return_value=[])
    service._reverse_pipeline_after_commit = AsyncMock()
    service._send_waiver_notices = AsyncMock()
    service._stand_down_own_staffing = AsyncMock()
    service.current_member_ids = AsyncMock(return_value=[])
    service._email_event_cancellation = AsyncMock()
    monkeypatch.setattr(event_service, "NotificationsService", MagicMock())

    await service.cancel_event("event-1", "org-1", "Hall flooded", True)

    assert service.cancellation_told == ["going", "maybe", "waiting"]
    emailed = service._email_event_cancellation.await_args.args[1]
    assert emailed == ["going", "maybe", "waiting"]
