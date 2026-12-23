"""Owner decisions on applicant stages, against MySQL.

MP2-21 the applicant page shows the screening gate's own grading; MP2-22
creation and assign-stage run a stage's entry work, moving back does not;
MP2-30 automatic enrollment writes what a manual one does; MP2-31 on-hold
applicants count towards a stage; MP2-32 a stage added behind an applicant is
waived for them; MP2-33 viewing the status page is not activity.
"""

import uuid
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.membership_pipeline import (
    get_medical_requirement_progress,
)
from app.models.audit import AuditLog
from app.models.medical_screening import (
    ScreeningRecord,
    ScreeningStatus,
    ScreeningType,
)
from app.models.membership_pipeline import ProspectStatus
from app.models.training import (
    ProgramEnrollment,
    ProgramPhase,
    ProgramRequirement,
    ProgramStructureType,
    RequirementProgress,
    TrainingProgram,
    TrainingRequirement,
)
from app.services.membership_pipeline_service import MembershipPipelineService

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def org(db_session: AsyncSession) -> str:
    org_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone)"
            " VALUES (:id, 'Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"d-{org_id[:8]}"},
    )
    await db_session.flush()
    return org_id


@pytest.fixture
async def coordinator(db_session: AsyncSession, org: str) -> str:
    user_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Coord', 'Inator', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org,
            "un": f"u-{user_id[:8]}",
            "em": f"u-{user_id[:8]}@test.example",
        },
    )
    await db_session.flush()
    return user_id


async def _pipeline(svc, org_id, *steps):
    """A pipeline of (name, step_type) stages; returns its id and stage ids."""
    pipeline = await svc.create_pipeline(organization_id=org_id, name="Applicants")
    pipeline_id = str(pipeline.id)
    ids = []
    for name, step_type, *config in steps:
        step = await svc.add_step(
            pipeline_id,
            org_id,
            {
                "name": name,
                "step_type": step_type,
                "config": config[0] if config else {},
            },
        )
        ids.append(str(step.id))
    return pipeline_id, ids


async def _applicant(svc, org_id, pipeline_id):
    return await svc.create_prospect(
        organization_id=org_id,
        data={
            "first_name": "Pat",
            "last_name": f"Applicant{_uid()[:4]}",
            "email": f"a-{_uid()[:8]}@example.com",
            "pipeline_id": pipeline_id,
        },
    )


def _sends(result=True):
    return patch.object(
        MembershipPipelineService, "_send_stage_email", AsyncMock(return_value=result)
    )


class TestEntryWork:
    async def test_a_pipeline_opening_on_a_welcome_email_sends_it(
        self, db_session, org
    ):
        svc = MembershipPipelineService(db_session)
        pipeline_id, stages = await _pipeline(
            svc, org, ("Welcome", "automated_email"), ("Review", "checkbox")
        )
        with _sends() as send:
            prospect = await _applicant(svc, org, pipeline_id)
        send.assert_awaited_once()
        # Nothing is left for anyone to do there, as on any other arrival.
        assert str(prospect.current_step_id) == stages[1]

    async def test_a_welcome_that_did_not_go_out_leaves_the_stage_open(
        self, db_session, org
    ):
        svc = MembershipPipelineService(db_session)
        pipeline_id, stages = await _pipeline(
            svc, org, ("Welcome", "automated_email"), ("Review", "checkbox")
        )
        with _sends(False):
            prospect = await _applicant(svc, org, pipeline_id)
        assert str(prospect.current_step_id) == stages[0]

    async def test_assigning_a_stage_sends_its_email_and_moving_back_does_not(
        self, db_session, org, coordinator
    ):
        svc = MembershipPipelineService(db_session)
        pipeline_id, stages = await _pipeline(
            svc,
            org,
            ("Review", "checkbox"),
            ("Welcome", "automated_email"),
            ("Orientation", "checkbox"),
        )
        prospect = await _applicant(svc, org, pipeline_id)
        prospect.current_step_id = None
        await db_session.commit()
        with _sends() as send:
            placed = await svc.assign_stage(prospect.id, org, stages[1], coordinator)
        send.assert_awaited_once()
        assert str(placed.current_step_id) == stages[2]
        with _sends() as send:
            back = await svc.regress_prospect(prospect.id, org, coordinator)
        send.assert_not_awaited()
        assert str(back.current_step_id) == stages[1]


