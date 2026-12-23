"""
What releasing a shift report does, whichever way it is released.

A report reaches its trainee when it is approved: filed straight to approved,
submitted from a draft where the department has no review step, or approved by a
reviewer. Only the first told the training officers about a poor shift, and a
submitted draft did not tell the trainee either.
"""

import uuid
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints import shift_completion as endpoint
from app.models.notification import NotificationLog
from app.models.training import (
    ProgramEnrollment,
    ProgramRequirement,
    RequirementFrequency,
    RequirementProgress,
    RequirementType,
    TrainingProgram,
    TrainingRequirement,
)
from app.models.user import User
from app.schemas.shift_completion import TraineeAcknowledgment
from app.services.shift_completion_service import ShiftCompletionService
from app.services.training_module_config_service import TrainingModuleConfigService

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def dept(db_session: AsyncSession):
    """A filing officer, a trainee and a training officer who filed nothing."""
    ids = SimpleNamespace(
        org=_uid(),
        officer=_uid(),
        trainee=_uid(),
        training_officer=_uid(),
        chief=_uid(),
    )
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Test FD', 'fire_department', :slug, 'America/New_York')"
        ),
        {"id": ids.org, "slug": f"test-{ids.org[:8]}"},
    )
    for uid in (ids.officer, ids.trainee, ids.training_officer, ids.chief):
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES "
                "(:id, :org, :un, 'A', 'B', :em, 'hashed', 'active')"
            ),
            {"id": uid, "org": ids.org, "un": uid[:12], "em": f"{uid}@t.io"},
        )
    position = _uid()
    await db_session.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions) "
            "VALUES (:id, :org, 'Training Officer', 'training_officer', '[]')"
        ),
        {"id": position, "org": ids.org},
    )
    await db_session.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:user, :pos)"),
        {"user": ids.training_officer, "pos": position},
    )
    await db_session.flush()
    return ids


async def _report(db_session, dept, status, **fields):
    service = ShiftCompletionService(db_session)
    report = await service.create_report(
        organization_id=uuid.UUID(dept.org),
        officer_id=uuid.UUID(dept.officer),
        trainee_id=dept.trainee,
        shift_date=date.today() - timedelta(days=1),
        hours_on_shift=12.0,
        review_status=status,
        **fields,
    )
    return service, report


async def _subjects(db_session, user_id):
    rows = await db_session.scalars(
        select(NotificationLog.subject).where(NotificationLog.recipient_id == user_id)
    )
    return list(rows.all())


class TestEveryReleaseSendsTheSameNotices:
    async def test_a_submitted_draft_tells_the_trainee_and_the_training_officer(
        self, db_session, dept
    ):
        service, report = await _report(db_session, dept, "draft", performance_rating=1)
        assert await _subjects(db_session, dept.trainee) == []

        await service.update_report(
            report.id,
            uuid.UUID(dept.org),
            dept.officer,
            {"review_status": "approved"},
        )

        assert await _subjects(db_session, dept.trainee) == [
            "Shift report ready for review"
        ]
        followups = await _subjects(db_session, dept.training_officer)
        assert len(followups) == 1
        assert followups[0].startswith("Trainee follow-up needed")

    async def test_an_approved_review_tells_the_training_officer(
        self, db_session, dept
    ):
        service, report = await _report(
            db_session, dept, "pending_review", areas_for_improvement="Hose work"
        )

        await service.review_report(
            report.id, uuid.UUID(dept.org), dept.chief, "approved"
        )

        followups = await _subjects(db_session, dept.training_officer)
        assert len(followups) == 1
        assert followups[0].startswith("Trainee follow-up needed")

    async def test_the_alert_follows_what_the_reviewer_left_in(self, db_session, dept):
        service, report = await _report(
            db_session, dept, "pending_review", areas_for_improvement="Hose work"
        )

        await service.review_report(
            report.id,
            uuid.UUID(dept.org),
            dept.chief,
            "approved",
            redact_fields=["areas_for_improvement"],
        )

        assert await _subjects(db_session, dept.training_officer) == []

    async def test_the_reviewer_who_released_it_is_not_alerted(self, db_session, dept):
        service, report = await _report(
            db_session, dept, "pending_review", performance_rating=1
        )

        await service.review_report(
            report.id, uuid.UUID(dept.org), dept.training_officer, "approved"
        )

        assert await _subjects(db_session, dept.trainee) == [
            "Shift report ready for review"
        ]
        assert await _subjects(db_session, dept.training_officer) == []

    async def test_a_draft_going_to_review_tells_nobody_yet(self, db_session, dept):
        config = await TrainingModuleConfigService(db_session).get_config(dept.org)
        config.report_review_required = True
        await db_session.flush()
        service, report = await _report(db_session, dept, "draft", performance_rating=1)

        await service.update_report(
            report.id,
            uuid.UUID(dept.org),
            dept.officer,
            {"review_status": "approved"},
        )

        assert await _subjects(db_session, dept.trainee) == []
        assert await _subjects(db_session, dept.training_officer) == []


