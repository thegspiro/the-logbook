"""SCH2-7: two claims at once cannot double-book a member.

Each claim locks its own shift, so two claims by one member for two overlapping
shifts did not wait for each other, and each passed the overlap check before
the other was saved. Every seating path now takes the member's row after its
shift, and reads the seats they hold with a locking read.

The race tests use separate, really committing sessions: the savepoint-based
``db_session`` fixture cannot show one transaction what another committed.
"""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints import scheduling as scheduling_endpoint
from app.core.database import database_manager
from app.models.staffing_hold import HoldReason, HoldState, StaffingHold
from app.models.training import Shift, ShiftAssignment
from app.models.user import Organization, User, UserStatus
from app.services.scheduling_service import SchedulingService


def _shift(org_id: str, start: datetime) -> Shift:
    return Shift(
        organization_id=org_id,
        shift_date=start.date(),
        start_time=start,
        end_time=start + timedelta(hours=8),
        open_to_all_members=True,
    )


@pytest.fixture
async def crew(_initialize_database):
    """A committed member and two overlapping shifts, removed afterwards."""
    factory = database_manager.session_factory
    slug = f"double-book-{uuid.uuid4().hex[:12]}"
    start = datetime.now(timezone.utc).replace(
        hour=12, minute=0, second=0, microsecond=0
    ) + timedelta(days=3)
    async with factory() as setup:
        org = Organization(name="Race Test VFD", slug=slug)
        setup.add(org)
        await setup.flush()
        member = User(
            organization_id=org.id,
            username=slug,
            email=f"{slug}@example.test",
            first_name="Jane",
            last_name="Doe",
            status=UserStatus.ACTIVE,
        )
        shifts = [_shift(org.id, start), _shift(org.id, start + timedelta(hours=4))]
        setup.add_all([member, *shifts])
        await setup.commit()
        made = SimpleNamespace(
            org_id=str(org.id),
            user_id=str(member.id),
            shift_ids=[str(shift.id) for shift in shifts],
            start=start,
        )
    try:
        yield made
    finally:
        async with factory() as cleanup:
            for model in (StaffingHold, ShiftAssignment, Shift, User):
                await cleanup.execute(
                    model.__table__.delete().where(model.organization_id == made.org_id)
                )
            await cleanup.execute(
                Organization.__table__.delete().where(Organization.id == made.org_id)
            )
            await cleanup.commit()


async def _pin_snapshot(session, crew) -> None:
    """Take the REPEATABLE READ snapshot, as the endpoint's own reads do."""
    held = await session.execute(
        select(ShiftAssignment.id).where(ShiftAssignment.user_id == crew.user_id)
    )
    assert held.all() == []


async def _claim(session, crew, shift_id):
    seat, error = await SchedulingService(session).create_assignment(
        uuid.UUID(crew.org_id),
        shift_id,
        {"user_id": crew.user_id, "position": "firefighter"},
        crew.user_id,
    )
    # As the end of the request does: a refusal leaves its locks held, and
    # the seated claim's notice would wait on them.
    await session.rollback()
    return seat is not None, error


async def _seats(crew) -> list[str]:
    async with database_manager.session_factory() as reader:
        rows = await reader.execute(
            select(ShiftAssignment.shift_id).where(
                ShiftAssignment.user_id == crew.user_id
            )
        )
        return [str(value) for value in rows.scalars()]


@pytest.mark.integration
class TestTwoClaimsAtOnce:
    async def test_only_one_of_two_overlapping_claims_is_seated(self, crew):
        factory = database_manager.session_factory
        async with factory() as first, factory() as second:
            await _pin_snapshot(first, crew)
            await _pin_snapshot(second, crew)
            results = await asyncio.gather(
                _claim(first, crew, crew.shift_ids[0]),
                _claim(second, crew, crew.shift_ids[1]),
            )

        refusals = [error for seated, error in results if not seated]
        assert len(refusals) == 1
        assert refusals[0].startswith("Member has a conflicting shift on ")
        assert len(await _seats(crew)) == 1

    async def test_a_seat_on_a_shift_created_since_the_snapshot_is_seen(self, crew):
        """The shift itself is invisible to a plain read, not only the seat."""
        factory = database_manager.session_factory
        async with factory() as claiming, factory() as other:
            await _pin_snapshot(claiming, crew)
            await claiming.execute(select(Shift.id))
            created = _shift(crew.org_id, crew.start + timedelta(hours=2))
            other.add(created)
            await other.flush()
            other.add(
                ShiftAssignment(
                    organization_id=crew.org_id,
                    shift_id=created.id,
                    user_id=crew.user_id,
                    position="firefighter",
                )
            )
            await other.commit()

            seated, error = await _claim(claiming, crew, crew.shift_ids[0])

        assert not seated
        assert error.startswith("Member has a conflicting shift on ")

    async def test_claims_that_do_not_overlap_are_both_seated(self, crew):
        factory = database_manager.session_factory
        async with factory() as setup:
            later = _shift(crew.org_id, crew.start + timedelta(hours=8))
            setup.add(later)
            await setup.commit()
            later_id = str(later.id)
        async with factory() as first, factory() as second:
            await _pin_snapshot(first, crew)
            await _pin_snapshot(second, crew)
            results = await asyncio.gather(
                _claim(first, crew, crew.shift_ids[0]),
                _claim(second, crew, later_id),
            )

        assert [error for _seated, error in results] == [None, None]
        assert len(await _seats(crew)) == 2


