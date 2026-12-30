"""Each choice on the Clearance to staff settings page is enforced.

A switch wired to nothing is worse than none (CLAUDE.md pitfall #19), so every
activity is tried both ways here: refused where the department stops it, and
taken where it does not. Training is never stopped, because a class is often
how a member gets cleared again (owner decision 2026-12-27).
"""

import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import update

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import organizations, reimbursement_requests, scheduling
from app.core.database import get_db
from app.models.event import Event, EventType
from app.models.staffing_hold import HoldReason
from app.models.user import MemberLeaveOfAbsence, Organization, Position, UserStatus
from app.schemas.event import RSVPCreate
from app.services.clearance_policy import ClearanceActivity
from app.services.event_service import EventService
from app.services.shift_eligibility_service import ShiftEligibilityService
from app.services.staffing_clearance_service import (
    NOT_CLEARED_EVENTS,
    NOT_CLEARED_SELF,
    StaffingClearanceService,
)
from app.services.storefront_service import StorefrontService
from app.services.user_service import UserService
from tests.test_not_cleared_shift_paths import (  # noqa: F401
    _hold,
    _seat,
    _shift,
    dept,
)

pytestmark = pytest.mark.integration


async def _choose(db, org_id, reason, **choices):
    org = await db.get(Organization, org_id)
    await db.execute(
        update(Organization)
        .where(Organization.id == org_id)
        .values(
            settings={**org.settings, "clearance": {"stops": {reason: dict(choices)}}}
        )
    )
    await db.refresh(org)


async def _event(db, org_id, chief, kind=EventType.SOCIAL) -> Event:
    now = datetime.now(timezone.utc).replace(microsecond=0)
    event = Event(
        organization_id=org_id,
        title="Picnic",
        event_type=kind,
        start_datetime=now - timedelta(minutes=5),
        end_datetime=now + timedelta(hours=2),
        created_by=chief.id,
    )
    db.add(event)
    await db.flush()
    return event


async def _answer(db, org_id, event, member, status="going"):
    _, error = await EventService(db).create_or_update_rsvp(
        event.id, member.id, RSVPCreate(status=status), org_id
    )
    return error


async def _check_in(db, org_id, event, member):
    _, error, _ = await EventService(db).self_check_in(event.id, member.id, org_id)
    return error


class TestEvents:
    @pytest.mark.parametrize("stopped", [True, False])
    async def test_an_answer_and_a_check_in(
        self, db_session, dept, stopped  # noqa: F811
    ):
        org_id, chief, alice, bob = dept
        await _choose(db_session, org_id, "officer_decision", events=stopped)
        await _hold(db_session, org_id, alice, chief)
        event = await _event(db_session, org_id, chief)
        expected = NOT_CLEARED_EVENTS if stopped else None
        assert await _answer(db_session, org_id, event, alice) == expected
        assert await _check_in(db_session, org_id, event, alice) == expected
        assert await _answer(db_session, org_id, event, bob) is None

    async def test_declining_and_training_are_never_stopped(
        self, db_session, dept  # noqa: F811
    ):
        org_id, chief, alice, _ = dept
        await _choose(db_session, org_id, "officer_decision", events=True)
        await _hold(db_session, org_id, alice, chief)
        event = await _event(db_session, org_id, chief)
        assert await _answer(db_session, org_id, event, alice, "not_going") is None
        drill = await _event(db_session, org_id, chief, EventType.TRAINING)
        assert await _answer(db_session, org_id, drill, alice) is None
        assert await _check_in(db_session, org_id, drill, alice) is None

    async def test_an_outreach_sheet_follows_the_same_choice(
        self, db_session, dept  # noqa: F811
    ):
        org_id, chief, alice, _ = dept
        await _choose(db_session, org_id, "officer_decision", events=True)
        await _hold(db_session, org_id, alice, chief)
        sheet = await _shift(db_session, org_id, outreach=True)
        offered = await ShiftEligibilityService(db_session).get_eligible_positions(
            alice, org_id, sheet.id
        )
        assert offered == []
        _, error = await _seat(
            db_session, org_id, sheet, alice, alice, self_signup=True
        )
        assert error == NOT_CLEARED_EVENTS

    async def test_an_officer_can_still_put_them_on_an_outreach_sheet(
        self, db_session, dept  # noqa: F811
    ):
        """As with an event, the choice is about the member's own answer."""
        org_id, chief, alice, _ = dept
        await _choose(db_session, org_id, "officer_decision", events=True)
        await _hold(db_session, org_id, alice, chief)
        sheet = await _shift(db_session, org_id, outreach=True)
        seat, error = await _seat(db_session, org_id, sheet, alice, chief)
        assert error is None
        assert seat.user_id == alice.id


