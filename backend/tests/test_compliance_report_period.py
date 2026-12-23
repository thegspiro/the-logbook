"""A "monthly" compliance report is built from its month (CS-9).

It used to be the annual report relabelled: `generate_report` built the
period label and stored `period_month`, then asked
`generate_annual_report(org, year=year)` for the figures, so two monthly
reports of one year held identical numbers. The monthly path now calls
`generate_monthly_report(org, year=year, month=month)`; what a month's figures
mean is pinned against real rows in `test_monthly_compliance_report.py`.

DB mocked; no MySQL.
"""

import pytest

from app.services.compliance_config_service import (
    ComplianceReportService,
    report_period_label,
)


def test_the_label_names_the_period():
    assert report_period_label("monthly", 2026, 2) == "February 2026"
    assert report_period_label("quarterly", 2026, 6) == "Q2 2026"


@pytest.mark.parametrize("report_type", ["monthly", "quarterly"])
async def test_a_dated_report_without_a_month_is_refused(report_type):
    with pytest.raises(ValueError, match="needs a month"):
        await ComplianceReportService(None).generate_report("org", report_type, 2026)


async def test_report_type_is_still_constrained_to_the_known_values():
    """The CS-9 guard stays: this is persisted and interpolated into email."""
    with pytest.raises(ValueError, match="report_type must be"):
        await ComplianceReportService(None).generate_report("org", "weekly", 2026, 1)
