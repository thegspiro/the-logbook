"""A member who already holds a seat keeps it when the event is over capacity
(app review B17 pass 10, EV2-77).

An event goes over its cap when an organizer lowers ``max_attendees`` or adds
attendees by hand. Every edit by a going member then re-ran the capacity check
as if they were new, found no room, and moved them to the waitlist: for a
note, or even for bringing fewer guests.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.models.event import RSVPStatus
from app.schemas.event import RSVPCreate
from app.services.event_service import EventService

pytestmark = pytest.mark.unit


def _one(value):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=value))


def _scalar(value):
    return MagicMock(scalar=MagicMock(return_value=value))


def _event():
    return SimpleNamespace(
        id="e1",
        title="Awards night",
        organization_id="org-1",
        is_cancelled=False,
        is_draft=False,
        is_restricted=False,
        custom_fields={},
        attendance_finalized_at=None,
        end_datetime=datetime.now(timezone.utc) + timedelta(days=1),
        rsvp_deadline=None,
        allowed_rsvp_statuses=["going", "not_going"],
        max_attendees=5,
        allow_guests=True,
        ask_dietary_restrictions=False,
    )


async def _edit(guests_held, occupied_by_others, **answer):
    existing = SimpleNamespace(
        id="r1",
        status=RSVPStatus.GOING,
        guest_count=guests_held,
        responded_at=datetime.now(timezone.utc) - timedelta(days=3),
        notes=None,
        dietary_restrictions=None,
        accessibility_needs=None,
        updated_at=None,
    )
    db = MagicMock()
    db.get = AsyncMock(return_value=None)
    db.execute = AsyncMock(
        side_effect=[_one(_event()), _one(existing), _scalar(occupied_by_others)]
    )
    db.add = MagicMock()
    db.flush = AsyncMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    service = EventService(db)
    service._evaluate_session_phase_warning = AsyncMock(return_value=None)
    service._remember_event_needs = AsyncMock()
    service._withdraw_excuse_requests = AsyncMock(return_value=False)
    service.promote_from_waitlist = AsyncMock(return_value=None)
    rsvp, error = await service.create_or_update_rsvp(
        "e1", "u1", RSVPCreate(status="going", **answer), "org-1"
    )
    assert error is None
    return rsvp


async def test_a_note_does_not_cost_a_going_member_their_seat():
    rsvp = await _edit(guests_held=0, occupied_by_others=6, notes="Running late")

    assert rsvp.status == "going"
    assert rsvp.notes == "Running late"


async def test_bringing_fewer_guests_does_not_cost_the_seat():
    rsvp = await _edit(guests_held=2, occupied_by_others=5, guest_count=0)

    assert rsvp.status == "going"
    assert rsvp.guest_count == 0


async def test_asking_for_more_seats_than_held_is_still_waitlisted():
    rsvp = await _edit(guests_held=0, occupied_by_others=5, guest_count=1)

    assert rsvp.status == RSVPStatus.WAITLISTED


def _service(existing, occupied_by_others):
    db = MagicMock()
    db.get = AsyncMock(return_value=None)
    db.execute = AsyncMock(
        side_effect=[_one(_event()), _one(existing), _scalar(occupied_by_others)]
    )
    db.add = MagicMock()
    db.flush = AsyncMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    service = EventService(db)
    service._evaluate_session_phase_warning = AsyncMock(return_value=None)
    service._remember_event_needs = AsyncMock()
    service._withdraw_excuse_requests = AsyncMock(return_value=False)
    service.promote_from_waitlist = AsyncMock(return_value=None)
    return service, db


def _lookup_sql(db):
    from sqlalchemy.dialects import mysql

    return str(db.execute.await_args_list[1].args[0].compile(dialect=mysql.dialect()))


async def test_the_seats_a_member_holds_are_reread_under_a_lock():
    """The seats held decide whether the capacity check applies, so the row is
    re-read with a lock before they are trusted: a plain read answers from the
    transaction's snapshot, which predates the event row lock (pitfall #27)."""
    existing = SimpleNamespace(
        id="r1",
        status=RSVPStatus.GOING,
        guest_count=0,
        responded_at=datetime.now(timezone.utc),
        notes=None,
        dietary_restrictions=None,
        accessibility_needs=None,
        updated_at=None,
    )
    service, db = _service(existing, occupied_by_others=4)

    await service.create_or_update_rsvp("e1", "u1", RSVPCreate(status="going"), "org-1")

    assert db.refresh.await_args_list[0].args == (existing,)
    assert db.refresh.await_args_list[0].kwargs == {"with_for_update": True}


async def test_a_first_response_takes_no_lock_on_a_row_that_is_not_there():
    """A locking read that finds nothing locks the gap in the index instead,
    and two first responses to different events that share a gap then
    deadlock at their inserts. The lookup itself stays a plain read."""
    service, db = _service(None, occupied_by_others=0)

    rsvp, error = await service.create_or_update_rsvp(
        "e1", "u1", RSVPCreate(status="going"), "org-1"
    )

    assert error is None
    assert "FOR UPDATE" not in _lookup_sql(db)
    assert all(call.kwargs == {} for call in db.refresh.await_args_list)