@pytest.mark.integration
class TestMovingAShiftWhileItsCrewChanges:
    async def test_a_member_seated_since_the_snapshot_is_checked(self, crew):
        factory = database_manager.session_factory
        async with factory() as moving, factory() as other:
            await _pin_snapshot(moving, crew)
            other.add_all(
                [
                    ShiftAssignment(
                        organization_id=crew.org_id,
                        shift_id=crew.shift_ids[0],
                        user_id=crew.user_id,
                        position="firefighter",
                    ),
                    StaffingHold(
                        organization_id=crew.org_id,
                        user_id=crew.user_id,
                        reason=HoldReason.OFFICER_DECISION,
                        state=HoldState.IN_EFFECT,
                        effective_at=datetime.now(timezone.utc),
                    ),
                ]
            )
            await other.commit()

            start = crew.start + timedelta(days=1)
            moved, error = await SchedulingService(moving).update_shift(
                uuid.UUID(crew.shift_ids[0]),
                uuid.UUID(crew.org_id),
                {
                    "shift_date": start.date(),
                    "start_time": start,
                    "end_time": start + timedelta(hours=8),
                },
            )
            await moving.rollback()

        assert moved is None
        assert "not cleared to staff" in error
        assert "Jane Doe" in error


@pytest.mark.unit
class TestASignupThatLostADeadlock:
    """Nothing was saved for it, so the member's request is run again."""

    @staticmethod
    async def _sign_up(monkeypatch, outcomes):
        """Run the endpoint with each attempt's (deadlocked, result) in turn."""
        attempts = iter(outcomes)
        calls = []

        async def one_attempt(service, *_args):
            deadlocked, result = next(attempts)
            calls.append(deadlocked)
            service.last_assignment_deadlocked = deadlocked
            if isinstance(result, Exception):
                raise result
            return result

        reload = AsyncMock()
        monkeypatch.setattr(scheduling_endpoint, "_sign_up_for_shift", one_attempt)
        monkeypatch.setattr(scheduling_endpoint, "reload_user_after_deadlock", reload)
        try:
            answer = await scheduling_endpoint.signup_for_shift(
                shift_id=uuid.uuid4(),
                signup=MagicMock(),
                db=MagicMock(),
                current_user=SimpleNamespace(id="user-1", organization_id="org-1"),
            )
        except HTTPException as exc:
            answer = exc
        return answer, len(calls), reload.await_count

    async def test_it_is_retried_and_seats_the_member(self, monkeypatch):
        refused = HTTPException(status_code=400, detail="collision")
        answer, calls, reloads = await self._sign_up(
            monkeypatch, [(True, refused), (False, {"id": "seat-1"})]
        )
        assert answer == {"id": "seat-1"}
        assert (calls, reloads) == (2, 1)

    async def test_an_ordinary_refusal_is_not_retried(self, monkeypatch):
        refused = HTTPException(status_code=400, detail="full")
        answer, calls, reloads = await self._sign_up(monkeypatch, [(False, refused)])
        assert answer is refused
        assert (calls, reloads) == (1, 0)

    async def test_it_gives_up_with_the_refusal(self, monkeypatch):
        refused = HTTPException(status_code=400, detail="collision")
        answer, calls, reloads = await self._sign_up(
            monkeypatch, [(True, refused)] * scheduling_endpoint.DEADLOCK_ATTEMPTS
        )
        assert answer is refused
        assert calls == scheduling_endpoint.DEADLOCK_ATTEMPTS
        assert reloads == calls - 1
