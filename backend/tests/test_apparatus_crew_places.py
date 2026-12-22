"""Crew seats beside the event roster (AP2-22 to AP2-25).

Crew are volunteers, so they take no attendee place; a member cannot crew two
nights at once unless a coordinator says so; the crew seat is the answer to
the event; and taking or leaving a seat closes when the night starts.
"""

from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select

from app.models.event import Event, EventRSVP, RSVPStatus
from app.services.apparatus_event_service import OverlappingSeat
from app.services.apparatus_seat_request_notices import offer_released_seats
from app.services.event_service import EventService, crew_seat_label
from tests.clock_support import reread_each_test
from tests.test_apparatus_event_seat_requests import (
    SEND,
    _approval_night,
    _grant_manage,
    _requests,
    _rsvp,
    bench,
)
from tests.test_apparatus_event_service import (
    _clock,
    _night,
    _scheduled,
    _seat,
    _world,
)

pytestmark = pytest.mark.integration

(FUTURE,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)
_reread_service_clock = reread_each_test("tests.test_apparatus_event_service", _clock)

__all__ = ["bench"]


async def _event(db, event_id) -> Event:
    return await db.scalar(
        select(Event)
        .where(Event.id == event_id)
        .execution_options(populate_existing=True)
    )


async def _start(db, event_id) -> None:
    event = await _event(db, event_id)
    now = datetime.now(timezone.utc)
    event.start_datetime = now - timedelta(minutes=5)
    event.end_datetime = now + timedelta(hours=2)
    await db.flush()


async def _full_event(w, db, *, seat_holder=None):
    """A night with one attendee place, and the elf waiting for it."""
    _t, _s, (event_id,) = await _scheduled(w, db)
    event = await _event(db, event_id)
    event.requires_rsvp = True
    event.max_attendees = 1
    rows = [(w.elf, RSVPStatus.WAITLISTED)]
    if seat_holder is not None:
        rows.append((seat_holder, RSVPStatus.GOING))
    for member, status in rows:
        db.add(
            EventRSVP(
                organization_id=w.org.id,
                event_id=event_id,
                user_id=member.id,
                status=status,
            )
        )
    await db.flush()
    return event_id


class TestCrewAreNotAudience:
    async def test_a_seat_holder_is_a_volunteer(self, db_session):
        w = await _world(db_session)
        _t, _s, (event_id,) = await _scheduled(w, db_session)
        seat = await _seat(w, event_id, "Santa")

        await w.service.claim_seat(event_id, seat.id, w.org.id, w.santa)

        rsvp = await _rsvp(db_session, event_id, w.santa.id)
        assert (rsvp.status, rsvp.is_volunteer) == (RSVPStatus.GOING, True)

    async def test_an_attendee_who_joins_the_crew_frees_their_place(self, db_session):
        w = await _world(db_session)
        event_id = await _full_event(w, db_session, seat_holder=w.santa)
        seat = await _seat(w, event_id, "Santa")

        with patch(SEND, AsyncMock(return_value=(1, 0))):
            await w.service.claim_seat(event_id, seat.id, w.org.id, w.santa)

        waited = await _rsvp(db_session, event_id, w.elf.id)
        await db_session.refresh(waited)
        assert waited.status == RSVPStatus.GOING

    async def test_leaving_the_crew_clears_the_volunteer_mark(self, db_session):
        w = await _world(db_session)
        _t, _s, (event_id,) = await _scheduled(w, db_session)
        seat = await _seat(w, event_id, "Santa")
        await w.service.claim_seat(event_id, seat.id, w.org.id, w.santa)

        await w.service.release_seat(
            event_id, seat.id, w.org.id, w.santa, as_manager=False
        )

        rsvp = await _rsvp(db_session, event_id, w.santa.id)
        await db_session.refresh(rsvp)
        assert (rsvp.status, rsvp.is_volunteer) == (RSVPStatus.NOT_GOING, False)


