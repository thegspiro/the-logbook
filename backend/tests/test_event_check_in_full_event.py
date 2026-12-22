"""Checking in to a full event, and postponing one people checked in to.

Owner decision 2026-12-16 (EV2-83). A check-in makes the member Going. One who
held no seat at a full event is present without a seat and their guests are
dropped; a postponement puts back what each member had answered.
"""

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select

from app.models.event import Event, EventRSVP, RSVPStatus
from app.models.user import User
from app.schemas.event import (
    AttendancePetitionApprove,
    AttendancePetitionCreate,
    RSVPCreate,
    RSVPOverride,
)
from app.services.attendance_correction import CORRECTION_CONFIRM_PREFIX
from app.services.event_attendance_petition_service import (
    EventAttendancePetitionService,
)
from app.services.event_service import EventService, rsvp_seats
from tests.test_event_postpone import _insert_org, _insert_user, _whole_minute

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def dept(db_session) -> dict[str, str]:
    org = await _insert_org(db_session)
    people = {
        name: await _insert_user(db_session, org, name)
        for name in ("Officer", "Holder", "Waiting", "Maybe", "Walkin")
    }
    await db_session.commit()
    return {"org": org, **people}


async def _event(db, dept, seats: Optional[int], **fields: Any) -> str:
    """An event under way, its start half an hour ago."""
    start = _whole_minute(datetime.now(timezone.utc) - timedelta(minutes=30))
    event = Event(
        id=str(uuid.uuid4()),
        organization_id=dept["org"],
        title="Open House",
        event_type="public_education",
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        requires_rsvp=True,
        max_attendees=seats,
        allow_guests=True,
        allowed_rsvp_statuses=["going", "not_going", "maybe"],
        created_by=dept["Officer"],
        **fields,
    )
    db.add(event)
    await db.commit()
    return event.id


async def _answer(db, dept, event_id, who, status, guests=0) -> None:
    db.add(
        EventRSVP(
            organization_id=dept["org"],
            event_id=event_id,
            user_id=dept[who],
            status=status,
            guest_count=guests,
        )
    )
    await db.commit()


async def _row(db, dept, event_id, who) -> EventRSVP:
    db.expire_all()
    return (
        await db.execute(
            select(EventRSVP).where(
                EventRSVP.event_id == event_id, EventRSVP.user_id == dept[who]
            )
        )
    ).scalar_one()


async def _self_check_in(db, dept, event_id, who) -> None:
    _, error, _ = await EventService(db).self_check_in(event_id, dept[who], dept["org"])
    assert error is None


async def _officer_check_in(db, dept, event_id, who) -> None:
    _, error = await EventService(db).check_in_attendee(
        event_id, dept[who], dept["org"]
    )
    assert error is None


async def _officer_adds(db, dept, event_id, who) -> None:
    _, error = await EventService(db).manager_add_attendee(
        event_id, dept[who], dept["org"], dept["Officer"], checked_in=True
    )
    assert error is None


async def _officer_times(db, dept, event_id, who) -> None:
    event = await db.get(Event, event_id)
    _, error = await EventService(db).override_rsvp_attendance(
        event_id,
        dept[who],
        dept["org"],
        dept["Officer"],
        RSVPOverride(override_check_in_at=event.start_datetime),
    )
    assert error is None


async def _late(db, dept, event_id, who, *, hours_early=0, **fields):
    """The Add a member form, for an event whose check-in has closed."""
    event = await db.get(Event, event_id)
    return await EventService(db).override_rsvp_attendance(
        event_id,
        dept[who],
        dept["org"],
        dept["Officer"],
        RSVPOverride(
            override_check_in_at=event.start_datetime - timedelta(hours=hours_early),
            override_check_out_at=event.end_datetime,
            add_member=True,
            **fields,
        ),
    )


async def _late_ok(db, dept, event_id, who) -> None:
    _, error = await _late(db, dept, event_id, who)
    assert error is None