class TestAStageAddedLater:
    async def test_it_is_waived_behind_an_applicant_and_owed_ahead_of_one(
        self, db_session, org, coordinator
    ):
        svc = MembershipPipelineService(db_session)
        pipeline_id, stages = await _pipeline(
            svc, org, ("Review", "checkbox"), ("Decision", "checkbox")
        )
        past = await _applicant(svc, org, pipeline_id)
        await svc.advance_prospect(past.id, org, coordinator)
        waiting = await _applicant(svc, org, pipeline_id)

        added = await svc.add_step(
            pipeline_id, org, {"name": "Background Check", "step_type": "checkbox"}
        )
        added_id = str(added.id)
        await svc.reorder_steps(pipeline_id, org, [stages[0], added_id, stages[1]])

        converted = await svc.transfer_to_membership(past.id, org, coordinator)
        assert converted["success"] is True, converted

        refused = await svc.transfer_to_membership(waiting.id, org, coordinator)
        assert refused["success"] is False
        assert "'Background Check'" in refused["message"]

    async def test_a_rebuilt_pipeline_owes_its_stages_to_whoever_is_placed(
        self, db_session, org, coordinator
    ):
        """Deleting the only stage left them with none; the stages added since
        are all new to them, not added behind them."""
        svc = MembershipPipelineService(db_session)
        pipeline_id, stages = await _pipeline(svc, org, ("Review", "checkbox"))
        prospect_id = str((await _applicant(svc, org, pipeline_id)).id)
        await svc.delete_step(stages[0], pipeline_id, org)
        rebuilt = [
            await svc.add_step(
                pipeline_id, org, {"name": name, "step_type": "checkbox"}
            )
            for name in ("Background Check", "Decision")
        ]
        decision = str(rebuilt[1].id)
        db_session.expire_all()

        placed = await svc.assign_stage(prospect_id, org, decision, coordinator)
        assert str(placed.current_step_id) == decision

        refused = await svc.transfer_to_membership(prospect_id, org, coordinator)
        assert refused["success"] is False
        assert "'Background Check'" in refused["message"]

    async def test_moving_the_applicant_back_onto_it_makes_it_theirs(
        self, db_session, org, coordinator
    ):
        svc = MembershipPipelineService(db_session)
        pipeline_id, stages = await _pipeline(
            svc, org, ("Review", "checkbox"), ("Decision", "checkbox")
        )
        prospect = await _applicant(svc, org, pipeline_id)
        await svc.advance_prospect(prospect.id, org, coordinator)
        added = await svc.add_step(
            pipeline_id, org, {"name": "Background Check", "step_type": "checkbox"}
        )
        await svc.reorder_steps(pipeline_id, org, [stages[0], str(added.id), stages[1]])
        await svc.regress_prospect(prospect.id, org, coordinator)

        refused = await svc.transfer_to_membership(prospect.id, org, coordinator)
        assert refused["success"] is False
        assert "'Decision'" in refused["message"]


async def test_on_hold_applicants_count_towards_their_stage(db_session, org):
    svc = MembershipPipelineService(db_session)
    pipeline_id, stages = await _pipeline(svc, org, ("Review", "checkbox"))
    for status in (
        ProspectStatus.ACTIVE,
        ProspectStatus.ON_HOLD,
        ProspectStatus.INACTIVE,
    ):
        prospect = await _applicant(svc, org, pipeline_id)
        prospect.status = status
    await db_session.commit()

    stats = await svc.get_pipeline_stats(pipeline_id, org)
    assert [(s["stage_id"], s["count"]) for s in stats["by_step"]] == [(stages[0], 2)]


async def test_viewing_the_status_page_is_not_activity(db_session, org):
    svc = MembershipPipelineService(db_session)
    pipeline_id, _ = await _pipeline(svc, org, ("Review", "checkbox"))
    await svc.update_pipeline(pipeline_id, org, {"public_status_enabled": True})
    prospect = await _applicant(svc, org, pipeline_id)
    prospect_id, token = str(prospect.id), prospect.status_token
    long_ago = datetime(2026, 6, 1, 12, 0, 0)
    await db_session.execute(
        text(
            "UPDATE prospective_members SET updated_at = :at,"
            " status_token_created_at = NOW() - INTERVAL 5 DAY WHERE id = :id"
        ),
        {"at": long_ago, "id": prospect_id},
    )
    await db_session.commit()
    db_session.expire_all()

    assert await svc.get_prospect_by_token(token) is not None

    updated_at, days = (
        await db_session.execute(
            text(
                "SELECT updated_at, TIMESTAMPDIFF(DAY, status_token_created_at,"
                " UTC_TIMESTAMP()) FROM prospective_members WHERE id = :id"
            ),
            {"id": prospect_id},
        )
    ).one()
    assert updated_at == long_ago
    assert days == 0


