"""A report on a period lists the members who served during it.

Owner decision 2026-12-15: a member who has left keeps their figures up to
the day they left, because some departments take members back. The period
reports listed current members only, so a member who retired in June
vanished from the report on the year they spent half of in service. They now
appear, marked as a former member, with only what they did through their last
day; department figures (member count, average, compliance percentage,
requirement analysis) stay on the members serving today.
"""

from datetime import date, datetime, timezone
from typing import Any
from uuid import UUID

import pytest

from app.api.v1.endpoints.training import get_compliance_summary
from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryStatus,
)
from app.models.training import (
    DueDateType,
    RequirementFrequency,
    RequirementType,
    TrainingRecord,
    TrainingRequirement,
    TrainingStatus,
)
from app.models.user import MemberServicePeriod, User, UserStatus
from app.services.compliance_officer_service import AnnualComplianceReportService
from app.services.period_roster import FORMER_MEMBER_SUFFIX
from app.services.reports_service import ReportsService
from tests.clock_support import reread_each_test
from tests.test_profile_card_standing import (
    HOURS_TYPES,
    _config,
    _hours_reqs,
    _member,
    _org,
    _uid,
)

pytestmark = [pytest.mark.integration]


def _clock() -> dict[str, Any]:
    return {"YEAR": datetime.now(timezone.utc).year - 1}


