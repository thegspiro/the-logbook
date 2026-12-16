"""A shift's officer who leaves its crew stops being its officer.

SCH2-84, owner decision 2026-12-16: "the officer designation clears whenever
the officer's seat stops being active, whatever the cause." Being a shift's
officer lets a member manage its crew, close it out and read its records
without ``scheduling.assign``. Nothing cleared the designation, so an officer
who declined the shift or was taken off it kept that authority.
"""

import uuid
from datetime import date, datetime

import pytest
from sqlalchemy import select

from app.models.training import AssignmentStatus, Shift, ShiftAssignment, ShiftStatus
from app.services.scheduling_service import SchedulingService
from tests.test_scheduling import setup_org_and_users  # noqa: F401

pytestmark = [pytest.mark.integration]


async def _shift_with_officer(db_session, org_id, manager_id, officer_id):
    svc = SchedulingService(db_session)
    today = date.today()
    shift, _ = await svc.create_shift(
        uuid.UUID(org_id),
        {
            "shift_date": today,
            "start_time": datetime(today.year, today.month, today.day, 7, 0),
        },
        uuid.UUID(manager_id),
    )
    seat, err = await svc.create_assignment(
        uuid.UUID(org_id),
        uuid.UUID(shift.id),
        {"user_id": officer_id, "position": "officer"},
        uuid.UUID(manager_id),
    )
    assert err is None
    await db_session.refresh(shift)
    assert shift.shift_officer_id == officer_id
    return svc, shift, seat


async def _officer_of(db_session, shift_id):
    return (
        await db_session.execute(
            select(Shift.shift_officer_id)
            .where(Shift.id == shift_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


class TestTheOfficerLeavesTheCrew:
    async def test_declining_the_seat_clears_the_designation(
        self, db_session, setup_org_and_users  # noqa: F811
    ):
        org_id, manager_id, officer_id = setup_org_and_users
        svc, shift, seat = await _shift_with_officer(
            db_session, org_id, manager_id, officer_id
        )

        _, err = await svc.decline_assignment(
            uuid.UUID(seat.id), uuid.UUID(officer_id), uuid.UUID(org_id)
        )

        assert err is None
        assert await _officer_of(db_session, shift.id) is None

    async def test_being_removed_from_the_roster_clears_it(
        self, db_session, setup_org_and_users  # noqa: F811
    ):
        org_id, manager_id, officer_id = setup_org_and_users
        svc, shift, seat = await _shift_with_officer(
            db_session, org_id, manager_id, officer_id
        )

        removed, err = await svc.delete_assignment(
            uuid.UUID(seat.id), uuid.UUID(org_id)
        )

        assert removed
        assert err is None
        assert await _officer_of(db_session, shift.id) is None

    async def test_a_seat_cancelled_by_any_other_path_clears_it(
        self, db_session, setup_org_and_users  # noqa: F811
    ):
        """Time off, a swap and a released standing claim each cancel the
        seat on the row itself; the rule follows the row, not the caller."""
        org_id, manager_id, officer_id = setup_org_and_users
        _, shift, seat = await _shift_with_officer(
            db_session, org_id, manager_id, officer_id
        )

        row = await db_session.get(ShiftAssignment, seat.id)
        row.assignment_status = AssignmentStatus.CANCELLED
        await db_session.flush()

        assert await _officer_of(db_session, shift.id) is None

    async def test_a_seat_moved_to_another_shift_clears_the_one_it_left(
        self, db_session, setup_org_and_users  # noqa: F811
    ):
        """An approved one-way move re-points the seat at the other shift;
        the member has left the first shift's crew all the same."""
        org_id, manager_id, officer_id = setup_org_and_users
        svc, shift, seat = await _shift_with_officer(
            db_session, org_id, manager_id, officer_id
        )
        today = date.today()
        other, _ = await svc.create_shift(
            uuid.UUID(org_id),
            {
                "shift_date": today,
                "start_time": datetime(today.year, today.month, today.day, 19, 0),
            },
            uuid.UUID(manager_id),
        )

        row = await db_session.get(ShiftAssignment, seat.id)
        row.shift_id = other.id
        await db_session.flush()

        assert await _officer_of(db_session, shift.id) is None

    async def test_a_bulk_delete_of_seats_clears_it_through_the_helper(
        self, db_session, setup_org_and_users  # noqa: F811
    ):
        """A bulk DELETE bypasses the flush hook. The history-import undo
        removes imported seats that way, so it calls the helper first."""
        from app.models.training import clear_officers_of_seats_about_to_go

        org_id, manager_id, officer_id = setup_org_and_users
        _, shift, seat = await _shift_with_officer(
            db_session, org_id, manager_id, officer_id
        )

        await clear_officers_of_seats_about_to_go(db_session, org_id, [seat.id])

        assert await _officer_of(db_session, shift.id) is None

    def test_every_history_import_undo_path_calls_the_helper_before_its_delete(
        self,
    ):
        import ast
        from pathlib import Path

        source = (
            Path(__file__).resolve().parent.parent
            / "app"
            / "services"
            / "historical_import_undo.py"
        ).read_text()

        def _names(function, wanted):
            lines = []
            for node in ast.walk(function):
                if not isinstance(node, ast.Call):
                    continue
                name = getattr(node.func, "id", getattr(node.func, "attr", ""))
                if name != wanted:
                    continue
                if wanted == "_delete_ids" and not (
                    node.args and getattr(node.args[0], "id", "") == "ShiftAssignment"
                ):
                    continue
                lines.append(node.lineno)
            return lines

        deleting = {}
        for node in ast.walk(ast.parse(source)):
            if isinstance(node, ast.AsyncFunctionDef):
                deletes = _names(node, "_delete_ids")
                if deletes:
                    deleting[node.name] = (
                        deletes,
                        _names(node, "clear_officers_of_seats_about_to_go"),
                    )

        # The staffing step and the shift-history step both remove seats.
        assert set(deleting) >= {"_delete_staffing", "_delete_shifts"}
        for name, (deletes, clears) in deleting.items():
            assert clears, f"{name} deletes seats without clearing their officers"
            assert min(clears) < min(deletes), name


class TestTheDesignationStaysWhereItShould:
    async def test_another_members_seat_going_leaves_the_officer(
        self, db_session, setup_org_and_users  # noqa: F811
    ):
        org_id, manager_id, officer_id = setup_org_and_users
        svc, shift, _ = await _shift_with_officer(
            db_session, org_id, manager_id, officer_id
        )
        other, err = await svc.create_assignment(
            uuid.UUID(org_id),
            uuid.UUID(shift.id),
            {"user_id": manager_id, "position": "firefighter"},
            uuid.UUID(manager_id),
        )
        assert err is None

        await svc.delete_assignment(uuid.UUID(other.id), uuid.UUID(org_id))

        assert await _officer_of(db_session, shift.id) == officer_id

    async def test_a_cancelled_shift_keeps_the_record_of_its_officer(
        self, db_session, setup_org_and_users  # noqa: F811
    ):
        """Cancelling a shift cancels every seat on it. That is the shift
        ending, not the officer leaving the crew, and the cancelled shift
        still shows who its officer was."""
        org_id, manager_id, officer_id = setup_org_and_users
        svc, shift, _ = await _shift_with_officer(
            db_session, org_id, manager_id, officer_id
        )

        cancelled, err = await svc.cancel_shift(
            uuid.UUID(shift.id), uuid.UUID(org_id), cancelled_by_user_id=manager_id
        )

        assert err is None
        assert cancelled.status == ShiftStatus.CANCELLED
        assert await _officer_of(db_session, shift.id) == officer_id