async def test_the_screening_grading_is_what_completion_refuses_on(
    db_session, org, coordinator
):
    svc = MembershipPipelineService(db_session)
    pipeline_id, stages = await _pipeline(
        svc,
        org,
        (
            "Medical",
            "medical_screening",
            {"required_screenings": ["physical_exam", "drug_screening"]},
        ),
        ("Decision", "checkbox"),
    )
    prospect = await _applicant(svc, org, pipeline_id)
    for screening_type, status in (
        (ScreeningType.PHYSICAL_EXAM, ScreeningStatus.PASSED),
        (ScreeningType.DRUG_SCREENING, ScreeningStatus.FAILED),
    ):
        db_session.add(
            ScreeningRecord(
                id=_uid(),
                organization_id=org,
                prospect_id=str(prospect.id),
                screening_type=screening_type,
                status=status,
            )
        )
    await db_session.commit()

    prospect = await svc.get_prospect(prospect.id, org)
    progress = await svc.medical_requirement_progress(prospect, prospect.current_step)
    assert progress == {
        "step_id": stages[0],
        "enforced": True,
        "screenings": [
            {"screening_type": "physical_exam", "passed": True},
            {"screening_type": "drug_screening", "passed": False},
        ],
        "complete": False,
    }

    reader = SimpleNamespace(id=coordinator, username="coord", organization_id=org)
    answer = await get_medical_requirement_progress(
        uuid.UUID(str(prospect.id)), db=db_session, current_user=reader, access=None
    )
    assert answer == progress
    logged = await db_session.scalar(
        select(AuditLog)
        .where(AuditLog.user_id == coordinator)
        .order_by(AuditLog.id.desc())
        .limit(1)
    )
    assert logged.event_type == "medical_screening.applicant_progress_viewed"
    assert logged.event_data["subject_prospect_ids"] == [str(prospect.id)]
    # Which screenings they were is never written to the log (MS-18).
    assert "drug_screening" not in str(logged.event_data)

    with pytest.raises(ValueError, match="not yet passed: drug_screening"):
        await svc.advance_prospect(prospect.id, org, coordinator)


class TestAutomaticEnrollment:
    async def _program(self, db_session, org, active=True):
        program = TrainingProgram(
            id=_uid(),
            organization_id=org,
            name="Probationary Firefighter",
            structure_type=ProgramStructureType.PHASES,
            time_limit_days=365,
            active=active,
        )
        db_session.add(program)
        await db_session.flush()
        phases = [
            ProgramPhase(id=_uid(), program_id=program.id, phase_number=n, name=str(n))
            for n in (2, 1)
        ]
        requirement = TrainingRequirement(
            id=_uid(),
            organization_id=org,
            name="Ladders",
            requirement_type="hours",
            frequency="one_time",
        )
        db_session.add_all([*phases, requirement])
        await db_session.flush()
        db_session.add(
            ProgramRequirement(
                id=_uid(),
                program_id=program.id,
                phase_id=phases[1].id,
                requirement_id=requirement.id,
            )
        )
        await db_session.execute(
            text("UPDATE organizations SET settings = :s WHERE id = :id"),
            {
                "s": f'{{"training": {{"auto_enroll_program_id": "{program.id}"}}}}',
                "id": org,
            },
        )
        await db_session.commit()
        return str(program.id), str(phases[1].id), str(requirement.id)

    async def test_it_starts_the_phase_the_deadline_and_the_requirements(
        self, db_session, org, coordinator
    ):
        _, first_phase, requirement_id = await self._program(db_session, org)
        result = await MembershipPipelineService(db_session)._auto_enroll_probationary(
            coordinator, org, coordinator
        )
        enrollment = await db_session.get(ProgramEnrollment, result["enrollment_id"])
        assert str(enrollment.current_phase_id) == first_phase
        assert enrollment.target_completion_date is not None
        assert enrollment.enrolled_by == coordinator
        rows = (
            await db_session.scalars(
                select(RequirementProgress.requirement_id).where(
                    RequirementProgress.enrollment_id == enrollment.id
                )
            )
        ).all()
        assert [str(r) for r in rows] == [requirement_id]

    async def test_a_switched_off_program_is_skipped(
        self, db_session, org, coordinator
    ):
        await self._program(db_session, org, active=False)
        result = await MembershipPipelineService(db_session)._auto_enroll_probationary(
            coordinator, org, coordinator
        )
        assert result is None
        count = await db_session.scalar(
            select(ProgramEnrollment.id).where(ProgramEnrollment.user_id == coordinator)
        )
        assert count is None
