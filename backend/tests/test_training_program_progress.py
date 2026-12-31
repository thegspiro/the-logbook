"""
Tests for training enrollment progress rollup
(app/services/training_program_service.py :: _recalculate_enrollment_progress).

The overall enrollment percentage is the average of its *required* items'
progress, and the enrollment auto-completes (with a notification) once that
average reaches 100%. Uses a recording fake session so the issued UPDATE
statements can be counted. DB mocked; no MySQL.
"""

from datetime import date, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from sqlalchemy.engine import CursorResult

from app.models.training import (
    EnrollmentStatus,
    RequirementProgressStatus,
    RequirementType,
)
from app.services.training_program_service import (
    RequirementProgressUpdate,
    TrainingProgramService,
)
from tests.clearance_support import _training_clears_nobody

__all__ = ["_training_clears_nobody"]

pytestmark = pytest.mark.usefixtures("_training_clears_nobody")


@pytest.fixture(autouse=True)
def _department_today(monkeypatch):
    """The service asks the org for its date and zone; answer with UTC so the
    date.today()-relative fixtures here keep meaning what they say."""
    from zoneinfo import ZoneInfo

    monkeypatch.setattr(
        "app.services.training_program_service.resolve_org_today",
        AsyncMock(return_value=date.today()),
    )
    monkeypatch.setattr(
        "app.services.training_program_service.resolve_scheduling_timezone",
        AsyncMock(return_value=ZoneInfo("UTC")),
    )
    # enroll_member takes the department's enrollment lock first; these
    # mocked sessions answer a fixed list of queries, and the lock is covered
    # on a real database by test_program_enrollment_race.py.
    monkeypatch.setattr(
        "app.services.training_program_service.lock_organization_scope",
        AsyncMock(),
    )


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