class TestTrainingSeats:
    @pytest.mark.parametrize(
        ("reason", "stopped"),
        [
            (HoldReason.OUT_OF_COMPLIANCE, False),
            (HoldReason.OUT_OF_COMPLIANCE, True),
            (HoldReason.IN_TRAINING, True),
            (HoldReason.IN_TRAINING, False),
        ],
    )
    async def test_each_reason_has_its_own_choice(
        self, db_session, dept, reason, stopped  # noqa: F811
    ):
        org_id, chief, alice, _ = dept
        await _choose(db_session, org_id, reason.value, training_seats=stopped)
        await _hold(db_session, org_id, alice, chief, reason)
        shift = await _shift(db_session, org_id)
        clearance = await StaffingClearanceService(db_session).on_day(
            org_id, alice, shift.shift_date
        )
        assert clearance.stops_training_seat is stopped
        # A crew seat is stopped whatever the department chose.
        assert clearance.stops_crew_seat


class TestLeave:
    async def _on_leave(self, db, org_id, alice):
        shift = await _shift(db, org_id)
        db.add(
            MemberLeaveOfAbsence(
                organization_id=org_id,
                user_id=alice.id,
                start_date=shift.shift_date,
                end_date=shift.shift_date,
            )
        )
        await db.flush()
        return shift

    @pytest.mark.parametrize("stopped", [True, False])
    async def test_their_own_signup_follows_the_choice(
        self, db_session, dept, stopped  # noqa: F811
    ):
        org_id, _, alice, _ = dept
        shift = await self._on_leave(db_session, org_id, alice)
        await _choose(db_session, org_id, "on_leave", shift_signup=stopped)
        offered = await ShiftEligibilityService(db_session).get_eligible_positions(
            alice, org_id, shift.id
        )
        assert bool(offered) is not stopped
        async with _client(db_session, alice, ["scheduling.view"]) as client:
            answer = await client.post(
                f"/scheduling/shifts/{shift.id}/signup",
                json={"position": "firefighter"},
            )
        assert (answer.status_code < 300) is not stopped, answer.text

    async def test_an_officer_still_cannot_assign_them(
        self, db_session, dept  # noqa: F811
    ):
        org_id, chief, alice, _ = dept
        shift = await self._on_leave(db_session, org_id, alice)
        await _choose(db_session, org_id, "on_leave", shift_signup=False)
        _, error = await _seat(db_session, org_id, shift, alice, chief)
        assert "leave of absence" in error

    async def test_another_reason_still_holds_them(
        self, db_session, dept  # noqa: F811
    ):
        org_id, chief, alice, _ = dept
        shift = await self._on_leave(db_session, org_id, alice)
        await _choose(db_session, org_id, "on_leave", shift_signup=False)
        await _hold(db_session, org_id, alice, chief)
        _, error = await _seat(
            db_session,
            org_id,
            shift,
            alice,
            alice,
            self_signup=True,
            allow_on_leave=True,
        )
        assert error == NOT_CLEARED_SELF


class TestMoney:
    @pytest.mark.parametrize("stopped", [True, False])
    async def test_a_store_order(self, db_session, dept, stopped):  # noqa: F811
        org_id, chief, alice, _ = dept
        await _choose(db_session, org_id, "officer_decision", store_orders=stopped)
        await _hold(db_session, org_id, alice, chief)
        # Past this check, the store is simply not set up in this department.
        expected = "not cleared to staff" if stopped else "not currently open"
        with pytest.raises(ValueError, match=expected):
            await StorefrontService(db_session).create_order(org_id, alice, {})

    @pytest.mark.parametrize("stopped", [True, False])
    async def test_a_reimbursement_request(
        self, db_session, dept, stopped  # noqa: F811
    ):
        org_id, chief, alice, _ = dept
        await _choose(db_session, org_id, "officer_decision", reimbursements=stopped)
        await _hold(db_session, org_id, alice, chief)
        body = {
            "request_type_id": str(uuid.uuid4()),
            "fiscal_year_id": str(uuid.uuid4()),
            "title": "Boots",
            "cost_lines": [{"label": "Boots", "amount": "10.00"}],
        }
        async with _client(db_session, alice, ["finance.request"]) as client:
            created = await client.post("/finance/reimbursement-requests", json=body)
            sent = await client.post(
                f"/finance/reimbursement-requests/{uuid.uuid4()}/submit", json={}
            )
        # Past this check, neither the type nor the request exists.
        assert created.status_code == 400
        assert sent.status_code == (400 if stopped else 404), sent.text
        for answer in (created, sent):
            assert ("not cleared to staff" in answer.text) is stopped


