"""Smaller defects found in the line-by-line training review (2026-12)."""

import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi import BackgroundTasks, FastAPI, HTTPException
from pydantic import ValidationError

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import compliance_config as compliance_endpoints
from app.api.v1.endpoints import training as training_endpoints
from app.api.v1.endpoints import training_enhancements as endpoints
from app.core.database import get_db
from app.schemas.training import (
    TrainingCourseCreate,
    TrainingRecordUpdate,
    TrainingRequirementUpdate,
)
from app.schemas.training_enhancements import (
    InstructorQualificationCreate,
    InstructorQualificationUpdate,
    RecertificationPathwayCreate,
    RecertificationPathwayUpdate,
)
from app.schemas.training_module_config import TrainingModuleConfigUpdate
from app.schemas.training_program import ProgramRequirementUpdate
from app.schemas.training_session import TrainingSessionCreate


def _client(router, db):
    app = FastAPI()
    app.include_router(router)
    user = SimpleNamespace(
        id=str(uuid.uuid4()),
        organization_id=str(uuid.uuid4()),
        username="officer",
        positions=[SimpleNamespace(slug="chief", permissions=["*"])],
        rank=None,
    )
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: user
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
    )


@pytest.mark.integration
@pytest.mark.parametrize(
    "path",
    [
        "/recertification/tasks/me?status=done",
        "/effectiveness/evaluations?level=five",
    ],
)
async def test_an_unknown_filter_is_refused_not_an_empty_list(db_session, path):
    async with _client(endpoints.router, db_session) as client:
        response = await client.get(path)

    assert response.status_code == 422


@pytest.mark.unit
async def test_a_report_is_emailed_only_to_email_addresses():
    async with _client(compliance_endpoints.router, AsyncMock()) as client:
        response = await client.post("/reports/r1/email", json=["the chief"])

    assert response.status_code == 422


@pytest.mark.unit
class TestQualificationAndPeriodLimits:
    def test_a_qualification_cannot_expire_before_it_was_issued(self):
        with pytest.raises(ValidationError, match="before it was issued"):
            InstructorQualificationCreate(
                user_id=uuid.uuid4(),
                qualification_type="instructor",
                issued_date=date(2026, 5, 1),
                expiration_date=date(2026, 4, 30),
            )

    @pytest.mark.parametrize("months", [1201, 2_000_000])
    def test_a_validity_past_a_century_is_refused(self, months):
        """The date arithmetic failed on it when a record was completed."""
        with pytest.raises(ValidationError):
            TrainingCourseCreate(
                name="CPR",
                training_type="certification",
                expiration_months=months,
            )
        with pytest.raises(ValidationError):
            RecertificationPathwayCreate(name="CPR", new_expiration_months=months)
        with pytest.raises(ValidationError):
            RecertificationPathwayUpdate(new_expiration_months=months)


async def _department(db):
    from app.models.user import Organization, User, UserStatus

    org = Organization(
        id=str(uuid.uuid4()),
        name="Review",
        slug=f"lo-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db.add(org)
    await db.flush()
    handle = uuid.uuid4().hex[:8]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{handle}",
        email=f"{handle}@review.test",
        first_name="Dana",
        last_name="Reyes",
        password_hash="x",
        status=UserStatus.ACTIVE,
    )
    db.add(user)
    await db.flush()
    return org, user


async def _course(db, org, **fields):
    from app.models.training import TrainingCourse, TrainingType

    course = TrainingCourse(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="CPR",
        training_type=TrainingType.CERTIFICATION,
        **fields,
    )
    db.add(course)
    await db.flush()
    return course


@pytest.fixture
def audit(monkeypatch):
    log = AsyncMock()
    monkeypatch.setattr(endpoints, "log_audit_event", log)
    monkeypatch.setattr(training_endpoints, "log_audit_event", log)
    return log


@pytest.mark.integration
class TestInstructorQualifications:
    async def test_the_reply_names_the_member_and_course_and_is_audited(
        self, db_session, audit
    ):
        org, user = await _department(db_session)
        course = await _course(db_session, org)

        created = await endpoints.create_instructor_qualification(
            InstructorQualificationCreate(
                user_id=user.id,
                course_id=course.id,
                qualification_type="instructor",
                issued_date=date(2026, 5, 1),
            ),
            db_session,
            user,
        )

        assert (created.user_name, created.course_name) == ("Dana Reyes", "CPR")
        assert audit.await_args.kwargs["event_type"] == (
            "instructor_qualification_created"
        )

        updated = await endpoints.update_instructor_qualification(
            created.id,
            InstructorQualificationUpdate(certification_level="II"),
            db_session,
            user,
        )

        assert (updated.user_name, updated.course_name) == ("Dana Reyes", "CPR")
        assert audit.await_args.kwargs["event_data"] == {
            "id": str(created.id),
            "fields_updated": ["certification_level"],
        }

        # The stored issue date counts when only the other one is sent.
        with pytest.raises(HTTPException) as refused:
            await endpoints.update_instructor_qualification(
                created.id,
                InstructorQualificationUpdate(expiration_date=date(2026, 4, 1)),
                db_session,
                user,
            )
        assert refused.value.status_code == 400


