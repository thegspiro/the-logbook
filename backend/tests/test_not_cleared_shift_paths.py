"""Every way onto a shift asks whether the member is cleared to staff.

Owner decision 2026-12-27: a member who is not cleared takes no crew seat by
any path. One still in training may take a training seat, a community outreach
sheet is an event and stays open to them, and a member on leave may take a
shift before or after the leave but not during it.
"""

import json
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text

from app.api.v1.endpoints.scheduling import _sign_up_for_shift
from app.models.staffing_hold import HoldReason
from app.models.training import Shift, ShiftAssignment
from app.models.user import MemberLeaveOfAbsence, User, UserStatus
from app.schemas.scheduling import ShiftSignupRequest
from app.services.scheduling_service import SchedulingService, SignupActor
from app.services.shift_eligibility_service import ShiftEligibilityService
from app.services.staffing_clearance_service import (
    NOT_CLEARED,
    NOT_CLEARED_SELF,
    StaffingClearanceService,
)

pytestmark = pytest.mark.integration

SETTINGS = json.dumps({"scheduling": {"open_positions": ["firefighter", "officer"]}})


@pytest.fixture
async def dept(db_session):
    org_id = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) VALUES "
            "(:id, 'Seat FD', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"seat-{org_id[:8]}", "settings": SETTINGS},
    )
    users = []
    for name in ("Chief", "Alice", "Bob"):
        user = User(
            organization_id=org_id,
            username=f"{name}-{uuid.uuid4().hex[:6]}",
            first_name=name,
            last_name="User",
            email=f"{name}@example.org",
            password_hash="x",
        )
        db_session.add(user)
        users.append(user)
    await db_session.flush()
    return org_id, *users


async def _shift(db, org_id, *, days=3, outreach=False, training=None) -> Shift:
    start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=days)
    shift = Shift(
        organization_id=org_id,
        shift_date=start.date(),
        start_time=start,
        end_time=start + timedelta(hours=8),
        positions=[
            {"position": "firefighter", "required": True},
            {"position": "officer", "required": True},
        ],
        training_positions=training,
        is_outreach=outreach,
    )
    db.add(shift)
    await db.flush()
    return shift


async def _hold(db, org_id, member, chief, reason=HoldReason.OFFICER_DECISION):
    await StaffingClearanceService(db).place_hold(
        org_id, member.id, reason, "Why", chief
    )


async def _seat(db, org_id, shift, member, by, **kw):
    return await SchedulingService(db).create_assignment(
        uuid.UUID(org_id),
        uuid.UUID(shift.id),
        {"user_id": member.id, "position": "firefighter"},
        uuid.UUID(by.id),
        **kw,
    )


