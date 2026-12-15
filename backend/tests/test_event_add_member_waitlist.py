"""Add a member keeps the waitlist honest (app review B17 pass 10, EV2-90).

``manager_add_attendee`` wrote the answer it was given onto an existing
response and stopped there. Moving a Going member to another answer freed
their seats and promoted nobody; the member's guests stayed on a response
that no longer held seats; and a member put on the waitlist kept the time of
their first answer, so they joined ahead of members already waiting (the
fault EV2-76 fixed for a member's own response). DB mocked; no MySQL.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.models.event import RSVPStatus
from app.services.event_service import EventService

pytestmark = pytest.mark.unit


def _one(value):
    result = MagicMock()
    result.scalar_one_or_none.return_value = value
    return result


def _event(max_attendees=10):
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id="event-1",
        organization_id="org-1",
        custom_fields={},
        attendance_finalized_at=None,
        is_cancelled=False,
        max_attendees=max_attendees,
        start_datetime=now + timedelta(days=2),
        end_datetime=now + timedelta(days=2, hours=2),
    )


def _rsvp(status, guests=0, answered=None):
    return SimpleNamespace(
        id="rsvp-1",
        status=status,
        guest_count=guests,
        notes=None,
        responded_at=answered,
        checked_in=False,
        checked_in_at=None,
        overridden_by=None,
        overridden_at=None,
        updated_at=None,
    )


def _service(event, rsvp):
    db = MagicMock()
    db.execute = AsyncMock(
        side_effect=[_one(event), _one(SimpleNamespace(id="user-1")), _one(rsvp)]
    )
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    db.flush = AsyncMock()
    service = EventService(db)
    service.promote_from_waitlist = AsyncMock(side_effect=[object(), object(), None])
    return service


async def _set(service, status):
    return await service.manager_add_attendee(
        "event-1", "user-1", "org-1", "officer-1", status=status
    )


@pytest.mark.parametrize("answer", ["not_going", "maybe", "waitlisted"])
async def test_taking_a_going_member_off_the_list_fills_the_seats(answer):
    service = _service(_event(), _rsvp(RSVPStatus.GOING, guests=1))

    _, error = await _set(service, answer)

    assert error is None
    assert service.promote_from_waitlist.await_count == 3
    service.promote_from_waitlist.assert_awaited_with("event-1", "org-1")


@pytest.mark.parametrize("answer", ["not_going", "maybe"])
async def test_a_member_no_longer_going_holds_no_guest_seats(answer):
    rsvp = _rsvp(RSVPStatus.GOING, guests=2)
    service = _service(_event(), rsvp)

    await _set(service, answer)

    assert rsvp.guest_count == 0


async def test_a_member_put_on_the_waitlist_joins_at_the_back():
    first_answer = datetime.now(timezone.utc) - timedelta(days=10)
    rsvp = _rsvp(RSVPStatus.NOT_GOING, answered=first_answer)
    service = _service(_event(), rsvp)

    await _set(service, "waitlisted")

    assert rsvp.status == RSVPStatus.WAITLISTED
    assert rsvp.responded_at > first_answer


async def test_a_member_already_waiting_keeps_their_place():
    first_answer = datetime.now(timezone.utc) - timedelta(days=10)
    rsvp = _rsvp(RSVPStatus.WAITLISTED, answered=first_answer)
    service = _service(_event(), rsvp)

    await _set(service, "waitlisted")

    assert rsvp.responded_at == first_answer


async def test_a_member_who_stays_going_promotes_nobody():
    service = _service(_event(), _rsvp(RSVPStatus.GOING, guests=1))

    await _set(service, "going")

    service.promote_from_waitlist.assert_not_awaited()


async def test_a_member_who_was_not_going_frees_no_seat():
    service = _service(_event(), _rsvp(RSVPStatus.MAYBE))

    await _set(service, "not_going")

    service.promote_from_waitlist.assert_not_awaited()


async def test_a_checked_in_member_given_another_answer_keeps_seat_and_guests():
    rsvp = _rsvp(RSVPStatus.GOING, guests=2)
    rsvp.checked_in = True
    service = _service(_event(), rsvp)
    service._auto_create_training_record = AsyncMock()

    await _set(service, "not_going")

    assert rsvp.status == RSVPStatus.GOING
    assert rsvp.guest_count == 2
    service.promote_from_waitlist.assert_not_awaited()