@pytest.mark.integration
async def test_a_completed_record_keeps_a_completion_date(db_session, audit):
    """With no date it counts toward nothing, while still reading Completed."""
    from app.models.training import TrainingRecord, TrainingStatus, TrainingType

    org, user = await _department(db_session)
    record = TrainingRecord(
        organization_id=org.id,
        user_id=user.id,
        course_name="CPR",
        training_type=TrainingType.CERTIFICATION,
        status=TrainingStatus.COMPLETED,
        completion_date=date(2026, 1, 1),
        hours_completed=4,
    )
    db_session.add(record)
    await db_session.flush()

    with pytest.raises(HTTPException) as refused:
        await training_endpoints.update_record(
            uuid.UUID(record.id),
            TrainingRecordUpdate(completion_date=None),
            BackgroundTasks(),
            None,
            db_session,
            # Another officer: nobody changes their own record.
            SimpleNamespace(
                id=str(uuid.uuid4()), organization_id=org.id, username="officer"
            ),
        )

    assert refused.value.status_code == 400
    assert "completion date" in refused.value.detail


@pytest.mark.integration
async def test_a_session_takes_the_courses_instructor_and_validity(db_session):
    from app.services.training_session_service import TrainingSessionService

    org, user = await _department(db_session)
    course = await _course(
        db_session, org, instructor="Capt. Ruiz", expiration_months=24
    )
    start = datetime.now(timezone.utc) + timedelta(days=7)

    session, error = await TrainingSessionService(db_session).create_training_session(
        TrainingSessionCreate(
            title="CPR night",
            start_datetime=start,
            end_datetime=start + timedelta(hours=3),
            use_existing_course=True,
            course_id=course.id,
        ),
        org.id,
        user.id,
        commit=False,
    )

    assert error is None
    assert (session.instructor, session.expiration_months) == ("Capt. Ruiz", 24)


@pytest.mark.integration
class TestProgramLinksAndRestarts:
    async def _program(self, db, org):
        from app.models.training import (
            ProgramPhase,
            ProgramRequirement,
            TrainingProgram,
            TrainingRequirement,
        )

        program = TrainingProgram(
            id=str(uuid.uuid4()), organization_id=org.id, name="Probation"
        )
        requirement = TrainingRequirement(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name="Ladders",
            requirement_type="hours",
            frequency="one_time",
        )
        db.add_all([program, requirement])
        await db.flush()
        phases = [
            ProgramPhase(
                id=str(uuid.uuid4()),
                program_id=program.id,
                phase_number=number,
                name=f"Phase {number}",
            )
            for number in (1, 2)
        ]
        db.add_all(phases)
        await db.flush()
        links = [
            ProgramRequirement(
                id=str(uuid.uuid4()),
                program_id=program.id,
                phase_id=phase.id,
                requirement_id=requirement.id,
            )
            for phase in phases
        ]
        db.add_all(links)
        await db.flush()
        return program, phases, links

    async def test_a_link_cannot_join_its_twin_in_another_phase(self, db_session):
        from app.services.training_program_service import TrainingProgramService

        org, _ = await _department(db_session)
        program, phases, links = await self._program(db_session, org)

        link, error = await TrainingProgramService(
            db_session
        ).update_program_requirement(
            uuid.UUID(links[1].id),
            org.id,
            ProgramRequirementUpdate(phase_id=phases[0].id),
            program_id=program.id,
        )

        assert link is None
        assert error == "This requirement is already in that phase"

    async def test_starting_over_clears_the_old_withdrawal(self, db_session):
        from app.models.training import EnrollmentStatus, ProgramEnrollment
        from app.services.training_program_service import TrainingProgramService

        org, user = await _department(db_session)
        program, _, _ = await self._program(db_session, org)
        enrollment = ProgramEnrollment(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            user_id=user.id,
            program_id=program.id,
            status=EnrollmentStatus.WITHDRAWN,
            withdrawn_at=datetime.now(timezone.utc),
            withdrawal_reason="Moved away",
        )
        db_session.add(enrollment)
        await db_session.flush()

        await TrainingProgramService(db_session)._perform_enrollment_reset(
            enrollment, program
        )

        assert enrollment.withdrawn_at is None
        assert enrollment.withdrawal_reason is None


