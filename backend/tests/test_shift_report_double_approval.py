"""Two approvals of one shift report run its training progress once.

``review_report`` read the report unlocked, so a reviewer's double click, or
two reviewers approving the same report from batch review, both saw it as
not yet released and both ran the deferred progress: a competency could rise
twice for one shift. A filing officer's double submit of a draft, where
review is off, was the same race through ``update_report``.

Both now take the organization lock and then the report's, the order
``_reject_deleting_a_used_call_type`` takes them in, so the second approval
waits and then reads the report as released.

Two real, independently committing sessions, as in
``test_call_type_deletion_race.py``: the savepoint ``db_session`` fixture
never commits and cannot show one transaction the other's write. Both
transactions' snapshots are pinned before either starts, so the race is
exercised whichever coroutine the event loop runs first.
"""

import asyncio
import uuid
from datetime import date, datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import text

from app.core.database import database_manager
from app.models.training import Shift, ShiftCompletionReport
from app.models.user import Organization, User
from app.services.shift_completion_service import ShiftCompletionService
from app.services.training_module_config_service import TrainingModuleConfigService

pytestmark = pytest.mark.integration


async def _make_report(review_status: str):
    async with database_manager.session_factory() as session:
        org = Organization(
            name="Double Approval VFD",
            slug=f"dblapprove-{uuid.uuid4().hex[:12]}",
            organization_type="fire_department",
            settings={},
        )
        session.add(org)
        await session.flush()
        people = []
        for role in ("officer", "trainee"):
            person = User(
                organization_id=org.id,
                username=f"{role}-{uuid.uuid4().hex[:8]}",
                email=f"{role}-{uuid.uuid4().hex[:8]}@test.com",
                first_name=role.title(),
                last_name="User",
                password_hash="pw",
            )
            session.add(person)
            people.append(person)
        await session.flush()
        officer, trainee = people
        start = datetime(2026, 8, 18, 8, 0, tzinfo=timezone.utc)
        shift = Shift(
            organization_id=org.id,
            shift_date=date(2026, 8, 18),
            start_time=start,
            end_time=start + timedelta(hours=12),
        )
        session.add(shift)
        await session.flush()
        report = ShiftCompletionReport(
            organization_id=org.id,
            shift_id=shift.id,
            trainee_id=trainee.id,
            officer_id=officer.id,
            shift_date=date(2026, 8, 18),
            hours_on_shift=12.0,
            calls_responded=0,
            review_status=review_status,
        )
        session.add(report)
        await session.commit()
        return org.id, report.id, officer.id


async def _cleanup(org_id: str) -> None:
    async with database_manager.session_factory() as session:
        for table in (
            "notification_logs",
            "shift_completion_reports",
            "shifts",
            "users",
        ):
            await session.execute(
                text(f"DELETE FROM {table} WHERE organization_id = :o"), {"o": org_id}
            )
        await session.execute(
            text("DELETE FROM organizations WHERE id = :o"), {"o": org_id}
        )
        await session.commit()


async def _race(org_id, first, second):
    session_a = database_manager.session_factory()
    session_b = database_manager.session_factory()
    try:
        pin = text("SELECT id FROM organizations WHERE id = :o")
        await session_a.execute(pin, {"o": org_id})
        await session_b.execute(pin, {"o": org_id})
        outcomes = await asyncio.gather(
            first(ShiftCompletionService(session_a)),
            second(ShiftCompletionService(session_b)),
            return_exceptions=True,
        )
        for outcome in outcomes:
            assert not isinstance(outcome, BaseException), repr(outcome)
    finally:
        await session_a.rollback()
        await session_b.rollback()
        await session_a.close()
        await session_b.close()


@pytest.mark.usefixtures("_initialize_database")
class TestDoubleApproval:
    async def test_two_reviewer_approvals_run_progress_once(self):
        org_id, report_id, reviewer_id = await _make_report("pending_review")
        progress = AsyncMock()
        try:

            async def approve(service):
                return await service.review_report(
                    report_id, org_id, reviewer_id, "approved"
                )

            # Patched once, outside the concurrent section (pitfall #22).
            with patch.object(
                ShiftCompletionService, "_trigger_deferred_progress", progress
            ):
                await _race(org_id, approve, approve)

            assert progress.await_count == 1
        finally:
            await _cleanup(org_id)

    async def test_a_double_submitted_draft_runs_progress_once(self):
        # Review off (the default config): submitting a draft releases it.
        org_id, report_id, officer_id = await _make_report("draft")
        progress = AsyncMock()
        try:

            async def submit(service):
                return await service.update_report(
                    report_id, org_id, officer_id, {"review_status": "approved"}
                )

            with patch.object(
                ShiftCompletionService, "_trigger_deferred_progress", progress
            ):
                await _race(org_id, submit, submit)

            assert progress.await_count == 1
            async with database_manager.session_factory() as check:
                report = await check.get(ShiftCompletionReport, report_id)
                assert report.review_status == "approved"
        finally:
            await _cleanup(org_id)

    async def test_losing_the_race_to_create_the_settings_holds_no_lock(self):
        """The two submits above also race to create the department's training
        settings. The loser's refused insert left it a shared lock on the
        organization, and two of those asking for the exclusive one deadlock.
        """
        org_id, _report_id, _officer_id = await _make_report("draft")
        factory = database_manager.session_factory
        pin = text("SELECT id FROM organizations WHERE id = :o")
        try:
            async with factory() as loser, factory() as winner, factory() as other:
                await loser.execute(pin, {"o": org_id})
                created = await TrainingModuleConfigService(winner).get_config(org_id)

                found = await TrainingModuleConfigService(loser).get_config(org_id)

                assert found.id == created.id
                await other.execute(
                    text(
                        "SELECT id FROM organizations WHERE id = :o FOR UPDATE NOWAIT"
                    ),
                    {"o": org_id},
                )
        finally:
            await _cleanup(org_id)