class TestTakingASeat:
    async def test_the_members_own_signup_is_refused_in_their_words(
        self, db_session, dept
    ):
        org_id, chief, alice, _ = dept
        shift = await _shift(db_session, org_id)
        await _hold(db_session, org_id, alice, chief)
        _, error = await _seat(
            db_session, org_id, shift, alice, alice, self_signup=True
        )
        assert error == NOT_CLEARED_SELF

    async def test_an_officer_is_refused_without_being_told_why(self, db_session, dept):
        org_id, chief, alice, bob = dept
        shift = await _shift(db_session, org_id)
        await _hold(db_session, org_id, alice, chief)
        manager = {"actor": SignupActor.MANAGER}
        _, error = await _seat(db_session, org_id, shift, alice, chief, **manager)
        assert error == NOT_CLEARED
        # The same shift takes a member who is cleared.
        _, error = await _seat(db_session, org_id, shift, bob, chief, **manager)
        assert error is None

    async def test_a_standing_claim_does_not_seat_them(self, db_session, dept):
        org_id, chief, alice, _ = dept
        shift = await _shift(db_session, org_id)
        await _hold(db_session, org_id, alice, chief)
        _, error = await SchedulingService(db_session).seat_member_self_service(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": alice.id, "position": "firefighter"},
            uuid.UUID(alice.id),
        )
        assert error in (NOT_CLEARED, NOT_CLEARED_SELF)

    async def test_they_cannot_be_named_shift_officer(self, db_session, dept):
        org_id, chief, alice, _ = dept
        shift = await _shift(db_session, org_id)
        await _hold(db_session, org_id, alice, chief)
        _, error = await SchedulingService(db_session).update_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), {"shift_officer_id": alice.id}
        )
        assert "not cleared to staff" in (error or "")
        seated = await db_session.scalar(
            select(ShiftAssignment.id).where(ShiftAssignment.shift_id == shift.id)
        )
        assert seated is None

    @pytest.mark.parametrize(
        "reason", [HoldReason.OFFICER_DECISION, HoldReason.IN_TRAINING]
    )
    async def test_the_check_every_trade_and_pickup_shares(
        self, db_session, dept, reason
    ):
        org_id, chief, alice, _ = dept
        shift = await _shift(db_session, org_id)
        await _hold(db_session, org_id, alice, chief, reason)
        error = await SchedulingService(db_session)._validate_assignment_candidate(
            org_id,
            shift,
            alice.id,
            "firefighter",
            # A reviewer may waive qualifications on a trade, never clearance.
            enforce_position_eligibility=False,
        )
        assert error == NOT_CLEARED

    async def test_the_signup_screen_says_it_is_their_clearance(self, db_session, dept):
        """Not that their rank or qualifications fall short, which would send
        them to a scheduling admin who can do nothing about it."""
        org_id, chief, alice, _ = dept
        shift = await _shift(db_session, org_id, training=[{"position": "firefighter"}])
        await _hold(db_session, org_id, alice, chief, HoldReason.IN_TRAINING)
        with pytest.raises(HTTPException) as refused:
            await _sign_up_for_shift(
                SchedulingService(db_session),
                db_session,
                uuid.UUID(shift.id),
                ShiftSignupRequest(position="firefighter"),
                alice,
            )
        assert refused.value.detail == NOT_CLEARED_SELF


class TestAnOfficerNamedWithNoSeat:
    """A crew list with no officer seat names its officer without seating
    them, and being named is what lets them run the shift."""

    async def _shift(self, db, org_id, **kw):
        shift = await _shift(db, org_id, **kw)
        shift.positions = [{"position": "firefighter", "required": True}]
        await db.flush()
        return shift

    async def _name(self, db, org_id, shift, member):
        return await SchedulingService(db).update_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), {"shift_officer_id": member.id}
        )

    async def _leave(self, db, org_id, member, day):
        db.add(
            MemberLeaveOfAbsence(
                organization_id=org_id,
                user_id=member.id,
                start_date=day,
                end_date=day,
            )
        )
        await db.commit()

    async def test_a_held_member_cannot_be_named(self, db_session, dept):
        org_id, chief, alice, _ = dept
        shift = await self._shift(db_session, org_id)
        await _hold(db_session, org_id, alice, chief)
        await db_session.commit()
        _, error = await self._name(db_session, org_id, shift, alice)
        assert "not cleared to staff" in (error or "")

    async def test_nor_named_on_a_new_shift(self, db_session, dept):
        org_id, chief, alice, _ = dept
        await _hold(db_session, org_id, alice, chief)
        await db_session.commit()
        start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=3)
        made, error = await SchedulingService(db_session).create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": start.date(),
                "start_time": start,
                "end_time": start + timedelta(hours=8),
                "positions": [{"position": "firefighter", "required": True}],
                "shift_officer_id": alice.id,
            },
            uuid.UUID(chief.id),
        )
        assert made is None
        assert "not cleared to staff" in (error or "")

    async def test_a_member_on_leave_cannot_be_named(self, db_session, dept):
        org_id, _, alice, _ = dept
        shift = await self._shift(db_session, org_id)
        await self._leave(db_session, org_id, alice, shift.shift_date)
        _, error = await self._name(db_session, org_id, shift, alice)
        assert "on leave" in (error or "")

    async def test_a_cleared_member_can_be_named(self, db_session, dept):
        org_id, _, alice, _ = dept
        shift = await self._shift(db_session, org_id)
        named, error = await self._name(db_session, org_id, shift, alice)
        assert error is None
        assert named.shift_officer_id == alice.id

    async def test_a_leave_takes_their_name_off_only_the_days_it_covers(
        self, db_session, dept
    ):
        org_id, _, alice, _ = dept
        inside = await self._shift(db_session, org_id)
        beside = await self._shift(db_session, org_id, days=4)
        for shift in (inside, beside):
            shift.shift_officer_id = alice.id
        await db_session.flush()
        day = inside.shift_date
        released = await SchedulingService(db_session).release_seats_for_leave(
            org_id, alice.id, [(day, day)]
        )
        assert released == 1
        await db_session.refresh(inside)
        await db_session.refresh(beside)
        assert inside.shift_officer_id is None
        assert beside.shift_officer_id == alice.id

    async def test_a_shift_under_way_cannot_carry_them_to_another_day(
        self, db_session, dept
    ):
        org_id, chief, alice, _ = dept
        shift = await self._shift(db_session, org_id, days=0)
        shift.start_time -= timedelta(minutes=5)
        shift.shift_officer_id = alice.id
        await _hold(db_session, org_id, alice, chief)
        await db_session.commit()
        name = alice.full_name
        start = shift.start_time + timedelta(days=4)
        moved, error = await SchedulingService(db_session).update_shift(
            uuid.UUID(shift.id),
            uuid.UUID(org_id),
            {
                "shift_date": start.date(),
                "start_time": start,
                "end_time": start + timedelta(hours=8),
            },
        )
        assert moved is None
        assert name in error


