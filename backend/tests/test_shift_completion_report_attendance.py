"""
App review B19 pass 7: a shift report creates attendance only from a seat the
member actually held.

A report on a member with no attendance row falls back to their assignment and
records attendance from it. The fallback took any assignment, so a member who
had declined or been cancelled off the shift was given attendance by the report
— which shift-count requirements and the member-hours figures then counted.
"""

import uuid
from datetime import date, datetime, timedelta

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.training import (
    AssignmentStatus,
    Shift,
    ShiftAssignment,
    ShiftAttendance,
)
from app.services.shift_completion_service import ShiftCompletionService

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def shift_with_member(db_session: AsyncSession):
    org_id, officer_id, member_id = _uid(), _uid(), _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Test FD', 'fire_department', :slug, 'America/New_York')"
        ),
        {"id": org_id, "slug": f"test-{org_id[:8]}"},
    )
    for uid, uname in [(officer_id, "captain1"), (member_id, "probie1")]:
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) "
                "VALUES (:id, :org, :un, 'A', 'B', :em, 'hashed', 'active')"
            ),
            {"id": uid, "org": org_id, "un": uname, "em": f"{uname}@test.com"},
        )
    day = date.today() - timedelta(days=2)
    shift = Shift(
        organization_id=org_id,
        shift_date=day,
        start_time=datetime(day.year, day.month, day.day, 7, 0),
        end_time=datetime(day.year, day.month, day.day, 19, 0),
        shift_officer_id=officer_id,
        created_by=officer_id,
    )
    db_session.add(shift)
    await db_session.flush()
    return org_id, officer_id, member_id, shift


async def _report(db_session, org_id, officer_id, member_id, shift):
    return await ShiftCompletionService(db_session).create_report(
        organization_id=uuid.UUID(org_id),
        officer_id=uuid.UUID(officer_id),
        trainee_id=member_id,
        shift_date=shift.shift_date,
        hours_on_shift=12.0,
        shift_id=shift.id,
        commit=False,
    )


async def _attendance(db_session, shift, member_id):
    return (
        (
            await db_session.execute(
                select(ShiftAttendance).where(
                    ShiftAttendance.shift_id == shift.id,
                    ShiftAttendance.user_id == member_id,
                )
            )
        )
        .scalars()
        .all()
    )


@pytest.mark.parametrize(
    "status",
    [AssignmentStatus.DECLINED, AssignmentStatus.CANCELLED, AssignmentStatus.NO_SHOW],
)
async def test_a_seat_given_up_is_not_turned_into_attendance(
    db_session, shift_with_member, status
):
    org_id, officer_id, member_id, shift = shift_with_member
    db_session.add(
        ShiftAssignment(
            organization_id=org_id,
            shift_id=shift.id,
            user_id=member_id,
            assignment_status=status,
            position="firefighter",
        )
    )
    await db_session.flush()

    with pytest.raises(ValueError, match="assignment record"):
        await _report(db_session, org_id, officer_id, member_id, shift)

    assert await _attendance(db_session, shift, member_id) == []


async def test_a_held_seat_still_records_attendance(db_session, shift_with_member):
    org_id, officer_id, member_id, shift = shift_with_member
    db_session.add(
        ShiftAssignment(
            organization_id=org_id,
            shift_id=shift.id,
            user_id=member_id,
            assignment_status=AssignmentStatus.CONFIRMED,
            position="firefighter",
        )
    )
    await db_session.flush()

    report = await _report(db_session, org_id, officer_id, member_id, shift)

    assert report.trainee_id == member_id
    assert len(await _attendance(db_session, shift, member_id)) == 1


async def _seated(db_session, org_id, member_id, shift):
    db_session.add(
        ShiftAssignment(
            organization_id=org_id,
            shift_id=shift.id,
            user_id=member_id,
            assignment_status=AssignmentStatus.CONFIRMED,
            position="firefighter",
        )
    )
    await db_session.flush()


