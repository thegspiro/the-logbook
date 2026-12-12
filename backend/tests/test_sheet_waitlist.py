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
* a member can leave the line, and only their own place.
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

        assert board["full_roles"] == [{"role": "educator", "label": "Educator"}]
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
