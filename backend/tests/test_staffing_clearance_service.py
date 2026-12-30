"""What makes a member cleared to staff, against a real database.

Clearance is worked out from holds and dated leave, never stored, so each case
here is a combination of the two on a particular day.
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import select, text

from app.models.staffing_hold import HoldReason, HoldState, StaffingHold
from app.models.user import MemberLeaveOfAbsence, User
from app.services.staffing_clearance_service import (
    ClearanceReason,
    StaffingClearanceService,
)

pytestmark = pytest.mark.integration

IN_TRAINING = ClearanceReason.IN_TRAINING
ON_LEAVE = ClearanceReason.ON_LEAVE
DECISION = ClearanceReason.OFFICER_DECISION
DAY = date(2027, 3, 10)


async def _org(db) -> str:
    org_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Clear FD', 'fire_department', :slug, 'America/New_York')"
        ),
        {"id": org_id, "slug": f"clr-{org_id[:8]}"},
    )
    return org_id


async def _member(db, org_id: str, member_class: str = "operational") -> User:
    user = User(
        organization_id=org_id,
        username=f"clr_{uuid.uuid4().hex[:8]}",
        first_name="Test",
        last_name="Member",
        email=f"{uuid.uuid4().hex[:8]}@example.org",
        password_hash="x",
        member_class=member_class,
    )
    db.add(user)
    await db.flush()
    return user


async def _leave(db, org_id, user, start, end, active=True):
    db.add(
        MemberLeaveOfAbsence(
            organization_id=org_id,
            user_id=user.id,
            start_date=start,
            end_date=end,
            active=active,
        )
    )
    await db.flush()


@pytest.fixture
async def dept(db_session):
    org_id = await _org(db_session)
    chief = await _member(db_session, org_id)
    member = await _member(db_session, org_id)
    return StaffingClearanceService(db_session), org_id, chief, member


class TestTheAnswer:
    async def test_nothing_recorded_is_cleared(self, dept):
        svc, org_id, _, member = dept
        answer = await svc.on_day(org_id, member, DAY)
        assert (answer.applies, answer.cleared, answer.reasons) == (True, True, ())

    @pytest.mark.parametrize(
        ("offset", "expected"),
        [(-1, ()), (0, (ON_LEAVE,)), (4, (ON_LEAVE,)), (5, ())],
    )
    async def test_leave_covers_its_first_and_last_day(
        self, db_session, dept, offset, expected
    ):
        svc, org_id, _, member = dept
        await _leave(db_session, org_id, member, DAY, DAY + timedelta(days=4))
        answer = await svc.on_day(org_id, member, DAY + timedelta(days=offset))
        assert answer.reasons == expected

    async def test_leave_with_no_end_covers_every_later_day(self, db_session, dept):
        svc, org_id, _, member = dept
        await _leave(db_session, org_id, member, DAY, None)
        later = await svc.on_day(org_id, member, DAY + timedelta(days=900))
        assert later.reasons == (ON_LEAVE,)

    async def test_an_ended_leave_does_not_count(self, db_session, dept):
        svc, org_id, _, member = dept
        await _leave(db_session, org_id, member, DAY, None, active=False)
        assert (await svc.on_day(org_id, member, DAY)).cleared

    async def test_ending_one_of_two_reasons_leaves_the_other(self, db_session, dept):
        svc, org_id, chief, member = dept
        hold = await svc.place_hold(
            org_id, member.id, HoldReason.OFFICER_DECISION, "Why", chief
        )
        await _leave(db_session, org_id, member, DAY, DAY)
        assert (await svc.on_day(org_id, member, DAY)).reasons == (ON_LEAVE, DECISION)

        await svc.end_hold(org_id, member.id, hold.id, None, chief)

        assert (await svc.on_day(org_id, member, DAY)).reasons == (ON_LEAVE,)

    async def test_a_recruit_keeps_training_seats_until_another_reason(self, dept):
        svc, org_id, chief, member = dept
        await svc.place_hold(org_id, member.id, HoldReason.IN_TRAINING, "R", chief)
        answer = await svc.on_day(org_id, member, DAY)
        assert answer.reasons == (IN_TRAINING,)
        assert (answer.stops_crew_seat, answer.stops_training_seat) == (True, False)

        await svc.place_hold(org_id, member.id, HoldReason.OFFICER_DECISION, "D", chief)
        assert (await svc.on_day(org_id, member, DAY)).stops_training_seat is True

    async def test_a_hold_says_nothing_about_the_days_before_it(self, dept):
        svc, org_id, chief, member = dept
        hold = await svc.place_hold(
            org_id, member.id, HoldReason.OFFICER_DECISION, "Why", chief
        )
        # 03:00 UTC on the 11th is still the evening of the 10th in New York.
        hold.effective_at = datetime(2027, 3, 11, 3, tzinfo=timezone.utc)
        await svc.db.flush()
        answers = await svc.on_days(org_id, member, [DAY - timedelta(days=1), DAY])
        assert [a.cleared for a in answers.values()] == [True, False]

    async def test_a_proposal_changes_nothing(self, db_session, dept):
        svc, org_id, _, member = dept
        db_session.add(
            StaffingHold(
                organization_id=org_id,
                user_id=member.id,
                reason=HoldReason.OUT_OF_COMPLIANCE,
                state=HoldState.PROPOSED,
            )
        )
        await db_session.flush()
        assert (await svc.on_day(org_id, member, DAY)).cleared

    @pytest.mark.parametrize("member_class", ["administrative", "social"])
    async def test_only_operational_members_have_a_clearance(
        self, db_session, dept, member_class
    ):
        svc, org_id, chief, _ = dept
        other = await _member(db_session, org_id, member_class)
        assert (await svc.on_day(org_id, other, DAY)).applies is False
        with pytest.raises(ValueError, match="Only operational members"):
            await svc.place_hold(
                org_id, other.id, HoldReason.OFFICER_DECISION, "Why", chief
            )

    async def test_leaving_the_operational_class_does_not_lift_a_hold(
        self, db_session, dept
    ):
        """Or a held member could be made administrative, given a seat, and
        made operational again without anybody confirming their return."""
        svc, org_id, chief, member = dept
        hold = await svc.place_hold(
            org_id, member.id, HoldReason.OFFICER_DECISION, "Why", chief
        )
        member.member_class = "administrative"
        await db_session.flush()
        assert (await svc.on_day(org_id, member, date.max)).reasons == (DECISION,)
        listed = await svc.for_members(org_id, [member], date.max)
        assert listed[member.id].reasons == (DECISION,)
        held = await svc.held_on(org_id, date.max, training_seats=False)
        assert held == {str(member.id)}
        # So the officers can still find it, though no new lapse is looked for.
        assert [str(h.id) for h, _ in await svc.waiting(org_id)] == [str(hold.id)]
        assert svc.staffs(member) is False
        await svc.end_hold(org_id, member.id, hold.id, None, chief)
        assert (await svc.on_day(org_id, member, date.max)).applies is False

    async def test_a_list_gives_each_member_their_own_answer(self, db_session, dept):
        svc, org_id, chief, member = dept
        await svc.place_hold(org_id, member.id, HoldReason.IN_TRAINING, "R", chief)
        await _leave(db_session, org_id, chief, DAY, DAY)
        answers = await svc.for_members(org_id, [chief, member], DAY)
        assert answers[chief.id].reasons == (ON_LEAVE,)
        assert answers[member.id].reasons == (IN_TRAINING,)


class TestChangingIt:
    async def test_who_when_and_why_are_kept(self, db_session, dept):
        svc, org_id, chief, member = dept
        placed = await svc.place_hold(
            org_id, member.id, HoldReason.OFFICER_DECISION, "  Why  ", chief
        )
        await svc.end_hold(org_id, member.id, placed.id, "Fixed", chief)
        hold = await db_session.scalar(
            select(StaffingHold).where(StaffingHold.id == placed.id)
        )
        assert (hold.note, hold.end_note) == ("Why", "Fixed")
        assert (hold.confirmed_by, hold.ended_by) == (chief.id, chief.id)
        assert hold.state == HoldState.ENDED
        assert hold.open_key is None
        assert hold.effective_at is not None
        assert hold.ended_at is not None
        stored = await db_session.scalar(
            text("SELECT note FROM staffing_holds WHERE id = :id"), {"id": hold.id}
        )
        assert "Why" not in stored

    async def test_the_same_reason_twice_is_refused_until_it_ends(self, dept):
        svc, org_id, chief, member = dept
        args = (org_id, member.id, HoldReason.OFFICER_DECISION, "Why", chief)
        first = await svc.place_hold(*args)
        with pytest.raises(ValueError, match="already not cleared"):
            await svc.place_hold(*args)
        await svc.end_hold(org_id, member.id, first.id, None, chief)
        with pytest.raises(ValueError, match="already ended"):
            await svc.end_hold(org_id, member.id, first.id, None, chief)
        await svc.place_hold(*args)
        assert len(await svc.history(org_id, member.id)) == 2

    async def test_nobody_changes_their_own(self, db_session, dept):
        svc, org_id, chief, _ = dept
        deputy = await _member(db_session, org_id)
        with pytest.raises(ValueError, match="your own clearance"):
            await svc.place_hold(
                org_id, chief.id, HoldReason.OFFICER_DECISION, "Why", chief
            )
        hold = await svc.place_hold(
            org_id, chief.id, HoldReason.OFFICER_DECISION, "Why", deputy
        )
        with pytest.raises(ValueError, match="your own clearance"):
            await svc.end_hold(org_id, chief.id, hold.id, None, chief)

    async def test_a_blank_reason_is_refused(self, dept):
        svc, org_id, chief, member = dept
        with pytest.raises(ValueError, match="Say why"):
            await svc.place_hold(
                org_id, member.id, HoldReason.OFFICER_DECISION, "  ", chief
            )

    async def test_another_departments_member_is_not_found(self, db_session, dept):
        svc, _, chief, member = dept
        other = await _org(db_session)
        with pytest.raises(LookupError):
            await svc.place_hold(
                other, member.id, HoldReason.OFFICER_DECISION, "Why", chief
            )
