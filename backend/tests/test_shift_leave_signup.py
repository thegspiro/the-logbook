"""A member on leave takes no shift inside their leave dates.

Owner decision 2026-12-27, replacing the one of 2026-12-01 that let a member on
leave sign themselves up. A shift before or after the leave stays open to them
(``test_not_cleared_shift_paths.py``).

- Their own signup, an officer assigning them, and a standing claim seating
  them automatically are all refused.
- Approved time off still refuses every path.
- The open-shift list that drives the Dashboard's prompts does not offer days
  the member is on leave.
- The platoon roster tells a leave ("on_leave") from approved time off
  ("time_off").
"""

import json
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints import scheduling
from app.models.user import MemberLeaveOfAbsence, User
from app.schemas.scheduling import ShiftAssignmentCreate
from app.services.scheduling_service import SchedulingService, SignupActor

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

OPEN_POSITIONS = ["firefighter", "ems"]
REFUSAL = "Member is on leave of absence for this date"


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def dept(db_session: AsyncSession):
    org_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, :name, 'fire_department', :slug, :tz, :settings)"
        ),
        {
            "id": org_id,
            "name": "Leave FD",
            "slug": f"leave-{org_id[:8]}",
            "tz": "America/New_York",
            "settings": json.dumps({"scheduling": {"open_positions": OPEN_POSITIONS}}),
        },
    )
    users = {}
    for name in ("chief", "alice", "bob"):
        uid = _uid()
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status, platoon) VALUES "
                "(:id, :org, :un, :fn, 'User', :em, 'hashed', 'active', 'A')"
            ),
            {
                "id": uid,
                "org": org_id,
                "un": f"{name}-{uid[:6]}",
                "fn": name.title(),
                "em": f"{name}-{uid[:6]}@t.com",
            },
        )
        users[name] = uid
    await db_session.flush()
    return org_id, users


async def _shift(svc, db_session, org_id, creator, days=3):
    start = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=days)
    shift, err = await svc.create_shift(
        uuid.UUID(org_id),
        {
            "shift_date": start.date(),
            "start_time": start,
            "end_time": start + timedelta(hours=12),
            "positions": [{"position": "firefighter", "required": True}],
            "platoon": "A",
        },
        uuid.UUID(creator),
    )
    assert err is None, err
    await db_session.execute(
        text("UPDATE shifts SET open_to_all_members = 1 WHERE id = :id"),
        {"id": shift.id},
    )
    await db_session.commit()
    await db_session.refresh(shift)
    return shift


async def _leave(db_session, org_id, user_id, day):
    db_session.add(
        MemberLeaveOfAbsence(
            id=_uid(),
            organization_id=org_id,
            user_id=user_id,
            start_date=day - timedelta(days=1),
            end_date=day + timedelta(days=1),
            active=True,
        )
    )
    await db_session.commit()


async def _time_off(db_session, org_id, user_id, day):
    await db_session.execute(
        text(
            "INSERT INTO shift_time_off (id, organization_id, user_id, start_date, "
            "end_date, status) VALUES (:id, :org, :uid, :s, :e, 'approved')"
        ),
        {"id": _uid(), "org": org_id, "uid": user_id, "s": day, "e": day},
    )
    await db_session.commit()


async def _seat(svc, org_id, shift, user_id, by, **kw):
    return await svc.create_assignment(
        uuid.UUID(org_id),
        uuid.UUID(shift.id),
        {"user_id": user_id, "position": "firefighter"},
        uuid.UUID(by),
        **kw,
    )


