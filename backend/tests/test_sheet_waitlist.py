"""A full volunteer signup sheet has a waiting list (owner decision, 2026-12-12).

Driven against real rows, through the endpoints a member's taps reach. Pinned:

* a member can wait for a role only when its seats are all taken, only once,
  and not while holding a seat;
* when a seat frees, by the holder giving it up or an officer removing them,
  the member who has waited longest for that role is signed up and told, and
  the next stays in line;
* a seat that frees in one role does not seat a member waiting for another;
* a member seated some other way leaves the line;
* the seat board lists who is waiting, in order, and which roles can be
  waited for;
* a member can leave the line, and only their own place;
* a seat a time-off approval or a leave cancels is freed for the line too;
* an open seat in a role members wait for goes to the first in line, not to
  a direct signup, and can be waited for;
* a member who cannot be seated keeps their place, where they stood;
* nobody is put in line for a seat they could not be given, and the board
  offers no waiting once signups have closed.
"""

import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints import scheduling as scheduling_endpoint
from app.api.v1.endpoints.events import get_event_volunteer_seats
from app.models.notification import NotificationLog
from app.models.training import (
    AssignmentStatus,
    ShiftAssignment,
    ShiftWaitlistEntry,
)
from app.schemas.scheduling import ShiftSignupRequest, ShiftWaitlistRequest
from app.services.scheduling_service import SchedulingService
from tests.test_event_staffing import _dept, _event
from tests.test_event_staffing import _member as _plain_member
from tests.test_event_staffing import _open, _sheet

pytestmark = pytest.mark.integration