class TestAFinalizedShift:
    """Owner decision 2026-12-15 (SCH2-39): the report may not record it."""

    async def test_the_report_is_refused_and_records_nothing(
        self, db_session, shift_with_member
    ):
        org_id, officer_id, member_id, shift = shift_with_member
        await _seated(db_session, org_id, member_id, shift)
        shift.is_finalized = True
        await db_session.flush()

        with pytest.raises(ValueError, match="correcting the close-out"):
            await _report(db_session, org_id, officer_id, member_id, shift)

        assert await _attendance(db_session, shift, member_id) == []
        (crew,) = await ShiftCompletionService(db_session).get_shift_crew_status(
            uuid.UUID(org_id), str(shift.id)
        )
        assert crew["attendance_missing"] is True

    async def test_once_the_close_out_is_corrected_it_is_filed(
        self, db_session, shift_with_member
    ):
        org_id, officer_id, member_id, shift = shift_with_member
        await _seated(db_session, org_id, member_id, shift)
        shift.is_finalized = True
        db_session.add(
            ShiftAttendance(shift_id=shift.id, user_id=member_id, duration_minutes=600)
        )
        await db_session.flush()

        report = await _report(db_session, org_id, officer_id, member_id, shift)

        assert report.trainee_id == member_id


class TestTheHours:
    """Owner decision 2026-12-15 (SCH2-43): a correction is kept."""

    @pytest.fixture
    async def attended(self, db_session, shift_with_member):
        org_id, officer_id, member_id, shift = shift_with_member
        db_session.add(
            ShiftAttendance(shift_id=shift.id, user_id=member_id, duration_minutes=600)
        )
        await db_session.flush()
        return shift_with_member

    async def _file(self, db_session, made, **fields):
        org_id, officer_id, member_id, shift = made
        return await ShiftCompletionService(db_session).create_report(
            organization_id=uuid.UUID(org_id),
            officer_id=uuid.UUID(officer_id),
            trainee_id=member_id,
            shift_date=shift.shift_date,
            shift_id=shift.id,
            commit=False,
            **fields,
        )

    async def test_the_officers_figure_is_kept(self, db_session, attended):
        report = await self._file(db_session, attended, hours_on_shift=7.5)
        assert report.hours_on_shift == 7.5
        assert "hours_on_shift" not in (report.data_sources or {})

    async def test_left_blank_it_is_the_attendance(self, db_session, attended):
        report = await self._file(db_session, attended)
        assert report.hours_on_shift == 10
        assert report.data_sources["hours_on_shift"] == "shift_attendance"

    async def test_blank_with_nothing_recorded_is_refused(
        self, db_session, shift_with_member
    ):
        org_id, _, member_id, shift = shift_with_member
        await _seated(db_session, org_id, member_id, shift)
        with pytest.raises(ValueError, match="No hours are recorded"):
            await self._file(db_session, shift_with_member)

    @pytest.mark.parametrize(
        ("corrected", "stored"), [({}, 10), ({"member": 6.25}, 6.25)]
    )
    async def test_a_batch_uses_each_members_own(
        self, db_session, attended, corrected, stored
    ):
        """The shift's length is not a correction to anyone's attendance."""
        org_id, officer_id, member_id, shift = attended
        service = ShiftCompletionService(db_session)
        made = await service.batch_create_reports(
            organization_id=uuid.UUID(org_id),
            officer_id=uuid.UUID(officer_id),
            shift_id=str(shift.id),
            shift_date=shift.shift_date,
            hours_on_shift=12,
            calls_responded=0,
            call_types=None,
            officer_narrative=None,
            crew_member_ids=[member_id],
            trainee_evaluations=None,
            member_hours={member_id: hours for hours in corrected.values()},
        )
        report = await service.get_report(made["report_ids"][0], uuid.UUID(org_id))
        assert report.hours_on_shift == stored
