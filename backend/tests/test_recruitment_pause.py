"""Pausing recruitment on a membership pipeline, and re-opening it.

A pause is a department's decision about applications it has not answered
yet, so most of what is pinned here is what must not happen during one: no
applicant enters the pipeline, none gets the pipeline's own emails, and
re-opening releases exactly the applications the pause was holding — once,
and never one a coordinator has since decided for themselves.
"""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.requests import Request

from app.api.public.forms import get_public_form, submit_public_form
from app.models.forms import (
    FieldType,
    Form,
    FormField,
    FormIntegration,
    FormStatus,
    FormSubmission,
    IntegrationType,
)
from app.models.membership_pipeline import (
    MembershipPipeline,
    ProspectActivityLog,
    ProspectiveMember,
    ProspectStatus,
    ProspectStepProgress,
    StepProgressStatus,
)
from app.schemas.forms import PublicFormSubmissionCreate
from app.services.email_service import EmailService
from app.services.forms_service import FormsService
from app.services.membership_pipeline_service import (
    MembershipPipelineService,
    RecruitmentPausedError,
)
from app.services.recruitment_pause_service import (
    DEFAULT_PAUSE_MESSAGES,
    HELD_SUBMISSION_MESSAGE,
    RecruitmentPauseService,
    _is_application_form,
    public_pause_notice,
)
from app.services.scheduled_tasks import (
    SCHEDULE,
    TASK_INTERVALS_SECONDS,
    TASK_RUNNERS,
)

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
def mail():
    """Both pause emails, recorded; every send succeeds."""
    paused = AsyncMock(return_value=True)
    reopened = AsyncMock(return_value=True)
    with (
        patch.object(EmailService, "send_recruitment_paused_email", paused),
        patch.object(EmailService, "send_recruitment_reopened_email", reopened),
    ):
        yield SimpleNamespace(paused=paused, reopened=reopened)


async def _org(db: AsyncSession) -> str:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone)"
            " VALUES (:id, 'Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"d-{org_id[:8]}"},
    )
    await db.flush()
    return org_id


async def _pipeline(db: AsyncSession, org_id: str, **kwargs) -> str:
    created = await MembershipPipelineService(db).create_pipeline(
        organization_id=org_id, name="P", is_default=True, **kwargs
    )
    return str(created.id)


def _applicant(pipeline_id: str, email: str | None = None) -> dict:
    return {
        "first_name": "App",
        "last_name": "Licant",
        "email": email or f"a-{_uid()[:8]}@example.com",
        "pipeline_id": pipeline_id,
    }


async def _pause(db, pipeline_id, org_id, **kwargs):
    settings = {
        "mode": "hold",
        "freeze_applicants": False,
        "message": None,
        "reopens_at": None,
        "paused_by": None,
    }
    settings.update(kwargs)
    return await RecruitmentPauseService(db).pause(pipeline_id, org_id, **settings)


async def _reopen_and_release(db, pipeline_id, org_id) -> dict:
    service = RecruitmentPauseService(db)
    await service.reopen(pipeline_id, org_id)
    return await service.release_held_applicants(pipeline_id, org_id)


async def _reload(db, prospect_id) -> ProspectiveMember:
    db.expire_all()
    found = await db.execute(
        select(ProspectiveMember).where(ProspectiveMember.id == prospect_id)
    )
    return found.scalar_one()


async def _actions(db, prospect_id) -> list[str]:
    found = await db.execute(
        select(ProspectActivityLog.action).where(
            ProspectActivityLog.prospect_id == prospect_id
        )
    )
    return list(found.scalars().all())


