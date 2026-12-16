"""
Whether training dated in an excluded current month counts is the
department's choice, and nothing dated after today ever counts.

With "exclude current month" on, a requirement is graded as of the end of the
previous month. Before this change, the kinds of credit disagreed about the
month in between: a training record dated this month counted, and so did one
dated next week, while a session attended this month did not. The department
now chooses with ``count_excluded_month`` (owner decision 2026-12-14):

- on: everything dated through today counts; only the deadline moves.
- off (default): nothing dated after the cut-off counts until the month closes.

The compliance matrix (``_grade_member_requirement``) and My Training
(``TrainingService.evaluate_requirement_detail``) are both checked, since they
must agree (CLAUDE.md pitfall 29).
"""

from datetime import date
from types import SimpleNamespace

import pytest

from app.services.training_compliance import (
    HeldSession,
    _grade_member_requirement,
    completion_window,
    counted_through,
)
from app.services.training_service import TrainingService
from tests.test_training_compliance import _make_record, _make_requirement

pytestmark = pytest.mark.unit

# Excluding the current month, this day is graded through Nov 30, 2026.
TODAY = date(2026, 12, 14)
CUT_OFF = date(2026, 11, 30)
THIS_MONTH = date(2026, 12, 5)
NEXT_WEEK = date(2026, 12, 21)


def _both(req, records, *, include, count, **kwargs):
    """(matrix progress, matrix status, My Training completed, is_met)."""
    grade = _grade_member_requirement(
        req,
        records,
        TODAY,
        org_include_current_month=include,
        count_excluded_month=count,
        **kwargs,
    )
    detail = TrainingService.evaluate_requirement_detail(
        req,
        records,
        TODAY,
        org_include_current_month=include,
        count_excluded_month=count,
        **kwargs,
    )
    return (
        grade.progress_current,
        grade.status,
        detail["completed_hours"],
        detail["is_met"],
    )


class TestCountedThrough:
    def test_counts_through_today_when_the_month_counts(self):
        assert counted_through(TODAY, CUT_OFF, True) == TODAY

    def test_cut_at_the_cut_off_when_it_does_not(self):
        assert counted_through(TODAY, CUT_OFF, False) == CUT_OFF

    def test_never_past_today(self):
        assert counted_through(TODAY, date(2026, 12, 31), False) == TODAY


def _hours_req():
    return _make_requirement(required_hours=8.0)


def _hours(on, hours=8.0):
    return _make_record(completion_date=on, hours_completed=hours, credit_hours=hours)


class TestHoursRecords:
    def test_this_months_hours_count_when_the_department_counts_them(self):
        result = _both(_hours_req(), [_hours(THIS_MONTH)], include=False, count=True)
        assert result == (8.0, "completed", 8.0, True)

    def test_this_months_hours_wait_when_the_department_does_not(self):
        result = _both(_hours_req(), [_hours(THIS_MONTH)], include=False, count=False)
        assert result[0] == 0.0
        assert result[2] == 0.0
        assert result[3] is False

    def test_hours_up_to_the_cut_off_count_either_way(self):
        result = _both(_hours_req(), [_hours(CUT_OFF)], include=False, count=False)
        assert result == (8.0, "completed", 8.0, True)

    @pytest.mark.parametrize(
        ("include", "count"),
        [(True, True), (False, True), (False, False)],
    )
    def test_hours_dated_after_today_never_count(self, include, count):
        result = _both(_hours_req(), [_hours(NEXT_WEEK)], include=include, count=count)
        assert result[0] == 0.0
        assert result[2] == 0.0
        assert result[3] is False


