"""What a seat asks of the member, as the owner decided it (2026-12-15).

* A training seat is held to the medical clearance of the seat it trains for
  (SCH2-73).
* A member's own signup picker leaves out seats the clearance gate would
  refuse them (SCH2-74).
* Naming a shift officer checks leave, approved time off and eligibility for
  the officer seat, and the displaced officer's move is checked the same way;
  an overlapping shift is allowed (SCH2-81).
"""

import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select, update

from app.api.v1.endpoints.scheduling import (
    get_eligible_positions,
    get_eligible_positions_bulk,
)
from app.models.operational_rank import OperationalRank
from app.models.qualification import MemberQualification
from app.models.training import (
    ShiftAssignment,
    ShiftPosition,
    ShiftTimeOff,
    TimeOffStatus,
)
from app.models.user import MemberLeaveOfAbsence, Organization, User
from app.services.scheduling_service import SchedulingService
from app.services.seat_clearance_service import shift_seat_clearance
from tests.test_seat_medical_clearance import _duty_physical, _gate, _user
from tests.test_training_shift_seats import (  # noqa: F401
    CREW,
    _assign,
    _shift,
    _sign_up,
    _training_shift,
    dept,
)

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def gated(db_session, dept):  # noqa: F811
    """The driver seat needs clearance, and nobody has passed the physical."""
    await _duty_physical(db_session, dept.org)
    await _gate(db_session, dept.org, "block", seats=("driver",))
    return dept


class TestATrainingSeatFollowsItsSeat:
    async def test_signing_up_is_refused(self, db_session, gated):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, gated, positions=CREW)
        seat, err = await _sign_up(svc, gated, shift, "cody", "training:driver")
        assert seat is None
        assert "do not currently meet a requirement" in err

    async def test_moving_a_crew_member_into_it_is_refused(self, db_session, gated):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, gated, positions=CREW)
        seat, err = await _sign_up(svc, gated, shift, "cody", "firefighter")
        assert err is None, err
        moved, err = await svc.update_assignment(
            uuid.UUID(seat.id), uuid.UUID(gated.org), {"position": "training:driver"}
        )
        assert moved is None
        assert "does not currently meet a requirement" in err

    async def test_a_training_seat_for_an_unmarked_seat_is_not(self, db_session, gated):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, gated, ("officer",), positions=CREW)
        _, err = await _sign_up(svc, gated, shift, "olive", "training:officer")
        assert err is None

    async def test_the_badges_cover_it(self, db_session, gated):
        svc = SchedulingService(db_session)
        await _gate(db_session, gated.org, "warn", seats=("driver",))
        shift = await _training_shift(svc, gated, positions=CREW)
        await _sign_up(svc, gated, shift, "cody", "training:driver")
        clearance = await shift_seat_clearance(db_session, gated.org, shift.id)
        assert [(s.position, s.state) for s in clearance.seats] == [
            ("training:driver", "not_cleared")
        ]


class TestTheMembersOwnOffer:
    @pytest.mark.parametrize(
        ("name", "refused"), [("dana", "driver"), ("cody", "training:driver")]
    )
    async def test_a_seat_that_would_be_refused_is_left_out(
        self, db_session, gated, name, refused
    ):
        svc = SchedulingService(db_session)
        shift = await _training_shift(svc, gated, positions=CREW)
        me = await _user(db_session, gated.users[name])

        picker = await get_eligible_positions(
            shift_id=str(shift.id), db=db_session, current_user=me
        )
        calendar = await get_eligible_positions_bulk(
            shift_ids=str(shift.id), db=db_session, current_user=me
        )

        assert refused in picker.positions
        assert picker.open_positions == ["firefighter"]
        assert calendar == {str(shift.id): ["firefighter"]}

    async def test_a_shift_with_nothing_else_is_not_an_open_shift(
        self, db_session, gated
    ):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, gated, positions=["driver"])
        me = await _user(db_session, gated.users["dana"])

        async def offered():
            return [
                str(s.id)
                for s in await svc.get_claimable_shifts(
                    me, gated.org, shift.shift_date, shift.shift_date
                )
            ]

        assert await offered() == []
        await _gate(db_session, gated.org, "warn", seats=("driver",))
        assert await offered() == [str(shift.id)]


async def _rank(db, dept, code, seats, *names):  # noqa: F811
    db.add(
        OperationalRank(
            organization_id=dept.org,
            rank_code=code,
            display_name=code,
            eligible_positions=seats,
        )
    )
    await db.execute(
        update(User)
        .where(User.id.in_([dept.users[name] for name in names]))
        .values(rank=code)
    )
    await db.flush()


