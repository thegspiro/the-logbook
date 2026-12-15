"""Reports show recorded time on the quarter hour (owner decision 2026-12-15).

The compliance-officer report rounded hours to one decimal, which the screen
then rounded to the quarter again, so the report's own figures and the
screen's could disagree. And a total rounded from the raw sum could differ
from the figures beside it: two members with 1.1 hours each read 1 hour
apiece on the quarter, and 2.25 in a total rounded from 2.2. A total is now
the sum of the rounded parts, as ``sum_hours_to_quarter`` defines.
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest

from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryStatus,
)
from app.models.training import (
    TrainingCategory,
    TrainingRecord,
    TrainingStatus,
    TrainingType,
)
from app.models.user import Organization, User, UserStatus
from app.services.compliance_officer_service import (
    AnnualComplianceReportService,
    ContributedHoursService,
    ISOReadinessService,
)
from app.services.reports_service import ReportsService

pytestmark = [pytest.mark.integration]

YEAR = 2025


async def _seed(db_session):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Quarter Hour Department",
        slug=f"quarter-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    category = TrainingCategory(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Company Fire",
    )
    db_session.add(category)
    members = []
    for n in range(2):
        handle = uuid.uuid4().hex[:10]
        member = User(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            username=f"member-{handle}",
            email=f"{handle}@quarter.test",
            first_name="Member",
            last_name=str(n),
            password_hash="x",
            status=UserStatus.ACTIVE,
            membership_type="active",
        )
        db_session.add(member)
        members.append(member)
    await db_session.flush()
    for member in members:
        db_session.add(
            TrainingRecord(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                user_id=member.id,
                course_name="Company Drill",
                category_id=category.id,
                training_type=TrainingType.CONTINUING_EDUCATION,
                status=TrainingStatus.COMPLETED,
                completion_date=date(YEAR, 3, 10),
                hours_completed=1.1,
            )
        )
    admin_category = AdminHoursCategory(
        id=str(uuid.uuid4()), organization_id=org.id, name="Station Duty"
    )
    db_session.add(admin_category)
    await db_session.flush()
    start = datetime(YEAR, 3, 10, 12, 0, tzinfo=timezone.utc)
    db_session.add(
        AdminHoursEntry(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            user_id=members[0].id,
            category_id=admin_category.id,
            clock_in_at=start,
            clock_out_at=start + timedelta(minutes=70),
            duration_minutes=70,
            status=AdminHoursEntryStatus.APPROVED,
        )
    )
    await db_session.flush()
    return org, members


async def test_the_officer_report_puts_hours_on_the_quarter(db_session):
    org, members = await _seed(db_session)

    report = await AnnualComplianceReportService(db_session).generate_annual_report(
        org.id, YEAR
    )

    rows = {m["user_id"]: m for m in report["member_compliance"]}
    first, second = rows[members[0].id], rows[members[1].id]
    assert first["hours_completed"] == 1.0
    assert second["hours_completed"] == 1.0
    # 70 minutes is 1.1667 hours: 1.25 on the quarter, not 1.2.
    assert first["admin_hours_approved"] == 1.25
    assert first["total_contributed_hours"] == 2.25
    assert second["total_contributed_hours"] == 1.0

    summary = report["executive_summary"]
    assert summary["total_training_hours"] == 2.0
    assert summary["total_contributed_hours"] == 3.25


async def test_a_category_total_is_the_sum_of_its_members(db_session):
    org, _members = await _seed(db_session)

    readiness = await ISOReadinessService(db_session).get_iso_readiness(org.id, YEAR)

    (company,) = [c for c in readiness["categories"] if c["name"] == "Company Training"]
    assert company["total_department_hours"] == 2.0


async def test_the_annual_training_reports_total_is_the_sum_of_its_rows(
    db_session,
):
    org, _members = await _seed(db_session)

    report = await ReportsService(db_session).generate_report(
        org.id,
        "annual_training",
        start_date=date(YEAR, 1, 1),
        end_date=date(YEAR, 12, 31),
    )

    assert [m["training_hours"] for m in report["entries"]] == [1.0, 1.0]
    assert report["summary"]["total_training_hours"] == 2.0


async def test_contributed_hours_put_each_member_on_the_quarter(db_session):
    org, members = await _seed(db_session)

    result = await ContributedHoursService(db_session).get_contributed_hours(
        org.id, year=YEAR
    )

    rows = {m["user_id"]: m for m in result["members"]}
    assert rows[members[0].id]["training_hours"] == 1.0
    assert rows[members[0].id]["total_hours"] == 2.25
    assert result["total_training_hours"] == 2.0
    assert result["total_admin_hours"] == 1.25
    assert result["total_contributed_hours"] == 3.25
