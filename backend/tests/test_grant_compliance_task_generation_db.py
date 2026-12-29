"""When a grant's standard compliance tasks are created (GF2-3, GF2-5, GF2-34).

Owner decisions of 2026-12-16: on award, on creation when the grant is entered
as already awarded, and later for whatever newly entered dates call for. The
closeout report is due on the entered Final Report Due date, otherwise 120 days
after the grant ends.
"""

import asyncio
import uuid
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import delete, select

from app.core.database import database_manager
from app.models.grant import (
    ComplianceTaskStatus,
    GrantApplication,
    GrantComplianceTask,
    GrantNote,
)
from app.models.user import Organization, User
from app.services.grant_service import GrantService
from tests.audit_cleanup import discard_committed_audit_rows

pytestmark = pytest.mark.integration

END = date(2027, 12, 31)


async def _dept(db):
    org = Organization(name="Grants FD", slug=f"grants-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    tag = uuid.uuid4().hex[:8]
    user = User(
        organization_id=org.id,
        username=f"officer-{tag}",
        email=f"{tag}@example.test",
        first_name="Pat",
        last_name="Quinn",
        password_hash="x",
    )
    db.add(user)
    await db.flush()
    return SimpleNamespace(org_id=org.id, user_id=user.id, service=GrantService(db))


@pytest.fixture
async def dept(db_session):
    return await _dept(db_session)


async def _create(dept, **fields):
    return await dept.service.create_application(
        dept.org_id,
        {"grant_program_name": "AFG", "application_status": "awarded", **fields},
        dept.user_id,
    )


async def _update(dept, application, **fields):
    return await dept.service.update_application(
        application.id, dept.org_id, fields, dept.user_id
    )


async def _tasks(db, application_id) -> dict[str, GrantComplianceTask]:
    rows = await db.scalars(
        select(GrantComplianceTask).where(
            GrantComplianceTask.application_id == application_id
        )
    )
    found = rows.all()
    assert len({task.title for task in found}) == len(found), "a task was duplicated"
    return {task.title: task for task in found}


DATES = {
    "grant_start_date": date(2027, 1, 1),
    "grant_end_date": END,
    "reporting_frequency": "semi_annual",
}


async def test_a_grant_entered_as_awarded_gets_its_tasks(db_session, dept):
    application = await _create(dept, **DATES)
    tasks = await _tasks(db_session, application.id)
    assert set(tasks) == {"Performance Report #1", "Grant Closeout Report"}
    assert tasks["Grant Closeout Report"].due_date == END + timedelta(days=120)


async def test_a_grant_not_yet_won_gets_none(db_session, dept):
    application = await _create(dept, application_status="submitted", **DATES)
    assert await _tasks(db_session, application.id) == {}


async def test_dates_entered_after_the_award_add_the_missing_tasks(db_session, dept):
    application = await _create(dept)
    assert await _tasks(db_session, application.id) == {}

    await _update(dept, application, grant_end_date=END)
    assert set(await _tasks(db_session, application.id)) == {"Grant Closeout Report"}

    await _update(dept, application, application_status="active", **DATES)
    assert set(await _tasks(db_session, application.id)) == {
        "Performance Report #1",
        "Grant Closeout Report",
    }


@pytest.mark.parametrize("status", ["active", "reporting"])
async def test_a_grant_entered_past_awarded_gets_its_tasks(db_session, dept, status):
    dated = await _create(dept, application_status=status, **DATES)
    assert "Performance Report #1" in await _tasks(db_session, dated.id)

    undated = await _create(dept, application_status=status)
    assert await _tasks(db_session, undated.id) == {}
    await _update(dept, undated, final_report_due=END)
    assert set(await _tasks(db_session, undated.id)) == {"Grant Closeout Report"}


async def _report_dates(db, application_id) -> list[date]:
    return sorted(
        task.due_date
        for task in (await _tasks(db, application_id)).values()
        if task.task_type == "performance_report"
    )


async def test_a_new_frequency_adds_the_periods_the_old_one_did_not_have(
    db_session, dept
):
    application = await _create(dept, **{**DATES, "reporting_frequency": "quarterly"})
    deleted = (await _tasks(db_session, application.id))["Performance Report #2"]
    assert deleted.due_date == date(2027, 7, 1)
    await db_session.delete(deleted)
    await db_session.flush()

    await _update(dept, application, reporting_frequency="monthly")
    assert await _report_dates(db_session, application.id) == [
        date(2027, month, 1) for month in range(2, 13) if month != 7
    ]

    # Back to quarterly, then a longer grant: the numbers monthly reports hold
    # do not hide the quarter that was added.
    await _update(dept, application, reporting_frequency="quarterly")
    await _update(dept, application, grant_end_date=date(2028, 1, 31))
    assert (await _report_dates(db_session, application.id))[-1] == date(2028, 1, 1)


@pytest.mark.parametrize("retitled", [False, True])
async def test_only_the_grantors_own_report_covers_a_due_date(
    db_session, dept, retitled
):
    """An officer's performance report due the same day is a different one."""
    dates = {**DATES, "reporting_frequency": "quarterly"}
    application = await _create(dept, **{**dates, "grant_end_date": date(2027, 6, 30)})
    if retitled:
        first = (await _tasks(db_session, application.id))["Performance Report #1"]
        first.title = "Spring report to FEMA"
    db_session.add(
        GrantComplianceTask(
            application_id=application.id,
            task_type="performance_report",
            title="Board progress briefing",
            due_date=date(2027, 7, 1),
            created_by=dept.user_id,
        )
    )
    await db_session.flush()

    await _update(dept, application, grant_end_date=date(2027, 7, 31))
    await _update(dept, application, reporting_frequency="monthly")

    by_date = await _report_dates(db_session, application.id)
    assert by_date.count(date(2027, 7, 1)) == 2
    assert by_date.count(date(2027, 4, 1)) == 1


async def test_moving_the_start_date_does_not_add_the_reports_again(db_session, dept):
    application = await _create(dept, **DATES)
    await _update(dept, application, grant_start_date=date(2027, 1, 15))
    assert await _report_dates(db_session, application.id) == [date(2027, 7, 1)]


async def test_a_task_an_officer_deleted_stays_deleted(db_session, dept):
    application = await _create(dept, **DATES)
    task = (await _tasks(db_session, application.id))["Performance Report #1"]
    await db_session.delete(task)
    await db_session.flush()

    await _update(dept, application, grant_agency="FEMA", **DATES)

    assert set(await _tasks(db_session, application.id)) == {"Grant Closeout Report"}


async def test_closeout_follows_the_final_report_date_while_it_is_open(
    db_session, dept
):
    application = await _create(dept, grant_end_date=END)
    await _update(dept, application, final_report_due=date(2028, 2, 1))
    closeout = (await _tasks(db_session, application.id))["Grant Closeout Report"]
    assert closeout.due_date == date(2028, 2, 1)

    closeout.status = ComplianceTaskStatus.COMPLETED
    await db_session.flush()
    await _update(dept, application, final_report_due=date(2028, 3, 1))
    closeout = (await _tasks(db_session, application.id))["Grant Closeout Report"]
    assert closeout.due_date == date(2028, 2, 1)


async def test_a_closeout_date_set_by_hand_is_kept(db_session, dept):
    application = await _create(dept, grant_end_date=END)
    closeout = (await _tasks(db_session, application.id))["Grant Closeout Report"]
    closeout.due_date = date(2028, 1, 15)
    await db_session.flush()

    await _update(dept, application, final_report_due=date(2028, 2, 1))

    closeout = (await _tasks(db_session, application.id))["Grant Closeout Report"]
    assert closeout.due_date == date(2028, 1, 15)


async def test_an_opportunity_chosen_with_the_award_is_the_one_read(db_session, dept):
    """An equipment grant's inventory task comes from the opportunity saved with
    the award, not the one loaded before it."""
    opportunity = await dept.service.create_opportunity(
        dept.org_id,
        {"name": "AFG", "agency": "FEMA", "category": "equipment"},
        dept.user_id,
    )
    # As the API sends it: a UUID, not its text.
    chosen = uuid.UUID(opportunity.id)
    application = await _create(dept, application_status="submitted", **DATES)
    await _update(
        dept,
        application,
        application_status="awarded",
        opportunity_id=chosen,
    )
    entered_as_awarded = await _create(dept, opportunity_id=chosen, **DATES)
    for grant in (application, entered_as_awarded):
        assert "Grant-Funded Equipment Inventory" in await _tasks(db_session, grant.id)


@pytest.mark.usefixtures("_initialize_database")
async def test_two_awards_at_once_make_one_set():
    """Real, separately committing sessions: both updates read the grant before
    either commits (GF2-34)."""
    setup = database_manager.session_factory()
    try:
        dept = await _dept(setup)
        application = await _create(dept, application_status="submitted", **DATES)
        await setup.commit()
        application_id = application.id
    finally:
        await setup.close()

    async def award() -> None:
        session = database_manager.session_factory()
        try:
            # What get_current_user does first: a plain read, which opens the
            # request's snapshot before the other award commits.
            await session.execute(select(User).where(User.id == dept.user_id))
            ready.append(True)
            while len(ready) < 2:
                await asyncio.sleep(0.01)
            await GrantService(session).update_application(
                application_id,
                dept.org_id,
                {"application_status": "awarded"},
                dept.user_id,
            )
            await session.commit()
        finally:
            await session.close()

    ready: list[bool] = []
    check = database_manager.session_factory()
    try:
        await asyncio.gather(award(), award())
        assert set(await _tasks(check, application_id)) == {
            "Performance Report #1",
            "Grant Closeout Report",
        }
    finally:
        await discard_committed_audit_rows("user_id = :user", {"user": dept.user_id})
        for model in (GrantComplianceTask, GrantNote):
            await check.execute(
                delete(model).where(model.application_id == application_id)
            )
        await check.execute(
            delete(GrantApplication).where(GrantApplication.id == application_id)
        )
        await check.execute(delete(User).where(User.organization_id == dept.org_id))
        await check.execute(delete(Organization).where(Organization.id == dept.org_id))
        await check.commit()
        await check.close()
