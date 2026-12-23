"""Findings of the full training review (2026-12-23): programs and enrollments.

Each case is an officer's or member's path through a training program that
ended in the wrong place: a waived item still blocking a phase, a reset
program expiring again the next day, a copy that lost its recertification
settings, and imports that answered with a server error.
"""

import uuid
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select

from app.api.v1.endpoints import training_programs as endpoints
from app.models.apparatus import EvocLevel
from app.models.notification import NotificationLog
from app.models.training import (
    EnrollmentStatus,
    ProgramEnrollment,
    ProgramPhase,
    ProgramRequirement,
    ProgramStructureType,
    ProgressCreditSource,
    RequirementFrequency,
    RequirementProgress,
    RequirementProgressStatus,
    RequirementType,
    TrainingProgram,
    TrainingRequirement,
)
from app.models.user import Organization, User, UserStatus
from app.schemas.training_program import (
    ProgramBuildRequest,
    ProgramEnrollmentCreate,
    ProgramMilestoneCreate,
    ProgramPhaseCreate,
    ProgramRequirementUpdate,
    RequirementProgressUpdate,
    TrainingProgramUpdate,
)
from app.services.training_program_service import TrainingProgramService
from app.utils.org_timezone import resolve_org_today


def _uid() -> str:
    return str(uuid.uuid4())


class _Department:
    def __init__(self, db):
        self.db = db
        self.service = TrainingProgramService(db)

    async def build(self) -> "_Department":
        self.org = Organization(
            id=_uid(),
            name="Program Review Department",
            slug=f"prog-review-{uuid.uuid4().hex[:8]}",
            timezone="UTC",
        )
        self.db.add(self.org)
        await self.db.flush()
        self.today = await resolve_org_today(self.db, self.org.id)
        self.member = await self.add_member("Jordan")
        self.officer = await self.add_member("Riley")
        return self

    async def add_member(self, name: str) -> User:
        handle = uuid.uuid4().hex[:10]
        user = User(
            id=_uid(),
            organization_id=self.org.id,
            username=f"{name}-{handle}",
            email=f"{handle}@prog-review.test",
            first_name=name,
            last_name="Member",
            password_hash="x",
            status=UserStatus.ACTIVE,
        )
        self.db.add(user)
        await self.db.flush()
        return user

    async def program(self, phases: int = 0, **fields) -> TrainingProgram:
        program = TrainingProgram(
            id=_uid(),
            organization_id=self.org.id,
            name=fields.pop("name", "Recruit"),
            structure_type=(
                ProgramStructureType.PHASES if phases else ProgramStructureType.FLEXIBLE
            ),
            active=True,
            **fields,
        )
        self.db.add(program)
        await self.db.flush()
        self.phases = []
        for number in range(1, phases + 1):
            phase = ProgramPhase(
                id=_uid(),
                program_id=program.id,
                phase_number=number,
                name=f"Phase {number}",
            )
            self.db.add(phase)
            self.phases.append(phase)
        await self.db.flush()
        return program

    async def requirement(
        self, program, phase=None, *, owned: bool = True, **fields
    ) -> ProgramRequirement:
        requirement = TrainingRequirement(
            id=_uid(),
            organization_id=self.org.id,
            name=fields.pop("name", "Hours"),
            requirement_type=fields.pop("requirement_type", RequirementType.HOURS),
            required_hours=fields.pop("required_hours", 10.0),
            frequency=RequirementFrequency.ONE_TIME,
            active=True,
            **fields,
        )
        self.db.add(requirement)
        await self.db.flush()
        link = ProgramRequirement(
            id=_uid(),
            program_id=program.id,
            phase_id=phase.id if phase else None,
            requirement_id=requirement.id,
            is_required=True,
            owns_requirement=owned,
        )
        self.db.add(link)
        await self.db.flush()
        return link

    async def enroll(self, program) -> ProgramEnrollment:
        enrollment, error = await self.service.enroll_member(
            ProgramEnrollmentCreate(user_id=self.member.id, program_id=program.id),
            self.org.id,
        )
        assert error is None
        return enrollment

    async def progress(self, enrollment, link) -> RequirementProgress:
        return (
            await self.db.execute(
                select(RequirementProgress)
                .where(
                    RequirementProgress.enrollment_id == enrollment.id,
                    RequirementProgress.requirement_id == link.requirement_id,
                )
                .execution_options(populate_existing=True)
            )
        ).scalar_one()