class TestACrewStillOutPastMidnight:
    """A shift dated yesterday whose crew is still out takes a new seat today,
    so a hold placed today stops it. One that is over is a record, and a hold
    placed since does not stop an officer correcting it."""

    async def _yesterdays(self, db, org_id, *, over: bool, open_ended=False) -> Shift:
        shift = await _shift(db, org_id)
        now = datetime.now(timezone.utc).replace(microsecond=0)
        shift.shift_date = now.date() - timedelta(days=1)
        shift.start_time = now - timedelta(hours=30 if over else 6)
        shift.end_time = (
            None if open_ended else now + timedelta(hours=-1 if over else 6)
        )
        await db.flush()
        return shift

    @pytest.mark.parametrize("open_ended", [False, True])
    async def test_a_hold_placed_since_stops_a_seat(self, db_session, dept, open_ended):
        org_id, chief, alice, bob = dept
        shift = await self._yesterdays(
            db_session, org_id, over=False, open_ended=open_ended
        )
        await _hold(db_session, org_id, alice, chief)
        svc = SchedulingService(db_session)
        for member, expected in ((alice, NOT_CLEARED), (bob, None)):
            error = await svc._clearance_refusal(org_id, shift, member.id)
            assert error == expected
        unavailable = await svc.get_unavailable_user_ids(org_id, uuid.UUID(shift.id))
        assert alice.id in unavailable
        assert bob.id not in unavailable

    @pytest.mark.parametrize("open_ended", [False, True])
    async def test_a_finished_shift_can_still_be_corrected(
        self, db_session, dept, open_ended
    ):
        org_id, chief, alice, _ = dept
        shift = await self._yesterdays(
            db_session, org_id, over=True, open_ended=open_ended
        )
        await _hold(db_session, org_id, alice, chief)
        svc = SchedulingService(db_session)
        assert await svc._clearance_refusal(org_id, shift, alice.id) is None
        unavailable = await svc.get_unavailable_user_ids(org_id, uuid.UUID(shift.id))
        assert alice.id not in unavailable

    async def test_the_signup_screens_agree(self, db_session, dept):
        org_id, chief, alice, bob = dept
        running = await self._yesterdays(db_session, org_id, over=False)
        over = await self._yesterdays(db_session, org_id, over=True)
        await _hold(db_session, org_id, alice, chief)
        svc = ShiftEligibilityService(db_session)
        ids = [running.id, over.id]
        for member, offered in ((alice, False), (bob, True)):
            seats = await svc.get_eligible_positions(member, org_id, running.id)
            assert bool(seats) is offered
            batch = await svc.get_eligible_positions_bulk(member, org_id, ids)
            assert bool(batch[running.id]) is offered
            assert batch[over.id]

    async def test_a_leave_goes_by_the_shifts_own_date(self, db_session, dept):
        org_id, _, alice, _ = dept
        shift = await self._yesterdays(db_session, org_id, over=False)
        today = shift.shift_date + timedelta(days=1)
        db_session.add(
            MemberLeaveOfAbsence(
                organization_id=org_id,
                user_id=alice.id,
                start_date=today,
                end_date=today,
            )
        )
        await db_session.flush()
        error = await SchedulingService(db_session)._clearance_refusal(
            org_id, shift, alice.id
        )
        assert error is None

    async def test_a_roster_import_leaves_the_seat_open(self, db_session, dept):
        org_id, chief, alice, bob = dept
        yesterday = datetime.now(timezone.utc).date() - timedelta(days=1)
        await _hold(db_session, org_id, alice, chief)
        kept = await StaffingClearanceService(db_session).kept_off_crew(
            org_id, [(alice.id, yesterday), (bob.id, yesterday)]
        )
        assert kept == {(alice.id, yesterday)}


