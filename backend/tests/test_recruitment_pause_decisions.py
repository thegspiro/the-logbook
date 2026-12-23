"""Owner decisions on recruitment pauses and the forms that feed a pipeline.

MP2-46: a released application is marked "starting" until its entry work
commits, and the hourly task finishes one that was interrupted. MP2-47: a
closed pipeline refuses a signed-in member's application, and keeps one that
lost the race. MP2-48: a stale pause screen changes nothing. FORM2-38 and
FORM2-39: a form a pipeline uses cannot be archived, and an equipment
assignment that succeeded cannot be run again.
"""

from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select

from app.api.v1.endpoints.forms import submit_form
from app.api.v1.endpoints.membership_pipeline import pause_recruitment
from app.models.forms import (
    Form,
    FormStatus,
    FormSubmission,
    IntegrationType,
)
from app.models.membership_pipeline import (
    ProspectiveMember,
    ProspectStatus,
    ProspectStepProgress,
    StepProgressStatus,
)
from app.models.user import User, UserStatus
from app.schemas.forms import FormSubmissionCreate
from app.schemas.membership_pipeline import RecruitmentPauseRequest
from app.services.forms_service import FormsService
from app.services.membership_pipeline_service import MembershipPipelineService
from app.services.recruitment_pause_service import (
    DEFAULT_PAUSE_MESSAGES,
    PauseStateChangedError,
    RecruitmentPauseService,
)
from tests.test_recruitment_pause import (
    TestThePublicApplicationForm as _ApplicationForm,
)
from tests.test_recruitment_pause import (
    _actions,
    _applicant,
    _org,
    _pause,
    _pipeline,
    _reload,
    _reopen_and_release,
    _uid,
    mail,
)

pytestmark = [pytest.mark.integration]

__all__ = ["mail"]

COMPLETE_STEP = (
    "app.services.membership_pipeline_service.MembershipPipelineService.complete_step"
)


async def _member(db, org_id) -> User:
    user = User(
        id=_uid(),
        organization_id=org_id,
        username=f"m-{_uid()[:8]}",
        email=f"m-{_uid()[:8]}@example.com",
        first_name="Pat",
        last_name="Member",
        status=UserStatus.ACTIVE,
    )
    db.add(user)
    await db.commit()
    return user


async def _held_form_application(db, *, freeze=False):
    """A paused pipeline holding one application with its answers stored."""
    org_id = await _org(db)
    pipeline_id = await _pipeline(db, org_id)
    service = MembershipPipelineService(db)
    form_step = await service.add_step(
        pipeline_id, org_id, {"name": "Application", "step_type": "form_submission"}
    )
    review = await service.add_step(
        pipeline_id, org_id, {"name": "Review", "step_type": "manual_approval"}
    )
    form_step_id, review_id = str(form_step.id), str(review.id)
    await _pause(db, pipeline_id, org_id, freeze_applicants=freeze)
    held = await service.create_prospect(org_id, _applicant(pipeline_id))
    held_id = str(held.id)
    progress = (
        await db.execute(
            select(ProspectStepProgress).where(
                ProspectStepProgress.prospect_id == held_id,
                ProspectStepProgress.step_id == form_step_id,
            )
        )
    ).scalar_one()
    progress.action_result = {"form_submission_id": _uid(), "mapped_data": {}}
    await db.commit()
    return org_id, pipeline_id, held_id, form_step_id, review_id


async def _form_step_status(db, prospect_id, step_id):
    return await db.scalar(
        select(ProspectStepProgress.status).where(
            ProspectStepProgress.prospect_id == prospect_id,
            ProspectStepProgress.step_id == step_id,
        )
    )