@pytest.fixture
async def dept(db_session):
    return await _Department(db_session).build()


pytestmark = [pytest.mark.integration]


class TestWaivingALinkedRequirement:
    async def test_the_waived_item_no_longer_blocks_the_program(self, dept):
        program = await dept.program(phases=2)
        link = await dept.requirement(program, dept.phases[0], owned=False)
        await dept.requirement(program, dept.phases[1])
        enrollment = await dept.enroll(program)
        row = await dept.progress(enrollment, link)

        _, error = await dept.service.update_requirement_progress(
            row.id,
            dept.org.id,
            RequirementProgressUpdate(status="waived"),
            acting_user_id=dept.officer.id,
            verified_by=dept.officer.id,
            can_manage=True,
        )

        assert error is None
        row = await dept.progress(enrollment, link)
        assert row.progress_percentage == 100.0
        assert str(row.verified_by) == str(dept.officer.id)
        await dept.db.refresh(enrollment)
        assert enrollment.current_phase_id == dept.phases[1].id
        assert enrollment.progress_percentage == 50.0

    async def test_lifting_the_waiver_takes_the_credit_back(self, dept):
        program = await dept.program()
        link = await dept.requirement(program, owned=False)
        await dept.requirement(program)
        enrollment = await dept.enroll(program)
        row = await dept.progress(enrollment, link)
        for status in ("waived", "not_started"):
            _, error = await dept.service.update_requirement_progress(
                row.id,
                dept.org.id,
                RequirementProgressUpdate(status=status),
                acting_user_id=dept.officer.id,
                verified_by=dept.officer.id,
                can_manage=True,
            )
            assert error is None

        row = await dept.progress(enrollment, link)
        assert row.progress_percentage == 0.0
        assert row.verified_by is None


class TestOfficerEdits:
    async def _edit(self, dept, row, **values):
        _, error = await dept.service.update_requirement_progress(
            row.id,
            dept.org.id,
            RequirementProgressUpdate(**values),
            acting_user_id=dept.officer.id,
            verified_by=dept.officer.id,
            can_manage=True,
        )
        assert error is None

    async def test_lowering_the_hours_reopens_the_requirement(self, dept):
        program = await dept.program()
        link = await dept.requirement(program)
        await dept.requirement(program)
        enrollment = await dept.enroll(program)
        row = await dept.progress(enrollment, link)
        await self._edit(dept, row, progress_value=10)
        await self._edit(dept, row, progress_value=4)

        row = await dept.progress(enrollment, link)
        assert row.status == RequirementProgressStatus.IN_PROGRESS
        assert row.completed_at is None
        assert row.progress_percentage == 40.0

    async def test_a_failed_test_after_a_pass_takes_the_credit_back(self, dept):
        program = await dept.program()
        link = await dept.requirement(
            program,
            requirement_type=RequirementType.KNOWLEDGE_TEST,
            required_hours=None,
            passing_score=70,
        )
        await dept.requirement(program)
        enrollment = await dept.enroll(program)
        row = await dept.progress(enrollment, link)
        await self._edit(dept, row, test_score=90)
        await self._edit(dept, row, test_score=40)

        row = await dept.progress(enrollment, link)
        assert row.status == RequirementProgressStatus.IN_PROGRESS
        assert row.progress_percentage == 0.0

    async def test_moving_the_last_open_item_out_of_a_phase_advances(self, dept):
        program = await dept.program(phases=2)
        done = await dept.requirement(program, dept.phases[0])
        open_item = await dept.requirement(program, dept.phases[0])
        enrollment = await dept.enroll(program)
        await self._edit(dept, await dept.progress(enrollment, done), progress_value=10)
        await dept.db.refresh(enrollment)
        assert enrollment.current_phase_id == dept.phases[0].id

        _, error = await dept.service.update_program_requirement(
            open_item.id,
            dept.org.id,
            ProgramRequirementUpdate(phase_id=dept.phases[1].id),
            program_id=program.id,
        )

        assert error is None
        await dept.db.refresh(enrollment)
        assert enrollment.current_phase_id == dept.phases[1].id


