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
from uuid import uuid4

import pytest
from sqlalchemy.dialects import mysql

from app.models.event import RSVPStatus
from app.schemas.event import BulkAddAttendees
from app.services.event_service import ALREADY_ANSWERED, EventService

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
        is_draft=False,
        allow_guests=True,
        max_attendees=max_attendees,
        is_restricted=False,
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
    service._waitlist_size = AsyncMock(return_value=3)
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
    passed_over = ["rsvp-1"] if answer == "waitlisted" else []
    service.promote_from_waitlist.assert_awaited_with(
        "event-1", "org-1", passing_over=passed_over, upcoming_only=True
    )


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


async def test_a_checked_in_member_asked_onto_the_waitlist_keeps_their_answer_time():
    first_answer = datetime.now(timezone.utc) - timedelta(days=10)
    rsvp = _rsvp(RSVPStatus.GOING, answered=first_answer)
    rsvp.checked_in = True
    service = _service(_event(), rsvp)
    service._auto_create_training_record = AsyncMock()

    await _set(service, "waitlisted")

    assert rsvp.status == RSVPStatus.GOING
    assert rsvp.responded_at == first_answer


async def test_adding_many_leaves_a_member_who_answered_alone():
    rsvp = _rsvp(RSVPStatus.NOT_GOING, guests=0)
    service = _service(_event(), rsvp)

    result, error = await service.manager_add_attendee(
        "event-1", "user-1", "org-1", "officer-1", status="going", skip_existing=True
    )

    assert (result, error) == (None, ALREADY_ANSWERED)
    assert rsvp.status == RSVPStatus.NOT_GOING
    service.promote_from_waitlist.assert_not_awaited()


@pytest.mark.parametrize(
    ("status", "passed_over"),
    [(RSVPStatus.NOT_GOING, []), (RSVPStatus.WAITLISTED, ["rsvp-moved"])],
)
async def test_filling_seats_passes_over_only_a_row_moved_to_the_waitlist(
    status, passed_over
):
    service = EventService(MagicMock())
    service.promote_from_waitlist = AsyncMock(return_value=None)
    service._waitlist_size = AsyncMock(return_value=2)
    moved = _rsvp(status)
    moved.id = "rsvp-moved"

    await service._fill_freed_seats("event-1", "org-1", moved=moved)

    service.promote_from_waitlist.assert_awaited_once_with(
        "event-1", "org-1", passing_over=passed_over, upcoming_only=True
    )


async def test_the_head_of_the_queue_is_read_without_the_rows_passed_over():
    event = _event()
    nobody = MagicMock()
    nobody.scalar_one_or_none.return_value = None
    db = MagicMock()
    db.execute = AsyncMock(side_effect=[_one(event), nobody])
    # The suspension switches: an organization with none saved.
    db.get = AsyncMock(return_value=None)
    service = EventService(db)

    promoted = await service.promote_from_waitlist(
        "event-1", "org-1", passing_over=["rsvp-1"], upcoming_only=True
    )

    assert promoted is None
    head_of_queue = db.execute.await_args_list[1].args[0]
    sql = str(
        head_of_queue.compile(
            dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
        )
    )
    assert "event_rsvps.id NOT IN ('rsvp-1')" in sql


async def test_filling_seats_goes_on_for_as_many_members_as_are_waiting():
    # A party's seats can let many smaller ones in; the waitlist's own length
    # is the only bound.
    service = EventService(MagicMock())
    service._waitlist_size = AsyncMock(return_value=60)
    service.promote_from_waitlist = AsyncMock(return_value=object())

    await service._fill_freed_seats(
        "event-1", "org-1", moved=_rsvp(RSVPStatus.NOT_GOING)
    )

    assert service.promote_from_waitlist.await_count == 60


def test_a_member_listed_twice_in_one_request_is_set_once():
    # The second pass over a member found them no longer Going and reported
    # no seat freed, so the request filled nothing from the waitlist.
    first, second = uuid4(), uuid4()

    request = BulkAddAttendees(user_ids=[first, second, first], status="not_going")

    assert request.user_ids == [first, second]
