"""
Tests for post-creation pipeline editing on TrainingProgramService:
update program / phase / milestone, reorder phases & requirements, and the
auto-clean destructive ops (delete phase, remove requirement). DB mocked.
"""

import ast
import inspect
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

from app.api.v1.endpoints import training_programs as training_program_endpoints
from app.models.training import (
    EnrollmentStatus,
    RequirementProgressStatus,
    RequirementType,
)
from app.schemas.training_program import (
    ProgramMilestoneUpdate,
    ProgramPhaseUpdate,
    TrainingProgramUpdate,
)
from app.services.training_program_service import TrainingProgramService


class TestPipelineEditingAuditCoverage:
    """Keep every integrity-sensitive pipeline edit on the audit trail."""

    AUDITED_ENDPOINTS = (
        "update_training_program",
        "delete_training_program",
        "reorder_program_phases",
        "update_program_phase",
        "delete_program_phase",
        "update_program_requirement",
        "reorder_program_requirements",
        "remove_requirement_from_program",
        "update_program_milestone",
        "delete_program_milestone",
    )

    def test_pipeline_edit_endpoints_log_audit_events(self):
        for endpoint_name in self.AUDITED_ENDPOINTS:
            endpoint = getattr(training_program_endpoints, endpoint_name)
            tree = ast.parse(inspect.getsource(endpoint))
            audit_calls = [
                node
                for node in ast.walk(tree)
                if isinstance(node, ast.Call)
                and isinstance(node.func, ast.Name)
                and node.func.id == "log_audit_event"
            ]
            assert len(audit_calls) == 1, endpoint_name


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