async def _member(db, org, name):
    # Positions eagerly, as the request's own user has them: the endpoints
    # read the caller's grants, and a lazy load outside the request's
    # greenlet raises.
    created = await _plain_member(db, org, name)
    return (
        await db.execute(
            select(scheduling_endpoint.User)
            .options(selectinload(scheduling_endpoint.User.positions))
            .where(scheduling_endpoint.User.id == created.id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _sheet_with(db, *pairs):
    org, officer = await _dept(db)
    event = await _event(db, org, officer)
    await _open(db, officer, event, *pairs)
    return org, officer, event, await _sheet(db, event)


async def _sign_up(db, shift, member, role="educator"):
    return await scheduling_endpoint.signup_for_shift(
        uuid.UUID(shift.id),
        ShiftSignupRequest(position="volunteer", outreach_role=role),
        db=db,
        current_user=member,
    )


async def _wait(db, shift, member, role="educator"):
    return await scheduling_endpoint.join_shift_waitlist(
        uuid.UUID(shift.id),
        ShiftWaitlistRequest(outreach_role=role),
        db=db,
        current_user=member,
    )


async def _give_up(db, shift, member):
    await scheduling_endpoint.withdraw_from_shift(
        uuid.UUID(shift.id), db=db, current_user=member
    )


async def _waiting(db, shift) -> list[str]:
    rows = await db.execute(
        select(ShiftWaitlistEntry.user_id)
        .where(ShiftWaitlistEntry.shift_id == shift.id)
        .order_by(ShiftWaitlistEntry.created_at, ShiftWaitlistEntry.id)
    )
    return [str(r[0]) for r in rows.all()]


async def _seat(db, shift, member) -> ShiftAssignment | None:
    return await db.scalar(
        select(ShiftAssignment)
        .where(
            ShiftAssignment.shift_id == shift.id,
            ShiftAssignment.user_id == member.id,
        )
        .execution_options(populate_existing=True)
    )


class TestJoining:
    async def test_a_member_waits_for_a_role_that_is_full(self, db_session):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan)

        place = await _wait(db_session, shift, riley)

        assert place.outreach_role == "educator"
        assert place.outreach_role_label == "Educator"
        assert await _waiting(db_session, shift) == [riley.id]
        # Waiting holds no seat.
        assert await _seat(db_session, shift, riley) is None

    @pytest.mark.parametrize(
        ("case", "message"),
        [
            ("seat_open", "seat is open"),
            ("already_seated", "already have a seat"),
            ("already_waiting", "already on the waiting list"),
            ("unknown_role", "not one of the roles"),
            ("no_role", "Choose the role to wait for"),
        ],
    )
    async def test_it_is_refused_where_waiting_makes_no_sense(
        self, db_session, case, message
    ):
        org, officer, event, shift = await _sheet_with(
            db_session, ("educator", 1), ("greeter", 1)
        )
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        if case != "seat_open":
            await _sign_up(db_session, shift, jordan)
        if case == "already_waiting":
            await _wait(db_session, shift, riley)
        who = jordan if case == "already_seated" else riley
        role = {"unknown_role": "puppeteer", "no_role": None}.get(case, "educator")

        with pytest.raises(HTTPException) as exc:
            await _wait(db_session, shift, who, role)

        assert exc.value.status_code == 400
        assert message in exc.value.detail
        expected = [riley.id] if case == "already_waiting" else []
        assert await _waiting(db_session, shift) == expected

    async def test_a_duty_shift_has_no_waiting_list(self, db_session):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        riley = await _member(db_session, org, "riley")
        shift.is_outreach = False
        await db_session.flush()

        with pytest.raises(HTTPException) as exc:
            await _wait(db_session, shift, riley)

        assert exc.value.status_code == 400
        assert "Only a volunteer signup sheet" in exc.value.detail

    async def test_another_departments_sheet_is_not_found(self, db_session):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        other, _ = await _dept(db_session)
        outsider = await _member(db_session, other, "outsider")

        with pytest.raises(HTTPException) as exc:
            await _wait(db_session, shift, outsider)

        assert exc.value.status_code == 404
        assert await _waiting(db_session, shift) == []


class TestASeatFreeing:
    async def test_the_longest_waiting_member_is_signed_up_and_told(self, db_session):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        sam = await _member(db_session, org, "sam")
        await _sign_up(db_session, shift, jordan)
        await _wait(db_session, shift, riley)
        await _wait(db_session, shift, sam)

        await _give_up(db_session, shift, jordan)

        seat = await _seat(db_session, shift, riley)
        assert seat is not None
        assert seat.outreach_role == "educator"
        assert seat.assignment_status == AssignmentStatus.CONFIRMED
        assert await _seat(db_session, shift, sam) is None
        assert await _waiting(db_session, shift) == [sam.id]
        notice = await db_session.scalar(
            select(NotificationLog).where(
                NotificationLog.recipient_id == riley.id,
                NotificationLog.subject == "A seat opened up for you",
            )
        )
        assert notice is not None
        assert "off the waiting list" in notice.message
        assert "Educator" in notice.message

    async def test_an_officer_removing_a_volunteer_frees_the_seat_too(self, db_session):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan)
        await _wait(db_session, shift, riley)
        held = await _seat(db_session, shift, jordan)

        ok, error = await SchedulingService(db_session).delete_assignment(
            uuid.UUID(held.id), org.id
        )

        assert ok, error
        assert await _seat(db_session, shift, riley) is not None
        assert await _waiting(db_session, shift) == []

    async def test_a_seat_in_another_role_seats_nobody(self, db_session):
        org, officer, event, shift = await _sheet_with(
            db_session, ("educator", 1), ("greeter", 1)
        )
        jordan = await _member(db_session, org, "jordan")
        casey = await _member(db_session, org, "casey")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan, "educator")
        await _sign_up(db_session, shift, casey, "greeter")
        await _wait(db_session, shift, riley, "educator")

        await _give_up(db_session, shift, casey)

        assert await _seat(db_session, shift, riley) is None
        assert await _waiting(db_session, shift) == [riley.id]

    async def test_a_member_seated_another_way_leaves_the_line(self, db_session):
        org, officer, event, shift = await _sheet_with(
            db_session, ("educator", 1), ("greeter", 1)
        )
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan, "educator")
        await _wait(db_session, shift, riley, "educator")

        await _sign_up(db_session, shift, riley, "greeter")

        assert await _waiting(db_session, shift) == []
        # And the Educator seat, freed later, is not theirs twice over.
        await _give_up(db_session, shift, jordan)
        seat = await _seat(db_session, shift, riley)
        assert seat.outreach_role == "greeter"


