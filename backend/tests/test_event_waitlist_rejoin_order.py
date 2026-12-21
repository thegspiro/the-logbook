"""A member's place on the waitlist dates from when they joined it
(app review B17 pass 10, EV2-76).

The queue is ordered by ``responded_at``, which was written once, when the
member first answered in any way. A member who declined on the 1st and asked
for a seat on the 10th was queued as of the 1st, ahead of everyone who had
been waiting since the 5th.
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


def _existing(status, answered_at, guest_count=0):
    return SimpleNamespace(
        id="r1",
        status=status,
        guest_count=guest_count,
        responded_at=answered_at,
        notes=None,
        dietary_restrictions=None,
        accessibility_needs=None,
        updated_at=None,
    )


async def _respond(existing, occupied_by_others, **answer):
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


async def test_a_member_who_declined_joins_the_queue_when_they_ask_for_a_seat():
    declined_at = datetime.now(timezone.utc) - timedelta(days=9)
    asked_at = datetime.now(timezone.utc)

    rsvp = await _respond(
        _existing(RSVPStatus.NOT_GOING, declined_at), occupied_by_others=5
    )

    assert rsvp.status == RSVPStatus.WAITLISTED
    assert rsvp.responded_at >= asked_at


async def test_a_member_who_gives_up_a_seat_for_a_larger_party_joins_at_the_back():
    went_at = datetime.now(timezone.utc) - timedelta(days=9)
    asked_at = datetime.now(timezone.utc)

    rsvp = await _respond(
        _existing(RSVPStatus.GOING, went_at), occupied_by_others=4, guest_count=2
    )

    assert rsvp.status == RSVPStatus.WAITLISTED
    assert rsvp.responded_at >= asked_at


async def test_a_waiting_member_keeps_their_place_when_they_edit_their_response():
    queued_at = datetime.now(timezone.utc) - timedelta(days=4)

    rsvp = await _respond(
        _existing(RSVPStatus.WAITLISTED, queued_at),
        occupied_by_others=5,
        notes="Running late",
    )

    assert rsvp.status == RSVPStatus.WAITLISTED
    assert rsvp.responded_at == queued_at


async def test_a_going_member_keeps_their_response_time_when_they_edit_it():
    went_at = datetime.now(timezone.utc) - timedelta(days=9)

    rsvp = await _respond(
        _existing(RSVPStatus.GOING, went_at), occupied_by_others=4, notes="Late"
    )

    assert rsvp.status == "going"
    assert rsvp.responded_at == went_at