class TestCourseRecords:
    def _req(self):
        return _make_requirement(
            requirement_type=SimpleNamespace(value="courses"),
            required_hours=None,
            required_courses=["course-1"],
        )

    def _record(self, on):
        return _make_record(course_id="course-1", completion_date=on)

    def test_a_course_finished_this_month_waits_when_the_month_does_not_count(
        self,
    ):
        grade = _grade_member_requirement(
            self._req(),
            [self._record(THIS_MONTH)],
            TODAY,
            org_include_current_month=False,
            count_excluded_month=False,
        )
        assert grade.status != "completed"

    def test_a_course_finished_this_month_counts_when_it_does(self):
        grade = _grade_member_requirement(
            self._req(),
            [self._record(THIS_MONTH)],
            TODAY,
            org_include_current_month=False,
            count_excluded_month=True,
        )
        assert grade.status == "completed"


class TestShiftsWorked:
    def _req(self):
        return _make_requirement(
            requirement_type=SimpleNamespace(value="shifts"),
            required_hours=None,
            required_shifts=2,
            shift_credited=True,
            credited_seat=None,
        )

    def _grade(self, count, shifts):
        return _grade_member_requirement(
            self._req(),
            [],
            TODAY,
            org_include_current_month=False,
            count_excluded_month=count,
            shift_dates=shifts,
        ).progress_current

    def test_this_months_shift_counts_when_the_month_counts(self):
        assert self._grade(True, [date(2026, 11, 10), THIS_MONTH]) == 2

    def test_this_months_shift_waits_when_it_does_not(self):
        assert self._grade(False, [date(2026, 11, 10), THIS_MONTH]) == 1

    def test_a_shift_after_today_never_counts(self):
        assert self._grade(True, [date(2026, 11, 10), NEXT_WEEK]) == 1


class TestSessionAttendance:
    def _req(self):
        return _make_requirement(
            id="req-sessions",
            requirement_type=SimpleNamespace(value="session_attendance"),
            required_hours=None,
            required_attendance_pct=100,
            allows_chief_override=False,
        )

    def _grade(self, include, count):
        sessions = {
            "req-sessions": [
                HeldSession(event_id="ev-nov", held_on=date(2026, 11, 10)),
                HeldSession(event_id="ev-dec", held_on=THIS_MONTH),
            ]
        }
        records = [
            _make_record(source_event_id="ev-nov", completion_date=date(2026, 11, 10)),
            _make_record(source_event_id="ev-dec", completion_date=THIS_MONTH),
        ]
        grade = _grade_member_requirement(
            self._req(),
            records,
            TODAY,
            org_include_current_month=include,
            count_excluded_month=count,
            held_sessions=sessions,
        )
        return grade.progress_current, grade.progress_required

    def test_this_months_session_counts_when_the_month_counts(self):
        assert self._grade(False, True) == (2, 2)

    def test_this_months_session_waits_when_it_does_not(self):
        assert self._grade(False, False) == (1, 1)

    def test_including_the_month_counts_it_whatever_the_setting(self):
        assert self._grade(True, False) == (2, 2)

    def test_a_session_missed_this_month_waits_for_month_end(self):
        # Counting the month lets attendance count now; an absence is not
        # credit, so it is charged when the month closes, as under "wait"
        # (Devin review on #5335). Met at month-end stays met.
        sessions = {
            "req-sessions": [
                HeldSession(event_id="ev-nov", held_on=date(2026, 11, 10)),
                HeldSession(event_id="ev-dec", held_on=THIS_MONTH),
            ]
        }
        records = [
            _make_record(source_event_id="ev-nov", completion_date=date(2026, 11, 10))
        ]
        grade = _grade_member_requirement(
            self._req(),
            records,
            TODAY,
            org_include_current_month=False,
            count_excluded_month=True,
            held_sessions=sessions,
        )
        assert (grade.progress_current, grade.progress_required) == (1, 1)
        assert grade.status == "completed"


