"""The grant report counts a task past its due date as overdue.

Nothing changes a compliance task's status when its due date passes, so the
report counted only the tasks an officer had marked Overdue by hand. A
pending report due last month sat under Pending, and Overdue read 0.
"""

import uuid
from datetime import timedelta

import pytest

from app.models.grant import (
    ComplianceTaskStatus,
    ComplianceTaskType,
    GrantApplication,
    GrantComplianceTask,
)
from app.models.user import Organization
from app.services.grant_service import GrantService
from app.utils.org_timezone import resolve_org_today

pytestmark = pytest.mark.integration


async def test_open_tasks_past_due_are_overdue(db_session):
    org = Organization(name="Grants FD", slug=f"grants-{uuid.uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    application = GrantApplication(
        organization_id=org.id, grant_program_name="AFG", amount_requested=1000
    )
    db_session.add(application)
    await db_session.flush()
    today = await resolve_org_today(db_session, org.id)

    def task(status, due):
        return GrantComplianceTask(
            application_id=application.id,
            task_type=list(ComplianceTaskType)[0],
            title=f"{status.value} {due}",
            due_date=due,
            status=status,
        )

    db_session.add_all(
        [
            task(ComplianceTaskStatus.PENDING, today - timedelta(days=30)),
            task(ComplianceTaskStatus.IN_PROGRESS, today - timedelta(days=1)),
            task(ComplianceTaskStatus.OVERDUE, today - timedelta(days=5)),
            task(ComplianceTaskStatus.PENDING, today),
            task(ComplianceTaskStatus.IN_PROGRESS, today + timedelta(days=10)),
            task(ComplianceTaskStatus.COMPLETED, today - timedelta(days=40)),
            task(ComplianceTaskStatus.WAIVED, today - timedelta(days=40)),
        ]
    )
    await db_session.flush()

    report = await GrantService(db_session).get_grant_report(org.id)
    summary = report["compliance_summary"]

    assert summary["overdue"] == 3
    assert summary["pending"] == 2
    assert summary["completed"] == 1
