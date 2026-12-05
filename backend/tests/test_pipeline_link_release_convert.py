"""Races and missed steps in linking events, releasing a pause, and converting.

Each of these passed every test that runs one request at a time:

* Linking an event checked for a duplicate and then inserted. A second link
  landing between the two hit ``idx_prospect_event_link_unique`` at commit
  and answered 500, and a meeting stage's automatic link failed the advance
  that made it.
* Releasing a pause checked the flag once, before the first applicant, so an
  officer pausing again mid-release had the rest released into a paused
  pipeline.
* An application read the pause flag with a plain SELECT, which under
  REPEATABLE READ can miss a pause committed after its first read.
* The manual Convert finished the applicant's stage in every sense but the
  record: the stage stayed in progress on a closed application.
* Taking a held new application off hold through the generic update cleared
  the hold but never did the entry work the dedicated status change does.
"""

import inspect
import re
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.dialects import mysql
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import Select

from app.models.event import Event, EventType
from app.models.membership_pipeline import (
    ProspectEventLink,
    ProspectiveMember,
    ProspectStatus,
    ProspectStepProgress,
    StepProgressStatus,
)
from app.services.email_service import EmailService
from app.services.membership_pipeline_service import MembershipPipelineService
from app.services.recruitment_pause_service import RecruitmentPauseService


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


async def _pipeline(db: AsyncSession, org_id: str, **kwargs) -> str:
    created = await MembershipPipelineService(db).create_pipeline(
        organization_id=org_id, name="P", is_default=True, **kwargs
    )
    return str(created.id)


def _applicant(pipeline_id: str) -> dict:
    return {
        "first_name": "App",
        "last_name": "Licant",
        "email": f"a-{_uid()[:8]}@example.com",
        "pipeline_id": pipeline_id,
    }


async def _pause(db: AsyncSession, pipeline_id: str, org_id: str) -> None:
    await RecruitmentPauseService(db).pause(
        pipeline_id,
        org_id,
        mode="hold",
        freeze_applicants=False,
        message=None,
        reopens_at=None,
        paused_by=None,
    )


async def _reload(db: AsyncSession, prospect_id: str) -> ProspectiveMember:
    db.expire_all()
    found = await db.execute(
        select(ProspectiveMember).where(ProspectiveMember.id == prospect_id)
    )
    return found.scalar_one()


async def _event(db: AsyncSession, org_id: str, title: str = "Business") -> str:
    start = datetime.now(timezone.utc) + timedelta(days=3)
    event = Event(
        id=_uid(),
        organization_id=org_id,
        title=title,
        event_type=EventType.BUSINESS_MEETING,
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
    )
    db.add(event)
    await db.flush()
    return str(event.id)


def _is_link_precheck(statement) -> bool:
    """The unlocked duplicate check, not the locking re-check after a clash."""
    return (
        isinstance(statement, Select)
        and statement._for_update_arg is None
        and any(
            getattr(f, "name", None) == ProspectEventLink.__tablename__
            for f in statement.get_final_froms()
        )
    )


def _link_lands_after_the_check(db: AsyncSession, prospect_id: str, event_id: str):
    """Commit a duplicate link just after the service's duplicate check runs,
    which is what a concurrent request does when it wins the race."""
    real_execute = db.execute
    state = {"done": False}

    async def execute(statement, *args, **kwargs):
        result = await real_execute(statement, *args, **kwargs)
        if not state["done"] and _is_link_precheck(statement):
            state["done"] = True
            await real_execute(
                text(
                    "INSERT INTO prospect_event_links (id, prospect_id, event_id)"
                    " VALUES (:id, :p, :e)"
                ),
                {"id": _uid(), "p": prospect_id, "e": event_id},
            )
        return result

    return patch.object(db, "execute", side_effect=execute)


async def _link_count(db: AsyncSession, prospect_id: str) -> int:
    return (
        await db.execute(
            select(func.count())
            .select_from(ProspectEventLink)
            .where(ProspectEventLink.prospect_id == prospect_id)
        )
    ).scalar_one()