def _scalars(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    r.scalars.return_value.first.return_value = items[0] if items else None
    return r


class RecordingSession:
    """Minimal async session that returns queued results and records the
    SQL statement objects passed to execute (so UPDATEs can be counted)."""

    def __init__(self, results):
        self._results = list(results)
        self.statements = []
        self.added = []
        self.commit = AsyncMock()
        self.refresh = AsyncMock()
        self.flush = AsyncMock()

    def add(self, obj):
        self.added.append(obj)

    async def execute(self, statement, *args, **kwargs):
        # Compile every statement before answering it. A mocked session never
        # touches the ORM otherwise, and some construction errors — notably a
        # join with no inferable ON clause — surface only at compile time, so
        # without this the suite happily passes queries that 500 in production.
        str(statement)
        self.statements.append(statement)
        return self._results.pop(0) if self._results else MagicMock()

    def update_count(self):
        return sum(1 for s in self.statements if type(s).__name__ == "Update")


def _enrollment(status=EnrollmentStatus.ACTIVE, percentage=0.0):
    return SimpleNamespace(
        id="enr-1",
        organization_id="org-1",
        program_id="prog-1",
        status=status,
        user_id="u1",
        progress_percentage=percentage,
    )


def _prog(pct, requirement_id=None):
    return SimpleNamespace(
        progress_percentage=pct,
        requirement_id=requirement_id or f"req-{pct}",
    )


def _required(*requirement_ids):
    """The id set returned by get_required_requirement_ids()."""
    return _scalars(list(requirement_ids))


class TestRecalculateEnrollmentProgress:
    async def test_missing_enrollment_is_noop(self):
        db = RecordingSession([_one(None)])
        await TrainingProgramService(db)._recalculate_enrollment_progress("enr-1")
        assert db.update_count() == 0
        db.commit.assert_not_awaited()

    async def test_program_without_required_items_is_noop(self):
        db = RecordingSession([_one(_enrollment()), _required()])
        await TrainingProgramService(db)._recalculate_enrollment_progress("enr-1")
        assert db.update_count() == 0

    async def test_no_required_progress_is_noop(self):
        db = RecordingSession([_one(_enrollment()), _required("r1"), _scalars([])])
        await TrainingProgramService(db)._recalculate_enrollment_progress("enr-1")
        assert db.update_count() == 0

    async def test_partial_progress_updates_without_completing(self):
        # Average of 40 and 60 = 50 -> one UPDATE (percentage), no completion.
        db = RecordingSession(
            [
                _one(_enrollment()),
                _required("r1", "r2"),
                _scalars([_prog(40.0, "r1"), _prog(60.0, "r2")]),
                MagicMock(),  # update percentage
                _scalars([]),  # milestone check: enrollment reload
            ]
        )
        await TrainingProgramService(db)._recalculate_enrollment_progress("enr-1")
        assert db.update_count() == 1
        db.commit.assert_awaited()

    async def test_a_requirement_linked_twice_counts_once(self):
        # Same requirement in two phases: two progress rows at 100 and 0 must
        # not average to 50 — the requirement is one item, and its best standing
        # is what counts.
        db = RecordingSession(
            [
                _one(_enrollment()),
                _required("r1", "r2"),
                _scalars([_prog(100.0, "r1"), _prog(0.0, "r1"), _prog(100.0, "r2")]),
                MagicMock(),  # update percentage
                MagicMock(spec=CursorResult, rowcount=1),  # claim: status=completed
                _scalars([]),  # milestone check: enrollment reload
                _one(None),  # program fetch (notification path)
            ]
        )
        await TrainingProgramService(db)._recalculate_enrollment_progress("enr-1")
        assert db.update_count() == 2

    async def test_completion_marks_and_notifies_when_newly_complete(self, monkeypatch):
        # Average 100 from a not-yet-completed enrollment -> two UPDATEs
        # (percentage + status) and a completion notification.
        program = SimpleNamespace(id="prog-1", name="FF1", organization_id=str(uuid4()))
        svc = TrainingProgramService(
            RecordingSession(
                [
                    _one(_enrollment(status=EnrollmentStatus.ACTIVE)),
                    _required("r1", "r2"),
                    _scalars([_prog(100.0, "r1"), _prog(100.0, "r2")]),
                    MagicMock(),  # update percentage
                    MagicMock(spec=CursorResult, rowcount=1),  # claim: status=completed
                    _scalars([]),  # milestone check: enrollment reload
                    _one(program),  # program fetch
                    _one(SimpleNamespace(id="u1")),  # user fetch
                ]
            )
        )
        notify = AsyncMock()
        monkeypatch.setattr(svc, "_notify_program_completion", notify)
        monkeypatch.setattr(svc, "_handle_evoc_completion", AsyncMock())
        await svc._recalculate_enrollment_progress("enr-1")
        assert svc.db.update_count() == 2
        notify.assert_awaited_once()

    async def test_already_completed_does_not_renotify(self, monkeypatch):
        # Average 100 but enrollment was already COMPLETED -> no notification.
        svc = TrainingProgramService(
            RecordingSession(
                [
                    _one(
                        _enrollment(status=EnrollmentStatus.COMPLETED, percentage=100.0)
                    ),
                    _required("r1"),
                    _scalars([_prog(100.0, "r1")]),
                    MagicMock(),
                    MagicMock(),
                ]
            )
        )
        notify = AsyncMock()
        monkeypatch.setattr(svc, "_notify_program_completion", notify)
        await svc._recalculate_enrollment_progress("enr-1")
        notify.assert_not_awaited()


class TestMilestoneNotifications:
    """The rollup hands the enrollment to the milestone evaluator
    (app/services/program_milestones.py, covered by
    test_program_milestones.py) whenever the enrollment was running.

    It used to compare the old and new percentage itself; milestones can now
    wait on courses and tests, which reach a member without the percentage
    moving, so the evaluator decides and the rollup only says when to ask.
    """

    async def test_active_enrollment_is_evaluated_including_completion(
        self, monkeypatch
    ):
        svc = TrainingProgramService(
            RecordingSession(
                [
                    _one(_enrollment(percentage=20.0)),
                    _required("r1", "r2"),
                    _scalars([_prog(100.0, "r1"), _prog(20.0, "r2")]),
                    MagicMock(),  # update percentage -> 60
                ]
            )
        )
        evaluate = AsyncMock(return_value=1)
        monkeypatch.setattr(
            "app.services.program_milestones.process_enrollments", evaluate
        )
        await svc._recalculate_enrollment_progress("enr-1")
        evaluate.assert_awaited_once_with(svc.db, ["enr-1"], any_status=True)

    async def test_progress_that_does_not_advance_is_still_evaluated(self, monkeypatch):
        svc = TrainingProgramService(
            RecordingSession(
                [
                    _one(_enrollment(percentage=60.0)),
                    _required("r1", "r2"),
                    _scalars([_prog(100.0, "r1"), _prog(20.0, "r2")]),
                    MagicMock(),  # update percentage -> 60, unchanged
                ]
            )
        )
        evaluate = AsyncMock(return_value=0)
        monkeypatch.setattr(
            "app.services.program_milestones.process_enrollments", evaluate
        )
        await svc._recalculate_enrollment_progress("enr-1")
        evaluate.assert_awaited_once_with(svc.db, ["enr-1"], any_status=True)

    async def test_enrollment_that_was_not_running_is_not_evaluated(self, monkeypatch):
        svc = TrainingProgramService(
            RecordingSession(
                [
                    _one(_enrollment(status=EnrollmentStatus.WITHDRAWN)),
                    _required("r1", "r2"),
                    _scalars([_prog(100.0, "r1"), _prog(20.0, "r2")]),
                    MagicMock(),
                ]
            )
        )
        evaluate = AsyncMock(return_value=0)
        monkeypatch.setattr(
            "app.services.program_milestones.process_enrollments", evaluate
        )
        await svc._recalculate_enrollment_progress("enr-1")
        evaluate.assert_not_awaited()

    async def test_evaluator_failure_does_not_undo_progress(self, monkeypatch):
        db = RecordingSession(
            [
                _one(_enrollment(percentage=20.0)),
                _required("r1", "r2"),
                _scalars([_prog(100.0, "r1"), _prog(20.0, "r2")]),
                MagicMock(),
            ]
        )
        db.rollback = AsyncMock()
        svc = TrainingProgramService(db)
        monkeypatch.setattr(
            "app.services.program_milestones.process_enrollments",
            AsyncMock(side_effect=RuntimeError("mail down")),
        )
        await svc._recalculate_enrollment_progress("enr-1")
        db.commit.assert_awaited()
        assert db.update_count() == 1


class TestUpdateRequirementProgressAuth:
    """A member may only update their own progress; officers (can_manage) or
    system callers (no acting_user_id) may update anyone's."""

    def _progress(self, owner="owner"):
        return SimpleNamespace(
            id="p1",
            enrollment_id="enr-1",
            requirement_id="req-1",
            enrollment=SimpleNamespace(user_id=owner, program_id="prog-1"),
            updated_at=None,
        )

    def _db_with(self, progress):
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=progress))
        )
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        return db

    async def test_member_cannot_update_others_progress(self):
        svc = TrainingProgramService(self._db_with(self._progress(owner="owner")))
        out, err = await svc.update_requirement_progress(
            progress_id="p1",
            organization_id="org-1",
            updates=RequirementProgressUpdate(),
            acting_user_id="attacker",
            can_manage=False,
        )
        assert out is None
        assert "not authorized" in err

    async def test_member_can_update_own_progress(self, monkeypatch):
        svc = TrainingProgramService(self._db_with(self._progress(owner="me")))
        monkeypatch.setattr(svc, "_recalculate_enrollment_progress", AsyncMock())
        out, err = await svc.update_requirement_progress(
            progress_id="p1",
            organization_id="org-1",
            updates=RequirementProgressUpdate(),
            acting_user_id="me",
            can_manage=False,
        )
        assert err is None
        assert out is not None

    async def test_manager_can_update_any_progress(self, monkeypatch):
        svc = TrainingProgramService(self._db_with(self._progress(owner="owner")))
        monkeypatch.setattr(svc, "_recalculate_enrollment_progress", AsyncMock())
        _, err = await svc.update_requirement_progress(
            progress_id="p1",
            organization_id="org-1",
            updates=RequirementProgressUpdate(),
            acting_user_id="officer",
            can_manage=True,
        )
        assert err is None

    async def test_system_call_without_acting_user_allowed(self, monkeypatch):
        svc = TrainingProgramService(self._db_with(self._progress(owner="owner")))
        monkeypatch.setattr(svc, "_recalculate_enrollment_progress", AsyncMock())
        _, err = await svc.update_requirement_progress(
            progress_id="p1",
            organization_id="org-1",
            updates=RequirementProgressUpdate(),
        )
        assert err is None


