"""The three monthly training emails, rendered from a graded month.

The chief's lists follow the spec's arithmetic: past the limit when the days
out reach it on the as-of date; a warning when the member crosses it on or
before the next report's as-of date; a missed periodic window listed once with
no day count (owner decision 2026-12-07). Everything a member or department
typed is escaped.
"""

import uuid
from datetime import date
from types import SimpleNamespace

import pytest

from app.services import email_templates_monthly_training as tpl
from app.services.monthly_training_report import Lapse, MemberMonth, MonthlyReport
from app.services.training_compliance import MemberCompliance, RequirementEvaluation

AS_OF = date(2026, 11, 30)
NEXT_AS_OF = date(2026, 12, 31)
ORG = SimpleNamespace(id="org-1", name="Falls Fire")
LINK_BASE = "https://logbook.example"

pytestmark = pytest.mark.unit


def _member(first="Alex", last="Rivera", member_id=None):
    return SimpleNamespace(
        id=member_id or str(uuid.uuid4()),
        first_name=first,
        last_name=last,
        preferred_name=None,
    )


def _req(name="EMT certification", limit=None):
    return SimpleNamespace(id=str(uuid.uuid4()), name=name, escalate_after_days=limit)


def _month(
    member,
    *,
    standing="compliant",
    evaluations=(),
    lapses=(),
    expiring=(),
    hours=0.0,
    sessions=(),
):
    return MemberMonth(
        graded=MemberCompliance(member, standing, None, tuple(evaluations)),
        lapses=tuple(lapses),
        expiring=tuple(expiring),
        hours_logged=hours,
        sessions_logged=tuple(sessions),
    )


def _report(*months):
    return MonthlyReport(
        organization_id="org-1",
        period="2026-11",
        as_of=AS_OF,
        next_as_of=NEXT_AS_OF,
        members=tuple(months),
    )


def _lapsed(member, req, since, *, standing="non_compliant"):
    ev = RequirementEvaluation(status="pending")
    return _month(
        member,
        standing=standing,
        evaluations=[(req, ev)],
        lapses=[Lapse(req, ev, since, False)],
    )


def _missed(member, req, current, required, unit="hours"):
    ev = RequirementEvaluation(
        status="in_progress",
        progress_current=current,
        progress_required=required,
        progress_unit=unit,
        window_end=AS_OF.isoformat(),
    )
    return _month(
        member,
        standing="non_compliant",
        evaluations=[(req, ev)],
        lapses=[Lapse(req, ev, None, True)],
    )


class TestTheLimitArithmetic:
    def test_crosses_before_the_next_report_is_a_warning(self):
        # Ruling (Task 6): the brief's "limit 45 since Nov 20 crosses Jan 4"
        # contradicts the spec's "crosses on or before next month's last day"
        # (Jan 4 is after Dec 31); the spec rule is kept.
        req = _req(limit=30)
        esc = tpl.escalation_for(_report(_lapsed(_member(), req, date(2026, 11, 20))))
        assert esc.past_limit == ()
        (row,) = esc.will_pass
        assert row.crosses_on == date(2026, 12, 20)
        assert row.days_out == 10

    def test_crossing_after_the_next_report_waits_for_that_report(self):
        req = _req(limit=45)
        esc = tpl.escalation_for(_report(_lapsed(_member(), req, date(2026, 11, 20))))
        assert esc.is_empty()

    def test_crossing_on_the_next_as_of_date_is_a_warning(self):
        req = _req(limit=41)  # Nov 20 + 41 days = Dec 31
        esc = tpl.escalation_for(_report(_lapsed(_member(), req, date(2026, 11, 20))))
        assert [r.crosses_on for r in esc.will_pass] == [NEXT_AS_OF]

    def test_past_the_limit(self):
        req = _req(limit=30)
        esc = tpl.escalation_for(_report(_lapsed(_member(), req, date(2026, 9, 3))))
        (row,) = esc.past_limit
        assert row.days_out == 88
        assert esc.will_pass == ()

    def test_reaching_the_limit_exactly_is_past(self):
        req = _req(limit=10)
        esc = tpl.escalation_for(_report(_lapsed(_member(), req, date(2026, 11, 20))))
        assert [r.days_out for r in esc.past_limit] == [10]

    def test_limit_zero_is_past_on_the_first_month_end(self):
        req = _req(limit=0)
        esc = tpl.escalation_for(_report(_lapsed(_member(), req, AS_OF)))
        (row,) = esc.past_limit
        assert row.days_out == 0

    def test_no_limit_is_absent(self):
        req = _req(limit=None)
        esc = tpl.escalation_for(_report(_lapsed(_member(), req, date(2025, 1, 1))))
        assert esc.is_empty()

    def test_rows_sorted_by_last_then_first_name_then_requirement(self):
        a, b = _req("Ladder", limit=0), _req("Hazmat", limit=0)
        zed = _member("Amy", "Zed")
        ava = _member("Bo", "Avery")
        ann = _member("Al", "Avery")
        ev = RequirementEvaluation(status="pending")
        zed_month = _lapsed(zed, a, AS_OF)
        ava_month = _month(
            ava,
            standing="non_compliant",
            evaluations=[(a, ev), (b, ev)],
            lapses=[Lapse(a, ev, AS_OF, False), Lapse(b, ev, AS_OF, False)],
        )
        ann_month = _lapsed(ann, a, AS_OF)
        esc = tpl.escalation_for(_report(zed_month, ava_month, ann_month))
        order = [(r.member.first_name, r.requirement.name) for r in esc.past_limit]
        assert order == [
            ("Al", "Ladder"),
            ("Bo", "Hazmat"),
            ("Bo", "Ladder"),
            ("Amy", "Ladder"),
        ]


