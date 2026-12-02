"""The compliance officer's admin-hours figures count on the department's calendar.

App review B15 pass 7: the contributed-hours view and the annual and monthly
compliance reports bounded admin hours by UTC calendar days, while every other
admin-hours figure (the member's compliance card, the Admin Hours report, the
evaluation source) bounds them by the department's midnight. A New York
member's session started at 22:00 on 31 December landed in the next year's
figures. The contributed-hours view also totalled its category breakdown over
every member, past ones included, while its overall total counted current
members only, so the breakdown did not add up to the total above it.
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryMethod,
    AdminHoursEntryStatus,
)
from app.models.user import Organization, User, UserStatus
from app.services.compliance_officer_service import (
    AnnualComplianceReportService,
    ContributedHoursService,
)

pytestmark = pytest.mark.integration


async def _org(db: AsyncSession) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Calendar VFD",
        slug=f"calendar-{uuid.uuid4().hex[:8]}",
        timezone="America/New_York",
    )
    db.add(org)
    await db.flush()
    return org


async def _member(
    db: AsyncSession, org: Organization, status: UserStatus = UserStatus.ACTIVE
) -> User:
    name = f"member-{uuid.uuid4().hex[:8]}"
    user = User(
        organization_id=org.id,
        username=name,
        first_name="Jordan",
        last_name="Avery",
        email=f"{name}@example.com",
        status=status,
    )
    db.add(user)
    await db.flush()
    return user


async def _category(db: AsyncSession, org: Organization) -> AdminHoursCategory:
    category = AdminHoursCategory(organization_id=org.id, name="Station Duty")
    db.add(category)
    await db.flush()
    return category


def _entry(
    org: Organization,
    user: User,
    category: AdminHoursCategory,
    clock_in_at: datetime,
    minutes: int = 60,
) -> AdminHoursEntry:
    return AdminHoursEntry(
        organization_id=org.id,
        user_id=user.id,
        category_id=category.id,
        clock_in_at=clock_in_at,
        clock_out_at=clock_in_at + timedelta(minutes=minutes),
        duration_minutes=minutes,
        entry_method=AdminHoursEntryMethod.MANUAL,
        status=AdminHoursEntryStatus.APPROVED,
    )


async def test_contributed_hours_count_the_department_year(db_session: AsyncSession):
    org = await _org(db_session)
    member = await _member(db_session, org)
    category = await _category(db_session, org)
    db_session.add_all(
        [
            # 22:00 on 31 Dec 2025 in New York: the 2025 year's hours.
            _entry(org, member, category, datetime(2026, 1, 1, 3, tzinfo=timezone.utc)),
            # 22:00 on 31 Dec 2024 in New York: not 2025's.
            _entry(
                org,
                member,
                category,
                datetime(2025, 1, 1, 3, tzinfo=timezone.utc),
                minutes=120,
            ),
        ]
    )
    await db_session.flush()

    result = await ContributedHoursService(db_session).get_contributed_hours(
        org.id, year=2025
    )

    assert result["total_admin_hours"] == 1.0
    assert [c["hours"] for c in result["admin_hours_by_category"]] == [1.0]


async def test_the_category_breakdown_counts_the_members_the_total_counts(
    db_session: AsyncSession,
):
    org = await _org(db_session)
    member = await _member(db_session, org)
    former = await _member(db_session, org, UserStatus.ARCHIVED)
    category = await _category(db_session, org)
    db_session.add_all(
        [
            _entry(
                org, member, category, datetime(2025, 6, 1, 15, tzinfo=timezone.utc)
            ),
            _entry(
                org,
                former,
                category,
                datetime(2025, 6, 2, 15, tzinfo=timezone.utc),
                minutes=600,
            ),
        ]
    )
    await db_session.flush()

    result = await ContributedHoursService(db_session).get_contributed_hours(
        org.id, year=2025
    )

    assert result["total_admin_hours"] == 1.0
    assert sum(c["hours"] for c in result["admin_hours_by_category"]) == 1.0


async def test_the_report_summary_counts_the_department_month(
    db_session: AsyncSession,
):
    org = await _org(db_session)
    member = await _member(db_session, org)
    category = await _category(db_session, org)
    db_session.add_all(
        [
            # 20:00 on 31 Jan in New York: January's.
            _entry(org, member, category, datetime(2026, 2, 1, 1, tzinfo=timezone.utc)),
            # 20:00 on 31 Dec in New York: December's, not January's.
            _entry(
                org,
                member,
                category,
                datetime(2026, 1, 1, 1, tzinfo=timezone.utc),
                minutes=120,
            ),
        ]
    )
    await db_session.flush()

    summary = await AnnualComplianceReportService(db_session)._get_admin_hours_summary(
        org.id, date(2026, 1, 1), date(2026, 1, 31), [member.id]
    )

    assert summary["total_approved_hours"] == 1.0
    assert summary["total_entries"] == 1
