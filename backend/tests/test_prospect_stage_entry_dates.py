"""The date an applicant reached a stage, on every path that moves them.

A progress row is created for every stage the day the applicant is added, so
its ``created_at`` is the application date whichever stage it belongs to. The
drawer's Stage History, the board's "Nd in stage" and the pipeline report all
read it as the day the stage was reached. ``entered_at`` is that day.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.membership_pipeline import (
    ProspectiveMember,
    ProspectStepProgress,
    StepProgressStatus,
)
from app.schemas.membership_pipeline import ProspectResponse
from app.services.membership_pipeline_service import MembershipPipelineService
from app.services.reports_service import ReportsService

pytestmark = [pytest.mark.integration]


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _is_recent(value: datetime | None) -> bool:
    assert value is not None
    return abs(datetime.now(timezone.utc) - _aware(value)) < timedelta(minutes=5)


async def _pipeline(svc, org_id, step_count=3):
    pipeline = await svc.create_pipeline(
        organization_id=org_id, name=f"Entry-{uuid.uuid4().hex[:8]}"
    )
    steps = [
        await svc.add_step(
            pipeline.id,
            org_id,
            {
                "name": f"Stage {i + 1}",
                "step_type": "manual_approval",
                "sort_order": i,
                "required": False,
                "inactivity_timeout_days": 20,
            },
        )
        for i in range(step_count)
    ]
    return pipeline, steps


async def _applied_days_ago(db, svc, org_id, admin_id, pipeline, days):
    """An applicant who applied ``days`` ago and has sat on stage one since."""
    prospect = await svc.create_prospect(
        organization_id=org_id,
        data={
            "first_name": "Entry",
            "last_name": "Date",
            "email": f"entry-{uuid.uuid4().hex[:10]}@example.com",
            "pipeline_id": pipeline.id,
        },
        created_by=admin_id,
    )
    applied = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(days=days)
    await db.execute(
        update(ProspectiveMember)
        .where(ProspectiveMember.id == prospect.id)
        .values(created_at=applied)
    )
    await db.execute(
        update(ProspectStepProgress)
        .where(ProspectStepProgress.prospect_id == prospect.id)
        .values(created_at=applied)
    )
    await db.execute(
        update(ProspectStepProgress)
        .where(
            ProspectStepProgress.prospect_id == prospect.id,
            ProspectStepProgress.step_id == prospect.current_step_id,
        )
        .values(entered_at=applied)
    )
    await db.commit()
    return prospect, applied


async def _rows(db, prospect_id):
    result = await db.execute(
        select(ProspectStepProgress)
        .where(ProspectStepProgress.prospect_id == prospect_id)
        .execution_options(populate_existing=True)
    )
    return {str(r.step_id): r for r in result.scalars()}


def _board(prospect):
    return MembershipPipelineService.enrich_prospect_list_item(
        prospect, datetime.now(timezone.utc)
    )


async def test_a_new_applicant_has_entered_only_the_first_stage(
    db_session: AsyncSession, setup_org_and_admin
):
    org_id, admin_id = setup_org_and_admin
    svc = MembershipPipelineService(db_session)
    pipeline, steps = await _pipeline(svc, org_id)
    prospect = await svc.create_prospect(
        organization_id=org_id,
        data={
            "first_name": "New",
            "last_name": "Applicant",
            "email": f"new-{uuid.uuid4().hex[:10]}@example.com",
            "pipeline_id": pipeline.id,
        },
        created_by=admin_id,
    )

    rows = await _rows(db_session, prospect.id)
    assert _is_recent(rows[str(steps[0].id)].entered_at)
    assert rows[str(steps[1].id)].entered_at is None
    assert rows[str(steps[2].id)].entered_at is None


async def test_advancing_dates_the_new_stage_from_the_move(
    db_session: AsyncSession, setup_org_and_admin
):
    org_id, admin_id = setup_org_and_admin
    svc = MembershipPipelineService(db_session)
    pipeline, steps = await _pipeline(svc, org_id)
    prospect, applied = await _applied_days_ago(
        db_session, svc, org_id, admin_id, pipeline, 30
    )
    assert _board(await svc.get_prospect(prospect.id, org_id))["days_in_stage"] == 30

    moved = await svc.advance_prospect(prospect.id, org_id, admin_id)

    board = _board(moved)
    assert board["days_in_stage"] == 0
    assert _is_recent(board["stage_entered_at"])
    assert board["days_in_pipeline"] == 30
    # Thirty days is past the stage's 20-day limit; no time on it is not.
    assert board["inactivity_alert_level"] == "normal"

    sent = {
        str(p.step_id): p
        for p in ProspectResponse.model_validate(moved).step_progress or []
    }
    assert _aware(sent[str(steps[0].id)].entered_at) == applied
    assert _is_recent(sent[str(steps[1].id)].entered_at)
    assert sent[str(steps[2].id)].entered_at is None


async def test_skipping_dates_the_next_stage_from_the_skip(
    db_session: AsyncSession, setup_org_and_admin
):
    org_id, admin_id = setup_org_and_admin
    svc = MembershipPipelineService(db_session)
    pipeline, _steps = await _pipeline(svc, org_id)
    prospect, _ = await _applied_days_ago(
        db_session, svc, org_id, admin_id, pipeline, 30
    )

    moved = await svc.skip_current_step(prospect.id, org_id, admin_id)

    assert _board(moved)["days_in_stage"] == 0


async def test_moving_back_restarts_the_stage_and_clears_the_one_left(
    db_session: AsyncSession, setup_org_and_admin
):
    org_id, admin_id = setup_org_and_admin
    svc = MembershipPipelineService(db_session)
    pipeline, steps = await _pipeline(svc, org_id)
    prospect, _ = await _applied_days_ago(
        db_session, svc, org_id, admin_id, pipeline, 30
    )
    await svc.advance_prospect(prospect.id, org_id, admin_id)

    moved = await svc.regress_prospect(prospect.id, org_id, admin_id)

    assert _board(moved)["days_in_stage"] == 0
    rows = await _rows(db_session, prospect.id)
    assert _is_recent(rows[str(steps[0].id)].entered_at)
    assert rows[str(steps[1].id)].entered_at is None


async def test_deleting_the_stage_dates_the_one_they_land_on(
    db_session: AsyncSession, setup_org_and_admin
):
    org_id, admin_id = setup_org_and_admin
    svc = MembershipPipelineService(db_session)
    pipeline, steps = await _pipeline(svc, org_id)
    prospect, _ = await _applied_days_ago(
        db_session, svc, org_id, admin_id, pipeline, 30
    )

    await svc.delete_step(steps[0].id, pipeline.id, org_id)

    moved = await svc.get_prospect(prospect.id, org_id)
    assert str(moved.current_step_id) == str(steps[1].id)
    assert _board(moved)["days_in_stage"] == 0


async def test_placing_a_stageless_applicant_dates_the_stage(
    db_session: AsyncSession, setup_org_and_admin
):
    org_id, admin_id = setup_org_and_admin
    svc = MembershipPipelineService(db_session)
    pipeline, steps = await _pipeline(svc, org_id)
    prospect, _ = await _applied_days_ago(
        db_session, svc, org_id, admin_id, pipeline, 30
    )
    await db_session.execute(
        update(ProspectiveMember)
        .where(ProspectiveMember.id == prospect.id)
        .values(current_step_id=None)
    )
    await db_session.commit()

    moved = await svc.assign_stage(prospect.id, org_id, str(steps[1].id), admin_id)

    assert _board(moved)["days_in_stage"] == 0


async def test_a_stage_added_after_they_applied_is_dated_on_arrival(
    db_session: AsyncSession, setup_org_and_admin
):
    """No row exists for such a stage, so arriving has to create one."""
    org_id, admin_id = setup_org_and_admin
    svc = MembershipPipelineService(db_session)
    pipeline, steps = await _pipeline(svc, org_id, 2)
    prospect, _ = await _applied_days_ago(
        db_session, svc, org_id, admin_id, pipeline, 30
    )
    await db_session.execute(
        delete(ProspectStepProgress).where(
            ProspectStepProgress.prospect_id == prospect.id,
            ProspectStepProgress.step_id == steps[1].id,
        )
    )
    await db_session.commit()

    moved = await svc.advance_prospect(prospect.id, org_id, admin_id)

    assert _board(moved)["days_in_stage"] == 0
    row = (await _rows(db_session, prospect.id))[str(steps[1].id)]
    assert row.status == StepProgressStatus.IN_PROGRESS
    assert _is_recent(row.entered_at)


async def test_the_pipeline_report_times_a_group_from_when_it_was_reached(
    db_session: AsyncSession, setup_org_and_admin
):
    org_id, admin_id = setup_org_and_admin
    svc = MembershipPipelineService(db_session)
    pipeline, steps = await _pipeline(svc, org_id)
    finished, _ = await _applied_days_ago(
        db_session, svc, org_id, admin_id, pipeline, 30
    )
    await svc.advance_prospect(finished.id, org_id, admin_id)
    await svc.advance_prospect(finished.id, org_id, admin_id)
    # Still on stage one: has not reached the second group.
    await _applied_days_ago(db_session, svc, org_id, admin_id, pipeline, 30)

    async def groups(stage_groups):
        report = await ReportsService(db_session)._generate_pipeline_overview(
            org_id,
            filters={"pipeline_id": str(pipeline.id), "stage_groups": stage_groups},
        )
        return {
            g["group_name"]: (g["avg_days_in_group"], g["completion_rate"])
            for g in report["groups"]
        }

    # Grouped stages and stages in no group are worked out separately.
    grouped = await groups(
        [
            {"name": "First", "step_ids": [str(steps[0].id)]},
            {"name": "Second", "step_ids": [str(steps[1].id)]},
        ]
    )
    assert grouped["First"] == (30, 50.0)
    assert grouped["Second"] == (0, 100.0)
    ungrouped = await groups([])
    assert ungrouped["Stage 1"] == (30, 50.0)
    assert ungrouped["Stage 2"] == (0, 100.0)
