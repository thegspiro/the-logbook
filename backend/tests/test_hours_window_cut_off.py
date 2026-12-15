"""A record dated after the evaluation cut-off does not count (audit 2026-12-15).

With ``include_current_month`` off, a requirement is graded as of the last day
of the previous month: "the in-progress month is excluded from windows"
(``resolve_as_of_date``). Annual, quarterly and biannual windows run past that
cut-off, and both the grader and My Training's detail summed every record in
the window, so hours logged this month met a requirement while the month
breakdown beside the total stopped at last month and did not add up to it.
The knowledge-test branch and the month breakdown already stopped at the
cut-off; the sum now does too.
"""

from datetime import date
from types import SimpleNamespace

import pytest

from tests.test_requirement_detail_agrees_with_grader import _both, _record, _req

pytestmark = pytest.mark.unit

TODAY = date(2026, 12, 15)


def _annual_24h():
    return _req(required_hours=24.0, name_match_until=None)


class TestTheCurrentMonthExcluded:
    def test_hours_logged_this_month_do_not_count(self):
        records = [
            _record(id="a", completion_date=date(2026, 6, 1), hours_completed=20.0),
            _record(id="b", completion_date=date(2026, 12, 5), hours_completed=6.0),
        ]
        detail, graded = _both(
            _annual_24h(), records, today=TODAY, include_current_month=False
        )

        assert graded.progress_current == 20.0
        assert graded.status == "in_progress"
        assert detail["completed_hours"] == 20.0
        assert detail["is_met"] is False

    def test_the_total_is_the_sum_of_the_month_rows(self):
        records = [
            _record(id="a", completion_date=date(2026, 6, 1), hours_completed=20.0),
            _record(id="b", completion_date=date(2026, 12, 5), hours_completed=6.0),
        ]
        detail, _ = _both(
            _annual_24h(), records, today=TODAY, include_current_month=False
        )

        rows = detail["monthly_hours"]
        assert sum(row["hours"] for row in rows) == detail["completed_hours"]

    def test_a_quarterly_window_stops_at_the_cut_off_too(self):
        req = _req(
            frequency=SimpleNamespace(value="quarterly"),
            required_hours=6.0,
            name_match_until=None,
        )
        # Q4: October to December; graded as of November 30.
        records = [
            _record(id="a", completion_date=date(2026, 10, 3), hours_completed=4.0),
            _record(id="b", completion_date=date(2026, 12, 2), hours_completed=4.0),
        ]
        detail, graded = _both(req, records, today=TODAY, include_current_month=False)

        assert graded.progress_current == 4.0
        assert detail["completed_hours"] == 4.0


class TestTheCurrentMonthIncluded:
    def test_this_months_hours_count(self):
        records = [
            _record(id="a", completion_date=date(2026, 6, 1), hours_completed=20.0),
            _record(id="b", completion_date=date(2026, 12, 5), hours_completed=6.0),
        ]
        detail, graded = _both(
            _annual_24h(), records, today=TODAY, include_current_month=True
        )

        assert graded.progress_current == 26.0
        assert graded.status == "completed"
        assert detail["is_met"] is True

    def test_a_record_dated_after_today_does_not_count(self):
        records = [
            _record(id="a", completion_date=date(2026, 6, 1), hours_completed=20.0),
            _record(id="b", completion_date=date(2026, 12, 20), hours_completed=6.0),
        ]
        detail, graded = _both(
            _annual_24h(), records, today=TODAY, include_current_month=True
        )

        assert graded.progress_current == 20.0
        assert detail["completed_hours"] == 20.0