@pytest.mark.integration
class TestLinkingAnEventTwiceAtOnce:
    async def test_the_loser_gets_a_400_message_not_an_integrity_error(
        self, db_session: AsyncSession, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        svc = MembershipPipelineService(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        prospect = await svc.create_prospect(org_id, _applicant(pipeline_id))
        prospect_id = str(prospect.id)
        event_id = await _event(db_session, org_id)
        other_event_id = await _event(db_session, org_id, "Drill")

        with _link_lands_after_the_check(db_session, prospect_id, event_id):
            with pytest.raises(ValueError) as raised:
                await svc.link_event(prospect_id, event_id, org_id, admin_id)

        assert str(raised.value) == "This event is already linked to the applicant"
        # The session survived the clash: it reads and writes as before.
        assert await _link_count(db_session, prospect_id) == 1
        await svc.link_event(prospect_id, other_event_id, org_id, admin_id)
        assert await _link_count(db_session, prospect_id) == 2

    async def test_a_meeting_stages_own_link_does_not_fail_the_advance(
        self, db_session: AsyncSession, setup_org_and_admin
    ):
        org_id, _ = setup_org_and_admin
        svc = MembershipPipelineService(db_session)
        pipeline_id = await _pipeline(db_session, org_id)
        prospect = await svc.create_prospect(org_id, _applicant(pipeline_id))
        prospect_id = str(prospect.id)
        event_id = await _event(db_session, org_id)
        event = await db_session.get(Event, event_id)
        step = SimpleNamespace(
            id=_uid(),
            name="Business meeting",
            config={"linked_event_type": "business_meeting"},
        )

        with (
            patch.object(
                svc,
                "_next_event_for_meeting_config",
                AsyncMock(return_value=event),
            ),
            _link_lands_after_the_check(db_session, prospect_id, event_id),
        ):
            linked = await svc._auto_link_event_for_step(prospect, step)

        assert linked is False
        # The caller's commit, which carries the advance, still succeeds.
        await db_session.commit()
        assert await _link_count(db_session, prospect_id) == 1


@pytest.mark.integration
class TestPausingAgainDuringARelease:
    async def test_applicants_after_the_new_pause_stay_held(
        self, db_session: AsyncSession, setup_org_and_admin, mail
    ):
        org_id, _ = setup_org_and_admin
        pipeline_id = await _pipeline(db_session, org_id)
        await _pause(db_session, pipeline_id, org_id)
        svc = MembershipPipelineService(db_session)
        first = await svc.create_prospect(org_id, _applicant(pipeline_id))
        second = await svc.create_prospect(org_id, _applicant(pipeline_id))
        first_id, second_id = str(first.id), str(second.id)
        pauses = RecruitmentPauseService(db_session)
        await pauses.reopen(pipeline_id, org_id)

        async def officer_pauses_again(**_kwargs):
            await _pause(db_session, pipeline_id, org_id)
            return True

        mail.reopened.side_effect = officer_pauses_again
        summary = await pauses.release_held_applicants(pipeline_id, org_id)

        assert summary["released"] == 1
        # Both arrived in the same second, so either may be released first.
        states = set()
        for prospect_id in (first_id, second_id):
            reloaded = await _reload(db_session, prospect_id)
            states.add((reloaded.status, reloaded.recruitment_hold))
        assert states == {
            (ProspectStatus.ACTIVE, None),
            (ProspectStatus.ON_HOLD, "new"),
        }


@pytest.mark.unit
class TestAnApplicationReadsThePauseWithALock:
    async def test_the_pause_check_is_a_shared_locking_read(self):
        db = SimpleNamespace(
            execute=AsyncMock(
                return_value=SimpleNamespace(
                    scalars=lambda: SimpleNamespace(first=lambda: None)
                )
            )
        )
        await MembershipPipelineService(db).paused_pipeline("p", "o", lock=True)

        statement = db.execute.await_args.args[0]
        compiled = str(statement.compile(dialect=mysql.dialect()))
        assert compiled.rstrip().endswith("LOCK IN SHARE MODE")

    def test_an_application_asks_for_the_lock(self):
        """create_prospect is the caller that acts on the answer; read in the
        manner of test_capacity_locking, since running it needs a database."""
        source = inspect.getsource(MembershipPipelineService.create_prospect)
        calls = re.findall(r"self\.paused_pipeline\(([^)]*)\)", source)

        assert calls, "create_prospect no longer checks for a pause"
        assert all(re.search(r"\block\s*=\s*True\b", c) for c in calls), calls


@pytest.mark.integration
class TestConvertingFinishesTheStage:
    async def test_the_stage_the_applicant_was_on_is_recorded_complete(
        self, db_session: AsyncSession, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        svc = MembershipPipelineService(db_session)
        pipeline = await svc.create_pipeline(organization_id=org_id, name="P")
        await svc.add_step(
            pipeline.id, org_id, {"name": "Review", "step_type": "manual_approval"}
        )
        final = await svc.add_step(
            pipeline.id,
            org_id,
            {
                "name": "Chief's approval",
                "step_type": "manual_approval",
                "is_final_step": True,
            },
        )
        final_id = str(final.id)
        prospect = await svc.create_prospect(org_id, _applicant(str(pipeline.id)))
        prospect_id = str(prospect.id)
        await svc.advance_prospect(prospect_id, org_id, admin_id)
        assert (await _reload(db_session, prospect_id)).current_step_id == final_id

        result = await svc.transfer_to_membership(prospect_id, org_id, admin_id)
        assert result["success"] is True, result
        await db_session.commit()

        db_session.expire_all()
        progress = (
            await db_session.execute(
                select(ProspectStepProgress).where(
                    ProspectStepProgress.prospect_id == prospect_id,
                    ProspectStepProgress.step_id == final_id,
                )
            )
        ).scalar_one()
        assert progress.status == StepProgressStatus.COMPLETED
        assert progress.completed_by == admin_id
        assert progress.completed_at is not None


@pytest.mark.integration
class TestResumingAHeldApplicationThroughTheUpdate:
    async def test_its_form_stage_completes_as_a_status_change_would(
        self, db_session: AsyncSession, setup_org_and_admin, mail
    ):
        org_id, admin_id = setup_org_and_admin
        pipeline_id = await _pipeline(db_session, org_id)
        svc = MembershipPipelineService(db_session)
        form_step = await svc.add_step(
            pipeline_id,
            org_id,
            {"name": "Application", "step_type": "form_submission"},
        )
        review_step = await svc.add_step(
            pipeline_id, org_id, {"name": "Review", "step_type": "manual_approval"}
        )
        form_step_id, review_step_id = str(form_step.id), str(review_step.id)
        await _pause(db_session, pipeline_id, org_id)
        held = await svc.create_prospect(org_id, _applicant(pipeline_id))
        held_id = str(held.id)
        assert held.recruitment_hold == "new"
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

        await svc.update_prospect(held_id, org_id, {"status": "active"}, admin_id)

        after = await _reload(db_session, held_id)
        assert after.status == ProspectStatus.ACTIVE
        assert after.recruitment_hold is None
        assert after.current_step_id == review_step_id
        mail.reopened.assert_not_awaited()