class TestRollingWindows:
    """A rolling window ends on the cut-off date, so without its own rule
    "Counts now" would count nothing from the excluded month (Codex review
    on #5335). A rolling requirement's credit runs through the counted day;
    its start, and the months a waiver prorates over, stay where they were.
    Calendar periods do not stretch: December's training is December's.
    """

    def _rolling(self, **kwargs):
        return _make_requirement(
            required_hours=8.0,
            due_date_type="rolling",
            rolling_period_months=12,
            **kwargs,
        )

    def test_this_months_hours_count_when_the_department_counts_them(self):
        result = _both(self._rolling(), [_hours(THIS_MONTH)], include=False, count=True)
        assert result == (8.0, "completed", 8.0, True)

    def test_this_months_hours_wait_when_the_department_does_not(self):
        result = _both(
            self._rolling(), [_hours(THIS_MONTH)], include=False, count=False
        )
        assert (result[0], result[2], result[3]) == (0.0, 0.0, False)

    def test_the_window_start_does_not_move(self):
        # Twelve months as of Nov 30 start Dec 1, 2025; November 2025 stays out.
        result = _both(
            self._rolling(), [_hours(date(2025, 11, 20))], include=False, count=True
        )
        assert (result[0], result[2]) == (0.0, 0.0)

    def test_after_today_never_counts(self):
        result = _both(self._rolling(), [_hours(NEXT_WEEK)], include=False, count=True)
        assert (result[0], result[2]) == (0.0, 0.0)

    def test_this_months_shift_counts_toward_a_rolling_shift_count(self):
        req = self._rolling(
            requirement_type=SimpleNamespace(value="shifts"),
            required_shifts=2,
            shift_credited=True,
            credited_seat=None,
        )
        grade = _grade_member_requirement(
            req,
            [],
            TODAY,
            org_include_current_month=False,
            count_excluded_month=True,
            shift_dates=[date(2026, 11, 10), THIS_MONTH],
        )
        assert grade.progress_current == 2

    def test_a_monthly_period_does_not_take_next_months_training(self):
        req = _make_requirement(
            required_hours=8.0, frequency=SimpleNamespace(value="monthly")
        )
        result = _both(req, [_hours(THIS_MONTH)], include=False, count=True)
        assert (result[0], result[2]) == (0.0, 0.0)

    def test_the_loaders_window_reaches_the_counted_day(self):
        # graded_records_clause and the shift loader read this window, so a
        # record from the excluded month is loaded before the grader cuts.
        assert completion_window(self._rolling(), CUT_OFF, TODAY) == (
            date(2025, 12, 1),
            TODAY,
        )
        assert completion_window(self._rolling(), CUT_OFF) == (
            date(2025, 12, 1),
            CUT_OFF,
        )

    def test_a_calendar_window_is_not_stretched_for_the_loader(self):
        monthly = _make_requirement(frequency=SimpleNamespace(value="monthly"))
        assert completion_window(monthly, CUT_OFF, TODAY) == (
            date(2026, 11, 1),
            CUT_OFF,
        )


class TestTheProgressPreload:
    """The progress endpoint loads records through ``_preload_window`` before
    grading. An open-ended window (a one-time course with a freshness limit)
    used to close at the as-of date, so with the current month excluded a
    completion from this month was never loaded, whatever the department
    chose (Devin review on #5335). It closes at today; the grader cuts.
    """

    def _fresh_course(self):
        return _make_requirement(
            requirement_type=SimpleNamespace(value="courses"),
            frequency=SimpleNamespace(value="one_time"),
            required_hours=None,
            required_courses=["course-1"],
            recency_days=180,
        )

    def test_an_open_window_reaches_today_with_the_month_excluded(self):
        window = TrainingService._preload_window([self._fresh_course()], TODAY, False)
        assert window is not None
        assert window[1] == TODAY

    def test_this_months_completion_counts_once_loaded(self):
        record = _make_record(course_id="course-1", completion_date=THIS_MONTH)
        grade = _grade_member_requirement(
            self._fresh_course(),
            [record],
            TODAY,
            org_include_current_month=False,
            count_excluded_month=True,
        )
        assert grade.status == "completed"