class TestAReleasedApplicationIsAlwaysStarted:
    async def test_a_failed_start_is_finished_by_the_hourly_task(
        self, db_session, mail
    ):
        org_id, pipeline_id, held_id, form_step_id, review_id = (
            await _held_form_application(db_session)
        )
        with patch(COMPLETE_STEP, AsyncMock(side_effect=RuntimeError("worker died"))):
            await _reopen_and_release(db_session, pipeline_id, org_id)

        between = await _reload(db_session, held_id)
        assert between.status == ProspectStatus.ACTIVE
        assert between.recruitment_hold == "starting"
        assert str(between.current_step_id) == form_step_id

        handled = await RecruitmentPauseService(db_session).process_due(org_id)

        after = await _reload(db_session, held_id)
        assert handled == 1
        assert str(after.current_step_id) == review_id
        assert after.recruitment_hold is None
        assert (
            await _form_step_status(db_session, held_id, form_step_id)
            == StepProgressStatus.COMPLETED
        )
        mail.reopened.assert_awaited_once()

    async def test_the_marker_is_gone_once_it_has_started(self, db_session, mail):
        org_id, pipeline_id, held_id, _, review_id = await _held_form_application(
            db_session
        )

        await _reopen_and_release(db_session, pipeline_id, org_id)

        after = await _reload(db_session, held_id)
        assert after.recruitment_hold is None
        assert str(after.current_step_id) == review_id
        assert await RecruitmentPauseService(db_session).process_due(org_id) == 0
        assert (await _actions(db_session, held_id)).count("step_completed") == 1

    async def _resume(self, service, through, prospect_id, org_id):
        if through == "status":
            return await service.set_prospect_status(prospect_id, org_id, "active")
        return await service.update_prospect(
            prospect_id, org_id, {"status": ProspectStatus.ACTIVE}
        )

    @pytest.mark.parametrize("through", ["status", "update"])
    async def test_one_resumed_by_hand_is_finished_too(self, db_session, mail, through):
        """The pipeline is still paused: the task does not wait for it."""
        org_id, _, held_id, _, review_id = await _held_form_application(db_session)
        service = MembershipPipelineService(db_session)
        with patch(COMPLETE_STEP, AsyncMock(side_effect=RuntimeError("worker died"))):
            with pytest.raises(RuntimeError):
                await self._resume(service, through, held_id, org_id)
        await db_session.rollback()

        await RecruitmentPauseService(db_session).process_due(org_id)

        after = await _reload(db_session, held_id)
        assert str(after.current_step_id) == review_id
        assert after.recruitment_hold is None
        mail.reopened.assert_not_awaited()

    async def test_an_application_on_any_other_first_stage_is_marked_done(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        held = await MembershipPipelineService(db_session).create_prospect(
            org_id, _applicant(pipeline_id)
        )
        held_id = str(held.id)

        await _reopen_and_release(db_session, pipeline_id, org_id)

        assert (await _reload(db_session, held_id)).recruitment_hold is None

    async def test_a_stage_a_coordinator_completes_is_not_started_again(
        self, db_session, mail
    ):
        org_id, pipeline_id, held_id, form_step_id, review_id = (
            await _held_form_application(db_session)
        )
        with patch(COMPLETE_STEP, AsyncMock(side_effect=RuntimeError("worker died"))):
            await _reopen_and_release(db_session, pipeline_id, org_id)
        await MembershipPipelineService(db_session).complete_step(
            held_id, org_id, form_step_id, completed_by=None
        )

        assert await RecruitmentPauseService(db_session).process_due(org_id) == 0
        after = await _reload(db_session, held_id)
        assert str(after.current_step_id) == review_id
        assert after.recruitment_hold is None

    async def test_a_new_freeze_holds_it_as_a_new_application(self, db_session, mail):
        org_id, pipeline_id, held_id, _, review_id = await _held_form_application(
            db_session
        )
        with patch(COMPLETE_STEP, AsyncMock(side_effect=RuntimeError("worker died"))):
            await _reopen_and_release(db_session, pipeline_id, org_id)
        await _pause(db_session, pipeline_id, org_id, freeze_applicants=True)
        assert (await _reload(db_session, held_id)).recruitment_hold == "new"

        await _reopen_and_release(db_session, pipeline_id, org_id)

        after = await _reload(db_session, held_id)
        assert str(after.current_step_id) == review_id


# The public form's own tests hold the helpers that build and fill one.
_forms = _ApplicationForm()


class TestAClosedPipelineAndItsForm:
    async def _signed_in(self, db, slug, member):
        form = await FormsService(db).get_form_by_slug(slug)
        return await submit_form(
            form_id=form.id,
            submission=FormSubmissionCreate(data=await _forms._answers(db, slug)),
            db=db,
            current_user=member,
        )

    async def _stored(self, db, org_id) -> int:
        return await db.scalar(
            select(func.count())
            .select_from(FormSubmission)
            .where(FormSubmission.organization_id == org_id)
        )

    async def test_a_signed_in_application_is_refused_and_not_stored(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        member = await _member(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, mode="closed")
        slug = await _forms._application_form(db_session, org_id)

        with pytest.raises(HTTPException) as refused:
            await self._signed_in(db_session, slug, member)

        assert refused.value.status_code == 409
        assert refused.value.detail == DEFAULT_PAUSE_MESSAGES["closed"]
        assert await self._stored(db_session, org_id) == 0

    async def test_a_signed_in_application_is_held_when_the_form_stays_open(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        member = await _member(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, mode="hold")
        slug = await _forms._application_form(db_session, org_id)

        await self._signed_in(db_session, slug, member)

        assert await self._stored(db_session, org_id) == 1

    async def test_one_that_loses_the_race_is_held_for_a_coordinator(
        self, db_session, mail
    ):
        """The form was open when it was checked, and closed by the insert."""
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, mode="closed")
        slug = await _forms._application_form(db_session, org_id)

        with patch.object(
            RecruitmentPauseService, "pause_for_form", AsyncMock(return_value=None)
        ):
            await _forms._submit(db_session, slug)

        kept = (
            await db_session.execute(
                select(ProspectiveMember).where(
                    ProspectiveMember.organization_id == org_id
                )
            )
        ).scalar_one()
        assert kept.status == ProspectStatus.ON_HOLD
        assert kept.recruitment_hold == "new"
        mail.paused.assert_awaited_once()


class TestAStalePauseScreen:
    async def test_saving_a_pause_another_officer_ended_changes_nothing(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, freeze_applicants=True)
        await RecruitmentPauseService(db_session).reopen(pipeline_id, org_id)

        with pytest.raises(PauseStateChangedError, match="re-opened recruitment"):
            await _pause(
                db_session,
                pipeline_id,
                org_id,
                freeze_applicants=True,
                expect_paused=True,
            )

        status = await RecruitmentPauseService(db_session).status(pipeline_id, org_id)
        assert status["paused"] is False

    async def test_pausing_a_pipeline_already_paused_is_refused(self, db_session):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, message="Theirs")

        with pytest.raises(PauseStateChangedError, match="paused recruitment"):
            await _pause(
                db_session, pipeline_id, org_id, message="Mine", expect_paused=False
            )

        status = await RecruitmentPauseService(db_session).status(pipeline_id, org_id)
        assert status["message"] == "Theirs"

    async def test_the_endpoint_answers_409(self, db_session):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        member = await _member(db_session, org_id)

        with pytest.raises(HTTPException) as refused:
            await pause_recruitment(
                pipeline_id=pipeline_id,
                data=RecruitmentPauseRequest(expect_paused=True),
                db=db_session,
                current_user=member,
            )

        assert refused.value.status_code == 409


class TestAFormAPipelineUsesCannotBeArchived:
    @pytest.mark.parametrize(
        ("step_type", "key"),
        [
            ("form_submission", "form_id"),
            ("follow_up_form", "follow_up_form_id"),
        ],
    )
    @pytest.mark.parametrize("through", ["archive", "patch"])
    async def test_it_is_refused_and_stays_published(
        self, db_session, step_type, key, through
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        form = Form(
            id=_uid(),
            organization_id=org_id,
            name="Application",
            status=FormStatus.PUBLISHED,
        )
        db_session.add(form)
        await db_session.commit()
        form_id = form.id
        await MembershipPipelineService(db_session).add_step(
            pipeline_id,
            org_id,
            {"name": "Paperwork", "step_type": step_type, "config": {key: form_id}},
        )

        service = FormsService(db_session)
        if through == "archive":
            result, error = await service.archive_form(form_id, org_id)
        else:
            result, error = await service.update_form(
                form_id, org_id, {"status": "archived"}
            )

        assert result is None
        assert "cannot be archived" in error
        assert "Paperwork" in error
        status = await db_session.scalar(select(Form.status).where(Form.id == form_id))
        assert status == FormStatus.PUBLISHED

    async def test_a_form_no_stage_uses_is_archived(self, db_session):
        org_id = await _org(db_session)
        form = Form(
            id=_uid(),
            organization_id=org_id,
            name="Survey",
            status=FormStatus.PUBLISHED,
        )
        db_session.add(form)
        await db_session.commit()

        archived, error = await FormsService(db_session).archive_form(form.id, org_id)

        assert error is None
        assert archived.status == FormStatus.ARCHIVED


class TestReprocessingAnEquipmentAssignment:
    async def _submission(self, db, result) -> tuple[str, str]:
        org_id = await _org(db)
        form = Form(
            id=_uid(),
            organization_id=org_id,
            name="Gear",
            status=FormStatus.PUBLISHED,
            integration_type=IntegrationType.EQUIPMENT_ASSIGNMENT,
        )
        db.add(form)
        await db.flush()
        submission = FormSubmission(
            id=_uid(),
            organization_id=org_id,
            form_id=form.id,
            data={},
            integration_processed=True,
            integration_result=result,
        )
        db.add(submission)
        await db.commit()
        return org_id, str(submission.id)

    async def test_one_that_succeeded_is_refused_and_keeps_its_result(self, db_session):
        result = {"equipment_assignment": {"success": True, "assignment_id": "a-1"}}
        org_id, submission_id = await self._submission(db_session, result)

        with patch.object(
            FormsService,
            "_process_equipment_assignment",
            AsyncMock(return_value={"success": True}),
        ) as assign:
            _, error = await FormsService(db_session).reprocess_submission_integrations(
                submission_id, org_id
            )

        assert error == FormsService.ALREADY_ASSIGNED_ERROR
        assign.assert_not_awaited()
        db_session.expire_all()
        stored = await db_session.scalar(
            select(FormSubmission.integration_result).where(
                FormSubmission.id == submission_id
            )
        )
        assert stored == result

    async def test_one_that_failed_can_be_tried_again(self, db_session):
        org_id, submission_id = await self._submission(
            db_session, {"equipment_assignment": {"success": False, "error": "x"}}
        )

        with patch.object(
            FormsService,
            "_process_equipment_assignment",
            AsyncMock(return_value={"success": True}),
        ):
            submission, error = await FormsService(
                db_session
            ).reprocess_submission_integrations(submission_id, org_id)

        assert error is None
        assert submission.integration_result["equipment_assignment"]["success"] is True