def _scalars(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    return r


def _rows(rows):
    r = MagicMock()
    r.all.return_value = rows
    return r


class RecordingSession:
    def __init__(self, results):
        self._results = list(results)
        self.statements = []
        self.deleted = []
        self.commit = AsyncMock()
        self.refresh = AsyncMock()
        self.flush = AsyncMock()

    async def execute(self, statement, *args, **kwargs):
        # Compile before answering: a mocked session never exercises the ORM,
        # and an un-joinable select only raises at compile time.
        str(statement)
        self.statements.append(statement)
        return self._results.pop(0) if self._results else MagicMock()

    async def delete(self, obj):
        self.deleted.append(obj)

    def stmt_types(self):
        return [type(s).__name__ for s in self.statements]


class TestUpdateProgram:
    async def test_missing_returns_error(self):
        svc = TrainingProgramService(RecordingSession([]))
        svc.get_program_by_id = AsyncMock(return_value=None)
        program, error = await svc.update_training_program(
            uuid4(), uuid4(), TrainingProgramUpdate(name="X")
        )
        assert program is None
        assert error == "Training program not found"

    async def test_updates_fields(self):
        prog = SimpleNamespace(
            name="Old",
            description=None,
            structure_type=None,
            target_position=None,
            prerequisite_program_ids=None,
        )
        db = RecordingSession([])
        svc = TrainingProgramService(db)
        svc.get_program_by_id = AsyncMock(return_value=prog)
        program, error = await svc.update_training_program(
            uuid4(), uuid4(), TrainingProgramUpdate(name="New", description="d")
        )
        assert error is None
        assert prog.name == "New"
        assert prog.description == "d"
        db.commit.assert_awaited_once()

    async def test_invalid_structure_type_rejected(self):
        prog = SimpleNamespace(structure_type=None)
        svc = TrainingProgramService(RecordingSession([]))
        svc.get_program_by_id = AsyncMock(return_value=prog)
        program, error = await svc.update_training_program(
            uuid4(), uuid4(), TrainingProgramUpdate(structure_type="banana")
        )
        assert program is None
        assert "Invalid structure type" in error


class TestDeleteProgram:
    async def test_missing_returns_error(self):
        svc = TrainingProgramService(RecordingSession([]))
        svc.get_program_by_id = AsyncMock(return_value=None)
        ok, error = await svc.delete_training_program(uuid4(), uuid4())
        assert ok is None
        assert error == "Training program not found"

    async def test_deletes_everything_and_orphan_requirement(self):
        req_id = str(uuid4())
        db = RecordingSession(
            [
                _one(None),  # no graduates -> hard delete
                _rows([(str(uuid4()),)]),  # enrollment ids
                _rows([(req_id,)]),  # requirement ids on links
                MagicMock(),  # delete RequirementProgress
                MagicMock(),  # delete ProgramEnrollment
                MagicMock(),  # delete ProgramMilestone
                MagicMock(),  # delete ProgramRequirement
                MagicMock(),  # delete ProgramPhase
                _one(None),  # orphan check -> unused
                MagicMock(),  # delete TrainingRequirement
                MagicMock(),  # delete TrainingProgram
            ]
        )
        svc = TrainingProgramService(db)
        svc.get_program_by_id = AsyncMock(
            return_value=SimpleNamespace(id="p", target_position=None, name="P")
        )
        # Nobody in a training seat: see test_training_seat_release.py.
        svc._program_seat_holders = AsyncMock(return_value=[])

        ok, error = await svc.delete_training_program(uuid4(), uuid4())

        assert ok == "deleted"
        assert error is None
        # RequirementProgress, Enrollment, Milestone, ProgramRequirement, Phase,
        # orphan TrainingRequirement, Program = 7 deletes.
        assert db.stmt_types().count("Delete") == 7
        db.commit.assert_awaited_once()

    async def test_preserves_requirements_the_program_does_not_own(self):
        db = RecordingSession(
            [
                _one(None),  # no graduates -> hard delete
                _rows([]),  # enrollment ids
                _rows([]),  # no owned requirement links
                MagicMock(),  # delete ProgramEnrollment
                MagicMock(),  # delete ProgramMilestone
                MagicMock(),  # delete ProgramRequirement
                MagicMock(),  # delete ProgramPhase
                MagicMock(),  # delete TrainingProgram
            ]
        )
        svc = TrainingProgramService(db)
        svc.get_program_by_id = AsyncMock(
            return_value=SimpleNamespace(id="p", target_position=None, name="P")
        )
        # Nobody in a training seat: see test_training_seat_release.py.
        svc._program_seat_holders = AsyncMock(return_value=[])

        ok, error = await svc.delete_training_program(uuid4(), uuid4())

        assert ok == "deleted"
        assert error is None
        assert "program_requirements.owns_requirement IS true" in str(db.statements[2])
        # Enrollment, milestone, link, phase, and program only; the department's
        # non-owned TrainingRequirement is not considered for deletion.
        assert db.stmt_types().count("Delete") == 5
        db.commit.assert_awaited_once()

    async def test_program_with_graduates_is_deactivated_not_deleted(self):
        db = RecordingSession(
            [
                _one(str(uuid4())),  # a COMPLETED enrollment exists
                MagicMock(),  # withdraw in-progress enrollments
            ]
        )
        program = SimpleNamespace(id="p", active=True, target_position=None, name="P")
        svc = TrainingProgramService(db)
        svc.get_program_by_id = AsyncMock(return_value=program)
        svc._program_seat_holders = AsyncMock(return_value=[])

        ok, error = await svc.delete_training_program(uuid4(), uuid4())

        assert ok == "deactivated"
        assert error is None
        assert program.active is False
        # Nothing is deleted: graduates' enrollments and progress are history.
        assert "Delete" not in db.stmt_types()
        assert db.statements[0].compile().params["status_1"] == (
            EnrollmentStatus.COMPLETED
        )
        # Only enrollments still in progress are withdrawn; the graduates'
        # COMPLETED rows are left exactly as they are.
        withdraw = db.statements[1]
        assert type(withdraw).__name__ == "Update"
        params = withdraw.compile().params
        assert params["status"] == EnrollmentStatus.WITHDRAWN
        assert params["status_1"] == [
            EnrollmentStatus.ACTIVE,
            EnrollmentStatus.ON_HOLD,
        ]
        assert params["withdrawal_reason"]
        db.commit.assert_awaited_once()


class TestUpdatePhase:
    async def test_missing_returns_error(self):
        svc = TrainingProgramService(RecordingSession([]))
        svc._get_program_phase = AsyncMock(return_value=None)
        phase, error = await svc.update_program_phase(
            uuid4(), uuid4(), uuid4(), ProgramPhaseUpdate(name="X")
        )
        assert phase is None
        assert error == "Program phase not found"

    async def test_ignores_phase_number_but_sets_others(self):
        phase = SimpleNamespace(
            name="Old",
            description=None,
            phase_number=1,
            requires_manual_advancement=False,
        )
        db = RecordingSession([])
        svc = TrainingProgramService(db)
        svc._get_program_phase = AsyncMock(return_value=phase)
        _, error = await svc.update_program_phase(
            uuid4(),
            uuid4(),
            uuid4(),
            ProgramPhaseUpdate(
                name="New", phase_number=9, requires_manual_advancement=True
            ),
        )
        assert error is None
        assert phase.name == "New"
        assert phase.requires_manual_advancement is True
        assert phase.phase_number == 1  # reorder is a separate operation


class TestReorderPhases:
    async def test_rejects_mismatched_set(self):
        p1 = SimpleNamespace(id=str(uuid4()), phase_number=1)
        db = RecordingSession([_scalars([p1])])
        svc = TrainingProgramService(db)
        phases, error = await svc.reorder_program_phases(uuid4(), uuid4(), [uuid4()])
        assert phases is None
        assert "every phase exactly once" in error

    async def test_renumbers_in_order(self):
        p1 = SimpleNamespace(id=str(uuid4()), phase_number=1)
        p2 = SimpleNamespace(id=str(uuid4()), phase_number=2)
        db = RecordingSession([_scalars([p1, p2])])
        svc = TrainingProgramService(db)
        phases, error = await svc.reorder_program_phases(
            uuid4(), uuid4(), [p2.id, p1.id]
        )
        assert error is None
        assert p2.phase_number == 1
        assert p1.phase_number == 2
        db.commit.assert_awaited_once()


class TestDeletePhase:
    async def test_cleans_up_and_reanchors(self):
        phase_id = str(uuid4())
        phase = SimpleNamespace(id=phase_id, phase_number=1)
        req_id = str(uuid4())
        e1, e2 = str(uuid4()), str(uuid4())
        remaining = SimpleNamespace(
            id=str(uuid4()), phase_number=2, prerequisite_phase_ids=[phase_id]
        )
        db = RecordingSession(
            [
                _rows([(req_id, False)]),  # requirement links on phase
                _rows([]),  # no other phase of the program links it
                _rows([(e1, phase_id), (e2, "other")]),  # enrollments
                MagicMock(),  # delete RequirementProgress
                _scalars([remaining]),  # remaining phases
                MagicMock(),  # update re-anchor
            ]
        )
        svc = TrainingProgramService(db)
        svc._get_program_phase = AsyncMock(return_value=phase)
        svc._recalculate_enrollment_progress = AsyncMock()
        svc._maybe_auto_advance_phase = AsyncMock()

        ok, error = await svc.delete_program_phase(phase_id, uuid4(), uuid4())

        assert ok is True
        assert error is None
        assert phase in db.deleted
        assert "Delete" in db.stmt_types()
        assert "Update" in db.stmt_types()
        # Both enrollments recomputed; only the parked one re-advanced.
        assert svc._recalculate_enrollment_progress.await_count == 2
        assert svc._maybe_auto_advance_phase.await_count == 1
        # The surviving phase no longer points at the phase that just went away
        # — a dangling prerequisite gates nothing but still reads as a real one.
        assert remaining.prerequisite_phase_ids is None


class TestRemoveRequirement:
    async def test_deletes_progress_link_and_orphan(self):
        link = SimpleNamespace(
            id=str(uuid4()), requirement_id=str(uuid4()), owns_requirement=True
        )
        e1 = str(uuid4())
        db = RecordingSession(
            [
                _one(link),  # the link
                _one(None),  # no sibling link in this program
                _rows([(e1,)]),  # program enrollments
                MagicMock(),  # delete RequirementProgress
                _one(None),  # no other program references it -> orphan
                MagicMock(),  # delete TrainingRequirement
            ]
        )
        svc = TrainingProgramService(db)
        svc._recalculate_enrollment_progress = AsyncMock()
        svc._maybe_auto_advance_phase = AsyncMock()

        ok, error = await svc.remove_requirement_from_program(uuid4(), uuid4(), uuid4())

        assert ok is True
        assert error is None
        assert link in db.deleted
        assert db.stmt_types().count("Delete") == 2  # progress rows + orphan req
        svc._recalculate_enrollment_progress.assert_awaited_once()

    async def test_keeps_linked_in_department_requirement(self):
        """
        A requirement linked in from the library belongs to the department, so
        unlinking it drops the link and the progress rows but must leave the
        requirement itself standing — otherwise removing CPR from one recruit
        phase would delete the department's CPR requirement.
        """
        link = SimpleNamespace(
            id=str(uuid4()), requirement_id=str(uuid4()), owns_requirement=False
        )
        db = RecordingSession(
            [
                _one(link),  # the link
                _one(None),  # no sibling link in this program
                _rows([(str(uuid4()),)]),  # program enrollments
                MagicMock(),  # delete RequirementProgress
            ]
        )
        svc = TrainingProgramService(db)
        svc._recalculate_enrollment_progress = AsyncMock()
        svc._maybe_auto_advance_phase = AsyncMock()

        ok, error = await svc.remove_requirement_from_program(uuid4(), uuid4(), uuid4())

        assert ok is True
        assert error is None
        assert link in db.deleted
        # Progress rows only — the requirement itself is never deleted, and the
        # "is it orphaned?" lookup is not even issued (the link, sibling-link
        # and enrollment selects are the only three).
        assert db.stmt_types().count("Delete") == 1
        assert db.stmt_types().count("Select") == 3
        svc._recalculate_enrollment_progress.assert_awaited_once()


class TestRemoveRequirementKeepsSiblingProgress:
    async def test_progress_survives_when_another_phase_still_links_it(self):
        """
        Unlinking one of two links to the same requirement leaves the program
        still tracking it, so the members' progress rows must stay — deleting
        them would silently reset work already signed off.
        """
        link = SimpleNamespace(
            id=str(uuid4()), requirement_id=str(uuid4()), owns_requirement=True
        )
        db = RecordingSession(
            [
                _one(link),  # the link
                _one(SimpleNamespace(id="other-link")),  # a sibling link remains
                _rows([(str(uuid4()),)]),  # program enrollments
            ]
        )
        svc = TrainingProgramService(db)
        svc._recalculate_enrollment_progress = AsyncMock()
        svc._maybe_auto_advance_phase = AsyncMock()

        ok, error = await svc.remove_requirement_from_program(uuid4(), uuid4(), uuid4())

        assert ok is True
        assert error is None
        assert db.stmt_types().count("Delete") == 0


class TestReorderRequirements:
    async def test_sets_sort_order(self):
        a = SimpleNamespace(id=str(uuid4()), sort_order=0)
        b = SimpleNamespace(id=str(uuid4()), sort_order=0)
        db = RecordingSession([_scalars([a, b])])
        svc = TrainingProgramService(db)
        links, error = await svc.reorder_program_requirements(
            uuid4(), uuid4(), [b.id, a.id]
        )
        assert error is None
        assert b.sort_order == 0
        assert a.sort_order == 1

    async def test_rejects_foreign_id(self):
        a = SimpleNamespace(id=str(uuid4()), sort_order=0)
        db = RecordingSession([_scalars([a])])
        svc = TrainingProgramService(db)
        links, error = await svc.reorder_program_requirements(
            uuid4(), uuid4(), [uuid4()]
        )
        assert links is None
        assert "does not belong" in error


class TestMilestones:
    @staticmethod
    def _milestone(**fields):
        from app.models.training import ProgramMilestone

        ms = ProgramMilestone(
            id=str(uuid4()),
            program_id=str(uuid4()),
            name="Old",
            completion_percentage_threshold=50.0,
            item_match_mode="all",
            counts_prior_completions=False,
            notify_member=True,
            **fields,
        )
        ms.items = []
        return ms

    def _service(self, ms, monkeypatch):
        db = RecordingSession([])
        db.rollback = AsyncMock()
        svc = TrainingProgramService(db)
        svc._get_program_milestone = AsyncMock(return_value=ms)
        monkeypatch.setattr(
            "app.services.program_milestones.load_milestones_by_id",
            AsyncMock(return_value=[ms]),
        )
        baseline = AsyncMock(return_value=0)
        monkeypatch.setattr(
            "app.services.program_milestones.baseline_milestone", baseline
        )
        return svc, baseline

    async def test_update(self, monkeypatch):
        # The rewrite of this test (from a SimpleNamespace stand-in) is because
        # the update now loads the milestone's items and writes through
        # apply_updates, which needs a mapped object.
        ms = self._milestone()
        svc, baseline = self._service(ms, monkeypatch)
        _, error = await svc.update_program_milestone(
            uuid4(), uuid4(), uuid4(), ProgramMilestoneUpdate(name="New")
        )
        assert error is None
        assert ms.name == "New"
        # A rename changes no trigger, so nobody is re-baselined.
        baseline.assert_not_awaited()

    async def test_changing_the_percentage_rebaselines(self, monkeypatch):
        ms = self._milestone()
        svc, baseline = self._service(ms, monkeypatch)
        _, error = await svc.update_program_milestone(
            uuid4(),
            uuid4(),
            uuid4(),
            ProgramMilestoneUpdate(completion_percentage_threshold=75.0),
        )
        assert error is None
        baseline.assert_awaited_once_with(svc.db, ms.id)

    async def test_clearing_the_only_trigger_is_refused(self, monkeypatch):
        import pytest

        ms = self._milestone()
        svc, baseline = self._service(ms, monkeypatch)
        with pytest.raises(ValueError, match="needs a percentage"):
            await svc.update_program_milestone(
                uuid4(),
                uuid4(),
                uuid4(),
                ProgramMilestoneUpdate(completion_percentage_threshold=None),
            )
        svc.db.commit.assert_not_awaited()
        baseline.assert_not_awaited()

    async def test_delete_missing(self):
        svc = TrainingProgramService(RecordingSession([]))
        svc._get_program_milestone = AsyncMock(return_value=None)
        ok, error = await svc.delete_program_milestone(uuid4(), uuid4(), uuid4())
        assert ok is False
        assert error == "Program milestone not found"


class TestRecomputeForRequirement:
    async def test_rescales_incomplete_rows_and_skips_completed(self):
        req = SimpleNamespace(
            id=str(uuid4()),
            requirement_type=RequirementType.HOURS,
            required_hours=10,
            required_shifts=None,
            required_calls=None,
            required_courses=None,
        )
        in_progress = SimpleNamespace(
            enrollment_id=str(uuid4()),
            status=RequirementProgressStatus.IN_PROGRESS,
            progress_value=5,
            progress_percentage=0.0,
        )
        done = SimpleNamespace(
            enrollment_id=str(uuid4()),
            status=RequirementProgressStatus.COMPLETED,
            progress_value=10,
            progress_percentage=100.0,
        )
        db = RecordingSession([_scalars([in_progress, done])])
        svc = TrainingProgramService(db)
        svc._recalculate_enrollment_progress = AsyncMock()
        svc._maybe_auto_advance_phase = AsyncMock()

        await svc._recompute_progress_for_requirement(req)

        # 5 of 10 hours -> 50%; completed row untouched.
        assert in_progress.progress_percentage == 50.0
        assert done.progress_percentage == 100.0
        svc._recalculate_enrollment_progress.assert_awaited_once()

    async def test_status_based_requirement_is_noop(self):
        req = SimpleNamespace(
            id=str(uuid4()),
            requirement_type=RequirementType.CERTIFICATION,
            required_hours=None,
            required_shifts=None,
            required_calls=None,
            required_courses=None,
        )
        db = RecordingSession([])
        svc = TrainingProgramService(db)
        await svc._recompute_progress_for_requirement(req)
        assert db.statements == []  # returned before querying
