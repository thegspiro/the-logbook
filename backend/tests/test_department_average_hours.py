"""A department's average hours per member counts the members it divides by.

Owner decision 2026-12-15: an average is the hours of current, non-exempt
members divided by how many there are -- the population the compliance
percentage grades. Before, the admin hub and the overview report added up
every record in the department, former and exempt members' included, and
divided by current members only, so a department whose retirees kept their
records read as training more than it does; the annual training report did
the same with shift hours.
"""

import uuid
from datetime import date, datetime, timezone

import pytest

from app.models.training import (
    ShiftCompletionReport,
    TrainingRecord,
    TrainingStatus,
    TrainingType,
)
from app.models.user import Organization, User, UserStatus
from app.services.admin_hub_service import MetricContext, _training_avg_hours
from app.services.reports_service import ReportsService

pytestmark = [pytest.mark.integration]

DAY = date(2026, 3, 10)
LEFT = datetime(2026, 4, 1, 12, tzinfo=timezone.utc)


async def _seed(db_session):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Average Department",
        slug=f"average-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    people = {}
    for key, status, exempt, hours in (
        ("active", UserStatus.ACTIVE, False, 4.0),
        ("probationary", UserStatus.PROBATIONARY, False, 2.0),
        ("exempt", UserStatus.ACTIVE, True, 10.0),
        ("former", UserStatus.DECEASED, False, 20.0),
    ):
        handle = uuid.uuid4().hex[:10]
        user = User(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            username=f"{key}-{handle}",
            email=f"{handle}@average.test",
            first_name=key.title(),
            last_name="Member",
            password_hash="x",
            status=status,
            compliance_exempt=exempt,
            # A former member with no recorded departure is read as leaving
            # today, so once 2026 is over they count as serving at its end.
            status_changed_at=LEFT if key == "former" else None,
        )
        db_session.add(user)
        await db_session.flush()
        db_session.add(
            TrainingRecord(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                user_id=user.id,
                course_name="Drill",
                training_type=TrainingType.CONTINUING_EDUCATION,
                status=TrainingStatus.COMPLETED,
                completion_date=DAY,
                hours_completed=hours,
            )
        )
        people[key] = user
    await db_session.flush()
    return org, people


async def test_the_admin_hub_average_counts_graded_members_only(db_session):
    org, people = await _seed(db_session)
    ctx = MetricContext(
        db=db_session,
        organization_id=org.id,
        user=people["active"],
        today=date(2026, 6, 1),
        timezone_name="UTC",
        local_midnight=datetime(2026, 6, 1, tzinfo=timezone.utc),
        enabled_modules={"training"},
    )

    value, _ = await _training_avg_hours(ctx)

    assert value == "3.0"


async def test_the_overview_report_average_counts_graded_members_only(db_session):
    org, _people = await _seed(db_session)

    report = await ReportsService(db_session).generate_report(
        org.id,
        "department_overview",
        start_date=date(2026, 1, 1),
        end_date=date(2026, 12, 31),
    )

    assert report["training"]["avg_hours_per_member"] == 3.0


async def test_the_annual_training_average_leaves_out_others_shift_hours(
    db_session,
):
    org, people = await _seed(db_session)
    db_session.add(
        ShiftCompletionReport(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            shift_date=DAY,
            trainee_id=people["exempt"].id,
            officer_id=people["active"].id,
            hours_on_shift=12.0,
            review_status="approved",
        )
    )
    await db_session.flush()

    report = await ReportsService(db_session).generate_report(
        org.id,
        "annual_training",
        start_date=date(2026, 1, 1),
        end_date=date(2026, 12, 31),
    )

    assert report["summary"]["avg_hours_per_member"] == 3.0