def test_missed_period_listed_once_without_days():
    req = _req("Annual hours", limit=30)
    esc = tpl.escalation_for(_report(_missed(_member(), req, 38.5, 48)))
    assert esc.past_limit == ()
    assert esc.will_pass == ()
    (row,) = esc.missed
    assert row.days_out is None
    assert row.since is None
    assert row.missed_detail == "38.5 of 48 hours"

    rendered = tpl.render_chief_escalation(ORG, esc, _report(), LINK_BASE)
    assert rendered is not None
    assert rendered.text.count("Annual hours") == 1
    assert "38.5 of 48 hours" in rendered.text
    assert "days" not in rendered.text.split("Missed this period")[1]


def test_missed_period_without_a_limit_does_not_reach_the_chief():
    esc = tpl.escalation_for(_report(_missed(_member(), _req(limit=None), 2, 48)))
    assert esc.is_empty()


def test_no_chief_email_when_nothing_to_report():
    esc = tpl.escalation_for(_report(_month(_member())))
    assert esc.is_empty()
    assert tpl.render_chief_escalation(ORG, esc, _report(), LINK_BASE) is None


def test_chief_email_lists_both_sections_and_links_to_the_matrix():
    past = _lapsed(_member("Pat", "Lee"), _req("EMT", limit=30), date(2026, 9, 3))
    soon = _lapsed(_member("Sam", "Ng"), _req("CPR", limit=30), date(2026, 11, 20))
    report = _report(past, soon)
    rendered = tpl.render_chief_escalation(
        ORG, tpl.escalation_for(report), report, LINK_BASE
    )
    assert rendered is not None
    assert rendered.accent == tpl.ACCENT_RED
    assert rendered.chip == "Chief's escalation"
    assert rendered.title == "1 member past their compliance limit"
    assert "Past the limit" in rendered.body_html
    assert "Will pass the limit before the next report" in rendered.body_html
    assert "December 20, 2026" in rendered.text
    assert "88 days" in rendered.text
    assert f"{LINK_BASE}/training/admin?page=dashboard&tab=compliance" in rendered.text
    assert "\n" not in rendered.subject
    assert "\r" not in rendered.subject


def test_member_with_no_requirements_reads_not_applicable():
    month = _month(_member(), standing="not_applicable")
    rendered = tpl.render_member_summary(ORG, month, _report(month), LINK_BASE)
    assert "No training requirements apply to you" in rendered.text
    assert "requirements met" not in rendered.text
    assert "requirements met" not in rendered.subtitle


