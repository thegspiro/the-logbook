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