class TestRoster:
    async def test_it_says_whether_and_not_why(self, db_session, dept):  # noqa: F811
        org_id, chief, alice, bob = dept
        bob.member_class = "administrative"
        await _hold(db_session, org_id, alice, chief)
        users = UserService(db_session)
        for rows in (
            await users.get_users_for_organization(org_id),
            await users.get_directory_for_organization(org_id),
        ):
            assert {row.first_name: row.cleared_to_staff for row in rows} == {
                "Chief": True,
                "Alice": False,
                "Bob": None,
            }

    @pytest.mark.parametrize("may_work", [True, False])
    async def test_a_suspended_member_is_named_where_they_may_work_shifts(
        self, db_session, dept, may_work  # noqa: F811
    ):
        org_id, chief, alice, _ = dept
        org = await db_session.get(Organization, org_id)
        org.settings = {**org.settings, "suspension": {"may_work_shifts": may_work}}
        await _hold(db_session, org_id, alice, chief)
        alice.status = UserStatus.SUSPENDED
        await db_session.flush()
        rows = await UserService(db_session).get_users_for_organization(org_id)
        cleared = {row.first_name: row.cleared_to_staff for row in rows}
        assert cleared["Alice"] is (False if may_work else None)


class TestSavingThePage:
    async def test_it_is_stored_read_back_and_needs_a_grant(
        self, db_session, dept  # noqa: F811
    ):
        org_id, chief, _, _ = dept
        body = {"stops": {"on_leave": {"events": True}}}
        async with _client(db_session, chief, ["members.view"]) as client:
            answer = await client.patch("/organization/settings/clearance", json=body)
            assert answer.status_code == 403
        async with _client(db_session, chief, ["members.manage"]) as client:
            answer = await client.patch("/organization/settings/clearance", json=body)
            assert answer.status_code == 200, answer.text
            wrong = {"stops": {"on_leave": {"voting": True}}}
            answer = await client.patch("/organization/settings/clearance", json=wrong)
            assert answer.status_code == 422
        alice = dept[2]
        await db_session.refresh(alice)
        shift = await _shift(db_session, org_id)
        db_session.add(
            MemberLeaveOfAbsence(
                organization_id=org_id, user_id=alice.id, start_date=shift.shift_date
            )
        )
        await db_session.flush()
        clearance = await StaffingClearanceService(db_session).on_day(
            org_id, alice, shift.shift_date
        )
        assert clearance.stopped_activities == [
            ClearanceActivity.SHIFT_SIGNUP,
            ClearanceActivity.EVENTS,
        ]


@asynccontextmanager
async def _client(db, user, permissions):
    """The real endpoints, signed in as *user* holding *permissions*."""
    await db.refresh(user, ["positions"])
    user.positions = [
        Position(
            organization_id=str(user.organization_id),
            name=f"p-{uuid.uuid4().hex[:6]}",
            slug=f"p-{uuid.uuid4().hex[:6]}",
            permissions=permissions,
        )
    ]
    app = FastAPI()
    app.include_router(scheduling.router, prefix="/scheduling")
    app.include_router(organizations.router, prefix="/organization")
    app.include_router(reimbursement_requests.router, prefix="/finance")

    async def session():
        yield db

    async def signed_in():
        await db.commit()
        await db.refresh(user)
        await db.refresh(user, ["positions"])
        return user

    app.dependency_overrides[get_db] = session
    app.dependency_overrides[get_current_user] = signed_in
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        yield client