class TestDeletingAPhase:
    @pytest.mark.parametrize(("deleted", "lands_on"), [(1, 2), (2, 1)])
    async def test_a_member_keeps_their_place(self, dept, deleted, lands_on):
        program = await dept.program(phases=3)
        dept.phases[0].requires_manual_advancement = True
        enrollment = await dept.enroll(program)
        enrollment.current_phase_id = dept.phases[deleted].id
        await dept.db.flush()
        for phase in dept.phases:
            await dept.requirement(program, phase)
        kept = dept.phases[lands_on].id

        ok, _ = await dept.service.delete_program_phase(
            dept.phases[deleted].id, program.id, dept.org.id
        )

        assert ok
        await dept.db.refresh(enrollment)
        assert enrollment.current_phase_id == kept


class TestEnrolling:
    async def test_a_member_on_hold_is_not_enrolled_twice(self, dept):
        program = await dept.program()
        enrollment = await dept.enroll(program)
        enrollment.status = EnrollmentStatus.ON_HOLD
        await dept.db.flush()

        second, error = await dept.service.enroll_member(
            ProgramEnrollmentCreate(user_id=dept.member.id, program_id=program.id),
            dept.org.id,
        )
        picker = await dept.service.get_enrollment_eligibility(program.id, dept.org.id)

        assert second is None
        assert error == "This member is already enrolled in this program, on hold"
        entry = next(p for p in picker if str(p["user_id"]) == str(dept.member.id))
        assert (entry["eligible"], entry["reason"]) == (
            False,
            "Already enrolled in this program, on hold",
        )

    async def test_the_notice_writes_the_date_in_words(self, dept):
        program = await dept.program(time_limit_days=30)
        await dept.enroll(program)

        message = await dept.db.scalar(
            select(NotificationLog.message).where(
                NotificationLog.recipient_id == dept.member.id
            )
        )

        due = dept.today + timedelta(days=30)
        assert f"Target completion: {due:%B} {due.day}, {due.year}" in message

    async def test_a_bulk_refusal_names_the_member(self, dept):
        program = await dept.program()
        await dept.enroll(program)

        _, errors = await dept.service.bulk_enroll_members(
            program.id, [dept.member.id], dept.org.id
        )

        assert errors == ["Jordan Member: User is already enrolled in this program"]

    @pytest.mark.parametrize("action", ["single", "bulk", "phase", "milestone"])
    async def test_the_change_is_audited(self, dept, monkeypatch, action):
        seen = []

        async def _record(**kwargs):
            seen.append(kwargs["event_type"])

        monkeypatch.setattr(endpoints, "log_audit_event", _record)
        program = await dept.program(phases=1)
        call = {"db": dept.db, "current_user": dept.officer}
        if action == "single":
            await endpoints.enroll_member_in_program(
                ProgramEnrollmentCreate(user_id=dept.member.id, program_id=program.id),
                **call,
            )
        elif action == "bulk":
            await endpoints.bulk_enroll_members(
                uuid.UUID(program.id),
                endpoints.BulkEnrollmentRequest(user_ids=[dept.member.id]),
                **call,
            )
        elif action == "phase":
            await endpoints.create_program_phase(
                uuid.UUID(program.id),
                ProgramPhaseCreate(program_id=program.id, phase_number=2, name="B"),
                **call,
            )
        else:
            # As the permission dependency hands the account over.
            await dept.db.refresh(dept.officer, ["positions"])
            await endpoints.create_program_milestone(
                uuid.UUID(program.id),
                ProgramMilestoneCreate(
                    program_id=program.id,
                    name="Half",
                    completion_percentage_threshold=50,
                ),
                **call,
            )

        assert seen == [
            (
                "training_enrollment_created"
                if action in ("single", "bulk")
                else "training_program_updated"
            )
        ]