class TestEnrollmentProgressRows:
    """Enrollment tracks one progress row per requirement, not per link."""

    async def test_a_requirement_in_two_phases_gets_one_progress_row(self, monkeypatch):
        from app.models.training import RequirementProgress
        from app.schemas.training_program import ProgramEnrollmentCreate

        shared_id = str(uuid4())
        program = SimpleNamespace(
            id=str(uuid4()),
            organization_id="org-1",
            structure_type="flexible",
            phases=[],
            time_limit_days=None,
            recert_enabled=False,
            active=True,
        )
        links = [
            SimpleNamespace(requirement_id=shared_id),
            SimpleNamespace(requirement_id=shared_id),  # same item, second phase
            SimpleNamespace(requirement_id=str(uuid4())),
        ]
        db = RecordingSession(
            [
                _one(program),  # get_program_by_id
                _one(SimpleNamespace(id="u1", deleted_at=None, status="active")),
                _scalars([]),  # no existing active or on-hold enrollment
                _one(program),  # get_program_requirements -> get_program_by_id
                _scalars(links),  # the program's requirement links
            ]
        )
        svc = TrainingProgramService(db)
        monkeypatch.setattr(svc, "_notify_enrollment", AsyncMock())
        monkeypatch.setattr(
            "app.services.training_program_service.lock_organization_scope",
            AsyncMock(),
        )
        monkeypatch.setattr(
            "app.services.training_program_service.resolve_org_today",
            AsyncMock(return_value=date(2026, 12, 1)),
        )

        enrollment, error = await svc.enroll_member(
            ProgramEnrollmentCreate(user_id=uuid4(), program_id=uuid4()),
            uuid4(),
        )

        assert error is None
        rows = [o for o in db.added if isinstance(o, RequirementProgress)]
        assert len({str(r.requirement_id) for r in rows}) == len(rows) == 2


