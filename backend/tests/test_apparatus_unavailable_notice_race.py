"""Two out-of-service notices for one rig at the same moment send one.

Each status change commits before its notice is sent, so a rig taken down, put
back and taken down again by separate requests can have two notices running at
once. A cool-down read and then written would let both through.

REAL, independently committing sessions: the savepoint-based ``db_session``
fixture never commits, so two of its transactions cannot contend for a lock.
Everything created is removed explicitly.
"""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import func, select, text

from app.core.database import database_manager
from app.models.apparatus import Apparatus, ApparatusStatus
from app.models.notification import NotificationLog
from app.models.training import Shift
from app.services import apparatus_unavailable_notice as notice
from app.services.email_service import EmailService
from tests.test_apparatus_service_fk_scoping_integration import _apparatus, _org
from tests.test_finance_budget_owners import _position, _user

pytestmark = pytest.mark.integration


@pytest.fixture
async def rig(_initialize_database):
    """A rig with a shift tomorrow and one scheduler, committed; removed after."""
    setup = database_manager.session_factory()
    try:
        org = await _org(setup, "NoticeRace")
        org_id = str(org.id)
        apparatus = await _apparatus(setup, org)
        scheduler = await _position(setup, org_id, "Scheduler", ["scheduling.manage"])
        await _user(setup, org_id, "race", [scheduler])
        start = datetime.now(timezone.utc) + timedelta(days=1)
        setup.add(
            Shift(
                id=str(uuid.uuid4()),
                organization_id=org_id,
                shift_date=start.date(),
                start_time=start,
                end_time=start + timedelta(hours=12),
                apparatus_id=apparatus.id,
            )
        )
        await setup.commit()
        ids = {"org_id": org_id, "rig_id": str(apparatus.id)}
    finally:
        await setup.close()
    try:
        yield ids
    finally:
        cleanup = database_manager.session_factory()
        try:
            for statement in (
                "DELETE FROM notification_logs WHERE organization_id = :org",
                "DELETE FROM shifts WHERE organization_id = :org",
                "DELETE FROM apparatus WHERE organization_id = :org",
                "DELETE FROM apparatus_statuses WHERE organization_id = :org",
                "DELETE FROM apparatus_types WHERE organization_id = :org",
                "DELETE FROM user_positions WHERE user_id IN "
                "(SELECT id FROM users WHERE organization_id = :org)",
                "DELETE FROM users WHERE organization_id = :org",
                "DELETE FROM positions WHERE organization_id = :org",
                "DELETE FROM organizations WHERE id = :org",
            ):
                await cleanup.execute(text(statement), {"org": ids["org_id"]})
            await cleanup.commit()
        finally:
            await cleanup.close()


async def test_two_notices_at_once_send_one(rig):
    # Both have read the rig, and so taken their snapshots, before
    # either writes: the interleaving a read-then-write check gets wrong.
    barrier = asyncio.Barrier(2)

    async def one() -> int:
        session = database_manager.session_factory()
        try:
            apparatus = await session.get(Apparatus, rig["rig_id"])
            status = await session.get(ApparatusStatus, apparatus.status_id)
            await asyncio.wait_for(barrier.wait(), timeout=10)
            return await notice.notify_schedulers_rig_unavailable(
                session, rig["org_id"], apparatus, status
            )
        finally:
            await session.close()

    with patch.object(
        EmailService, "send_email", AsyncMock(return_value=(1, 0))
    ) as send:
        notified = await asyncio.gather(one(), one())

    assert sorted(notified) == [0, 1]
    assert send.await_count == 1
    reader = database_manager.session_factory()
    try:
        copies = await reader.scalar(
            select(func.count())
            .select_from(NotificationLog)
            .where(NotificationLog.organization_id == rig["org_id"])
        )
    finally:
        await reader.close()
    assert copies == 1