class TestStartingANewCycle:
    async def test_a_time_limit_starts_again(self, dept):
        program = await dept.program(time_limit_days=30)
        enrollment = await dept.enroll(program)
        enrollment.status = EnrollmentStatus.EXPIRED
        enrollment.target_completion_date = dept.today - timedelta(days=5)
        await dept.db.flush()

        enrollment, _ = await dept.service.reset_enrollment_progress(
            enrollment.id, dept.org.id
        )

        assert enrollment.target_completion_date == dept.today + timedelta(days=30)
        assert not await dept.service.auto_expire_if_overdue(enrollment)

    async def test_a_past_deadline_with_no_time_limit_is_cleared(self, dept):
        program = await dept.program()
        enrollment = await dept.enroll(program)
        enrollment.target_completion_date = dept.today - timedelta(days=5)
        await dept.db.flush()

        enrollment, _ = await dept.service.reset_enrollment_progress(
            enrollment.id, dept.org.id
        )

        assert enrollment.target_completion_date is None

    async def test_voiding_last_cycles_record_leaves_this_cycles_hours(self, dept):
        program = await dept.program()
        link = await dept.requirement(program)
        enrollment = await dept.enroll(program)
        row = await dept.progress(enrollment, link)

        async def _credit(source: str, units: float):
            _, error = await dept.service.apply_requirement_credit(
                row.id,
                dept.org.id,
                ProgressCreditSource.OFFICER_APPLY,
                source,
                units,
            )
            assert error is None

        await _credit("old", 6)
        # The credit was written when the last cycle was running.
        from app.models.training import RequirementProgressCredit

        ledger = await dept.db.scalar(
            select(RequirementProgressCredit).where(
                RequirementProgressCredit.source_id == "old"
            )
        )
        ledger.created_at = ledger.created_at - timedelta(days=30)
        enrollment.enrolled_at = enrollment.enrolled_at - timedelta(days=60)
        await dept.db.flush()
        await dept.service.reset_enrollment_progress(enrollment.id, dept.org.id)
        await _credit("new", 5)

        await dept.service.revoke_requirement_credit(
            row.id, dept.org.id, ProgressCreditSource.OFFICER_APPLY, "old"
        )

        row = await dept.progress(enrollment, link)
        assert row.progress_value == 5


class TestReopening:
    async def test_a_passed_deadline_needs_a_new_one(self, dept):
        program = await dept.program()
        enrollment = await dept.enroll(program)
        enrollment.status = EnrollmentStatus.EXPIRED
        enrollment.target_completion_date = dept.today - timedelta(days=5)
        await dept.db.flush()

        reopened, error = await dept.service.reopen_enrollment(
            enrollment.id, dept.org.id
        )

        assert reopened is None
        assert error == "The deadline has passed. Set a new one to reopen."


class TestCopyingAProgram:
    RECERT = {
        "recert_enabled": True,
        "recert_interval_months": 24,
        "recert_anchor_month": 3,
        "recert_anchor_day": 30,
    }

    async def test_a_duplicate_keeps_the_recertification_settings(self, dept):
        program = await dept.program(**self.RECERT)

        copy, _ = await dept.service.duplicate_program(
            program.id, "Copy", dept.org.id, dept.officer.id
        )

        assert {k: getattr(copy, k) for k in self.RECERT} == self.RECERT

    async def test_an_export_carries_everything_the_requirement_needs(self, dept):
        program = await dept.program(**self.RECERT)
        targets = {
            "required_shifts": 12,
            "required_calls": 5,
            "required_call_types": ["fire"],
            "required_transports": 4,
            "required_refusals": 2,
            "evaluation_excludes_lowest_rating": True,
            "checklist_items": [
                {
                    "id": "a",
                    "text": "Issue gear",
                    "member_visible": True,
                    "member_can_complete": False,
                }
            ],
            "recency_days": 90,
            "allows_external_credit": True,
        }
        await dept.requirement(program, name="Everything", **targets)
        data = await dept.service.export_program_to_json(program.id, dept.org.id)
        other = await _Department(dept.db).build()

        result = await other.service.import_program_from_json(
            data, other.org.id, other.officer.id
        )

        assert {k: getattr(result.program, k) for k in self.RECERT} == self.RECERT
        imported = await dept.db.scalar(
            select(TrainingRequirement).where(
                TrainingRequirement.organization_id == other.org.id
            )
        )
        got = {k: getattr(imported, k) for k in targets}
        got["checklist_items"] = [
            {k: item[k] for k in targets["checklist_items"][0]}
            for item in got["checklist_items"]
        ]
        assert got == targets

    @pytest.mark.parametrize(
        ("change", "message"),
        [
            (
                {"phases": [{"phase_number": 1, "name": n} for n in "AB"]},
                "Phase 1 appears twice in this file",
            ),
            (
                {"program": {"name": "x" * 400}},
                "too long, or not the kind of value",
            ),
            (
                {"program": {"name": "P", "time_limit_days": "soon"}},
                "too long, or not the kind of value",
            ),
            ({"phases": "none"}, "not laid out like a program export"),
        ],
    )
    async def test_a_bad_file_is_refused_with_a_message(self, dept, change, message):
        data = {"program": {"name": "P"}, **change}

        with pytest.raises(ValueError, match=message):
            await dept.service.import_program_from_json(
                data, dept.org.id, dept.officer.id, dry_run=True
            )

        # The session is still usable: nothing half-built is left behind.
        assert (
            await dept.db.scalar(
                select(func.count(TrainingProgram.id)).where(
                    TrainingProgram.organization_id == dept.org.id
                )
            )
            == 0
        )