async def _occupied(db, dept, event_id) -> int:
    stats = await EventService(db).get_event_stats(event_id, dept["org"])
    assert stats is not None
    return stats.capacity_percentage


async def _responses(db, event_id) -> list[str]:
    rows = await db.scalars(
        select(EventRSVP.user_id).where(EventRSVP.event_id == event_id)
    )
    return list(rows)


class TestCheckingInToAFullEvent:
    @pytest.mark.parametrize(
        "check_in",
        [_self_check_in, _officer_check_in, _officer_adds, _officer_times, _late_ok],
    )
    async def test_a_waitlisted_member_is_present_without_a_seat(
        self, db_session, dept, check_in
    ):
        event_id = await _event(db_session, dept, seats=1)
        await _answer(db_session, dept, event_id, "Holder", RSVPStatus.GOING)
        await _answer(db_session, dept, event_id, "Waiting", RSVPStatus.WAITLISTED, 2)

        await check_in(db_session, dept, event_id, "Waiting")

        row = await _row(db_session, dept, event_id, "Waiting")
        assert (row.status, row.checked_in) == (RSVPStatus.GOING, True)
        assert (row.present_without_seat, row.guest_count) == (True, 0)
        assert rsvp_seats(row) == 0
        assert await _occupied(db_session, dept, event_id) == 100.0

    async def test_a_walk_in_is_present_without_a_seat(self, db_session, dept):
        event_id = await _event(db_session, dept, seats=1)
        await _answer(db_session, dept, event_id, "Holder", RSVPStatus.GOING)

        await _self_check_in(db_session, dept, event_id, "Walkin")

        row = await _row(db_session, dept, event_id, "Walkin")
        assert (row.status, row.present_without_seat) == (RSVPStatus.GOING, True)

    @pytest.mark.parametrize(("seats", "seated"), [(1, False), (2, True)])
    async def test_a_member_recorded_late_takes_only_a_free_seat(
        self, db_session, dept, seats, seated
    ):
        event_id = await _event(db_session, dept, seats=seats)
        await _answer(db_session, dept, event_id, "Holder", RSVPStatus.GOING)

        added, error = await _late(db_session, dept, event_id, "Walkin")

        assert error is None
        assert added.was_added is True
        row = await _row(db_session, dept, event_id, "Walkin")
        assert (row.status, row.checked_in) == (RSVPStatus.GOING, True)
        assert row.present_without_seat is not seated
        assert row.override_duration_minutes == 120

    async def test_recording_late_keeps_the_answer_given_before(self, db_session, dept):
        event_id = await _event(db_session, dept, seats=5)
        await _answer(db_session, dept, event_id, "Maybe", RSVPStatus.MAYBE)

        await _late_ok(db_session, dept, event_id, "Maybe")

        row = await _row(db_session, dept, event_id, "Maybe")
        assert (row.status, row.answer_before_check_in) == (RSVPStatus.GOING, "maybe")

    async def test_times_nobody_confirmed_add_nobody(self, db_session, dept):
        event_id = await _event(db_session, dept, seats=5)

        _, error = await _late(db_session, dept, event_id, "Walkin", hours_early=3)

        assert error.startswith(CORRECTION_CONFIRM_PREFIX)
        await db_session.commit()
        assert await _responses(db_session, event_id) == []

        _, error = await _late(
            db_session,
            dept,
            event_id,
            "Walkin",
            hours_early=3,
            confirm_outside_event=True,
        )
        assert error is None
        assert await _responses(db_session, event_id) == [dept["Walkin"]]

    async def test_a_member_of_another_department_is_not_added(self, db_session, dept):
        event_id = await _event(db_session, dept, seats=5)
        other = await _insert_org(db_session)
        outsider = await _insert_user(db_session, other, "Outsider")
        await db_session.commit()

        _, error = await _late(
            db_session, {**dept, "Outsider": outsider}, event_id, "Outsider"
        )

        assert error == "User not found in organization"

    async def test_a_seat_that_is_free_is_taken(self, db_session, dept):
        event_id = await _event(db_session, dept, seats=2)
        await _answer(db_session, dept, event_id, "Holder", RSVPStatus.GOING)

        await _self_check_in(db_session, dept, event_id, "Walkin")

        row = await _row(db_session, dept, event_id, "Walkin")
        assert (row.present_without_seat, rsvp_seats(row)) == (False, 1)

    async def test_guests_who_do_not_fit_are_dropped_and_the_member_seated(
        self, db_session, dept
    ):
        event_id = await _event(db_session, dept, seats=2)
        await _answer(db_session, dept, event_id, "Holder", RSVPStatus.GOING)
        await _answer(db_session, dept, event_id, "Waiting", RSVPStatus.WAITLISTED, 1)

        await _self_check_in(db_session, dept, event_id, "Waiting")

        row = await _row(db_session, dept, event_id, "Waiting")
        assert (row.present_without_seat, row.guest_count) == (False, 0)

    async def test_a_seat_holder_keeps_theirs_and_their_guests(self, db_session, dept):
        event_id = await _event(db_session, dept, seats=2)
        await _answer(db_session, dept, event_id, "Holder", RSVPStatus.GOING, 1)

        await _self_check_in(db_session, dept, event_id, "Holder")

        row = await _row(db_session, dept, event_id, "Holder")
        assert (row.present_without_seat, row.guest_count) == (False, 1)
        assert row.answer_before_check_in is None

    async def test_an_event_with_no_limit_seats_everyone(self, db_session, dept):
        event_id = await _event(db_session, dept, seats=None)

        await _self_check_in(db_session, dept, event_id, "Walkin")

        row = await _row(db_session, dept, event_id, "Walkin")
        assert row.present_without_seat is False

    async def test_an_approved_attendance_request_takes_no_seat(self, db_session, dept):
        event_id = await _event(db_session, dept, seats=1)
        event = await db_session.get(Event, event_id)
        event.start_datetime -= timedelta(hours=4)
        event.end_datetime -= timedelta(hours=4)
        start, end = event.start_datetime, event.end_datetime
        await db_session.commit()
        await _answer(db_session, dept, event_id, "Holder", RSVPStatus.GOING)
        service = EventAttendancePetitionService(db_session)
        member = await db_session.get(User, dept["Walkin"])
        with patch.object(service, "_notify_reviewers", AsyncMock()):
            petition = await service.submit(
                event_id,
                member,
                AttendancePetitionCreate(
                    reason="I was there",
                    requested_check_in_at=start,
                    requested_check_out_at=end,
                ),
            )
        officer = await db_session.get(User, dept["Officer"])
        with (
            patch.object(service, "_assert_may_decide", AsyncMock()),
            patch.object(service, "_after_decision", AsyncMock()),
        ):
            await service.approve(
                event_id,
                petition.id,
                officer,
                AttendancePetitionApprove(check_in_at=start, check_out_at=end),
            )

        row = await _row(db_session, dept, event_id, "Walkin")
        assert (row.status, row.checked_in, row.present_without_seat) == (
            RSVPStatus.GOING,
            True,
            True,
        )