(YEAR,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


async def _record(db, org, user, training_type, day, hours=4.0) -> None:
    db.add(
        TrainingRecord(
            id=_uid(),
            organization_id=org.id,
            user_id=user.id,
            course_name="Company Drill",
            training_type=training_type,
            status=TrainingStatus.COMPLETED,
            completion_date=day,
            hours_completed=hours,
        )
    )
    await db.flush()


async def _leave(db, user, status, day: date) -> None:
    user.status = status
    user.status_changed_at = datetime(
        day.year, day.month, day.day, 12, tzinfo=timezone.utc
    )
    await db.flush()


async def _seed(db):
    """Last year: a current member, one who retired on June 30, and one
    who left before the year began."""
    org, _today = await _org(db)
    await _config(db, org)
    await _hours_reqs(db, org, 2)

    current = await _member(db, org, "Current")
    await _record(db, org, current, HOURS_TYPES[0], date(YEAR, 3, 1))
    await _record(db, org, current, HOURS_TYPES[1], date(YEAR, 3, 1))

    former = await _member(db, org, "Former")
    await _record(db, org, former, HOURS_TYPES[0], date(YEAR, 3, 1))
    # After their last day, so neither counted nor graded.
    await _record(db, org, former, HOURS_TYPES[1], date(YEAR, 9, 1), hours=6.0)
    await _leave(db, former, UserStatus.DECEASED, date(YEAR, 6, 30))

    earlier = await _member(db, org, "Earlier")
    await _record(db, org, earlier, HOURS_TYPES[0], date(YEAR, 2, 1))
    await _leave(db, earlier, UserStatus.DROPPED_VOLUNTARY, date(YEAR - 1, 12, 1))
    return org


def _by_name(rows, key):
    return {row[key]: row for row in rows}


async def test_annual_training_lists_a_member_who_left_during_the_year(db_session):
    org = await _seed(db_session)

    report = await ReportsService(db_session).generate_report(
        org.id,
        "annual_training",
        start_date=date(YEAR, 1, 1),
        end_date=date(YEAR, 12, 31),
    )

    rows = _by_name(report["entries"], "member_name")
    assert set(rows) == {
        "Current Member",
        f"Former Member{FORMER_MEMBER_SUFFIX}",
    }
    assert rows[f"Former Member{FORMER_MEMBER_SUFFIX}"]["training_hours"] == 4.0
    assert rows[f"Former Member{FORMER_MEMBER_SUFFIX}"]["courses_completed"] == 1
    assert rows["Current Member"]["training_hours"] == 8.0
    # The department's figures are the members serving today.
    assert report["summary"]["total_members"] == 1
    assert report["summary"]["avg_hours_per_member"] == 8.0
    # The total adds up the rows it sits beside.
    assert report["summary"]["total_training_hours"] == 12.0


async def test_training_summary_lists_a_member_who_left_during_the_year(db_session):
    org = await _seed(db_session)

    report = await ReportsService(db_session).generate_report(
        org.id,
        "training_summary",
        start_date=date(YEAR, 1, 1),
        end_date=date(YEAR, 12, 31),
    )

    rows = _by_name(report["entries"], "member_name")
    assert set(rows) == {
        "Current Member",
        f"Former Member{FORMER_MEMBER_SUFFIX}",
    }
    former = rows[f"Former Member{FORMER_MEMBER_SUFFIX}"]
    assert former["total_hours"] == 4.0
    assert former["completed_courses"] == 1


async def test_annual_compliance_grades_a_former_member_through_their_last_day(
    db_session,
):
    org = await _seed(db_session)

    report = await AnnualComplianceReportService(db_session).generate_annual_report(
        org.id, YEAR
    )

    rows = _by_name(report["member_compliance"], "name")
    assert set(rows) == {
        "Current Member",
        f"Former Member{FORMER_MEMBER_SUFFIX}",
    }
    former = rows[f"Former Member{FORMER_MEMBER_SUFFIX}"]
    assert former["former"] is True
    assert former["left_on"] == date(YEAR, 6, 30).isoformat()
    assert (former["requirements_met"], former["requirements_total"]) == (1, 2)
    assert former["hours_completed"] == 4.0
    assert former["counted"] is False
    assert rows["Current Member"]["former"] is False

    summary = report["executive_summary"]
    assert summary["total_members"] == 1
    assert summary["fully_compliant_members"] == 1
    assert summary["overall_compliance_pct"] == 100.0
    assert summary["non_compliant_members"] == 0
    assert summary["at_risk_members"] == 0
    for analysis in report["requirement_analysis"]:
        assert (analysis["members_compliant"], analysis["members_total"]) == (1, 1)


async def test_a_member_who_left_after_the_period_counts_in_its_figures(
    db_session,
):
    """Retired this year, so they served all of last year."""
    org = await _seed(db_session)
    later = await _member(db_session, org, "Later")
    await _record(db_session, org, later, HOURS_TYPES[0], date(YEAR, 3, 1))
    await _leave(db_session, later, UserStatus.DECEASED, date(YEAR + 1, 1, 1))

    report = await AnnualComplianceReportService(db_session).generate_annual_report(
        org.id, YEAR
    )

    rows = _by_name(report["member_compliance"], "name")
    later_row = rows[f"Later Member{FORMER_MEMBER_SUFFIX}"]
    assert later_row["counted"] is True
    assert (later_row["requirements_met"], later_row["requirements_total"]) == (1, 2)
    summary = report["executive_summary"]
    assert summary["total_members"] == 2
    assert summary["fully_compliant_members"] == 1
    assert summary["overall_compliance_pct"] == 50.0


async def test_a_member_hired_after_the_period_is_not_in_it(db_session):
    """Joined and left this year: nothing to do with last year's report."""
    org = await _seed(db_session)
    later = await _member(db_session, org, "Newcomer")
    later.hire_date = date(YEAR + 1, 1, 1)
    await _leave(db_session, later, UserStatus.DROPPED_VOLUNTARY, date(YEAR + 1, 1, 2))

    report = await AnnualComplianceReportService(db_session).generate_annual_report(
        org.id, YEAR
    )

    names = {row["name"] for row in report["member_compliance"]}
    assert f"Newcomer Member{FORMER_MEMBER_SUFFIX}" not in names
    assert report["executive_summary"]["total_members"] == 1


async def test_a_member_away_at_the_period_end_is_not_counted_in_it(db_session):
    """Served Jan-Mar, away from April, back this year and gone again: listed
    for what they did, but not serving on December 31."""
    org = await _seed(db_session)
    returner = await _member(db_session, org, "Returner")
    await _record(db_session, org, returner, HOURS_TYPES[0], date(YEAR, 2, 1))
    for start, end in (
        (date(YEAR - 5, 1, 1), date(YEAR, 3, 31)),
        (date(YEAR + 1, 1, 1), date(YEAR + 1, 1, 2)),
    ):
        db_session.add(
            MemberServicePeriod(
                id=_uid(),
                organization_id=org.id,
                user_id=returner.id,
                start_date=start,
                end_date=end,
            )
        )
    await _leave(db_session, returner, UserStatus.DECEASED, date(YEAR + 1, 1, 2))

    report = await AnnualComplianceReportService(db_session).generate_annual_report(
        org.id, YEAR
    )

    rows = _by_name(report["member_compliance"], "name")
    row = rows[f"Returner Member{FORMER_MEMBER_SUFFIX}"]
    assert row["counted"] is False
    assert report["executive_summary"]["total_members"] == 1


async def test_a_former_member_is_graded_on_the_window_they_left_in(db_session):
    """A quarterly requirement met in May by a member who left June 30: the
    year's report grades them on the second quarter, so May's training has
    to be loaded for them, not only the fourth quarter's."""
    org, _today = await _org(db_session)
    await _config(db_session, org)
    db_session.add(
        TrainingRequirement(
            id=_uid(),
            organization_id=org.id,
            name="Quarterly hours",
            requirement_type=RequirementType.HOURS,
            training_type=HOURS_TYPES[0],
            required_hours=4,
            frequency=RequirementFrequency.QUARTERLY,
            due_date_type=DueDateType.CALENDAR_PERIOD,
            applies_to_all=True,
            active=True,
        )
    )
    former = await _member(db_session, org, "Former")
    await _record(db_session, org, former, HOURS_TYPES[0], date(YEAR, 5, 10))
    await _leave(db_session, former, UserStatus.DECEASED, date(YEAR, 6, 30))

    report = await AnnualComplianceReportService(db_session).generate_annual_report(
        org.id, YEAR
    )

    row = _by_name(report["member_compliance"], "name")[
        f"Former Member{FORMER_MEMBER_SUFFIX}"
    ]
    assert (row["requirements_met"], row["requirements_total"]) == (1, 1)


async def test_a_former_member_keeps_the_months_their_profile_grades(db_session):
    """A department that leaves out the month in progress, and a member who
    left on June 15 after training on June 5. Their profile grades them
    through May, so June 5 does not count. The year is closed by the time
    its report runs, and the report counts December because December has
    finished. June had not finished when this member left, so their row
    keeps the profile's months and is not met."""
    org, _today = await _org(db_session)
    await _config(db_session, org, include_current_month=False)
    await _hours_reqs(db_session, org, 1)
    former = await _member(db_session, org, "Former")
    await _record(db_session, org, former, HOURS_TYPES[0], date(YEAR, 6, 5))
    await _leave(db_session, former, UserStatus.DECEASED, date(YEAR, 6, 15))

    card = await get_compliance_summary(
        user_id=UUID(former.id),
        db=db_session,
        current_user=User(id=former.id, organization_id=org.id),
    )
    report = await AnnualComplianceReportService(db_session).generate_annual_report(
        org.id, YEAR
    )

    row = _by_name(report["member_compliance"], "name")[
        f"Former Member{FORMER_MEMBER_SUFFIX}"
    ]
    assert (card.requirements_met, card.requirements_total) == (0, 1)
    assert (row["requirements_met"], row["requirements_total"]) == (0, 1)


async def test_a_former_member_admin_hours_stop_at_their_last_day(db_session):
    """Admin hours are cut at the same last day as training credit: the
    June entry counts and the September one, after the June 30 retirement,
    does not, in the member's row or the report's totals."""
    org = await _seed(db_session)
    rows = _by_name(
        (
            await AnnualComplianceReportService(db_session).generate_annual_report(
                org.id, YEAR
            )
        )["member_compliance"],
        "name",
    )
    former_id = rows[f"Former Member{FORMER_MEMBER_SUFFIX}"]["user_id"]

    category = AdminHoursCategory(id=_uid(), organization_id=org.id, name="Office")
    db_session.add(category)
    await db_session.flush()
    for month, minutes in ((6, 60), (9, 120)):
        start = datetime(YEAR, month, 15, 16, tzinfo=timezone.utc)
        db_session.add(
            AdminHoursEntry(
                id=_uid(),
                organization_id=org.id,
                user_id=former_id,
                category_id=category.id,
                clock_in_at=start,
                clock_out_at=start.replace(hour=18),
                duration_minutes=minutes,
                status=AdminHoursEntryStatus.APPROVED,
            )
        )
    await db_session.flush()

    report = await AnnualComplianceReportService(db_session).generate_annual_report(
        org.id, YEAR
    )

    former = _by_name(report["member_compliance"], "name")[
        f"Former Member{FORMER_MEMBER_SUFFIX}"
    ]
    assert former["admin_hours_approved"] == 1.0
    assert report["admin_hours_summary"]["total_approved_hours"] == 1.0
    assert report["executive_summary"]["total_admin_hours"] == 1.0