def test_names_are_escaped():
    req = _req("<b>EMT</b>", limit=0)
    month = _lapsed(_member("Al", "<script>alert(1)</script>"), req, AS_OF)
    report = _report(month)
    org = SimpleNamespace(id="org-1", name="<i>Falls</i>")
    bodies = [
        tpl.render_member_summary(org, month, report, LINK_BASE).body_html,
        tpl.render_officer_report(
            org, tpl.officer_sections(report, frozenset()), report, LINK_BASE
        ).body_html,
        tpl.render_chief_escalation(
            org, tpl.escalation_for(report), report, LINK_BASE
        ).body_html,
    ]
    for body in bodies:
        assert "<script>" not in body
        assert "<b>EMT" not in body
    assert "&lt;b&gt;EMT&lt;/b&gt;" in bodies[0]
    assert "&lt;script&gt;" in bodies[1]
    assert "&lt;script&gt;" in bodies[2]


def test_back_in_compliance_from_previous_ids():
    back = _member("Kim", "Back")
    still = _member("Lou", "Still")
    gone_id = str(uuid.uuid4())  # out last month, no longer on the roster
    report = _report(
        _month(back, standing="compliant"),
        _lapsed(still, _req(), date(2026, 10, 1)),
    )
    sections = tpl.officer_sections(
        report, frozenset({str(back.id), str(still.id), gone_id})
    )
    assert [m.id for m in sections.back_in_compliance] == [back.id]
    assert [row.member.id for row in sections.out_of_compliance] == [still.id]

    rendered = tpl.render_officer_report(ORG, sections, report, LINK_BASE)
    assert "Back in compliance since October" in rendered.text
    assert "Kim Back" in rendered.text


def test_officer_report_lists_lapses_open_periods_and_expiring():
    out = _member("Dee", "Out")
    lapse_req, open_req = _req("EMT"), _req("Monthly drills")
    lapse_ev = RequirementEvaluation(status="expired", expiry_date="2026-10-02")
    open_ev = RequirementEvaluation(
        status="in_progress",
        progress_current=4,
        progress_required=12,
        progress_unit="hours",
        window_end="2026-12-31",
    )
    out_month = _month(
        out,
        standing="non_compliant",
        evaluations=[(lapse_req, lapse_ev), (open_req, open_ev)],
        lapses=[Lapse(lapse_req, lapse_ev, date(2026, 10, 2), False)],
    )
    fine = _member("Fay", "Fine")
    cpr = _req("CPR")
    late_cert = _req("Pump ops")
    fine_month = _month(
        fine,
        evaluations=[
            (cpr, RequirementEvaluation(status="completed", expiry_date="2026-12-15")),
            (
                late_cert,
                RequirementEvaluation(status="completed", expiry_date="2027-01-15"),
            ),
        ],
    )
    report = _report(out_month, fine_month)
    sections = tpl.officer_sections(report, frozenset())
    (row,) = sections.out_of_compliance
    assert [req.name for req, _detail in row.items] == ["EMT", "Monthly drills"]
    assert [(m.id, r.name, d) for m, r, d in sections.expiring_before_next] == [
        (fine.id, "CPR", date(2026, 12, 15))
    ]

    rendered = tpl.render_officer_report(ORG, sections, report, LINK_BASE)
    assert rendered.accent == tpl.ACCENT_AMBER
    assert rendered.chip == "Training officer report"
    assert rendered.title == "November compliance report"
    assert "1 member not in compliance" in rendered.subtitle
    assert "October 2, 2026 (59 days)" in rendered.text
    assert "4 of 12 hours" in rendered.text
    assert "Pump ops" not in rendered.text
    assert f"{LINK_BASE}/training/admin?page=dashboard&tab=compliance" in rendered.text