class TestAnsweringWhilePresentWithoutASeat:
    async def _present(self, db, dept, seats) -> str:
        event_id = await _event(db, dept, seats=seats, rsvp_deadline=None)
        await _answer(db, dept, event_id, "Holder", RSVPStatus.GOING)
        await _self_check_in(db, dept, event_id, "Walkin")
        event = await db.get(Event, event_id)
        event.start_datetime = datetime.now(timezone.utc) + timedelta(minutes=30)
        await db.commit()
        return event_id

    async def _going(self, db, dept, event_id, guests):
        return await EventService(db).create_or_update_rsvp(
            event_id,
            dept["Walkin"],
            RSVPCreate(status="going", guest_count=guests),
            dept["org"],
        )

    async def test_an_edit_never_sends_them_to_the_waitlist(self, db_session, dept):
        event_id = await self._present(db_session, dept, seats=1)

        _, error = await self._going(db_session, dept, event_id, 0)

        assert error is None
        row = await _row(db_session, dept, event_id, "Walkin")
        assert (row.status, row.present_without_seat) == (RSVPStatus.GOING, True)

    async def test_they_take_a_seat_once_one_is_free(self, db_session, dept):
        event_id = await self._present(db_session, dept, seats=1)
        event = await db_session.get(Event, event_id)
        event.max_attendees = 3
        await db_session.commit()

        _, error = await self._going(db_session, dept, event_id, 1)

        assert error is None
        row = await _row(db_session, dept, event_id, "Walkin")
        assert (row.present_without_seat, row.guest_count) == (False, 1)