class TestTheFreedSeatIsOffered:
    async def _release(self, w, db, event_id):
        seat = await _seat(w, event_id, "Santa")
        await w.service.claim_seat(event_id, seat.id, w.org.id, w.santa)
        await w.service.release_seat(
            event_id, seat.id, w.org.id, w.santa, as_manager=False
        )

    async def test_the_waitlist_is_emailed(self, db_session):
        w = await _world(db_session)
        await _grant_manage(db_session, w, w.elf)
        event_id = await _full_event(w, db_session, seat_holder=w.coordinator)
        send = AsyncMock(return_value=(1, 0))

        with patch(SEND, send):
            await self._release(w, db_session, event_id)
            assert await offer_released_seats(w.service, w.org.id) == 1

        assert send.await_args.kwargs["to_emails"] == [w.elf.email]
        assert "crew seat opened" in send.await_args.kwargs["subject"]
        # Offered, not moved: they keep their place in line.
        waited = await _rsvp(db_session, event_id, w.elf.id)
        assert waited.status == RSVPStatus.WAITLISTED

    async def test_a_member_who_cannot_sign_up_is_not_told(self, db_session):
        w = await _world(db_session)
        event_id = await _full_event(w, db_session, seat_holder=w.coordinator)
        send = AsyncMock(return_value=(1, 0))

        with patch(SEND, send):
            await self._release(w, db_session, event_id)
            assert await offer_released_seats(w.service, w.org.id) == 0
        send.assert_not_awaited()

    @pytest.mark.parametrize(("overlapping", "sent"), [(True, 0), (False, 1)])
    async def test_a_member_crewing_another_night_then_is_not_told(
        self, db_session, overlapping, sent
    ):
        w = await _world(db_session)
        await _grant_manage(db_session, w, w.elf)
        event_id = await _full_event(w, db_session, seat_holder=w.coordinator)
        _t, _s, (other,) = await _scheduled(w, db_session, nights=[_night(1)])
        if overlapping:
            open_night = await _event(db_session, event_id)
            crewed = await _event(db_session, other)
            crewed.start_datetime = open_night.start_datetime - timedelta(hours=1)
            crewed.end_datetime = open_night.start_datetime + timedelta(minutes=30)
        (await _seat(w, other, "Santa")).user_id = w.elf.id
        await db_session.flush()

        with patch(SEND, AsyncMock(return_value=(1, 0))):
            await self._release(w, db_session, event_id)
            assert await offer_released_seats(w.service, w.org.id) == sent


class TestTwoNightsAtOnce:
    async def _both(self, w, db, second=None):
        _t, _s, ids = await _scheduled(w, db, nights=[_night(), second or _night(1)])
        first, other = ids
        if second is None:
            # Two nights of one run cannot share a truck at one time, so the
            # clash is made after they are scheduled.
            a, b = await _event(db, first), await _event(db, other)
            b.start_datetime = a.start_datetime + timedelta(hours=1)
            b.end_datetime = a.end_datetime + timedelta(hours=1)
            await db.flush()
        seat = await _seat(w, first, "Santa")
        await w.service.claim_seat(first, seat.id, w.org.id, w.santa)
        return other

    async def test_a_member_cannot_take_both(self, db_session):
        w = await _world(db_session)
        other = await self._both(w, db_session)
        seat = await _seat(w, other, "Santa")

        with pytest.raises(ValueError, match="already on the crew for Santamobile"):
            await w.service.claim_seat(other, seat.id, w.org.id, w.santa)
        assert (await _seat(w, other, "Santa")).user_id is None

    async def test_nights_on_different_days_are_fine(self, db_session):
        w = await _world(db_session)
        other = await self._both(w, db_session, second=_night(1))
        seat = await _seat(w, other, "Santa")

        await w.service.claim_seat(other, seat.id, w.org.id, w.santa)

        assert (await _seat(w, other, "Santa")).user_id == w.santa.id

    async def test_a_coordinator_is_warned_and_can_go_ahead(self, db_session):
        w = await _world(db_session)
        other = await self._both(w, db_session)
        seat = await _seat(w, other, "Santa")
        args = (other, seat.id, w.santa.id, w.org.id, w.coordinator)

        with pytest.raises(OverlappingSeat):
            await w.service.assign_seat(*args)
        assert (await _seat(w, other, "Santa")).user_id is None

        await w.service.assign_seat(*args, override_overlap=True)
        assert (await _seat(w, other, "Santa")).user_id == w.santa.id

    async def test_approving_a_request_is_held_to_it_too(self, db_session):
        w = await _world(db_session)
        waiting = await _approval_night(w, db_session)
        seat = await _seat(w, waiting, "Santa")
        await w.service.claim_seat(waiting, seat.id, w.org.id, w.santa)
        (request,) = await _requests(db_session, waiting)
        _t, _s, (taken,) = await _scheduled(
            w, db_session, nights=[_night(2)], name="Second run"
        )
        a, b = await _event(db_session, waiting), await _event(db_session, taken)
        b.start_datetime, b.end_datetime = a.start_datetime, a.end_datetime
        await db_session.flush()
        other_seat = await _seat(w, taken, "Santa")
        await w.service.claim_seat(taken, other_seat.id, w.org.id, w.santa)

        args = (waiting, request.id, w.org.id, w.coordinator)
        with pytest.raises(OverlappingSeat):
            await w.service.approve_request(*args)
        await w.service.approve_request(*args, override_overlap=True)
        assert (await _seat(w, waiting, "Santa")).user_id == w.santa.id

    async def test_the_endpoint_answers_409_with_a_code(self, bench, db_session):
        w = bench.w
        other = await self._both(w, db_session)
        seat = await _seat(w, other, "Santa")
        seat_id = seat.id
        await db_session.commit()
        await bench.act_as("coordinator", "apparatus_events.manage")
        url = f"/apparatus-events/events/{other}/seats/{seat_id}/assignment"

        refused = await bench.call("PUT", url, json={"user_id": w.ids["santa"]})
        assert refused.status_code == 409, refused.text
        assert refused.json()["detail"]["code"] == "seat_overlap"

        done = await bench.call(
            "PUT",
            url,
            json={"user_id": w.ids["santa"], "override_overlap": True},
        )
        assert done.status_code == 200, done.text