def test_fully_compliant_member_still_gets_summary_with_expiring_section():
    member = _member("Alex", "Rivera")
    cpr = _req("CPR")
    hours = _req("Annual hours")
    month = _month(
        member,
        evaluations=[
            (cpr, RequirementEvaluation(status="completed", expiry_date="2027-01-20")),
            (hours, RequirementEvaluation(status="completed")),
        ],
        expiring=[(cpr, date(2027, 1, 20))],
        hours=6.5,
        sessions=("Ladder drill", "Hose ops"),
    )
    rendered = tpl.render_member_summary(ORG, month, _report(month), LINK_BASE)
    assert rendered.accent == tpl.ACCENT_BLUE
    assert rendered.chip == "Monthly training summary"
    assert rendered.title == "Your November training summary"
    assert rendered.subtitle == "As of November 30, 2026 · 2 of 2 requirements met"
    assert "Expiring soon" in rendered.text
    assert "CPR" in rendered.text
    assert "January 20, 2027" in rendered.text
    assert "6.5 hours across 2 sessions" in rendered.text
    assert f"{LINK_BASE}/training/my-training" in rendered.body_html
    assert "Hi Alex" in rendered.text


def test_member_summary_shows_lapse_and_open_progress():
    member = _member()
    emt = _req("EMT")
    drills = _req("Monthly drills")
    lapse_ev = RequirementEvaluation(status="expired", expiry_date="2026-10-02")
    open_ev = RequirementEvaluation(
        status="in_progress",
        progress_current=4,
        progress_required=12,
        progress_unit="hours",
        window_end="2026-12-31",
    )
    month = _month(
        member,
        standing="non_compliant",
        evaluations=[(emt, lapse_ev), (drills, open_ev)],
        lapses=[Lapse(emt, lapse_ev, date(2026, 10, 2), False)],
    )
    rendered = tpl.render_member_summary(ORG, month, _report(month), LINK_BASE)
    assert rendered.subtitle == "As of November 30, 2026 · 0 of 2 requirements met"
    assert "Lapsed October 2, 2026" in rendered.text
    assert "In progress: 4 of 12 hours" in rendered.text
    assert "callout" in rendered.body_html


def test_chief_title_counts_members_not_rows():
    member = _member("Pat", "Lee")
    a, b = _req("EMT", limit=0), _req("CPR", limit=0)
    ev = RequirementEvaluation(status="pending")
    month = _month(
        member,
        standing="non_compliant",
        evaluations=[(a, ev), (b, ev)],
        lapses=[Lapse(a, ev, AS_OF, False), Lapse(b, ev, AS_OF, False)],
    )
    report = _report(month)
    rendered = tpl.render_chief_escalation(
        ORG, tpl.escalation_for(report), report, LINK_BASE
    )
    assert rendered is not None
    assert rendered.title == "1 member past their compliance limit"
    assert "1 member past" in rendered.subject


@pytest.mark.parametrize("standing", ["at_risk", "compliant"])
def test_officer_report_lists_a_miss_by_a_member_still_in_compliance(standing):
    # Overall standing comes from every counted requirement, so a member can
    # miss one periodic requirement and still be at risk or compliant. The
    # officer's report is the only monthly email that lists the miss.
    member = _member("Jo", "Park")
    month = _missed(member, _req("Annual hours"), 38.5, 48)
    month = MemberMonth(
        graded=MemberCompliance(member, standing, None, month.graded.evaluations),
        lapses=month.lapses,
        expiring=(),
        hours_logged=0.0,
        sessions_logged=(),
    )
    report = _report(month)
    sections = tpl.officer_sections(report, frozenset())
    assert sections.out_of_compliance == ()
    (row,) = sections.missed_periods
    assert row.member is member
    assert row.items[0][1] == "Missed: 38.5 of 48 hours"

    rendered = tpl.render_officer_report(ORG, sections, report, LINK_BASE)
    assert "Missed a period" in rendered.body_html
    assert "Annual hours: Missed: 38.5 of 48 hours" in rendered.text
    assert "Not in compliance: 0" in rendered.text


def test_a_non_compliant_members_miss_is_not_listed_twice():
    report = _report(_missed(_member(), _req("Annual hours"), 38.5, 48))
    sections = tpl.officer_sections(report, frozenset())
    assert len(sections.out_of_compliance) == 1
    assert sections.missed_periods == ()


def test_leadership_links_open_the_compliance_matrix_tab():
    # /training/admin/compliance is not a route; the hub selects its area and
    # tab by query string (frontend/src/modules/training/routes.tsx).
    assert tpl.COMPLIANCE_PATH == "/training/admin?page=dashboard&tab=compliance"


