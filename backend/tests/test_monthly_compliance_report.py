"""
A monthly compliance report covers its month (CS-9).

It used to be the annual report relabelled: a March report showed the whole
year's hours, and graded members on records completed after March. Now its
activity figures cover the month, and standing is the one the compliance
screen would have shown on the month's last day, counting only records
completed by then.
"""

import uuid
from datetime import date
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import select

from app.models.training import (
    DueDateType,
    RequirementFrequency,
    RequirementType,
    TrainingRecord,
    TrainingRequirement,
    TrainingStatus,
    TrainingType,
)
from app.models.user import Organization, User, UserStatus
from app.services.compliance_officer_service import AnnualComplianceReportService

pytestmark = [pytest.mark.integration]

# A past year, so no month of it is still in progress.
YEAR = 2025


async def _seed(db_session):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Monthly Report Department",
        slug=f"monthly-report-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    handle = uuid.uuid4().hex[:10]
    member = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"member-{handle}",
        email=f"{handle}@monthly-report.test",
        first_name="Test",
        last_name="Member",
        password_hash="x",
        status=UserStatus.ACTIVE,
        membership_type="active",
    )
    db_session.add(member)
    await db_session.flush()
    db_session.add(
        TrainingRequirement(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name="Annual Continuing Education",
            requirement_type=RequirementType.HOURS,
            required_hours=10.0,
            frequency=RequirementFrequency.ANNUAL,
            due_date_type=DueDateType.CALENDAR_PERIOD,
            year=YEAR,
            active=True,
            applies_to_all=True,
        )
    )
    for completed, hours in ((date(YEAR, 2, 10), 6.0), (date(YEAR, 4, 10), 6.0)):
        db_session.add(
            TrainingRecord(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                user_id=member.id,
                course_name="Continuing Education",
                training_type=TrainingType.CONTINUING_EDUCATION,
                status=TrainingStatus.COMPLETED,
                completion_date=completed,
                hours_completed=hours,
            )
        )
    await db_session.flush()
    return org


def _only_member(report):
    (member,) = report["member_compliance"]
    return member


async def test_a_month_with_no_training_reports_none(db_session):
    org = await _seed(db_session)

    report = await AnnualComplianceReportService(db_session).generate_monthly_report(
        org.id, YEAR, 3
    )

    assert report["executive_summary"]["total_training_hours"] == 0
    assert report["period_start"] == f"{YEAR}-03-01"
    assert report["period_end"] == f"{YEAR}-03-31"
    assert report["as_of"] == f"{YEAR}-03-31"
    # Six of ten hours by the end of March; April's six do not count yet.
    assert _only_member(report)["requirements_met"] == 0


async def test_standing_at_the_end_of_a_later_month_counts_the_year_so_far(
    db_session,
):
    org = await _seed(db_session)

    report = await AnnualComplianceReportService(db_session).generate_monthly_report(
        org.id, YEAR, 4
    )

    assert report["executive_summary"]["total_training_hours"] == 6.0
    assert _only_member(report)["requirements_met"] == 1
    assert report["report_type"] == "monthly_compliance"
    assert report["month"] == 4


async def test_the_annual_report_still_covers_the_year(db_session):
    org = await _seed(db_session)

    report = await AnnualComplianceReportService(db_session).generate_annual_report(
        org.id, YEAR
    )

    assert report["executive_summary"]["total_training_hours"] == 12.0
    assert report["report_type"] == "annual_compliance"


async def test_a_past_years_annual_report_grades_that_year(db_session):
    # A requirement with no fixed year follows the calendar: graded as of
    # today it is this year's window, which holds none of 2025's records.
    # The 2025 report grades the 2025 window, as of its last day.
    org = await _seed(db_session)
    requirement = (
        await db_session.execute(
            select(TrainingRequirement).where(
                TrainingRequirement.organization_id == org.id
            )
        )
    ).scalar_one()
    requirement.year = None
    await db_session.flush()

    report = await AnnualComplianceReportService(db_session).generate_annual_report(
        org.id, YEAR
    )

    assert report["as_of"] == f"{YEAR}-12-31"
    assert _only_member(report)["requirements_met"] == 1


async def _excluding_the_current_month(db_session, org):
    requirement = (
        await db_session.execute(
            select(TrainingRequirement).where(
                TrainingRequirement.organization_id == org.id
            )
        )
    ).scalar_one()
    requirement.include_current_month = False
    await db_session.flush()


async def test_a_closed_months_report_counts_that_month(db_session):
    # "Exclude the current month" leaves out the month still in progress.
    # April 2025 is over, so its report counts April's six hours, as the
    # monthly training report does; it graded as of March 31 instead.
    org = await _seed(db_session)
    await _excluding_the_current_month(db_session, org)

    report = await AnnualComplianceReportService(db_session).generate_monthly_report(
        org.id, YEAR, 4
    )

    assert report["as_of"] == f"{YEAR}-04-30"
    assert _only_member(report)["requirements_met"] == 1


async def test_a_closed_years_report_counts_its_december(db_session):
    org = await _seed(db_session)
    await _excluding_the_current_month(db_session, org)
    db_session.add(
        TrainingRecord(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            user_id=_member_id(await _members(db_session, org)),
            course_name="Continuing Education",
            training_type=TrainingType.CONTINUING_EDUCATION,
            status=TrainingStatus.COMPLETED,
            completion_date=date(YEAR, 12, 20),
            hours_completed=4.0,
        )
    )
    requirement = (
        await db_session.execute(
            select(TrainingRequirement).where(
                TrainingRequirement.organization_id == org.id
            )
        )
    ).scalar_one()
    # Twelve hours by April would meet ten; sixteen are needed, so only
    # December's four make it.
    requirement.required_hours = 16.0
    await db_session.flush()

    report = await AnnualComplianceReportService(db_session).generate_annual_report(
        org.id, YEAR
    )

    assert _only_member(report)["requirements_met"] == 1


async def _members(db_session, org):
    return (
        (await db_session.execute(select(User).where(User.organization_id == org.id)))
        .scalars()
        .all()
    )


def _member_id(members):
    (member,) = members
    return member.id


async def test_a_past_years_report_reads_instructors_as_of_today(
    db_session, monkeypatch
):
    # The qualification table holds today's qualifications only, so the
    # expiring window is measured from today, not from the report's year end.
    org = await _seed(db_session)
    seen = []

    async def summary(self, organization_id, today):
        seen.append(today)
        return {}

    monkeypatch.setattr(
        AnnualComplianceReportService, "_get_instructor_summary", summary
    )
    monkeypatch.setattr(
        "app.services.compliance_officer_service.resolve_org_today",
        AsyncMock(return_value=date(YEAR + 1, 6, 1)),
    )

    await AnnualComplianceReportService(db_session).generate_annual_report(org.id, YEAR)

    assert seen == [date(YEAR + 1, 6, 1)]