class TestTheBoardAndLeaving:
    async def test_the_board_lists_the_line_and_what_can_be_waited_for(
        self, db_session
    ):
        org, officer, event, shift = await _sheet_with(
            db_session, ("educator", 1), ("greeter", 1)
        )
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        sam = await _member(db_session, org, "sam")
        await _sign_up(db_session, shift, jordan)
        await _wait(db_session, shift, riley)
        await _wait(db_session, shift, sam)

        board = await get_event_volunteer_seats(
            event_id=uuid.UUID(event.id), db=db_session, current_user=sam
        )

        assert board["waitable_roles"] == [{"role": "educator", "label": "Educator"}]
        assert [
            (w["member_name"], w["label"], w["is_me"]) for w in board["waitlist"]
        ] == [
            ("Riley Member", "Educator", False),
            ("Sam Member", "Educator", True),
        ]

    async def test_a_member_leaves_only_their_own_place(self, db_session):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        sam = await _member(db_session, org, "sam")
        await _sign_up(db_session, shift, jordan)
        await _wait(db_session, shift, riley)

        with pytest.raises(HTTPException) as exc:
            await scheduling_endpoint.leave_shift_waitlist(
                uuid.UUID(shift.id), db=db_session, current_user=sam
            )
        assert exc.value.status_code == 404
        assert await _waiting(db_session, shift) == [riley.id]

        await scheduling_endpoint.leave_shift_waitlist(
            uuid.UUID(shift.id), db=db_session, current_user=riley
        )
        assert await _waiting(db_session, shift) == []
        # Nobody is waiting, so the freed seat stays open.
        await _give_up(db_session, shift, jordan)
        assert await _seat(db_session, shift, riley) is None


class TestSeatsFreedInBulk:
    """Approving time off and granting a leave cancel assignments without
    passing through delete_assignment; the seat is freed all the same."""

    async def test_approving_time_off_seats_the_next_in_line(self, db_session):
        from app.models.training import ShiftTimeOff, TimeOffStatus

        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan)
        await _wait(db_session, shift, riley)
        request = ShiftTimeOff(
            organization_id=org.id,
            user_id=jordan.id,
            start_date=shift.shift_date,
            end_date=shift.shift_date,
            status=TimeOffStatus.PENDING,
        )
        db_session.add(request)
        await db_session.flush()

        reviewed, error = await SchedulingService(db_session).review_time_off(
            uuid.UUID(request.id), org.id, officer.id, TimeOffStatus.APPROVED
        )

        assert error is None, error
        assert await _seat(db_session, shift, riley) is not None
        assert await _waiting(db_session, shift) == []

    async def test_a_leave_cancelling_a_seat_seats_the_next_in_line(self, db_session):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan)
        await _wait(db_session, shift, riley)

        cancelled = await SchedulingService(
            db_session
        ).cancel_member_assignments_in_range(
            org.id, jordan.id, shift.shift_date, shift.shift_date
        )

        assert cancelled == 1
        assert await _seat(db_session, shift, riley) is not None
        assert await _waiting(db_session, shift) == []


async def _put_in_line(db, org, shift, member, role="educator"):
    """A place in line written directly: the moment after a seat has freed
    and before the line has been seated, which no endpoint leaves behind."""
    entry = ShiftWaitlistEntry(
        organization_id=org.id,
        shift_id=shift.id,
        user_id=member.id,
        outreach_role=role,
    )
    db.add(entry)
    await db.flush()
    return entry