class TestTheSeatAnswersTheRsvp:
    async def test_the_label_names_the_seat_and_truck(self, db_session):
        w = await _world(db_session)
        _t, _s, (event_id,) = await _scheduled(w, db_session)
        seat = await _seat(w, event_id, "Santa")
        await w.service.claim_seat(event_id, seat.id, w.org.id, w.santa)

        label = await crew_seat_label(db_session, event_id, w.santa.id, w.org.id)

        assert label == f"Santa on {w.engine.unit_number}"
        assert await crew_seat_label(db_session, event_id, w.elf.id, w.org.id) is None

    @pytest.mark.parametrize("answer", ["not_going", "maybe"])
    async def test_another_answer_is_refused_while_seated(self, db_session, answer):
        from app.schemas.event import RSVPCreate

        w = await _world(db_session)
        _t, _s, (event_id,) = await _scheduled(w, db_session)
        event = await _event(db_session, event_id)
        event.requires_rsvp = True
        event.allowed_rsvp_statuses = ["going", "not_going", "maybe"]
        await db_session.flush()
        seat = await _seat(w, event_id, "Santa")
        await w.service.claim_seat(event_id, seat.id, w.org.id, w.santa)

        rsvp, error = await EventService(db_session).create_or_update_rsvp(
            event_id, w.santa.id, RSVPCreate(status=answer), w.org.id
        )

        assert rsvp is None
        assert "You are on the crew for this night (Santa on" in error
        stored = await _rsvp(db_session, event_id, w.santa.id)
        assert stored.status == RSVPStatus.GOING


class TestOnceTheNightStarts:
    async def test_a_seat_can_no_longer_be_taken(self, db_session):
        w = await _world(db_session)
        _t, _s, (event_id,) = await _scheduled(w, db_session)
        seat = await _seat(w, event_id, "Santa")
        await _start(db_session, event_id)

        with pytest.raises(ValueError, match="can no longer be taken"):
            await w.service.claim_seat(event_id, seat.id, w.org.id, w.santa)

    async def test_a_member_cannot_leave_but_the_coordinator_can_clear(
        self, db_session
    ):
        w = await _world(db_session)
        _t, _s, (event_id,) = await _scheduled(w, db_session)
        seat = await _seat(w, event_id, "Santa")
        await w.service.claim_seat(event_id, seat.id, w.org.id, w.santa)
        await _start(db_session, event_id)

        with pytest.raises(ValueError, match="can no longer give up"):
            await w.service.release_seat(
                event_id, seat.id, w.org.id, w.santa, as_manager=False
            )
        assert (await _seat(w, event_id, "Santa")).user_id == w.santa.id

        await w.service.release_seat(
            event_id, seat.id, w.org.id, w.coordinator, as_manager=True
        )
        assert (await _seat(w, event_id, "Santa")).user_id is None