class TestMovingAShift:
    """A shift under way keeps its crew when a hold is placed, so moving it
    must not carry them onto one they may not take."""

    async def _under_way(self, db, org_id, member, by, **kw):
        shift = await _shift(db, org_id, days=0, **kw)
        shift.start_time -= timedelta(minutes=5)
        _, error = await _seat(db, org_id, shift, member, by)
        assert error is None
        return shift

    async def _move(self, db, org_id, shift, by: timedelta):
        start = shift.start_time + by
        return await SchedulingService(db).update_shift(
            uuid.UUID(shift.id),
            uuid.UUID(org_id),
            {
                "shift_date": start.date(),
                "start_time": start,
                "end_time": start + timedelta(hours=8),
            },
        )

    @pytest.mark.parametrize("by", [timedelta(days=4), timedelta(minutes=30)])
    async def test_an_uncleared_member_stops_a_move_ahead(self, db_session, dept, by):
        org_id, chief, alice, _ = dept
        shift = await self._under_way(db_session, org_id, alice, chief)
        await _hold(db_session, org_id, alice, chief)
        await db_session.commit()
        name = alice.full_name
        moved, error = await self._move(db_session, org_id, shift, by)
        assert moved is None
        assert "not cleared to staff" in error
        assert name in error

    async def test_correcting_when_it_started_is_allowed(self, db_session, dept):
        org_id, chief, alice, _ = dept
        shift = await self._under_way(db_session, org_id, alice, chief)
        await _hold(db_session, org_id, alice, chief)
        start = shift.start_time - timedelta(minutes=1)
        _, error = await SchedulingService(db_session).update_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), {"start_time": start}
        )
        assert error is None

    async def _leave(self, db, org_id, member, start, end) -> None:
        db.add(
            MemberLeaveOfAbsence(
                organization_id=org_id,
                user_id=member.id,
                start_date=start,
                end_date=end,
            )
        )
        await db.flush()

    @pytest.mark.parametrize("under_way", [True, False])
    async def test_a_move_into_a_members_leave_is_refused(
        self, db_session, dept, under_way
    ):
        org_id, chief, alice, _ = dept
        if under_way:
            shift = await self._under_way(db_session, org_id, alice, chief)
        else:
            shift = await _shift(db_session, org_id)
            await _seat(db_session, org_id, shift, alice, chief)
        name = alice.full_name
        day = shift.shift_date + timedelta(days=4)
        await self._leave(
            db_session, org_id, alice, day, shift.shift_date + timedelta(days=5)
        )
        await db_session.commit()
        moved, error = await self._move(db_session, org_id, shift, timedelta(days=4))
        assert moved is None
        assert "not cleared to staff" in error
        assert name in error

    async def test_a_move_past_a_members_leave_is_allowed(self, db_session, dept):
        org_id, chief, alice, _ = dept
        shift = await self._under_way(db_session, org_id, alice, chief)
        day = shift.shift_date + timedelta(days=2)
        await self._leave(db_session, org_id, alice, day, day)
        _, error = await self._move(db_session, org_id, shift, timedelta(days=4))
        assert error is None

    async def test_leave_does_not_stop_correcting_a_started_shifts_date(
        self, db_session, dept
    ):
        org_id, chief, alice, _ = dept
        shift = await self._under_way(db_session, org_id, alice, chief)
        day = (shift.start_time - timedelta(days=1)).date()
        await self._leave(db_session, org_id, alice, day, day)
        _, error = await self._move(db_session, org_id, shift, timedelta(days=-1))
        assert error is None

    async def _finished(self, db, org_id, member, *, seated=True) -> Shift:
        """Yesterday's shift, over, with *member* on it or named its officer."""
        shift = await _shift(db, org_id)
        now = datetime.now(timezone.utc).replace(microsecond=0)
        shift.shift_date = now.date() - timedelta(days=1)
        shift.start_time = now - timedelta(hours=30)
        shift.end_time = now - timedelta(hours=1)
        if seated:
            db.add(
                ShiftAssignment(
                    organization_id=org_id,
                    shift_id=shift.id,
                    user_id=member.id,
                    position="firefighter",
                )
            )
        else:
            shift.positions = [{"position": "firefighter", "required": True}]
            shift.shift_officer_id = member.id
        await db.flush()
        return shift

    async def _extend(self, db, org_id, shift, by: timedelta):
        end = datetime.now(timezone.utc).replace(microsecond=0) + by
        return await SchedulingService(db).update_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), {"end_time": end}
        )

    @pytest.mark.parametrize("seated", [True, False])
    async def test_a_finished_shift_does_not_reopen_with_them_on_it(
        self, db_session, dept, seated
    ):
        """Changing only its end puts the crew back on duty today, so a hold
        placed since the shift counts."""
        org_id, chief, alice, _ = dept
        shift = await self._finished(db_session, org_id, alice, seated=seated)
        await _hold(db_session, org_id, alice, chief)
        await db_session.commit()
        name = alice.full_name
        reopened, error = await self._extend(
            db_session, org_id, shift, timedelta(hours=3)
        )
        assert reopened is None
        assert "not cleared to staff" in error
        assert name in error

    async def test_nor_with_a_member_on_leave_that_day(self, db_session, dept):
        org_id, _, alice, _ = dept
        shift = await self._finished(db_session, org_id, alice)
        await self._leave(db_session, org_id, alice, shift.shift_date, shift.shift_date)
        await db_session.commit()
        reopened, error = await self._extend(
            db_session, org_id, shift, timedelta(hours=3)
        )
        assert reopened is None
        assert "not cleared to staff" in error

    async def test_a_finished_shift_reopens_with_a_cleared_crew(self, db_session, dept):
        org_id, _, alice, _ = dept
        shift = await self._finished(db_session, org_id, alice)
        _, error = await self._extend(db_session, org_id, shift, timedelta(hours=3))
        assert error is None

    async def test_correcting_when_a_finished_shift_ended_is_allowed(
        self, db_session, dept
    ):
        org_id, chief, alice, _ = dept
        shift = await self._finished(db_session, org_id, alice)
        await _hold(db_session, org_id, alice, chief)
        _, error = await self._extend(db_session, org_id, shift, timedelta(minutes=-5))
        assert error is None

    async def test_a_shift_still_on_can_run_later(self, db_session, dept):
        org_id, chief, alice, _ = dept
        shift = await self._under_way(db_session, org_id, alice, chief)
        await _hold(db_session, org_id, alice, chief)
        _, error = await self._extend(db_session, org_id, shift, timedelta(hours=12))
        assert error is None

    async def test_a_cleared_crew_moves(self, db_session, dept):
        org_id, chief, alice, _ = dept
        shift = await self._under_way(db_session, org_id, alice, chief)
        _, error = await self._move(db_session, org_id, shift, timedelta(days=4))
        assert error is None

    async def test_an_outreach_sheet_moves(self, db_session, dept):
        org_id, chief, alice, _ = dept
        sheet = await _shift(db_session, org_id, outreach=True)
        db_session.add(
            ShiftAssignment(
                organization_id=org_id,
                shift_id=sheet.id,
                user_id=alice.id,
                position="volunteer",
            )
        )
        await _hold(db_session, org_id, alice, chief)
        _, error = await self._move(db_session, org_id, sheet, timedelta(days=4))
        assert error is None


