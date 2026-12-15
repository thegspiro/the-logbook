"""The admin summary's "hrs last 30 days" counts the department's 30 dates.

A completion date is a day on the department's calendar, and the window was
cut from the server's UTC clock: in the evening west of Greenwich the UTC date
is already tomorrow, so the oldest day dropped out early. Measured from the
department's own date, and closed at it, so a record dated ahead is not
"in the last 30 days" either.
"""

import uuid
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from app.api.v1.endpoints.dashboard import get_admin_summary
from app.models.training import TrainingRecord, TrainingStatus

pytestmark = [pytest.mark.integration]

DEPARTMENT_TODAY = date(2026, 3, 10)


async def _record(db_session, org_id, user_id, day, hours):
    db_session.add(
        TrainingRecord(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            user_id=user_id,
            course_name="Drill",
            training_type="continuing_education",
            status=TrainingStatus.COMPLETED,
            completion_date=day,
            hours_completed=hours,
        )
    )


async def test_the_window_is_the_departments_last_thirty_days(
    db_session, setup_org_and_admin
):
    org_id, admin_id = setup_org_and_admin
    await _record(db_session, org_id, admin_id, DEPARTMENT_TODAY, 2.0)
    await _record(db_session, org_id, admin_id, DEPARTMENT_TODAY - timedelta(29), 3.0)
    await _record(db_session, org_id, admin_id, DEPARTMENT_TODAY - timedelta(30), 5.0)
    await _record(db_session, org_id, admin_id, DEPARTMENT_TODAY + timedelta(1), 7.0)
    await db_session.flush()

    with (
        patch(
            "app.api.v1.endpoints.dashboard.resolve_org_today",
            new=AsyncMock(return_value=DEPARTMENT_TODAY),
        ),
        patch(
            "app.api.v1.endpoints.dashboard.OrganizationService.get_enabled_modules",
            new=AsyncMock(return_value=SimpleNamespace(enabled_modules=["training"])),
        ),
        patch(
            "app.api.v1.endpoints.dashboard.user_has_permission",
            side_effect=lambda _user, _permission: False,
        ),
        patch(
            "app.api.v1.endpoints.dashboard.count_active_requirements",
            new=AsyncMock(return_value=0),
        ),
    ):
        summary = await get_admin_summary(
            db=db_session,
            current_user=SimpleNamespace(id=admin_id, organization_id=org_id),
        )

    assert summary.recent_training_hours == 5.0