class TestFlagging:
    async def test_the_officers_words_survive_and_the_notice_opens_the_report(
        self, db_session, dept
    ):
        service, report = await _report(
            db_session, dept, "pending_review", areas_for_improvement="Hose work"
        )

        await service.review_report(
            report.id,
            uuid.UUID(dept.org),
            dept.chief,
            "flagged",
            reviewer_notes="Say which hose evolution",
            redact_fields=["areas_for_improvement"],
        )

        stored = await service.get_report(report.id, uuid.UUID(dept.org))
        assert stored.areas_for_improvement == "Hose work"
        urls = await db_session.scalars(
            select(NotificationLog.action_url).where(
                NotificationLog.recipient_id == dept.officer
            )
        )
        assert list(urls) == [f"/scheduling?tab=shift-reports&report={report.id}"]


class TestBatchSaysWhyMembersWereSkipped:
    async def test_the_reason_comes_back_once(self, db_session, dept):
        result = await ShiftCompletionService(db_session).batch_create_reports(
            organization_id=uuid.UUID(dept.org),
            officer_id=uuid.UUID(dept.officer),
            shift_id=None,
            shift_date=date.today() - timedelta(days=1),
            hours_on_shift=12.0,
            calls_responded=0,
            call_types=None,
            officer_narrative=None,
            crew_member_ids=[dept.officer, dept.trainee],
            trainee_evaluations=None,
        )

        assert result["created"] == 1
        assert result["skipped"] == 1
        assert result["skip_reasons"] == [
            "You can't write a shift report about yourself"
        ]


class TestAcknowledging:
    async def test_the_answer_hides_what_the_report_hides(self, db_session, dept):
        service, report = await _report(
            db_session, dept, "pending_review", officer_narrative="Froze at the door"
        )
        await service.review_report(
            report.id,
            uuid.UUID(dept.org),
            dept.training_officer,
            "approved",
            reviewer_notes="Watch this one",
        )
        config = await TrainingModuleConfigService(db_session).get_config(dept.org)
        config.show_officer_narrative = False
        await db_session.flush()
        trainee = await db_session.get(User, dept.trainee)

        answer = await endpoint.acknowledge_report(
            report_id=report.id,
            ack=TraineeAcknowledgment(trainee_comments="Understood"),
            db=db_session,
            current_user=trainee,
        )

        assert answer.trainee_acknowledged is True
        assert answer.reviewer_notes is None
        assert answer.officer_narrative is None
        stored = await service.get_report(report.id, uuid.UUID(dept.org))
        assert stored.reviewer_notes == "Watch this one"
        assert stored.officer_narrative == "Froze at the door"


class TestSubmitAllDrafts:
    async def test_the_total_is_the_callers_own_drafts(self, db_session, dept):
        await _report(db_session, dept, "draft")
        await ShiftCompletionService(db_session).create_report(
            organization_id=uuid.UUID(dept.org),
            officer_id=uuid.UUID(dept.training_officer),
            trainee_id=dept.trainee,
            shift_date=date.today() - timedelta(days=2),
            hours_on_shift=12.0,
            review_status="draft",
        )
        officer = await db_session.get(User, dept.officer)
        position = _uid()
        await db_session.execute(
            text(
                "INSERT INTO positions (id, organization_id, name, slug, permissions) "
                "VALUES (:id, :org, 'Captain', 'captain', "
                "'[\"training.manage\"]')"
            ),
            {"id": position, "org": dept.org},
        )
        await db_session.execute(
            text(
                "INSERT INTO user_positions (user_id, position_id) "
                "VALUES (:user, :pos)"
            ),
            {"user": dept.officer, "pos": position},
        )
        await db_session.refresh(officer, ["positions"])

        result = await endpoint.submit_all_drafts(db=db_session, current_user=officer)

        assert result == {"submitted": 1, "total": 1}


class TestCallsWithNoTypeRecorded:
    async def _progress(self, db_session, dept, required_call_types):
        program = TrainingProgram(organization_id=dept.org, name="Probationary")
        requirement = TrainingRequirement(
            organization_id=dept.org,
            name="Calls",
            requirement_type=RequirementType.CALLS,
            frequency=RequirementFrequency.ONE_TIME,
            required_calls=10,
            required_call_types=required_call_types,
        )
        db_session.add_all([program, requirement])
        await db_session.flush()
        enrollment = ProgramEnrollment(
            organization_id=dept.org, user_id=dept.trainee, program_id=program.id
        )
        db_session.add_all(
            [
                enrollment,
                ProgramRequirement(
                    program_id=program.id, requirement_id=requirement.id
                ),
            ]
        )
        await db_session.flush()
        progress = RequirementProgress(
            enrollment_id=enrollment.id, requirement_id=requirement.id
        )
        db_session.add(progress)
        await db_session.flush()
        return progress

    async def test_they_do_not_count_toward_named_call_types(self, db_session, dept):
        progress = await self._progress(db_session, dept, ["ems"])

        await _report(db_session, dept, "approved", calls_responded=4)

        await db_session.refresh(progress)
        assert (progress.progress_value or 0) == 0

    async def test_they_count_where_any_call_does(self, db_session, dept):
        progress = await self._progress(db_session, dept, None)

        await _report(db_session, dept, "approved", calls_responded=4)

        await db_session.refresh(progress)
        assert progress.progress_value == 4