class TestPostponing:
    async def _postpone(self, db, dept, event_id) -> list[str]:
        event = await db.get(Event, event_id)
        start = EventService._as_utc(event.start_datetime) + timedelta(days=7)
        with (
            patch.object(EventService, "_notify_postponement", AsyncMock()) as notify,
            patch.object(
                EventService, "_notify_waitlist_promotion", AsyncMock(), create=True
            ),
        ):
            await EventService(db).postpone_event(
                event_id,
                dept["org"],
                start,
                start + timedelta(hours=2),
                "Storm",
                postponed_by=dept["Officer"],
            )
        return list(notify.await_args.args[1])

    async def test_each_member_goes_back_to_their_answer(self, db_session, dept):
        event_id = await _event(db_session, dept, seats=10)
        await _answer(db_session, dept, event_id, "Holder", RSVPStatus.GOING, 1)
        await _answer(db_session, dept, event_id, "Waiting", RSVPStatus.NOT_GOING)
        await _answer(db_session, dept, event_id, "Maybe", RSVPStatus.MAYBE)
        for who in ("Holder", "Waiting", "Maybe", "Walkin"):
            await _self_check_in(db_session, dept, event_id, who)

        told = await self._postpone(db_session, dept, event_id)

        answers = {}
        for who in ("Holder", "Waiting", "Maybe", "Walkin"):
            row = await _row(db_session, dept, event_id, who)
            assert (row.checked_in, row.answer_before_check_in) == (False, None)
            answers[who] = (row.status.value, row.guest_count)
        assert answers == {
            "Holder": ("going", 1),
            "Waiting": ("not_going", 0),
            "Maybe": ("maybe", 0),
            # Never answered, so Going is the only answer there is.
            "Walkin": ("going", 0),
        }
        # Everybody who came is told the date moved, whatever they go back to.
        assert set(told) == {
            dept[who] for who in ("Holder", "Waiting", "Maybe", "Walkin")
        }

    async def test_a_full_event_puts_them_back_in_line(self, db_session, dept):
        event_id = await _event(db_session, dept, seats=1)
        await _answer(db_session, dept, event_id, "Holder", RSVPStatus.GOING)
        await _answer(db_session, dept, event_id, "Waiting", RSVPStatus.WAITLISTED)
        for who in ("Waiting", "Walkin"):
            await _self_check_in(db_session, dept, event_id, who)

        await self._postpone(db_session, dept, event_id)

        for who in ("Waiting", "Walkin"):
            row = await _row(db_session, dept, event_id, who)
            assert (row.status, row.present_without_seat) == (
                RSVPStatus.WAITLISTED,
                False,
            )

    async def test_a_seat_taken_at_the_door_goes_to_the_waitlist(
        self, db_session, dept
    ):
        event_id = await _event(db_session, dept, seats=1)
        await _answer(db_session, dept, event_id, "Maybe", RSVPStatus.MAYBE)
        await _self_check_in(db_session, dept, event_id, "Maybe")
        await _answer(db_session, dept, event_id, "Waiting", RSVPStatus.WAITLISTED)

        await self._postpone(db_session, dept, event_id)

        maybe = (await _row(db_session, dept, event_id, "Maybe")).status
        waiting = (await _row(db_session, dept, event_id, "Waiting")).status
        assert (maybe, waiting) == (RSVPStatus.MAYBE, RSVPStatus.GOING)