class TestAddRequirementBackfill:
    """Adding a requirement to a program must backfill progress rows for
    in-progress enrollments, or the new requirement is never counted and a
    member can be/stay marked complete without it."""

    async def test_backfills_progress_for_active_enrollments(self):
        from app.models.training import RequirementProgress
        from app.schemas.training_program import ProgramRequirementCreate

        program = SimpleNamespace(id=str(uuid4()), organization_id="org-1")
        requirement = SimpleNamespace(id=str(uuid4()))
        e1, e2 = str(uuid4()), str(uuid4())

        db = RecordingSession(
            [
                _one(program),  # get_program_by_id
                _one(requirement),  # TrainingRequirement lookup
                _one(None),  # duplicate check
                MagicMock(all=MagicMock(return_value=[(e1,), (e2,)])),  # enrollments
                _scalars([]),  # none already track this requirement
            ]
        )
        svc = TrainingProgramService(db)
        svc._recalculate_enrollment_progress = AsyncMock()

        req_id = uuid4()
        data = ProgramRequirementCreate(
            program_id=uuid4(), requirement_id=req_id, is_required=True
        )
        result, error = await svc.add_requirement_to_program(data, uuid4())

        assert error is None
        progress_added = [o for o in db.added if isinstance(o, RequirementProgress)]
        assert {p.enrollment_id for p in progress_added} == {e1, e2}
        assert all(p.requirement_id == req_id for p in progress_added)
        # Each affected enrollment is recomputed so the new requirement counts.
        assert svc._recalculate_enrollment_progress.await_count == 2

    async def test_can_waive_it_for_members_already_enrolled(self):
        """An officer adding a requirement for future enrollees only must not
        strand the current ones: a missing row for a required requirement
        blocks phase advancement, so each gets a recorded waiver instead."""
        from app.models.training import RequirementProgress, RequirementProgressStatus
        from app.schemas.training_program import ProgramRequirementCreate

        program = SimpleNamespace(id=str(uuid4()), organization_id="org-1")
        e1, e2 = str(uuid4()), str(uuid4())
        db = RecordingSession(
            [
                _one(program),
                _one(SimpleNamespace(id=str(uuid4()))),
                _one(None),
                MagicMock(all=MagicMock(return_value=[(e1,), (e2,)])),
                _scalars([]),
            ]
        )
        svc = TrainingProgramService(db)
        svc._recalculate_enrollment_progress = AsyncMock()

        data = ProgramRequirementCreate(
            program_id=uuid4(),
            requirement_id=uuid4(),
            apply_to_current_enrollments=False,
        )
        _, error = await svc.add_requirement_to_program(
            data, uuid4(), acting_user_id="officer-1"
        )

        assert error is None
        rows = [o for o in db.added if isinstance(o, RequirementProgress)]
        assert {r.enrollment_id for r in rows} == {e1, e2}
        for row in rows:
            assert row.status == RequirementProgressStatus.WAIVED
            assert row.progress_percentage == 100.0
            assert row.verified_by == "officer-1"
            assert row.completed_at is not None

    async def test_applies_to_current_enrollees_by_default(self):
        from app.schemas.training_program import ProgramRequirementCreate

        data = ProgramRequirementCreate(program_id=uuid4(), requirement_id=uuid4())
        assert data.apply_to_current_enrollments is True

    async def test_link_defaults_to_not_owning_the_requirement(self):
        """
        The endpoint always receives an id that already exists, so ownership is
        opt-in: unless the caller says it just created the requirement, the link
        must not put it up for deletion on unlink.
        """
        from app.models.training import ProgramRequirement
        from app.schemas.training_program import ProgramRequirementCreate

        program = SimpleNamespace(id=str(uuid4()), organization_id="org-1")
        db = RecordingSession(
            [
                _one(program),  # get_program_by_id
                _one(SimpleNamespace(id=str(uuid4()))),  # TrainingRequirement lookup
                _one(None),  # duplicate check
                MagicMock(all=MagicMock(return_value=[])),  # no enrollments
                _scalars([]),  # nothing already tracking it
            ]
        )
        svc = TrainingProgramService(db)
        svc._recalculate_enrollment_progress = AsyncMock()

        data = ProgramRequirementCreate(program_id=uuid4(), requirement_id=uuid4())
        _, error = await svc.add_requirement_to_program(data, uuid4())

        assert error is None
        links = [o for o in db.added if isinstance(o, ProgramRequirement)]
        assert len(links) == 1
        assert links[0].owns_requirement is False

    async def test_link_records_ownership_when_caller_created_it(self):
        from app.models.training import ProgramRequirement
        from app.schemas.training_program import ProgramRequirementCreate

        program = SimpleNamespace(id=str(uuid4()), organization_id="org-1")
        db = RecordingSession(
            [
                _one(program),
                _one(SimpleNamespace(id=str(uuid4()))),
                _one(None),
                MagicMock(all=MagicMock(return_value=[])),
            ]
        )
        svc = TrainingProgramService(db)
        svc._recalculate_enrollment_progress = AsyncMock()

        data = ProgramRequirementCreate(
            program_id=uuid4(), requirement_id=uuid4(), owns_requirement=True
        )
        _, error = await svc.add_requirement_to_program(data, uuid4())

        assert error is None
        links = [o for o in db.added if isinstance(o, ProgramRequirement)]
        assert links[0].owns_requirement is True


