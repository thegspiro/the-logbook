"""Event count requirements in the Reports page and in evaluations.

Owner decision, 2026-12-19: the standing a member's profile shows must also
be a data point an annual review and a report can use. Both read
``EventCountRequirementService.standings`` (pitfall #29).
"""

from datetime import date
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import event as sa_event

from app.services.evaluation_data_service import (
    EvaluationDataService,
    compute_coverage,
)
from app.services.reports_service import ReportsService
from tests.test_event_count_requirement_service import (
    OUTREACH,
    _at,
    _event,
    _member,
    _org,
    _profile,
    _rsvp,
)

pytestmark = [pytest.mark.integration]

QUARTERLY = {**OUTREACH, "id": "quarterly", "period": "quarter", "required_count": 1}


async def _setup(db_session, requirements):
    org = await _org(db_session)
    member = await _member(db_session, org, last="Adams")
    await _profile(db_session, org, requirements)
    # One outreach event in each of the first two quarters of 2025.
    for month in (2, 5):
        event = await _event(db_session, org, _at(month, 1), title=f"Visit {month}")
        await _rsvp(db_session, org, event, member, checked_in=True)
    return org, member


async def _figures(db_session, org, member, start, end):
    coverage = compute_coverage(start, end, [(date(2020, 1, 1), None)], [])
    assert coverage is not None
    db_session.expunge_all()
    return await EvaluationDataService(db_session).compute(
        org.id,
        member,
        coverage,
        ["events.requirements", "events.requirements_met_pct"],
        ZoneInfo("UTC"),
    )


async def test_a_review_lists_each_requirement_period_it_overlaps(db_session):
    org, member = await _setup(db_session, [QUARTERLY])

    figures = await _figures(
        db_session, org, member, date(2025, 1, 1), date(2025, 12, 31)
    )

    lines = figures["events.requirements"]["value"]
    assert [line["label"] for line in lines] == [
        "Community outreach, Jan 1 – Mar 31, 2025: 1 of 1 event (met)",
        "Community outreach, Apr 1 – Jun 30, 2025: 1 of 1 event (met)",
        "Community outreach, Jul 1 – Sep 30, 2025: 0 of 1 event (not met)",
        "Community outreach, Oct 1 – Dec 31, 2025: 0 of 1 event (not met)",
    ]
    met = figures["events.requirements_met_pct"]
    assert met["value"] == 50.0
    assert met["breakdown"] == "2 of 4 periods met"


async def test_a_member_with_no_requirement_has_nothing_to_show(db_session):
    org = await _org(db_session)
    member = await _member(db_session, org)

    figures = await _figures(
        db_session, org, member, date(2025, 1, 1), date(2025, 12, 31)
    )

    assert figures["events.requirements"]["available"] is False
    assert figures["events.requirements_met_pct"]["available"] is False


async def test_the_report_has_a_row_per_member_requirement_and_period(db_session):
    org, member = await _setup(db_session, [OUTREACH])
    other = await _member(db_session, org, last="Baker")

    db_session.expunge_all()
    report = await ReportsService(db_session).generate_report(
        org.id, "event_requirements", date(2025, 1, 1), date(2025, 12, 31)
    )

    rows = [
        (r["member_name"], r["attended_count"], r["target"], r["status_label"])
        for r in report["entries"]
    ]
    assert rows == [
        ("Test Adams", 2, 3, "Not met"),
        ("Test Baker", 0, 3, "Not met"),
    ]
    assert report["entries"][0]["events_text"] == "Visit 2; Visit 5"
    assert report["entries"][0]["events"][0]["date"] == "2025-02-01"
    assert report["summary"] == {
        "requirements": 1,
        "members": 2,
        "met": 0,
        "not_met": 2,
    }
    assert other.id in {r["user_id"] for r in report["entries"]}


async def test_the_report_can_be_narrowed_to_one_requirement(db_session):
    org, _member_ = await _setup(
        db_session, [OUTREACH, {**QUARTERLY, "name": "Quarterly"}]
    )

    db_session.expunge_all()
    report = await ReportsService(db_session).generate_report(
        org.id,
        "event_requirements",
        date(2025, 1, 1),
        date(2025, 3, 31),
        {"requirement_id": "quarterly"},
    )

    assert [r["requirement_name"] for r in report["entries"]] == ["Quarterly"]


async def test_an_end_date_alone_reports_from_january_1(db_session):
    org, _member_ = await _setup(db_session, [QUARTERLY])

    db_session.expunge_all()
    report = await ReportsService(db_session).generate_report(
        org.id, "event_requirements", None, date(2025, 12, 31)
    )

    assert [r["period_start"] for r in report["entries"]] == [
        "2025-01-01",
        "2025-04-01",
        "2025-07-01",
        "2025-10-01",
    ]


async def test_reversed_dates_are_refused_with_a_reason(db_session):
    org, _member_ = await _setup(db_session, [QUARTERLY])

    report = await ReportsService(db_session).generate_report(
        org.id, "event_requirements", date(2025, 12, 31), date(2025, 10, 1)
    )

    assert report == {"error": "The start date is after the end date"}


async def test_a_year_of_mid_month_requirements_is_counted_in_one_query_each(
    db_session,
):
    # Twenty monthly requirements that reset on the 15th touch 13 periods
    # each in a calendar year: 260 in all, which the default report range
    # must still answer (Devin review, 2026-12-20).
    monthly = [
        {
            **OUTREACH,
            "id": f"m{i}",
            "name": f"Monthly {i}",
            "period": "month",
            "period_start_day": 15,
            "required_count": 1,
        }
        for i in range(20)
    ]
    org, _member_ = await _setup(db_session, monthly)
    statements: list = []

    def _record(_conn, _cursor, statement, *_rest):
        statements.append(statement)

    engine = db_session.bind.sync_engine
    sa_event.listen(engine, "before_cursor_execute", _record)
    try:
        db_session.expunge_all()
        report = await ReportsService(db_session).generate_report(
            org.id, "event_requirements", date(2025, 1, 1), date(2025, 12, 31)
        )
    finally:
        sa_event.remove(engine, "before_cursor_execute", _record)

    assert "error" not in report
    assert len(report["entries"]) == 260
    attendance_reads = [s for s in statements if "event_rsvps" in s]
    assert len(attendance_reads) == 20
    february = [
        r
        for r in report["entries"]
        if r["requirement_id"] == "m0" and r["period_start"] == "2025-01-15"
    ]
    assert [r["attended_count"] for r in february] == [1]


async def test_five_calendar_years_with_two_leap_days_are_counted(db_session):
    org, _member_ = await _setup(db_session, [QUARTERLY])

    db_session.expunge_all()
    report = await ReportsService(db_session).generate_report(
        org.id, "event_requirements", date(2020, 1, 1), date(2024, 12, 31)
    )
    assert "error" not in report
    assert len(report["entries"]) == 20

    report = await ReportsService(db_session).generate_report(
        org.id, "event_requirements", date(2020, 1, 1), date(2025, 1, 1)
    )
    assert report == {"error": "Choose a range of five years or less"}


async def test_a_range_over_five_years_is_refused(db_session):
    org, member = await _setup(db_session, [QUARTERLY])

    db_session.expunge_all()
    report = await ReportsService(db_session).generate_report(
        org.id, "event_requirements", date(2019, 1, 1), date(2025, 12, 31)
    )
    assert report == {"error": "Choose a range of five years or less"}

    figures = await _figures(
        db_session, org, member, date(2019, 1, 1), date(2025, 12, 31)
    )
    assert figures["events.requirements"]["available"] is False
    assert "five years" in figures["events.requirements"]["note"]
