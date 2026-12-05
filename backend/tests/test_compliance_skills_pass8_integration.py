"""
Compliance & Skills, app review B22 pass 8 — the database-backed checks.

The mocked checks of the same pass are in ``test_compliance_skills_pass8.py``.
"""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest

pytestmark = pytest.mark.integration


async def _department(db_session, tz: str):
    from app.models.skills_testing import SkillTemplate
    from app.models.user import Organization, User, UserStatus

    org = Organization(
        id=str(uuid.uuid4()),
        name="Pass Eight",
        slug=f"p8-{uuid.uuid4().hex[:8]}",
        timezone=tz,
    )
    db_session.add(org)
    await db_session.flush()
    handle = uuid.uuid4().hex[:8]
    member = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{handle}",
        email=f"{handle}@p8.test",
        first_name="Dana",
        last_name="Reyes",
        password_hash="x",
        status=UserStatus.ACTIVE,
    )
    template = SkillTemplate(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="SCBA Donning",
        sections=[],
        status="published",
    )
    db_session.add_all([member, template])
    await db_session.flush()
    return org, member, template


async def _official_test(db_session, org, member, template, created_at):
    from app.models.skills_testing import SkillTest

    db_session.add(
        SkillTest(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            template_id=template.id,
            candidate_id=member.id,
            status="in_progress",
            is_practice=False,
            created_at=created_at,
        )
    )
    await db_session.flush()


class TestSummaryCountsTheDepartmentsMonth:
    """CS8-2. ``tests_this_month`` counted from the first of the UTC month, so
    a test started on a New York department's last evening of the month was
    counted in the next one, and the first evening hours of its month were
    not counted at all once UTC had rolled over."""

    async def test_a_test_from_last_months_final_evening_is_not_counted(
        self, db_session
    ):
        from app.api.v1.endpoints.skills_testing import get_testing_summary

        tz = ZoneInfo("America/New_York")
        org, member, template = await _department(db_session, "America/New_York")
        local_now = datetime.now(tz)
        month_start = local_now.replace(
            day=1, hour=0, minute=0, second=0, microsecond=0
        )
        # 22:00 on the department's last day of the previous month: already
        # the 1st in UTC, so a UTC month start counted it as this month.
        last_evening = (month_start - timedelta(hours=2)).astimezone(timezone.utc)
        this_month = (month_start + timedelta(hours=1)).astimezone(timezone.utc)
        await _official_test(db_session, org, member, template, last_evening)
        await _official_test(db_session, org, member, template, this_month)

        summary = await get_testing_summary(
            db=db_session,
            current_user=SimpleNamespace(
                id=member.id, organization_id=org.id, positions=[], rank=None
            ),
        )

        assert summary.total_tests == 2
        assert summary.tests_this_month == 1