if __name__ == "__main__":  # pragma: no cover
    import pytest

    raise SystemExit(pytest.main([__file__, "-v"]))


class TestRevertedRequirementPercentage:
    """A requirement pushed back to in-progress must stop being worth 100%.

    The satisfied branches pin `progress_percentage` to 100. Reverting to
    in-progress cleared `completed_at` but left the percentage, so the row kept
    counting as fully done in the rollup — which averages per-requirement
    percentages — while the completed-*count* correctly excluded it. The seeded
    demo showed exactly that: "7 of 13 requirements complete" beside 65%, with
    one officer-verified requirement reading 100% over "0 / 3 steps".
    """

    @staticmethod
    def _progress(requirement, *, value=0.0, notes=None):
        return SimpleNamespace(
            requirement=requirement,
            progress_value=value,
            progress_notes=notes,
        )

    def test_status_only_requirement_is_worth_nothing_again(self):
        requirement = SimpleNamespace(
            requirement_type=RequirementType.SKILLS_EVALUATION,
            required_hours=None,
            required_shifts=None,
            required_calls=None,
            required_courses=None,
            checklist_items=[],
        )
        assert (
            TrainingProgramService._derived_percentage(self._progress(requirement))
            == 0.0
        )

    def test_numeric_requirement_keeps_the_hours_actually_logged(self):
        requirement = SimpleNamespace(
            requirement_type=RequirementType.HOURS,
            required_hours=8,
            required_shifts=None,
            required_calls=None,
            required_courses=None,
            checklist_items=[],
        )
        assert (
            TrainingProgramService._derived_percentage(
                self._progress(requirement, value=6)
            )
            == 75.0
        )

    def test_numeric_requirement_is_capped_at_a_hundred(self):
        requirement = SimpleNamespace(
            requirement_type=RequirementType.HOURS,
            required_hours=8,
            required_shifts=None,
            required_calls=None,
            required_courses=None,
            checklist_items=[],
        )
        assert (
            TrainingProgramService._derived_percentage(
                self._progress(requirement, value=99)
            )
            == 100.0
        )

    def test_checklist_keeps_the_steps_already_ticked(self):
        requirement = SimpleNamespace(
            requirement_type=RequirementType.CHECKLIST,
            required_hours=None,
            required_shifts=None,
            required_calls=None,
            required_courses=None,
            checklist_items=[
                {"id": "a", "text": "One", "member_visible": True},
                {"id": "b", "text": "Two", "member_visible": True},
                {"id": "c", "text": "Three", "member_visible": True},
                {"id": "d", "text": "Four", "member_visible": False},
            ],
        )
        pct = TrainingProgramService._derived_percentage(
            self._progress(requirement, notes={"checklist_done": ["a", "b", "c"]})
        )
        assert round(pct) == 75

    def test_missing_requirement_does_not_raise(self):
        assert (
            TrainingProgramService._derived_percentage(
                SimpleNamespace(requirement=None, progress_value=5, progress_notes=None)
            )
            == 0.0
        )