class TestThePlatoonRoster:
    async def test_a_held_member_is_not_offered_as_available(self, db_session, dept):
        org_id, chief, alice, bob = dept
        for member in (alice, bob):
            member.platoon = "A"
        shift = await _shift(db_session, org_id)
        shift.platoon = "A"
        await _hold(db_session, org_id, alice, chief)
        roster = await SchedulingService(db_session).get_platoon_roster_for_shift(shift)
        assert {row["user_id"]: row["status"] for row in roster} == {
            str(alice.id): "not_cleared",
            str(bob.id): "available",
        }


class TestWhatStaysOpen:
    async def test_an_outreach_sheet_takes_them(self, db_session, dept):
        org_id, chief, alice, _ = dept
        shift = await _shift(db_session, org_id, outreach=True)
        await _hold(db_session, org_id, alice, chief)
        refusal = await SchedulingService(db_session)._clearance_refusal(
            org_id, shift, alice.id
        )
        assert refusal is None

    @pytest.mark.parametrize(
        ("reason", "refused"),
        [(HoldReason.IN_TRAINING, False), (HoldReason.OFFICER_DECISION, True)],
    )
    async def test_a_recruit_may_take_a_training_seat(
        self, db_session, dept, reason, refused
    ):
        org_id, chief, alice, _ = dept
        shift = await _shift(db_session, org_id, training=["firefighter"])
        await _hold(db_session, org_id, alice, chief, reason)
        refusal = await SchedulingService(db_session)._clearance_refusal(
            org_id, shift, alice.id, training_seat=True
        )
        assert (refusal is not None) is refused