class TestTheLineComesFirst:
    async def test_an_open_seat_members_wait_for_is_not_taken_directly(
        self, db_session
    ):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        riley = await _member(db_session, org, "riley")
        casey = await _member(db_session, org, "casey")
        await _put_in_line(db_session, org, shift, riley)

        with pytest.raises(HTTPException) as exc:
            await _sign_up(db_session, shift, casey)

        assert exc.value.status_code == 400
        assert "goes to the first in line" in exc.value.detail
        assert await _seat(db_session, shift, casey) is None

        # Casey can wait instead, and joining settles the line: the seat goes
        # to Riley, who was first.
        await _wait(db_session, shift, casey)
        assert await _seat(db_session, shift, riley) is not None
        assert await _seat(db_session, shift, casey) is None
        assert await _waiting(db_session, shift) == [casey.id]

    async def test_a_member_who_cannot_be_seated_keeps_their_place(
        self, db_session, monkeypatch
    ):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        sam = await _member(db_session, org, "sam")
        await _sign_up(db_session, shift, jordan)
        await _wait(db_session, shift, riley)
        await _wait(db_session, shift, sam)
        before = (
            await db_session.execute(
                select(ShiftWaitlistEntry.id, ShiftWaitlistEntry.created_at).where(
                    ShiftWaitlistEntry.user_id == riley.id
                )
            )
        ).one()
        real = SchedulingService.create_assignment

        async def refusing_riley(self, organization_id, shift_id, data, *args, **kw):
            if data.get("user_id") == riley.id:
                return None, "Not eligible any more"
            return await real(self, organization_id, shift_id, data, *args, **kw)

        monkeypatch.setattr(SchedulingService, "create_assignment", refusing_riley)

        await _give_up(db_session, shift, jordan)

        assert await _seat(db_session, shift, riley) is None
        assert await _seat(db_session, shift, sam) is not None
        after = (
            await db_session.execute(
                select(ShiftWaitlistEntry.id, ShiftWaitlistEntry.created_at).where(
                    ShiftWaitlistEntry.user_id == riley.id
                )
            )
        ).one()
        assert tuple(after) == tuple(before)

    async def test_nobody_is_put_in_line_for_a_seat_they_could_not_be_given(
        self, db_session
    ):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan)

        from app.models.training import ShiftTimeOff, TimeOffStatus

        db_session.add(
            ShiftTimeOff(
                organization_id=org.id,
                user_id=riley.id,
                start_date=shift.shift_date,
                end_date=shift.shift_date,
                status=TimeOffStatus.APPROVED,
            )
        )
        await db_session.flush()

        with pytest.raises(HTTPException) as exc:
            await _wait(db_session, shift, riley)

        assert exc.value.status_code == 400
        assert "approved time off" in exc.value.detail
        assert await _waiting(db_session, shift) == []

    async def test_the_board_offers_no_waiting_once_signups_have_closed(
        self, db_session, monkeypatch
    ):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan)

        async def closed(self, shift, organization_id, actor):
            return "Signups for this shift have closed."

        monkeypatch.setattr(SchedulingService, "signup_closed_reason", closed)

        board = await get_event_volunteer_seats(
            event_id=uuid.UUID(event.id), db=db_session, current_user=riley
        )

        assert board["waitable_roles"] == []
        with pytest.raises(HTTPException) as exc:
            await _wait(db_session, shift, riley)
        assert "Signups for this shift have closed." in exc.value.detail