class TestEnrollmentResponseCarriesItsProgram:
    """The dashboard names each pipeline from the enrollment's nested program.

    `get_member_enrollments` eager-loads the relationship, but the response
    schema had no field to put it in, so it was dropped on the way out: the
    dashboard's training card printed the literal word "Program" for every
    enrollment — two identical rows for a member on two pipelines — and the
    member training print-out showed an em dash in the same place.
    """

    def test_program_is_declared_on_the_enrollment_response(self):
        from app.schemas.training_program import ProgramEnrollmentResponse

        assert "program" in ProgramEnrollmentResponse.model_fields

    def test_a_loaded_program_survives_serialization(self):
        from datetime import datetime, timezone
        from uuid import uuid4

        from app.schemas.training_program import ProgramEnrollmentResponse

        now = datetime.now(timezone.utc)
        program_id = uuid4()
        body = ProgramEnrollmentResponse.model_validate(
            {
                "id": uuid4(),
                "user_id": uuid4(),
                "program_id": program_id,
                "enrolled_at": now,
                "progress_percentage": 57.7,
                "status": "active",
                "deadline_warning_sent": False,
                "created_at": now,
                "updated_at": now,
                "program": {
                    "id": program_id,
                    "organization_id": uuid4(),
                    "name": "Probationary Firefighter Pipeline",
                    "description": "Phased progression with officer sign-off.",
                    "active": True,
                    "created_at": now,
                    "updated_at": now,
                },
            }
        )

        assert body.program is not None
        assert body.program.name == "Probationary Firefighter Pipeline"

    def test_an_enrollment_without_a_loaded_program_still_validates(self):
        """Not every caller eager-loads it; the field must stay optional."""
        from datetime import datetime, timezone
        from uuid import uuid4

        from app.schemas.training_program import ProgramEnrollmentResponse

        now = datetime.now(timezone.utc)
        body = ProgramEnrollmentResponse.model_validate(
            {
                "id": uuid4(),
                "user_id": uuid4(),
                "program_id": uuid4(),
                "enrolled_at": now,
                "progress_percentage": 0.0,
                "status": "active",
                "deadline_warning_sent": False,
                "created_at": now,
                "updated_at": now,
            }
        )

        assert body.program is None


