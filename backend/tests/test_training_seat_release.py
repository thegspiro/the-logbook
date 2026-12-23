"""A training seat goes with the enrollment behind it (SCH2-70).

Owner decision 2026-12-16: when an enrollment leaves active, its future
training seats are released and each shift's officer is told.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select, update

from app.models.notification import NotificationLog
from app.models.training import (
    AssignmentStatus,
    EnrollmentStatus,
    ProgramEnrollment,
    Shift,
    ShiftAssignment,
    TrainingProgram,
)
from app.schemas.training_program import TrainingProgramUpdate
from app.services.scheduling_service import SchedulingService
from app.services.training_program_service import TrainingProgramService
from tests.test_training_shift_seats import (  # noqa: F401
    CREW,
    _shift,
    _sign_up,
    _training_shift,
    dept,
)

pytestmark = [pytest.mark.integration]


async def _enrollment(db, dept, name) -> ProgramEnrollment:  # noqa: F811
    return (
        await db.execute(
            select(ProgramEnrollment).where(
                ProgramEnrollment.user_id == dept.users[name]
            )
        )
    ).scalar_one()


async def _status(db, seat_id):
    return (
        await db.execute(
            select(ShiftAssignment.assignment_status)
            .where(ShiftAssignment.id == seat_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _notices(db, user_id):
    rows = await db.execute(
        select(NotificationLog.subject, NotificationLog.message).where(
            NotificationLog.recipient_id == user_id,
            NotificationLog.category == "shift_decline",
        )
    )
    return rows.all()


@pytest.fixture
async def seated(db_session, dept):  # noqa: F811
    """Cody holds a driver training seat on a future shift Fern runs."""
    svc = SchedulingService(db_session)
    shift = await _training_shift(svc, dept, positions=CREW)
    seat, err = await _sign_up(svc, dept, shift, "cody", "training:driver")
    assert err is None, err
    await db_session.execute(
        update(Shift)
        .where(Shift.id == shift.id)
        .values(shift_officer_id=dept.users["fern"])
    )
    await db_session.flush()
    dept.seat_id = str(seat.id)
    dept.shift_id = str(shift.id)
    return dept


async def _withdraw(db, dept, name="cody"):  # noqa: F811
    enrollment = await _enrollment(db, dept, name)
    result, err = await TrainingProgramService(db).withdraw_enrollment(
        uuid.UUID(enrollment.id), dept.org, dept.users["chief"], True
    )
    assert err is None, err
    return result


class TestTheSeatGoesWithTheEnrollment:
    async def test_withdrawing_releases_it_and_tells_the_officer(
        self, db_session, seated
    ):
        result = await _withdraw(db_session, seated)

        assert result.status == EnrollmentStatus.WITHDRAWN
        assert await _status(db_session, seated.seat_id) == AssignmentStatus.CANCELLED
        ((subject, message),) = await _notices(db_session, seated.users["fern"])
        assert subject == "A trainee was taken off a training seat"
        assert "Driver program" in message
        assert "Driver/Operator (training)" in message
        ((own, _),) = await _notices(db_session, seated.users["cody"])
        assert own == "You were taken off a training seat"

    async def test_completing_releases_it(self, db_session, seated):
        enrollment = await _enrollment(db_session, seated, "cody")
        result, err, _ = await TrainingProgramService(
            db_session
        ).complete_enrollment_manually(enrollment.id, seated.org, "Signed off")
        assert err is None, err
        assert result.status == EnrollmentStatus.COMPLETED
        assert await _status(db_session, seated.seat_id) == AssignmentStatus.CANCELLED

    async def test_expiring_releases_it(self, db_session, seated):
        enrollment = await _enrollment(db_session, seated, "cody")
        enrollment.target_completion_date = date(2020, 1, 1)
        await db_session.flush()
        service = TrainingProgramService(db_session)
        assert await service.auto_expire_if_overdue(enrollment)
        assert enrollment.status == EnrollmentStatus.EXPIRED
        assert await _status(db_session, seated.seat_id) == AssignmentStatus.CANCELLED

    @pytest.mark.parametrize("deactivate", [True, False])
    async def test_ending_the_program_releases_it(self, db_session, seated, deactivate):
        service = TrainingProgramService(db_session)
        if not deactivate:
            # Dana graduated, and a program with a graduate is only ever
            # deactivated; without her it is deleted.
            await db_session.delete(await _enrollment(db_session, seated, "dana"))
            await db_session.flush()
        outcome, err = await service.delete_training_program(
            uuid.UUID(seated.programs["driver"]), seated.org
        )
        assert err is None, err
        assert outcome == ("deactivated" if deactivate else "deleted")
        assert await _status(db_session, seated.seat_id) == AssignmentStatus.CANCELLED

    async def test_deactivating_while_changing_the_target_releases_it(
        self, db_session, seated
    ):
        _, err = await TrainingProgramService(db_session).update_training_program(
            uuid.UUID(seated.programs["driver"]),
            seated.org,
            TrainingProgramUpdate(active=False, target_position="officer"),
        )
        assert err is None, err
        assert await _status(db_session, seated.seat_id) == AssignmentStatus.CANCELLED


class TestWhatIsLeftAlone:
    async def test_a_crew_seat_the_department_named_that_way(self, db_session, seated):
        svc = SchedulingService(db_session)
        named = await _shift(svc, seated, positions=["training:driver"], days=5)
        seat = ShiftAssignment(
            organization_id=seated.org,
            shift_id=named.id,
            user_id=seated.users["cody"],
            position="training:driver",
            assignment_status=AssignmentStatus.CONFIRMED,
        )
        db_session.add(seat)
        await db_session.flush()
        seat_id = str(seat.id)
        await _withdraw(db_session, seated)
        assert await _status(db_session, seat_id) != AssignmentStatus.CANCELLED
        assert await _status(db_session, seated.seat_id) == AssignmentStatus.CANCELLED

    async def test_an_ordinary_seat(self, db_session, seated):
        svc = SchedulingService(db_session)
        other = await _training_shift(svc, seated, positions=CREW, days=5)
        seat, err = await _sign_up(svc, seated, other, "cody", "firefighter")
        assert err is None, err
        seat_id = str(seat.id)
        await _withdraw(db_session, seated)
        assert await _status(db_session, seat_id) != AssignmentStatus.CANCELLED

    async def test_another_trainees_seat(self, db_session, seated):
        await _withdraw(db_session, seated, "cara")
        assert await _status(db_session, seated.seat_id) != AssignmentStatus.CANCELLED

    async def test_a_shift_under_way(self, db_session, seated):
        await db_session.execute(
            update(Shift)
            .where(Shift.id == seated.shift_id)
            .values(start_time=datetime.now(timezone.utc) - timedelta(hours=1))
        )
        await _withdraw(db_session, seated)
        assert await _status(db_session, seated.seat_id) != AssignmentStatus.CANCELLED

    async def test_a_seat_another_active_program_still_trains_for(
        self, db_session, seated
    ):
        second = TrainingProgram(
            id=str(uuid.uuid4()),
            organization_id=seated.org,
            name="Second driver program",
            target_position="driver",
        )
        db_session.add(second)
        await db_session.flush()
        enrollment = await _enrollment(db_session, seated, "cody")
        db_session.add(
            ProgramEnrollment(
                id=str(uuid.uuid4()),
                organization_id=seated.org,
                user_id=seated.users["cody"],
                program_id=second.id,
                status=EnrollmentStatus.ACTIVE,
            )
        )
        await db_session.flush()
        await TrainingProgramService(db_session).withdraw_enrollment(
            uuid.UUID(enrollment.id), seated.org, seated.users["chief"], True
        )
        assert await _status(db_session, seated.seat_id) != AssignmentStatus.CANCELLED


async def test_a_failure_does_not_undo_the_withdrawal(db_session, seated):
    with patch.object(
        SchedulingService,
        "release_training_seats",
        AsyncMock(side_effect=RuntimeError("database went away")),
    ):
        result = await _withdraw(db_session, seated)
    assert result.status == EnrollmentStatus.WITHDRAWN