class TestLeaveDates:
    @pytest.mark.parametrize(
        ("days", "refused"), [(2, False), (3, True), (5, True), (6, False)]
    )
    async def test_shifts_beside_the_leave_stay_open(
        self, db_session, dept, days, refused
    ):
        org_id, _, alice, _ = dept
        first = (await _shift(db_session, org_id, days=3)).shift_date
        shift = await _shift(db_session, org_id, days=days)
        db_session.add(
            MemberLeaveOfAbsence(
                organization_id=org_id,
                user_id=alice.id,
                start_date=first,
                end_date=first + timedelta(days=2),
            )
        )
        await db_session.flush()
        eligibility = ShiftEligibilityService(db_session)
        offered = await eligibility.get_eligible_positions(alice, org_id, shift.id)
        bulk = await eligibility.get_eligible_positions_bulk(alice, org_id, [shift.id])
        _, error = await _seat(
            db_session, org_id, shift, alice, alice, self_signup=True
        )
        assert (error is not None) is refused
        # No screen offers what the signup refuses, or hides what it takes.
        assert bool(offered) is not refused
        assert bulk[shift.id] == offered


class TestWhatIsOffered:
    async def test_a_hold_takes_them_off_the_position_roster(self, db_session, dept):
        org_id, chief, alice, bob = dept
        await _hold(db_session, org_id, alice, chief)
        roster = await ShiftEligibilityService(db_session).get_position_roster(
            org_id, "firefighter"
        )
        listed = {row["user_id"] for row in roster["members"]}
        assert alice.id not in listed
        assert {chief.id, bob.id} <= listed

    @pytest.mark.parametrize("outreach", [True, False])
    async def test_a_trade_offers_them_only_a_seat_they_may_take(
        self, db_session, dept, outreach
    ):
        org_id, chief, alice, bob = dept
        shift = await _shift(db_session, org_id, outreach=outreach)
        await _hold(db_session, org_id, alice, chief)
        offered = await SchedulingService(db_session).get_trade_candidates(
            org_id, uuid.UUID(shift.id), bob.id, "firefighter"
        )
        assert (alice.id in {row["user_id"] for row in offered}) is outreach