def test_a_member_whose_requirements_are_all_ungraded_is_not_told_0_of_0():
    """Every requirement in its catch-up period, or with no session held yet,
    is counted neither for nor against the member: "0 of 0 requirements met"
    is an empty denominator read as a score (CLAUDE.md pitfall #29)."""
    member = _member()
    catch_up = RequirementEvaluation(status="catch_up")
    not_held = RequirementEvaluation(status="not_applicable")
    month = _month(
        member,
        standing="not_applicable",
        evaluations=[(_req("EMT"), catch_up), (_req("Drills"), not_held)],
    )
    rendered = tpl.render_member_summary(ORG, month, _report(month), LINK_BASE)
    assert "0 of 0" not in rendered.text
    assert "0 of 0" not in rendered.subtitle
    assert rendered.subtitle == (
        "As of November 30, 2026 · None of your requirements are graded yet"
    )
    assert "Requirements: None of your requirements are graded yet" in rendered.text


def test_a_missed_period_gets_a_callout_in_the_member_summary():
    member = _member()
    drills = _req("Monthly drills")
    month = _missed(member, drills, 2, 4)
    rendered = tpl.render_member_summary(ORG, month, _report(month), LINK_BASE)
    assert "Missed last period: You did not meet Monthly drills" in rendered.text
    assert "callout-title-warning" in rendered.body_html
    assert "Needs your attention" not in rendered.text


def test_a_lapse_and_a_missed_period_each_get_their_callout():
    member = _member()
    emt, drills = _req("EMT"), _req("Monthly drills")
    lapse_ev = RequirementEvaluation(status="expired", expiry_date="2026-10-02")
    missed_ev = RequirementEvaluation(
        status="in_progress",
        progress_current=1,
        progress_required=4,
        progress_unit="hours",
        window_end=AS_OF.isoformat(),
    )
    month = _month(
        member,
        standing="non_compliant",
        evaluations=[(emt, lapse_ev), (drills, missed_ev)],
        lapses=[
            Lapse(emt, lapse_ev, date(2026, 10, 2), False),
            Lapse(drills, missed_ev, None, True),
        ],
    )
    rendered = tpl.render_member_summary(ORG, month, _report(month), LINK_BASE)
    assert "Needs your attention: You are out of compliance on EMT." in rendered.text
    assert "Missed last period: You did not meet Monthly drills" in rendered.text
    assert "out of compliance on EMT, Monthly drills" not in rendered.text


def test_a_missed_periods_name_is_escaped_in_the_callout():
    month = _missed(_member(), _req("<b>Drills</b>"), 1, 4)
    rendered = tpl.render_member_summary(ORG, month, _report(month), LINK_BASE)
    assert "<b>Drills</b>" not in rendered.body_html
    assert "&lt;b&gt;Drills&lt;/b&gt;" in rendered.body_html


def test_a_missed_period_is_dated_by_its_own_window_not_the_report():
    """A custom window can close mid-month, and the next need not have opened
    by the time the email goes out: the callout names each requirement's own
    end date and does not claim a new period has started."""
    member = _member()
    drills = _req("Monthly drills")
    custom = _req("Annual hours")
    drills_ev = RequirementEvaluation(
        status="in_progress",
        progress_current=1,
        progress_required=4,
        progress_unit="hours",
        window_end=AS_OF.isoformat(),
    )
    custom_ev = RequirementEvaluation(
        status="in_progress",
        progress_current=10,
        progress_required=40,
        progress_unit="hours",
        window_end="2026-11-15",
    )
    month = _month(
        member,
        standing="non_compliant",
        evaluations=[(drills, drills_ev), (custom, custom_ev)],
        lapses=[
            Lapse(drills, drills_ev, None, True),
            Lapse(custom, custom_ev, None, True),
        ],
    )
    rendered = tpl.render_member_summary(ORG, month, _report(month), LINK_BASE)
    assert (
        "Missed last period: You did not meet Monthly drills "
        "(period ended November 30, 2026), Annual hours "
        "(period ended November 15, 2026)."
    ) in rendered.text
    assert "new period has started" not in rendered.text