class TestALineUnblockedElsewhere:
    async def _overlapping_duty_shift(self, db, sheet, member):
        from app.models.training import Shift

        duty = Shift(
            organization_id=sheet.organization_id,
            shift_date=sheet.shift_date,
            start_time=sheet.start_time,
            end_time=sheet.end_time,
        )
        db.add(duty)
        await db.flush()
        db.add(
            ShiftAssignment(
                organization_id=sheet.organization_id,
                shift_id=duty.id,
                user_id=member.id,
                position="firefighter",
                assignment_status=AssignmentStatus.CONFIRMED,
            )
        )
        await db.commit()
        return duty

    async def test_giving_up_a_conflicting_shift_seats_the_member_in_line(
        self, db_session
    ):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan)
        await _wait(db_session, shift, riley)
        duty = await self._overlapping_duty_shift(db_session, shift, riley)

        await _give_up(db_session, shift, jordan)
        # Passed over: the seat stands open and Riley keeps their place.
        assert await _seat(db_session, shift, riley) is None
        assert await _waiting(db_session, shift) == [riley.id]

        await _give_up(db_session, duty, riley)

        assert await _seat(db_session, shift, riley) is not None
        assert await _waiting(db_session, shift) == []

    async def test_cancelling_a_conflicting_shift_seats_the_member_in_line(
        self, db_session
    ):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan)
        await _wait(db_session, shift, riley)
        duty = await self._overlapping_duty_shift(db_session, shift, riley)
        await _give_up(db_session, shift, jordan)
        assert await _seat(db_session, shift, riley) is None

        _cancelled, error = await SchedulingService(db_session).cancel_shift(
            uuid.UUID(duty.id), org.id, officer.id
        )

        assert error is None
        assert await _seat(db_session, shift, riley) is not None
        assert await _waiting(db_session, shift) == []

    async def _passed_over(self, db_session):
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan)
        await _wait(db_session, shift, riley)
        duty = await self._overlapping_duty_shift(db_session, shift, riley)
        await _give_up(db_session, shift, jordan)
        assert await _seat(db_session, shift, riley) is None
        return org, shift, riley, duty

    async def test_deleting_a_conflicting_shift_seats_the_member_in_line(
        self, db_session
    ):
        org, shift, riley, duty = await self._passed_over(db_session)

        deleted, error = await SchedulingService(db_session).delete_shift(
            uuid.UUID(duty.id), org.id
        )

        assert (deleted, error) == (True, None)
        assert await _seat(db_session, shift, riley) is not None

    async def test_moving_a_conflicting_shift_seats_the_member_in_line(
        self, db_session
    ):
        from datetime import timedelta

        org, shift, riley, duty = await self._passed_over(db_session)

        moved, error = await SchedulingService(db_session).update_shift(
            uuid.UUID(duty.id),
            org.id,
            {
                "shift_date": duty.shift_date + timedelta(days=7),
                "start_time": duty.start_time + timedelta(days=7),
                "end_time": duty.end_time + timedelta(days=7),
            },
        )

        assert error is None
        assert moved is not None
        assert await _seat(db_session, shift, riley) is not None

    async def _move_a_week(self, db_session, org, shift):
        from datetime import timedelta

        return await SchedulingService(db_session).update_shift(
            uuid.UUID(shift.id),
            org.id,
            {
                "shift_date": shift.shift_date + timedelta(days=7),
                "start_time": shift.start_time + timedelta(days=7),
                "end_time": shift.end_time + timedelta(days=7),
            },
        )

    async def test_a_sheet_moved_apart_from_its_event_seats_nobody(self, db_session):
        # Scheduling moves the sheet and not the event. Riley is free at the
        # sheet's new time, but the event is still when Riley is on duty, and
        # a seat would record them as going to it.
        org, shift, riley, duty = await self._passed_over(db_session)

        moved, error = await self._move_a_week(db_session, org, shift)

        assert error is None
        assert moved is not None
        assert await _seat(db_session, shift, riley) is None
        assert await _waiting(db_session, shift) == [riley.id]

    async def test_a_sheet_moved_onto_its_events_time_seats_the_member_in_line(
        self, db_session
    ):
        from datetime import timedelta

        from app.services.event_staffing_service import sheet_event

        org, shift, riley, duty = await self._passed_over(db_session)
        event = await sheet_event(db_session, shift.id, org.id)
        event.start_datetime = event.start_datetime + timedelta(days=7)
        event.end_datetime = event.end_datetime + timedelta(days=7)
        await db_session.commit()

        moved, error = await self._move_a_week(db_session, org, shift)

        assert error is None
        assert moved is not None
        assert await _seat(db_session, shift, riley) is not None

    async def test_seating_the_line_keeps_what_the_callers_assignment_reported(
        self, db_session
    ):
        # An officer's seat override is audited from a flag the service sets
        # for the endpoint to read. Seating a member from a line runs another
        # assignment on the same service, and must not wipe it.
        org, officer, event, shift = await _sheet_with(db_session, ("educator", 1))
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan)
        await _wait(db_session, shift, riley)
        await _give_up(db_session, shift, jordan)
        assert await _seat(db_session, shift, riley) is not None
        casey = await _member(db_session, org, "casey")
        await _wait(db_session, shift, casey)
        service = SchedulingService(db_session)
        service.last_assignment_overrode_seat = True
        service.last_assignment_warnings = [{"code": "kept"}]

        await service.delete_assignment(
            uuid.UUID((await _seat(db_session, shift, riley)).id), org.id
        )

        assert await _seat(db_session, shift, casey) is not None
        assert service.last_assignment_overrode_seat is True
        assert service.last_assignment_warnings == [{"code": "kept"}]

    async def test_scheduling_reports_who_waits_for_each_role(self, db_session):
        org, officer, event, shift = await _sheet_with(
            db_session, ("educator", 1), ("tour_guide", 1)
        )
        jordan = await _member(db_session, org, "jordan")
        riley = await _member(db_session, org, "riley")
        await _sign_up(db_session, shift, jordan)
        await _wait(db_session, shift, riley)

        [enriched] = await scheduling_endpoint._enrich_shifts(
            SchedulingService(db_session), org.id, [shift]
        )

        waiting = {r["role"]: r["waiting"] for r in enriched["outreach_roles"]}
        assert waiting == {"educator": 1, "tour_guide": 0}