class TestBuildingAProgram:
    async def test_reminders_and_roles_are_stored(self, dept):
        role = await _position(dept)
        payload = ProgramBuildRequest.model_validate(
            {
                "program": {
                    "name": "Built",
                    "structure_type": "flexible",
                    "target_roles": [role],
                    "reminder_conditions": {"days_before_deadline": [20, 10]},
                }
            }
        )

        program, error = await dept.service.build_program(
            payload, dept.org.id, dept.officer.id
        )

        assert error is None
        assert program.reminder_conditions == {"days_before_deadline": [20, 10]}
        assert program.target_roles == [role]

    async def test_two_phases_with_one_number_are_refused(self, dept):
        payload = ProgramBuildRequest.model_validate(
            {
                "program": {"name": "Built", "structure_type": "phases"},
                "phases": [{"phase_number": 1, "name": n} for n in "AB"],
            }
        )

        program, error = await dept.service.build_program(
            payload, dept.org.id, dept.officer.id
        )

        assert program is None
        assert error == "Two phases are numbered 1. Give each phase its own number."

    async def test_an_unknown_frequency_is_refused(self, dept):
        payload = ProgramBuildRequest.model_validate(
            {
                "program": {"name": "Built", "structure_type": "flexible"},
                "requirements": [{"name": "Hours", "frequency": "sometimes"}],
            }
        )

        program, error = await dept.service.build_program(
            payload, dept.org.id, dept.officer.id
        )

        assert program is None
        assert error == "Invalid frequency: sometimes"


async def _position(dept) -> str:
    from app.models.user import Position

    position = Position(
        id=_uid(),
        organization_id=dept.org.id,
        name="Driver",
        slug=f"driver-{uuid.uuid4().hex[:6]}",
        permissions=[],
    )
    dept.db.add(position)
    await dept.db.flush()
    return str(position.id)


class TestDriverLevels:
    async def test_a_program_linked_to_two_levels_grants_both(self, dept, monkeypatch):
        program = await dept.program()
        for number in (1, 2):
            dept.db.add(
                EvocLevel(
                    id=_uid(),
                    organization_id=dept.org.id,
                    level_number=number,
                    code=f"L{number}",
                    name=f"Level {number}",
                    training_program_id=program.id,
                    is_active=True,
                )
            )
        await dept.db.flush()
        granted = []

        async def _grant(self, *, evoc_level_id, **_kwargs):
            granted.append(evoc_level_id)
            return []

        monkeypatch.setattr(
            "app.services.evoc_level_service.EvocLevelService"
            ".auto_add_operators_for_evoc_completion",
            _grant,
        )

        await dept.service._handle_evoc_completion(
            program, SimpleNamespace(user_id=dept.member.id)
        )

        assert len(granted) == 2


class TestFixedRecertificationDate:
    def test_a_cycle_on_a_fixed_date_is_whole_years(self):
        """18 months from a March 30 anchor lands on no March 30, and was
        silently rounded to two years."""
        with pytest.raises(ValueError, match="whole years"):
            TrainingProgramUpdate(
                recert_enabled=True,
                recert_interval_months=18,
                recert_anchor_month=3,
                recert_anchor_day=30,
            )

    def test_a_whole_number_of_years_is_accepted(self):
        update = TrainingProgramUpdate(
            recert_enabled=True,
            recert_interval_months=36,
            recert_anchor_month=3,
            recert_anchor_day=30,
        )
        assert update.recert_interval_months == 36
        assert date(2026, 3, 30).day == update.recert_anchor_day