@pytest.mark.integration
class TestHigherEvocTrainingRaisesAnOperator:
    """Owner decision 2026-12-23. A member already listed on a vehicle was
    skipped, so their new level reached no vehicle and scheduling still
    refused them as a driver."""

    async def _complete(self, db, completed, held, **operator):
        from app.models.apparatus import (
            Apparatus,
            ApparatusOperator,
            ApparatusStatus,
            ApparatusType,
            EvocLevel,
        )
        from app.services.evoc_level_service import EvocLevelService

        org, user = await _department(db)
        levels = {
            number: EvocLevel(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                level_number=number,
                code=f"L{number}",
                name=f"Level {number}",
                is_cumulative=True,
            )
            for number in (1, 2, 3)
        }
        kind = ApparatusType(organization_id=org.id, name="Engine", code="eng")
        state = ApparatusStatus(organization_id=org.id, name="In service", code="is")
        db.add_all([*levels.values(), kind, state])
        await db.flush()
        engine = Apparatus(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            unit_number="E1",
            apparatus_type_id=kind.id,
            status_id=state.id,
            required_evoc_level_id=levels[2].id,
        )
        db.add(engine)
        await db.flush()
        row = ApparatusOperator(
            organization_id=org.id,
            apparatus_id=engine.id,
            user_id=user.id,
            evoc_level_id=levels[held].id if held else None,
            **operator,
        )
        db.add(row)
        await db.flush()

        service = EvocLevelService(db)
        await service.auto_add_operators_for_evoc_completion(
            user.id, levels[completed].id, org.id
        )
        await db.refresh(row)
        check = await service.check_driver_evoc_eligibility(user.id, engine.id, org.id)
        number = {level.id: n for n, level in levels.items()}
        return row, number.get(row.evoc_level_id), check["eligible"]

    @pytest.mark.parametrize("held", [None, 1])
    async def test_the_level_goes_up_and_they_can_drive(self, db_session, held):
        lapsed = date(2026, 1, 1)
        row, level, eligible = await self._complete(
            db_session,
            completed=3,
            held=held,
            certification_expiration=lapsed,
            has_restrictions=True,
            restriction_notes="Daylight only",
        )

        assert (level, eligible) == (3, True)
        # The old date belonged to the old certificate.
        assert row.certification_expiration is None
        assert row.restriction_notes == "Daylight only"

    async def test_a_higher_level_is_never_lowered(self, db_session):
        _, level, _ = await self._complete(db_session, completed=2, held=3)

        assert level == 3

    async def test_a_driver_an_officer_took_off_stays_off(self, db_session):
        row, level, eligible = await self._complete(
            db_session, completed=3, held=1, is_active=False
        )

        assert (row.is_active, level, eligible) == (False, 1, False)


@pytest.mark.unit
class TestSettingsTheScreensCannotShow:
    @pytest.mark.parametrize("start", ["99:99", "24:00", "07:60"])
    def test_a_start_time_is_a_time_of_day(self, start):
        with pytest.raises(ValidationError):
            TrainingModuleConfigUpdate(manual_entry_default_start_time=start)

    def test_the_last_minute_of_the_day_is_allowed(self):
        config = TrainingModuleConfigUpdate(manual_entry_default_start_time="23:59")
        assert config.manual_entry_default_start_time == "23:59"

    def test_an_unknown_rating_scale_is_refused(self):
        with pytest.raises(ValidationError):
            TrainingModuleConfigUpdate(rating_scale_type="percent")

    def test_a_registry_name_fits_its_column(self):
        with pytest.raises(ValidationError):
            TrainingRequirementUpdate(registry_name="N" * 101)


@pytest.mark.integration
async def test_former_officers_are_not_asked_to_approve_attendance(
    db_session, monkeypatch
):
    from app.models.user import Role, User, UserStatus
    from app.services.email_service import EmailService
    from app.services.training_session_service import TrainingSessionService

    org, officer = await _department(db_session)
    former = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"f-{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex[:8]}@review.test",
        first_name="Lee",
        last_name="Former",
        password_hash="x",
        status=UserStatus.DECEASED,
    )
    role = Role(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Training Officer",
        slug="training_officer",
        permissions=["training.manage"],
    )
    db_session.add_all([former, role])
    await db_session.flush()
    await db_session.refresh(officer, ["positions"])
    await db_session.refresh(former, ["positions"])
    officer.positions.append(role)
    former.positions.append(role)
    await db_session.flush()
    send = AsyncMock()
    monkeypatch.setattr(EmailService, "send_training_approval_request", send)

    now = datetime.now(timezone.utc)
    await TrainingSessionService(db_session)._notify_training_officers(
        organization_id=org.id,
        event_title="Drill",
        event_start=now,
        course_name="CPR",
        approval_token="t",
        attendee_count=1,
        approval_deadline=now + timedelta(days=7),
        finalized_by=officer.id,
    )

    assert send.await_args.kwargs["to_emails"] == [officer.email]
