"""The dashboard's member total counts the members still in the department.

Owner decision, 2026-12-20: dropped, retired and archived members have left
the department, so neither the dashboard nor the Members page counts them in
its total. On leave, inactive and suspended members are still members and are
counted. Before this, every row that was not soft-deleted counted, archived
members included.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from app.api.v1.endpoints.dashboard import get_admin_summary, get_dashboard_stats
from app.models.user import User, UserStatus

pytestmark = [pytest.mark.integration]

# setup_org_and_admin's admin is active, so it is one of the current members.
CURRENT = (
    UserStatus.PROBATIONARY,
    UserStatus.INACTIVE,
    UserStatus.LEAVE,
    UserStatus.SUSPENDED,
)
FORMER = (
    UserStatus.DROPPED_VOLUNTARY,
    UserStatus.DROPPED_INVOLUNTARY,
    UserStatus.RETIRED,
    UserStatus.ARCHIVED,
)


async def _roster(db_session, org_id):
    for status in CURRENT + FORMER:
        handle = uuid.uuid4().hex[:10]
        db_session.add(
            User(
                id=str(uuid.uuid4()),
                organization_id=org_id,
                username=f"m-{handle}",
                email=f"{handle}@counts.test",
                first_name="Dana",
                last_name=f"Member-{handle}",
                password_hash="x",
                status=status,
            )
        )
    await db_session.flush()


async def test_stats_total_leaves_out_former_members(db_session, setup_org_and_admin):
    org_id, admin_id = setup_org_and_admin
    await _roster(db_session, org_id)

    stats = await get_dashboard_stats(
        db=db_session,
        current_user=SimpleNamespace(id=admin_id, organization_id=org_id),
    )

    # The admin plus the four current statuses; none of the four former ones.
    assert stats.total_members == 5
    assert stats.active_members == 2


async def test_admin_summary_total_leaves_out_former_members(
    db_session, setup_org_and_admin
):
    org_id, admin_id = setup_org_and_admin
    await _roster(db_session, org_id)

    with (
        patch(
            "app.api.v1.endpoints.dashboard.OrganizationService.get_enabled_modules",
            new=AsyncMock(return_value=SimpleNamespace(enabled_modules=[])),
        ),
        patch(
            "app.api.v1.endpoints.dashboard.user_has_permission",
            side_effect=lambda _user, _permission: False,
        ),
    ):
        summary = await get_admin_summary(
            db=db_session,
            current_user=SimpleNamespace(id=admin_id, organization_id=org_id),
        )

    assert summary.total_members == 5
    assert summary.active_members == 2
    # Inactive, on leave and suspended: current but not active today.
    assert summary.inactive_members == 3