async def _open_positions(db, org_id, seats):
    org = await db.get(Organization, org_id)
    org.settings = {**org.settings, "scheduling": {"open_positions": seats}}
    await db.flush()


class TestNamingTheShiftOfficer:
    @pytest.fixture
    async def officers(self, db_session, dept):  # noqa: F811
        await _rank(db_session, dept, "lt", ["officer", "firefighter"], "fern", "chief")
        return dept

    async def _name(self, svc, dept, shift, name):  # noqa: F811
        # Read before the call: a refusal rolls back and expires the shift.
        return await svc.update_shift(
            uuid.UUID(str(shift.id)),
            uuid.UUID(dept.org),
            {"shift_officer_id": dept.users[name]},
        )

    async def _seats(self, db, shift_id):
        rows = await db.execute(
            select(ShiftAssignment.user_id, ShiftAssignment.position)
            .where(ShiftAssignment.shift_id == shift_id)
            .execution_options(populate_existing=True)
        )
        return {str(user): str(position) for user, position in rows.all()}

    async def test_one_not_eligible_is_refused(self, db_session, officers):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, officers, positions=CREW)
        _, err = await self._name(svc, officers, shift, "cody")
        assert "not eligible for the Officer seat" in err

    async def test_one_on_leave_is_refused(self, db_session, officers):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, officers, positions=CREW)
        db_session.add(
            MemberLeaveOfAbsence(
                organization_id=officers.org,
                user_id=officers.users["fern"],
                leave_type="personal",
                start_date=shift.shift_date - timedelta(days=1),
                end_date=shift.shift_date,
            )
        )
        await db_session.flush()
        _, err = await self._name(svc, officers, shift, "fern")
        assert "on leave of absence" in err

    async def test_one_with_approved_time_off_is_refused(self, db_session, officers):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, officers, positions=CREW)
        db_session.add(
            ShiftTimeOff(
                organization_id=officers.org,
                user_id=officers.users["fern"],
                start_date=shift.shift_date,
                end_date=shift.shift_date,
                status=TimeOffStatus.APPROVED,
            )
        )
        await db_session.flush()
        _, err = await self._name(svc, officers, shift, "fern")
        assert "approved time off" in err

    async def test_two_overlapping_shifts_may_share_one(self, db_session, officers):
        svc = SchedulingService(db_session)
        for _ in range(2):
            shift = await _shift(svc, officers, positions=CREW)
            _, err = await self._name(svc, officers, shift, "fern")
            assert err is None
            assert await self._seats(db_session, str(shift.id)) == {
                officers.users["fern"]: "officer"
            }

    async def test_the_displaced_officer_is_checked_for_the_seat_they_get(
        self, db_session, officers
    ):
        await _rank(db_session, officers, "cpt", ["officer"], "olive")
        # Nobody rides firefighter by default here, so the rank decides.
        await _open_positions(db_session, officers.org, [])
        svc = SchedulingService(db_session)
        shift = await _shift(svc, officers, positions=CREW)
        shift_id = str(shift.id)
        _, err = await _assign(svc, officers, shift, "olive", "officer")
        assert err is None, err

        _, err = await self._name(svc, officers, shift, "fern")

        assert "Move or remove them first" in err
        assert await self._seats(db_session, shift_id) == {
            officers.users["olive"]: "officer"
        }

    async def test_an_eligible_displaced_officer_moves(self, db_session, officers):
        svc = SchedulingService(db_session)
        shift = await _shift(svc, officers, positions=CREW)
        await _assign(svc, officers, shift, "chief", "officer")

        _, err = await self._name(svc, officers, shift, "fern")

        assert err is None, err
        assert await self._seats(db_session, str(shift.id)) == {
            officers.users["fern"]: "officer",
            officers.users["chief"]: "firefighter",
        }

    @pytest.mark.parametrize(("expires_in", "may_move"), [(30, True), (1, False)])
    async def test_a_card_must_still_be_good_on_the_day_of_the_shift(
        self, db_session, officers, expires_in, may_move
    ):
        """Including for a seat that is on the apparatus and not the shift."""
        svc = SchedulingService(db_session)
        await _open_positions(db_session, officers.org, [])
        shift = await _shift(svc, officers, positions=["officer"], days=5)
        db_session.add(
            MemberQualification(
                organization_id=officers.org,
                user_id=officers.users["cody"],
                qualification_code="paramedic",
                expires_on=shift.shift_date + timedelta(days=expires_in - 5),
            )
        )
        await db_session.flush()

        refusal = await svc._officer_move_refusal(
            officers.org, shift, officers.users["cody"], ShiftPosition.EMS
        )
        assert (refusal is None) is may_move