class TestAnApplicationDuringAPause:
    async def test_hold_keeps_it_on_file_and_sends_the_paused_email(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        reopens = datetime.now(timezone.utc) + timedelta(days=30)
        await _pause(db_session, pipeline_id, org_id, reopens_at=reopens)

        prospect = await MembershipPipelineService(db_session).create_prospect(
            org_id, _applicant(pipeline_id)
        )

        assert prospect.status == ProspectStatus.ON_HOLD
        assert prospect.recruitment_hold == "new"
        mail.paused.assert_awaited_once()
        sent = mail.paused.await_args.kwargs
        assert sent["to_email"] == prospect.email
        assert sent["reopen_date"] == reopens.strftime("%B %d, %Y")
        assert "recruitment_paused_notice_sent" in await _actions(
            db_session, prospect.id
        )

    async def test_an_open_pipeline_is_untouched(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)

        prospect = await MembershipPipelineService(db_session).create_prospect(
            org_id, _applicant(pipeline_id)
        )

        assert prospect.status == ProspectStatus.ACTIVE
        assert prospect.recruitment_hold is None
        mail.paused.assert_not_awaited()

    async def test_the_default_pipeline_is_the_one_checked_when_none_is_named(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        data = _applicant(pipeline_id)
        del data["pipeline_id"]

        prospect = await MembershipPipelineService(db_session).create_prospect(
            org_id, data
        )

        assert prospect.recruitment_hold == "new"

    async def test_a_second_application_from_a_held_address_returns_the_first(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        service = MembershipPipelineService(db_session)
        data = _applicant(pipeline_id, "twice@example.com")

        first = await service.create_prospect(org_id, dict(data))
        second = await service.create_prospect(org_id, dict(data))

        assert second.id == first.id
        mail.paused.assert_awaited_once()

    async def test_closed_refuses_the_application(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, mode="closed")

        with pytest.raises(RecruitmentPausedError):
            await MembershipPipelineService(db_session).create_prospect(
                org_id, _applicant(pipeline_id)
            )

        count = await db_session.execute(
            select(ProspectiveMember.id).where(
                ProspectiveMember.organization_id == org_id
            )
        )
        assert count.all() == []
        mail.paused.assert_not_awaited()

    @pytest.mark.parametrize("mode", ["hold", "closed"])
    async def test_an_officer_adding_by_hand_is_not_stopped(
        self, db_session, mail, mode
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, mode=mode)

        prospect = await MembershipPipelineService(db_session).create_prospect(
            org_id, _applicant(pipeline_id), bypass_recruitment_pause=True
        )

        assert prospect.status == ProspectStatus.ACTIVE
        assert prospect.recruitment_hold is None
        mail.paused.assert_not_awaited()

    async def test_a_mail_failure_does_not_lose_the_application(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        mail.paused.side_effect = RuntimeError("smtp down")

        prospect = await MembershipPipelineService(db_session).create_prospect(
            org_id, _applicant(pipeline_id)
        )

        assert (await _reload(db_session, prospect.id)).recruitment_hold == "new"


class TestFreezingApplicantsInProgress:
    async def test_freeze_puts_active_applicants_on_hold(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        service = MembershipPipelineService(db_session)
        moving = (await service.create_prospect(org_id, _applicant(pipeline_id))).id
        rejected = (await service.create_prospect(org_id, _applicant(pipeline_id))).id
        await service.set_prospect_status(rejected, org_id, "rejected")

        status = await _pause(db_session, pipeline_id, org_id, freeze_applicants=True)

        assert status["held_in_progress_count"] == 1
        frozen = await _reload(db_session, moving)
        assert frozen.status == ProspectStatus.ON_HOLD
        assert frozen.recruitment_hold == "in_progress"
        untouched = await _reload(db_session, rejected)
        assert untouched.status == ProspectStatus.REJECTED
        assert untouched.recruitment_hold is None
        # Freezing is silent: the applicant hears when recruitment re-opens.
        mail.paused.assert_not_awaited()

    async def test_without_freeze_they_keep_moving(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        service = MembershipPipelineService(db_session)
        moving = await service.create_prospect(org_id, _applicant(pipeline_id))

        await _pause(db_session, pipeline_id, org_id)

        assert (await _reload(db_session, moving.id)).status == ProspectStatus.ACTIVE

    async def test_pausing_twice_freezes_once(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        service = MembershipPipelineService(db_session)
        moving = await service.create_prospect(org_id, _applicant(pipeline_id))

        await _pause(db_session, pipeline_id, org_id, freeze_applicants=True)
        await _pause(
            db_session, pipeline_id, org_id, freeze_applicants=True, message="Soon"
        )

        changes = [
            a
            for a in await _actions(db_session, moving.id)
            if a == "prospect_status_changed"
        ]
        assert len(changes) == 1


class TestReopening:
    async def test_held_applications_are_released_and_emailed(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        service = MembershipPipelineService(db_session)
        moving = await service.create_prospect(org_id, _applicant(pipeline_id))
        moving_id, moving_email = moving.id, moving.email
        await _pause(db_session, pipeline_id, org_id, freeze_applicants=True)
        arrived = await service.create_prospect(org_id, _applicant(pipeline_id))
        arrived_id, arrived_email = arrived.id, arrived.email

        summary = await _reopen_and_release(db_session, pipeline_id, org_id)

        assert summary == {"released": 2, "emailed": 2, "failed": 0}
        for prospect_id in (moving_id, arrived_id):
            released = await _reload(db_session, prospect_id)
            assert released.status == ProspectStatus.ACTIVE
            assert released.recruitment_hold is None
        assert mail.reopened.await_count == 2
        assert {c.kwargs["to_email"] for c in mail.reopened.await_args_list} == {
            moving_email,
            arrived_email,
        }

    async def test_releasing_twice_emails_once(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        await MembershipPipelineService(db_session).create_prospect(
            org_id, _applicant(pipeline_id)
        )
        await _reopen_and_release(db_session, pipeline_id, org_id)

        again = await RecruitmentPauseService(db_session).release_held_applicants(
            pipeline_id, org_id
        )

        assert again == {"released": 0, "emailed": 0, "failed": 0}
        mail.reopened.assert_awaited_once()

    async def test_nothing_is_released_while_still_paused(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        held = await MembershipPipelineService(db_session).create_prospect(
            org_id, _applicant(pipeline_id)
        )

        summary = await RecruitmentPauseService(db_session).release_held_applicants(
            pipeline_id, org_id
        )

        assert summary["released"] == 0
        assert (await _reload(db_session, held.id)).recruitment_hold == "new"

    async def test_a_coordinators_own_on_hold_is_not_released(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        service = MembershipPipelineService(db_session)
        parked = await service.create_prospect(org_id, _applicant(pipeline_id))
        await service.set_prospect_status(parked.id, org_id, "on_hold")
        await _pause(db_session, pipeline_id, org_id, freeze_applicants=True)

        summary = await _reopen_and_release(db_session, pipeline_id, org_id)

        assert summary["released"] == 0
        assert (await _reload(db_session, parked.id)).status == ProspectStatus.ON_HOLD
        mail.reopened.assert_not_awaited()

    async def test_a_held_applicant_rejected_during_the_pause_stays_rejected(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        service = MembershipPipelineService(db_session)
        held = await service.create_prospect(org_id, _applicant(pipeline_id))
        await service.set_prospect_status(held.id, org_id, "rejected")

        summary = await _reopen_and_release(db_session, pipeline_id, org_id)

        assert summary["released"] == 0
        after = await _reload(db_session, held.id)
        assert after.status == ProspectStatus.REJECTED
        assert after.recruitment_hold is None
        mail.reopened.assert_not_awaited()

    async def test_a_held_duplicate_of_an_active_applicant_stays_on_hold(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        service = MembershipPipelineService(db_session)
        email = "same@example.com"
        held = await service.create_prospect(org_id, _applicant(pipeline_id, email))
        # An officer adds the same person by hand during the pause.
        await service.create_prospect(
            org_id, _applicant(pipeline_id, email), bypass_recruitment_pause=True
        )

        summary = await _reopen_and_release(db_session, pipeline_id, org_id)

        assert summary == {"released": 0, "emailed": 0, "failed": 0}
        after = await _reload(db_session, held.id)
        assert after.status == ProspectStatus.ON_HOLD
        assert after.recruitment_hold is None
        assert "recruitment_release_skipped" in await _actions(db_session, held.id)
        mail.reopened.assert_not_awaited()

    async def test_a_failed_email_still_releases(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        held = await MembershipPipelineService(db_session).create_prospect(
            org_id, _applicant(pipeline_id)
        )
        mail.reopened.side_effect = RuntimeError("smtp down")

        summary = await _reopen_and_release(db_session, pipeline_id, org_id)

        assert summary == {"released": 1, "emailed": 0, "failed": 0}
        assert (await _reload(db_session, held.id)).status == ProspectStatus.ACTIVE

    async def test_a_held_form_application_enters_the_pipeline(self, db_session, mail):
        """The form stage is completed at release, not at submission."""
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        service = MembershipPipelineService(db_session)
        form_step = await service.add_step(
            pipeline_id,
            org_id,
            {"name": "Application", "step_type": "form_submission"},
        )
        review_step = await service.add_step(
            pipeline_id, org_id, {"name": "Review", "step_type": "manual_approval"}
        )
        await _pause(db_session, pipeline_id, org_id)
        form_step_id, review_step_id = form_step.id, review_step.id
        held = await service.create_prospect(org_id, _applicant(pipeline_id))
        held_id = held.id
        assert held.current_step_id == form_step_id
        # What FormsService stores for an applicant it cannot advance.
        progress = (
            await db_session.execute(
                select(ProspectStepProgress).where(
                    ProspectStepProgress.prospect_id == held_id,
                    ProspectStepProgress.step_id == form_step_id,
                )
            )
        ).scalar_one()
        progress.action_result = {"form_submission_id": _uid(), "mapped_data": {}}
        await db_session.commit()

        await _reopen_and_release(db_session, pipeline_id, org_id)

        after = await _reload(db_session, held_id)
        assert after.status == ProspectStatus.ACTIVE
        assert after.current_step_id == review_step_id
        done = (
            await db_session.execute(
                select(ProspectStepProgress.status).where(
                    ProspectStepProgress.prospect_id == held_id,
                    ProspectStepProgress.step_id == form_step_id,
                )
            )
        ).scalar_one()
        assert done == StepProgressStatus.COMPLETED

    async def test_a_held_application_resumed_by_hand_enters_the_pipeline(
        self, db_session, mail
    ):
        """A coordinator takes one applicant off hold during the pause: the
        form stage completes as it would at re-opening, and no "re-opened"
        email goes out, since recruitment has not re-opened."""
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        service = MembershipPipelineService(db_session)
        form_step = await service.add_step(
            pipeline_id,
            org_id,
            {"name": "Application", "step_type": "form_submission"},
        )
        review_step = await service.add_step(
            pipeline_id, org_id, {"name": "Review", "step_type": "manual_approval"}
        )
        await _pause(db_session, pipeline_id, org_id)
        form_step_id, review_step_id = form_step.id, review_step.id
        held = await service.create_prospect(org_id, _applicant(pipeline_id))
        held_id = held.id
        progress = (
            await db_session.execute(
                select(ProspectStepProgress).where(
                    ProspectStepProgress.prospect_id == held_id,
                    ProspectStepProgress.step_id == form_step_id,
                )
            )
        ).scalar_one()
        progress.action_result = {"form_submission_id": _uid(), "mapped_data": {}}
        await db_session.commit()

        await service.set_prospect_status(held_id, org_id, "active")

        after = await _reload(db_session, held_id)
        assert after.status == ProspectStatus.ACTIVE
        assert after.recruitment_hold is None
        assert after.current_step_id == review_step_id
        mail.reopened.assert_not_awaited()


class TestPauseSettings:
    async def test_a_past_reopening_date_is_refused(self, db_session):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)

        with pytest.raises(ValueError, match="in the future"):
            await _pause(
                db_session,
                pipeline_id,
                org_id,
                reopens_at=datetime.now(timezone.utc) - timedelta(hours=1),
            )

    async def test_a_passed_reopening_date_kept_unchanged_can_be_saved(
        self, db_session
    ):
        """The hourly task has not re-opened it yet, and the officer edits the
        message: the screen sends back the date it was given, now past."""
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        row = await db_session.get(MembershipPipeline, pipeline_id)
        passed = (datetime.now(timezone.utc) - timedelta(minutes=20)).replace(
            second=0, microsecond=0
        )
        row.recruitment_reopens_at = passed
        await db_session.commit()

        saved = await _pause(
            db_session,
            pipeline_id,
            org_id,
            message="Back soon.",
            reopens_at=passed,
        )

        assert saved["message"] == "Back soon."
        assert saved["reopens_at"].replace(tzinfo=timezone.utc) == passed

    async def test_a_different_passed_reopening_date_is_still_refused(self, db_session):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        row = await db_session.get(MembershipPipeline, pipeline_id)
        row.recruitment_reopens_at = datetime.now(timezone.utc) - timedelta(hours=1)
        await db_session.commit()

        with pytest.raises(ValueError, match="in the future"):
            await _pause(
                db_session,
                pipeline_id,
                org_id,
                reopens_at=datetime.now(timezone.utc) - timedelta(hours=3),
            )

    async def test_an_unknown_mode_is_refused(self, db_session):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)

        with pytest.raises(ValueError, match="hold"):
            await _pause(db_session, pipeline_id, org_id, mode="maybe")

    async def test_freeze_cannot_change_during_a_pause(self, db_session):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)

        with pytest.raises(ValueError, match="Re-open recruitment first"):
            await _pause(db_session, pipeline_id, org_id, freeze_applicants=True)

    async def test_mode_message_and_date_can_change_during_a_pause(self, db_session):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        first = await _pause(db_session, pipeline_id, org_id)
        reopens = datetime.now(timezone.utc) + timedelta(days=10)

        second = await _pause(
            db_session,
            pipeline_id,
            org_id,
            mode="closed",
            message="  Back in spring.  ",
            reopens_at=reopens,
        )

        assert second["mode"] == "closed"
        assert second["message"] == "Back in spring."
        assert second["effective_message"] == "Back in spring."
        assert second["paused_at"] == first["paused_at"]

    async def test_reopening_an_open_pipeline_is_refused(self, db_session):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)

        with pytest.raises(ValueError, match="not paused"):
            await RecruitmentPauseService(db_session).reopen(pipeline_id, org_id)

    async def test_another_departments_pipeline_is_not_found(self, db_session):
        org_id = await _org(db_session)
        other_org = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        service = RecruitmentPauseService(db_session)

        assert await _pause(db_session, pipeline_id, other_org) is None
        assert await service.status(pipeline_id, other_org) is None
        assert await service.reopen(pipeline_id, other_org) is None
        row = await db_session.get(MembershipPipeline, pipeline_id)
        assert row.recruitment_paused is False

    async def test_the_generic_pipeline_update_cannot_pause(self, db_session):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)

        await MembershipPipelineService(db_session).update_pipeline(
            pipeline_id, org_id, {"recruitment_paused": True, "name": "Renamed"}
        )

        row = await db_session.get(MembershipPipeline, pipeline_id)
        assert row.name == "Renamed"
        assert row.recruitment_paused is False

    async def test_the_built_in_message_follows_the_mode(self, db_session):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, mode="closed")
        row = await db_session.get(MembershipPipeline, pipeline_id)

        notice = public_pause_notice(row)

        assert notice["mode"] == "closed"
        assert notice["message"] == DEFAULT_PAUSE_MESSAGES["closed"]


class TestScheduledReopening:
    async def _due(self, db, pipeline_id, hours: int) -> None:
        row = await db.get(MembershipPipeline, pipeline_id)
        row.recruitment_reopens_at = datetime.now(timezone.utc) + timedelta(hours=hours)
        await db.commit()

    async def test_a_pause_past_its_date_is_reopened_and_released(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        held = await MembershipPipelineService(db_session).create_prospect(
            org_id, _applicant(pipeline_id)
        )
        await self._due(db_session, pipeline_id, hours=-1)

        await RecruitmentPauseService(db_session).process_due(org_id)

        row = await db_session.get(MembershipPipeline, pipeline_id)
        assert row.recruitment_paused is False
        assert row.recruitment_reopens_at is None
        assert (await _reload(db_session, held.id)).status == ProspectStatus.ACTIVE
        mail.reopened.assert_awaited_once()

    async def test_a_pause_before_its_date_is_left(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        await self._due(db_session, pipeline_id, hours=2)

        assert await RecruitmentPauseService(db_session).process_due(org_id) == 0

        row = await db_session.get(MembershipPipeline, pipeline_id)
        assert row.recruitment_paused is True

    async def test_a_pause_with_no_date_waits_for_an_officer(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)

        assert await RecruitmentPauseService(db_session).process_due(org_id) == 0

    async def test_an_interrupted_release_is_finished(self, db_session, mail):
        """Re-opened, but the release never ran: the next pass does it."""
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        held = await MembershipPipelineService(db_session).create_prospect(
            org_id, _applicant(pipeline_id)
        )
        await RecruitmentPauseService(db_session).reopen(pipeline_id, org_id)

        handled = await RecruitmentPauseService(db_session).process_due(org_id)

        assert handled == 1
        assert (await _reload(db_session, held.id)).status == ProspectStatus.ACTIVE

    def test_the_task_is_registered(self):
        name = "membership_recruitment_reopen"
        assert name in SCHEDULE
        assert name in TASK_RUNNERS
        assert TASK_INTERVALS_SECONDS[name] == 3600


async def _age(db, prospect_id, days: int) -> None:
    """Make an application look as if it arrived ``days`` ago."""
    await db.execute(
        text("UPDATE prospective_members SET created_at = :at WHERE id = :id"),
        {"at": datetime.now(timezone.utc) - timedelta(days=days), "id": prospect_id},
    )
    await db.commit()


class TestRetentionOfApplicationsKeptOnFile:
    async def _held(self, db, org_id, pipeline_id, days_old: int) -> str:
        held = await MembershipPipelineService(db).create_prospect(
            org_id, _applicant(pipeline_id)
        )
        held_id = held.id
        await _age(db, held_id, days_old)
        return held_id

    async def test_an_application_past_the_limit_becomes_inactive(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, retention_days=90)
        old_id = await self._held(db_session, org_id, pipeline_id, days_old=91)
        recent_id = await self._held(db_session, org_id, pipeline_id, days_old=89)

        expired = await RecruitmentPauseService(db_session).expire_held_applications(
            org_id
        )

        assert expired == 1
        old = await _reload(db_session, old_id)
        assert old.status == ProspectStatus.INACTIVE
        assert old.recruitment_hold is None
        assert old.inactive_since is not None
        assert old.deactivated_reason == (
            "Kept on file for 90 days while recruitment was paused"
        )
        assert "recruitment_hold_expired" in await _actions(db_session, old_id)
        recent = await _reload(db_session, recent_id)
        assert recent.status == ProspectStatus.ON_HOLD
        assert recent.recruitment_hold == "new"

    async def test_a_second_run_changes_nothing(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, retention_days=30)
        held_id = await self._held(db_session, org_id, pipeline_id, days_old=40)
        service = RecruitmentPauseService(db_session)

        assert await service.expire_held_applications(org_id) == 1
        assert await service.expire_held_applications(org_id) == 0

        actions = await _actions(db_session, held_id)
        assert actions.count("recruitment_hold_expired") == 1

    async def test_with_no_limit_an_application_is_kept(self, db_session, mail):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        held_id = await self._held(db_session, org_id, pipeline_id, days_old=900)
        service = RecruitmentPauseService(db_session)

        assert await service.expire_held_applications(org_id) == 0
        assert await service.warn_expiring_held_applications(org_id) == 0

        assert (await _reload(db_session, held_id)).status == ProspectStatus.ON_HOLD

    async def test_an_applicant_frozen_in_progress_is_never_expired(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        active = await MembershipPipelineService(db_session).create_prospect(
            org_id, _applicant(pipeline_id)
        )
        active_id = active.id
        await _age(db_session, active_id, 400)
        await _pause(
            db_session, pipeline_id, org_id, freeze_applicants=True, retention_days=30
        )

        expired = await RecruitmentPauseService(db_session).expire_held_applications(
            org_id
        )

        assert expired == 0
        frozen = await _reload(db_session, active_id)
        assert frozen.status == ProspectStatus.ON_HOLD
        assert frozen.recruitment_hold == "in_progress"

    async def test_an_expired_application_is_not_released_at_reopening(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, retention_days=30)
        held_id = await self._held(db_session, org_id, pipeline_id, days_old=31)
        await RecruitmentPauseService(db_session).expire_held_applications(org_id)

        summary = await _reopen_and_release(db_session, pipeline_id, org_id)

        assert summary == {"released": 0, "emailed": 0, "failed": 0}
        assert (await _reload(db_session, held_id)).status == ProspectStatus.INACTIVE
        mail.reopened.assert_not_awaited()

    async def test_the_limit_can_be_set_changed_and_cleared_during_a_pause(
        self, db_session
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)

        status = await _pause(db_session, pipeline_id, org_id, retention_days=60)
        assert status["retention_days"] == 60
        status = await _pause(db_session, pipeline_id, org_id, retention_days=120)
        assert status["retention_days"] == 120
        status = await _pause(db_session, pipeline_id, org_id)
        assert status["retention_days"] is None

    @pytest.mark.parametrize("days", [0, 29, 731])
    async def test_a_limit_outside_the_range_is_refused(self, db_session, days):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)

        with pytest.raises(ValueError, match="between 30 and 730 days"):
            await _pause(db_session, pipeline_id, org_id, retention_days=days)

        row = await db_session.get(MembershipPipeline, pipeline_id)
        assert row.recruitment_paused is False


@pytest.fixture
def coordinators():
    """One coordinator who takes email; the send and the bell are recorded."""
    officer = SimpleNamespace(id=_uid(), email="coordinator@example.com")
    send = AsyncMock(return_value=(True, None))
    bell = AsyncMock(return_value=1)
    with (
        patch.object(
            MembershipPipelineService,
            "_withdrawal_notice_recipients",
            AsyncMock(return_value=[officer]),
        ),
        patch(
            "app.services.recruitment_pause_service.recipients_for",
            lambda users, *_: list(users),
        ),
        patch.object(EmailService, "send_email", send),
        patch("app.services.officer_alert_copies.add_in_app_copies", bell),
    ):
        yield SimpleNamespace(send=send, bell=bell)


class TestTheRetentionWarning:
    async def _held(self, db, org_id, pipeline_id, days_old: int) -> str:
        held = await MembershipPipelineService(db).create_prospect(
            org_id, _applicant(pipeline_id)
        )
        held_id = held.id
        await _age(db, held_id, days_old)
        return held_id

    async def test_coordinators_are_told_a_week_before_and_only_once(
        self, db_session, mail, coordinators
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, retention_days=90)
        near_id = await self._held(db_session, org_id, pipeline_id, days_old=85)
        far_id = await self._held(db_session, org_id, pipeline_id, days_old=50)
        service = RecruitmentPauseService(db_session)

        assert await service.warn_expiring_held_applications(org_id) == 1
        assert await service.warn_expiring_held_applications(org_id) == 0

        coordinators.send.assert_awaited_once()
        sent = coordinators.send.await_args.kwargs
        assert sent["to_emails"] == ["coordinator@example.com"]
        assert sent["subject"] == (
            "1 application kept on file will become inactive within 7 days"
        )
        assert "App Licant (P): inactive on" in sent["text_body"]
        warned = "recruitment_hold_expiry_warning_sent"
        assert warned in await _actions(db_session, near_id)
        assert warned not in await _actions(db_session, far_id)
        mail.paused.assert_awaited()
        mail.reopened.assert_not_awaited()

    async def test_a_failed_send_is_tried_again(self, db_session, mail, coordinators):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, retention_days=90)
        held_id = await self._held(db_session, org_id, pipeline_id, days_old=85)
        service = RecruitmentPauseService(db_session)
        coordinators.send.return_value = (False, None)

        assert await service.warn_expiring_held_applications(org_id) == 0
        assert "recruitment_hold_expiry_warning_sent" not in await _actions(
            db_session, held_id
        )

        coordinators.send.return_value = (True, None)
        assert await service.warn_expiring_held_applications(org_id) == 1
        assert coordinators.send.await_count == 2

    async def test_a_lengthened_limit_is_warned_about_again(
        self, db_session, mail, coordinators
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, retention_days=90)
        held_id = await self._held(db_session, org_id, pipeline_id, days_old=85)
        service = RecruitmentPauseService(db_session)
        assert await service.warn_expiring_held_applications(org_id) == 1

        await _pause(db_session, pipeline_id, org_id, retention_days=120)
        assert await service.warn_expiring_held_applications(org_id) == 0
        month_on = datetime.now(timezone.utc) + timedelta(days=30)

        assert await service.warn_expiring_held_applications(org_id, month_on) == 1
        assert await service.warn_expiring_held_applications(org_id, month_on) == 0
        assert coordinators.send.await_count == 2
        warned = "recruitment_hold_expiry_warning_sent"
        assert (await _actions(db_session, held_id)).count(warned) == 2

    async def test_an_application_already_past_the_limit_is_not_warned_about(
        self, db_session, mail, coordinators
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, retention_days=90)
        await self._held(db_session, org_id, pipeline_id, days_old=95)

        warned = await RecruitmentPauseService(
            db_session
        ).warn_expiring_held_applications(org_id)

        assert warned == 0
        coordinators.send.assert_not_awaited()


class TestWhichFormsAreApplicationForms:
    async def _form(self, db, org_id, **kwargs) -> Form:
        form = Form(
            organization_id=org_id,
            name="Join us",
            status=FormStatus.PUBLISHED,
            is_public=True,
            **kwargs,
        )
        db.add(form)
        await db.commit()
        found = await db.execute(select(Form).where(Form.id == form.id))
        return found.scalar_one()

    async def test_an_application_form_reports_its_pipelines_pause(self, db_session):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        form = await self._form(
            db_session, org_id, integration_type=IntegrationType.MEMBERSHIP_INTEREST
        )
        form = (
            await db_session.execute(
                select(Form)
                .where(Form.id == form.id)
                .options(selectinload(Form.integrations))
            )
        ).scalar_one()
        service = RecruitmentPauseService(db_session)

        assert await service.pause_for_form(form) is None
        await _pause(db_session, pipeline_id, org_id)
        paused = await service.pause_for_form(form)

        assert paused is not None
        assert str(paused.id) == pipeline_id

    def test_any_other_form_is_not_an_application_form(self):
        plain = SimpleNamespace(integration_type=None, integrations=[])
        other = SimpleNamespace(
            integration_type=IntegrationType.EVENT_REQUEST.value, integrations=[]
        )

        assert _is_application_form(plain) is False
        assert _is_application_form(other) is False

    def test_a_switched_off_integration_is_not_an_application_form(self):
        row = FormIntegration(
            integration_type=IntegrationType.MEMBERSHIP_INTEREST, is_active=False
        )
        form = SimpleNamespace(
            integration_type=IntegrationType.MEMBERSHIP_INTEREST.value,
            integrations=[row],
        )

        assert _is_application_form(form) is False
        row.is_active = True
        assert _is_application_form(form) is True


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/public/v1/forms/x/submit",
            "headers": [(b"user-agent", b"pytest")],
            "client": ("203.0.113.9", 50000),
        }
    )


class TestThePublicApplicationForm:
    """The form endpoints, against real rows."""

    async def _application_form(self, db, org_id) -> str:
        form = Form(
            id=_uid(),
            organization_id=org_id,
            name="Join us",
            status=FormStatus.PUBLISHED,
            is_public=True,
            require_authentication=False,
            integration_type=IntegrationType.MEMBERSHIP_INTEREST,
        )
        db.add(form)
        for order, (label, kind) in enumerate(
            [
                ("First Name", FieldType.TEXT),
                ("Last Name", FieldType.TEXT),
                ("Email", FieldType.EMAIL),
            ]
        ):
            db.add(
                FormField(
                    id=_uid(),
                    form_id=form.id,
                    label=label,
                    field_type=kind,
                    required=True,
                    sort_order=order,
                )
            )
        await db.commit()
        return form.public_slug

    async def _answers(self, db, slug) -> dict:
        form = await FormsService(db).get_form_by_slug(slug)
        values = {
            "First Name": "Alex",
            "Last Name": "Johnson",
            "Email": "alex@example.com",
        }
        return {str(f.id): values[f.label] for f in form.fields}

    async def _submit(self, db, slug):
        return await submit_public_form(
            slug=slug,
            submission=PublicFormSubmissionCreate(data=await self._answers(db, slug)),
            request=_request(),
            db=db,
            current_user=None,
        )

    async def test_an_open_form_carries_no_notice(self, db_session, mail):
        org_id = await _org(db_session)
        await _pipeline(db_session, org_id)
        slug = await self._application_form(db_session, org_id)

        shown = await get_public_form(slug=slug, db=db_session)
        result = await self._submit(db_session, slug)

        assert shown.recruitment_pause is None
        assert result.message == "Thank you for your submission!"

    async def test_hold_shows_the_notice_and_keeps_the_application(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, message="Back in spring.")
        slug = await self._application_form(db_session, org_id)

        shown = await get_public_form(slug=slug, db=db_session)
        result = await self._submit(db_session, slug)

        assert shown.recruitment_pause is not None
        assert shown.recruitment_pause.mode == "hold"
        assert shown.recruitment_pause.message == "Back in spring."
        assert result.message == HELD_SUBMISSION_MESSAGE
        held = (
            await db_session.execute(
                select(ProspectiveMember).where(
                    ProspectiveMember.organization_id == org_id
                )
            )
        ).scalar_one()
        assert held.status == ProspectStatus.ON_HOLD
        assert held.recruitment_hold == "new"
        mail.paused.assert_awaited_once()

    async def test_closed_refuses_the_submission_and_stores_nothing(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, mode="closed")
        slug = await self._application_form(db_session, org_id)

        shown = await get_public_form(slug=slug, db=db_session)
        with pytest.raises(HTTPException) as refused:
            await self._submit(db_session, slug)

        assert shown.recruitment_pause.mode == "closed"
        assert refused.value.status_code == 409
        assert refused.value.detail == DEFAULT_PAUSE_MESSAGES["closed"]
        stored = await db_session.scalar(
            select(func.count())
            .select_from(FormSubmission)
            .where(FormSubmission.organization_id == org_id)
        )
        assert stored == 0

    async def test_a_form_that_is_not_an_application_is_unaffected(
        self, db_session, mail
    ):
        org_id = await _org(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id, mode="closed")
        form = Form(
            id=_uid(),
            organization_id=org_id,
            name="Feedback",
            status=FormStatus.PUBLISHED,
            is_public=True,
        )
        db_session.add(form)
        await db_session.commit()

        shown = await get_public_form(slug=form.public_slug, db=db_session)

        assert shown.recruitment_pause is None