class TestEnrollmentQueriesLoadTheNestedProgramme:
    """Every query whose rows reach ProgramEnrollmentResponse must load it.

    Declaring `program` on that response made it a serialization-time read, so
    a query that does not eager-load it lazy-loads mid-await and the endpoint
    answers 500 (MissingGreenlet) rather than anything a caller can act on.
    `get_program_enrollments` was exactly that, and 500'd the program detail
    view's Enrollments tab.
    """

    def test_every_enrollment_query_selects_the_program_relationship(self):
        import inspect as _inspect
        import re

        from app.services.training_program_service import TrainingProgramService

        # Methods that return ProgramEnrollment rows to the API layer.
        returning = [
            "get_member_enrollments",
            "get_program_enrollments",
            "get_enrollment_by_id",
        ]
        for name in returning:
            source = _inspect.getsource(getattr(TrainingProgramService, name))
            assert re.search(
                r"selectinload\(\s*ProgramEnrollment\.program\s*\)", source
            ), (
                f"{name} returns enrollments that are serialized with the nested "
                "programme; without selectinload(ProgramEnrollment.program) it "
                "lazy-loads mid-await and the endpoint answers 500"
            )

    def test_every_mutation_path_loads_the_programme_before_returning(self):
        """Writes return the enrollment too, and their queries do not eager-load.

        Each of these fetches the row plainly (or creates it) and then commits;
        `Session.refresh()` does not load a relationship that was never loaded,
        so the nested programme has to be filled in explicitly before the row
        reaches ProgramEnrollmentResponse. Withdrawal was the reported case —
        it committed the withdrawal and then answered 500.
        """
        import inspect as _inspect

        from app.services.training_program_service import TrainingProgramService

        mutating = [
            "enroll_member",
            "reset_enrollment_progress",
            "withdraw_enrollment",
            "reopen_enrollment",
            "advance_enrollment_phase",
        ]
        for name in mutating:
            source = _inspect.getsource(getattr(TrainingProgramService, name))
            assert "_ensure_program_loaded" in source, (
                f"{name} returns an enrollment that is serialized with the "
                "nested programme; without _ensure_program_loaded it lazy-loads "
                "after the commit and the caller gets a 500 for a write that "
                "actually succeeded"
            )

    def test_the_loader_is_a_no_op_for_a_non_orm_stand_in(self):
        """Unit tests pass mocks through these methods; they must not blow up."""
        from types import SimpleNamespace
        from unittest.mock import AsyncMock

        from app.services.training_program_service import TrainingProgramService

        db = SimpleNamespace(refresh=AsyncMock())
        service = TrainingProgramService(db)
        import asyncio

        asyncio.run(service._ensure_program_loaded(SimpleNamespace(id="x")))
        db.refresh.assert_not_awaited()