class TestSignup:
    async def test_the_member_cannot_sign_themselves_up(self, db_session, dept):
        org_id, users = dept
        svc = SchedulingService(db_session)
        shift = await _shift(svc, db_session, org_id, users["chief"])
        await _leave(db_session, org_id, users["alice"], shift.shift_date)

        assignment, error = await _seat(
            svc,
            org_id,
            shift,
            users["alice"],
            users["alice"],
            self_signup=True,
        )

        assert assignment is None
        assert error == REFUSAL

    async def test_an_officer_cannot_assign_them_and_is_told_the_dates(
        self, db_session, dept
    ):
        org_id, users = dept
        svc = SchedulingService(db_session)
        shift = await _shift(svc, db_session, org_id, users["chief"])
        await _leave(db_session, org_id, users["alice"], shift.shift_date)

        _, error = await _seat(
            svc,
            org_id,
            shift,
            users["alice"],
            users["chief"],
            actor=SignupActor.MANAGER,
            name_leave_dates=True,
        )

        first, last = (
            (shift.shift_date + timedelta(days=d)).strftime("%b %d, %Y")
            for d in (-1, 1)
        )
        assert error == (
            f"Member is on a leave of absence from {first} to {last}, so they "
            "cannot be assigned to this shift. They can be assigned before or "
            "after it."
        )

    @pytest.mark.parametrize(
        ("permissions", "officer_of_the_shift", "outreach", "told"),
        [
            (("scheduling.assign",), False, False, True),
            (("scheduling.manage", "scheduling.assign"), False, False, True),
            ((), True, False, False),
            (("scheduling.assign_outreach",), False, True, False),
        ],
    )
    async def test_only_those_who_staff_every_shift_are_told_the_dates(
        self, db_session, dept, permissions, officer_of_the_shift, outreach, told
    ):
        """Owner decision 2026-12-27: the officer of one shift, or someone who
        fills outreach sheets, could learn a coworker's whole absence by trying
        to seat them, and has no other way to read it."""
        org_id, users = dept
        svc = SchedulingService(db_session)
        shift = await _shift(svc, db_session, org_id, users["chief"])
        await _leave(db_session, org_id, users["alice"], shift.shift_date)
        shift.is_outreach = outreach
        if officer_of_the_shift:
            shift.shift_officer_id = users["bob"]
        await db_session.commit()
        caller = SimpleNamespace(
            id=users["bob"],
            organization_id=org_id,
            username="bob",
            positions=[SimpleNamespace(permissions=list(permissions))],
            rank=None,
        )

        with pytest.raises(HTTPException) as refused:
            await scheduling.create_assignment(
                uuid.UUID(shift.id),
                ShiftAssignmentCreate(user_id=users["alice"], position="firefighter"),
                db_session,
                caller,
            )

        assert ("leave of absence from" in refused.value.detail) is told
        assert (REFUSAL in refused.value.detail) is not told

    async def test_a_leave_with_no_end_offers_only_the_days_before_it(
        self, db_session, dept
    ):
        org_id, users = dept
        svc = SchedulingService(db_session)
        shift = await _shift(svc, db_session, org_id, users["chief"])
        db_session.add(
            MemberLeaveOfAbsence(
                organization_id=org_id,
                user_id=users["alice"],
                start_date=shift.shift_date,
                end_date=None,
            )
        )
        await db_session.flush()
        _, error = await _seat(
            svc,
            org_id,
            shift,
            users["alice"],
            users["chief"],
            actor=SignupActor.MANAGER,
            name_leave_dates=True,
        )
        assert "with no end date set" in error
        assert error.endswith("They can be assigned before it.")

    async def test_a_standing_claim_still_cannot_seat_them(self, db_session, dept):
        org_id, users = dept
        svc = SchedulingService(db_session)
        shift = await _shift(svc, db_session, org_id, users["chief"])
        await _leave(db_session, org_id, users["alice"], shift.shift_date)

        _, error = await svc.seat_member_self_service(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": users["alice"], "position": "firefighter"},
            uuid.UUID(users["alice"]),
        )

        assert error == REFUSAL

    async def test_approved_time_off_still_refuses_their_own_signup(
        self, db_session, dept
    ):
        org_id, users = dept
        svc = SchedulingService(db_session)
        shift = await _shift(svc, db_session, org_id, users["chief"])
        await _time_off(db_session, org_id, users["alice"], shift.shift_date)

        _, error = await _seat(
            svc,
            org_id,
            shift,
            users["alice"],
            users["alice"],
            self_signup=True,
            allow_on_leave=True,
        )

        assert error == "Member has approved time off for this date"

    async def test_a_member_not_on_leave_is_not_marked(self, db_session, dept):
        org_id, users = dept
        svc = SchedulingService(db_session)
        shift = await _shift(svc, db_session, org_id, users["chief"])

        assignment, error = await _seat(
            svc, org_id, shift, users["bob"], users["bob"], self_signup=True
        )

        assert error is None
        (entry,) = await svc.enrich_assignments([assignment])
        assert entry["on_leave"] is False


class TestNotAskedToSignUp:
    async def test_open_shifts_leave_out_their_leave_days(self, db_session, dept):
        org_id, users = dept
        svc = SchedulingService(db_session)
        on_leave_day = await _shift(svc, db_session, org_id, users["chief"], days=3)
        later = await _shift(svc, db_session, org_id, users["chief"], days=10)
        await _leave(db_session, org_id, users["alice"], on_leave_day.shift_date)
        alice = (
            await db_session.execute(select(User).where(User.id == users["alice"]))
        ).scalar_one()
        bob = (
            await db_session.execute(select(User).where(User.id == users["bob"]))
        ).scalar_one()
        window = (on_leave_day.shift_date, later.shift_date)

        for_alice = {
            str(s.id) for s in await svc.get_claimable_shifts(alice, org_id, *window)
        }
        for_bob = {
            str(s.id) for s in await svc.get_claimable_shifts(bob, org_id, *window)
        }

        assert str(on_leave_day.id) not in for_alice
        assert str(later.id) in for_alice
        assert str(on_leave_day.id) in for_bob


class TestPlatoonRoster:
    async def test_leave_and_time_off_are_told_apart(self, db_session, dept):
        org_id, users = dept
        svc = SchedulingService(db_session)
        shift = await _shift(svc, db_session, org_id, users["chief"])
        await _leave(db_session, org_id, users["alice"], shift.shift_date)
        await _time_off(db_session, org_id, users["bob"], shift.shift_date)

        roster = {
            r["user_id"]: r["status"]
            for r in await svc.get_platoon_roster_for_shift(shift)
        }

        assert roster[users["alice"]] == "on_leave"
        assert roster[users["bob"]] == "time_off"
        assert roster[users["chief"]] in {"assigned", "available"}