class TestTheAssignPicker:
    async def _left_out(self, db, org_id, shift):
        return set(
            await SchedulingService(db).get_unavailable_user_ids(
                org_id, uuid.UUID(shift.id)
            )
        )

    async def test_it_leaves_out_members_who_are_not_cleared(self, db_session, dept):
        org_id, chief, alice, _ = dept
        shift = await _shift(db_session, org_id)
        assert await self._left_out(db_session, org_id, shift) == set()
        await _hold(db_session, org_id, alice, chief)
        assert await self._left_out(db_session, org_id, shift) == {str(alice.id)}

    @pytest.mark.parametrize("gone", ["dropped", "deleted"])
    async def test_it_does_not_name_former_members(self, db_session, dept, gone):
        """Whoever fills shifts need not be someone who may read a former
        member's clearance, and the picker never offers one."""
        org_id, chief, alice, bob = dept
        shift = await _shift(db_session, org_id)
        training = await _shift(
            db_session, org_id, days=4, training=[{"position": "firefighter"}]
        )
        await _hold(db_session, org_id, alice, chief, HoldReason.IN_TRAINING)
        await _hold(db_session, org_id, bob, chief, HoldReason.IN_TRAINING)
        if gone == "dropped":
            alice.status = UserStatus.DROPPED_VOLUNTARY
        else:
            alice.deleted_at = datetime.now(timezone.utc)
        await db_session.flush()
        assert await self._left_out(db_session, org_id, shift) == {str(bob.id)}
        assert await SchedulingService(db_session).get_training_seat_only_user_ids(
            org_id, uuid.UUID(training.id)
        ) == [str(bob.id)]

    async def test_it_keeps_them_for_an_outreach_sheet(self, db_session, dept):
        org_id, chief, alice, _ = dept
        sheet = await _shift(db_session, org_id, outreach=True)
        await _hold(db_session, org_id, alice, chief)
        assert await self._left_out(db_session, org_id, sheet) == set()

    async def test_it_keeps_a_recruit_where_there_is_a_training_seat(
        self, db_session, dept
    ):
        org_id, chief, alice, _ = dept
        plain = await _shift(db_session, org_id)
        training = await _shift(
            db_session, org_id, days=4, training=[{"position": "firefighter"}]
        )
        await _hold(db_session, org_id, alice, chief, HoldReason.IN_TRAINING)
        assert await self._left_out(db_session, org_id, plain) == {str(alice.id)}
        assert await self._left_out(db_session, org_id, training) == set()

    async def test_it_says_who_may_take_only_the_training_seat(self, db_session, dept):
        org_id, chief, alice, bob = dept
        plain = await _shift(db_session, org_id)
        training = await _shift(
            db_session, org_id, training=[{"position": "firefighter"}]
        )
        await _hold(db_session, org_id, alice, chief, HoldReason.IN_TRAINING)
        await _hold(db_session, org_id, bob, chief)
        service = SchedulingService(db_session)
        for shift, expected in ((plain, []), (training, [str(alice.id)])):
            assert (
                await service.get_training_seat_only_user_ids(
                    org_id, uuid.UUID(shift.id)
                )
                == expected
            )