class TestNullProgressPercentage:
    """A row whose percentage was never written must not crash a value update."""

    async def test_value_update_of_a_row_with_no_percentage(self, monkeypatch):
        progress = SimpleNamespace(
            id="p1",
            enrollment_id="enr-1",
            requirement_id="req-1",
            enrollment=SimpleNamespace(
                user_id="owner",
                program_id="prog-1",
                program=SimpleNamespace(organization_id="org-1"),
                enrolled_at=None,
                target_completion_date=None,
            ),
            requirement=SimpleNamespace(
                id="req-1", requirement_type=RequirementType.CERTIFICATION
            ),
            status=RequirementProgressStatus.IN_PROGRESS,
            progress_percentage=None,
            progress_value=0,
            progress_notes=None,
            completed_at=None,
            updated_at=None,
        )
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=progress))
        )
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        svc = TrainingProgramService(db)
        monkeypatch.setattr(svc, "_is_linked_row", AsyncMock(return_value=False))
        monkeypatch.setattr(svc, "_recalculate_enrollment_progress", AsyncMock())
        monkeypatch.setattr(
            "app.services.training_program_service.fetch_user_waivers",
            AsyncMock(return_value=[]),
        )
        monkeypatch.setattr(
            "app.services.training_program_service.resolve_scheduling_timezone",
            AsyncMock(return_value=timezone.utc),
        )

        out, err = await svc.update_requirement_progress(
            progress_id="p1",
            organization_id="org-1",
            updates=RequirementProgressUpdate(progress_value=1),
            can_manage=True,
        )

        assert err is None
        assert out is progress
        assert progress.status == RequirementProgressStatus.IN_PROGRESS


class TestCreditedHoursStartTheRequirement:
    """A requirement with hours on it has been started.

    Finalizing a class credits hours without naming a status, and the row kept
    "Not started", which the member's page printed beside "12 / 16 hrs".
    """

    @staticmethod
    async def _credit(monkeypatch, hours, *, status=None):
        progress = SimpleNamespace(
            id="p1",
            enrollment_id="enr-1",
            requirement_id="req-1",
            enrollment=SimpleNamespace(
                user_id="owner",
                program_id="prog-1",
                program=SimpleNamespace(organization_id="org-1"),
                enrolled_at=None,
                target_completion_date=None,
            ),
            requirement=SimpleNamespace(
                id="req-1",
                requirement_type=RequirementType.HOURS,
                required_hours=16,
            ),
            status=RequirementProgressStatus.NOT_STARTED,
            progress_percentage=0.0,
            progress_value=0,
            progress_notes=None,
            started_at=None,
            completed_at=None,
            updated_at=None,
        )
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(progress))
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        service = TrainingProgramService(db)
        service._recalculate_enrollment_progress = AsyncMock()
        service._maybe_auto_advance_phase = AsyncMock()
        monkeypatch.setattr(
            "app.services.training_program_service.fetch_user_waivers",
            AsyncMock(return_value=[]),
        )
        _, error = await service.update_requirement_progress(
            progress_id=uuid4(),
            organization_id=uuid4(),
            updates=RequirementProgressUpdate(progress_value=hours, status=status),
        )
        assert error is None
        return progress

    async def test_partial_hours_read_in_progress(self, monkeypatch):
        progress = await self._credit(monkeypatch, 4)
        assert progress.status == RequirementProgressStatus.IN_PROGRESS
        assert progress.started_at is not None
        assert progress.progress_percentage == 25.0

    async def test_no_hours_still_reads_not_started(self, monkeypatch):
        progress = await self._credit(monkeypatch, 0)
        assert progress.status == RequirementProgressStatus.NOT_STARTED
        assert progress.started_at is None

    async def test_an_officers_own_status_stands(self, monkeypatch):
        progress = await self._credit(monkeypatch, 4, status="not_started")
        assert progress.status == RequirementProgressStatus.NOT_STARTED

    async def test_full_hours_complete_it(self, monkeypatch):
        progress = await self._credit(monkeypatch, 16)
        assert progress.status == RequirementProgressStatus.COMPLETED
