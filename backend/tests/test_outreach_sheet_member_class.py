"""A volunteer signup sheet is open to administrative and social members.

An outreach sheet is stored as a shift, and an administrative member may take
only the crew seats a shift marks for them. A sheet's seats carry no such mark
and its screens offer no way to set one, so a department's administrative
members were refused with "Administrative access seats were already filled"
beside three open Tour Guide seats. The sheet is open to any member; the rule
still holds on a duty shift.
"""

import uuid

import pytest

from app.models.training import Shift, ShiftAssignment
from app.services.scheduling_service import SchedulingService
from app.services.shift_eligibility_service import ShiftEligibilityService
from tests.test_sheet_waitlist import _member, _seat, _sheet_with, _sign_up, _wait

pytestmark = pytest.mark.integration

NON_RIDING = ["administrative", "social"]


async def _of_class(db, org, name, member_class):
    member = await _member(db, org, name)
    member.member_class = member_class
    await db.commit()
    assert member.member_class == member_class
    return member


async def _assign(db, org, officer, shift, member, role="educator"):
    return await SchedulingService(db).create_assignment(
        org.id,
        uuid.UUID(shift.id),
        {
            "user_id": str(member.id),
            "position": "volunteer",
            "outreach_role": role,
        },
        officer.id,
    )


async def _as_duty_shift(db, shift: Shift) -> None:
    shift.is_outreach = False
    await db.commit()


class TestASheetTakesAnyMember:
    @pytest.mark.parametrize("member_class", NON_RIDING)
    async def test_an_officer_seats_them(self, db_session, member_class):
        org, officer, _, shift = await _sheet_with(db_session, ("educator", 3))
        lee = await _of_class(db_session, org, "lee", member_class)

        result, error = await _assign(db_session, org, officer, shift, lee)

        assert error is None
        assert isinstance(result, ShiftAssignment)
        assert str(result.user_id) == str(lee.id)
        assert result.outreach_role == "educator"

    @pytest.mark.parametrize("member_class", NON_RIDING)
    async def test_they_sign_themselves_up(self, db_session, member_class):
        org, _, _, shift = await _sheet_with(db_session, ("educator", 1))
        lee = await _of_class(db_session, org, "lee", member_class)

        await _sign_up(db_session, shift, lee)

        assert await _seat(db_session, shift, lee) is not None

    async def test_they_wait_for_a_full_role(self, db_session):
        org, _, _, shift = await _sheet_with(db_session, ("educator", 1))
        await _sign_up(db_session, shift, await _member(db_session, org, "jordan"))
        lee = await _of_class(db_session, org, "lee", "administrative")

        entry = await _wait(db_session, shift, lee)

        assert entry.outreach_role == "educator"

    async def test_the_seat_count_still_caps_them(self, db_session):
        org, officer, _, shift = await _sheet_with(db_session, ("educator", 1))
        await _sign_up(db_session, shift, await _member(db_session, org, "jordan"))
        lee = await _of_class(db_session, org, "lee", "administrative")

        result, error = await _assign(db_session, org, officer, shift, lee)

        assert result is None
        assert error == "Position was filled after this request was submitted"

    @pytest.mark.parametrize("member_class", NON_RIDING)
    async def test_a_list_of_shifts_gives_the_same_answer(
        self, db_session, member_class
    ):
        org, _, _, shift = await _sheet_with(db_session, ("educator", 2))
        lee = await _of_class(db_session, org, "lee", member_class)
        eligibility = ShiftEligibilityService(db_session)

        one = await eligibility.get_eligible_positions(lee, org.id, str(shift.id))
        many = await eligibility.get_eligible_positions_bulk(
            lee, org.id, [str(shift.id)]
        )

        assert set(one) == {"volunteer"}
        assert many[str(shift.id)] == one


class TestADutyShiftIsUnchanged:
    async def test_an_administrative_member_needs_a_marked_seat(self, db_session):
        org, officer, _, shift = await _sheet_with(db_session, ("educator", 3))
        await _as_duty_shift(db_session, shift)
        lee = await _of_class(db_session, org, "lee", "administrative")

        result, error = await _assign(db_session, org, officer, shift, lee)

        assert result is None
        assert error == "Administrative access seats were already filled"

    @pytest.mark.parametrize("member_class", NON_RIDING)
    async def test_open_to_all_does_not_open_it_to_them(self, db_session, member_class):
        org, _, _, shift = await _sheet_with(db_session, ("educator", 3))
        await _as_duty_shift(db_session, shift)
        lee = await _of_class(db_session, org, "lee", member_class)

        eligible = await ShiftEligibilityService(db_session).get_eligible_positions(
            lee, org.id, str(shift.id)
        )

        assert eligible == []
