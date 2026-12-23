"""When a physical is due, and what a visit counts for meanwhile.

Owner decisions of 2026-12-22: a requirement counts from the last visit, or is
due on a shared date or month, or in the member's birth month; a visit up to
six months early keeps the coming due date; an on-time visit keeps the member
compliant until the doctor answers, a late one does not; and the first annual
after an entry screening is due by 13 months unless the Chief allows more.
"""

from datetime import date, datetime, timezone
from types import SimpleNamespace

import pytest

from app.services.medical_screening_service import current_result, screening_deadline
from app.services.screening_due_rule import DueRuleError, next_due, settle_due_rule

pytestmark = pytest.mark.unit


def _requirement(basis="after_visit", month=None, day=None, frequency=12, grace=0):
    return SimpleNamespace(
        id="req",
        due_basis=basis,
        due_month=month,
        due_day=day,
        frequency_months=frequency,
        grace_period_days=grace,
    )


def _record(status, completed, **fields):
    values = dict(
        id="rec",
        requirement_id="req",
        user_id="member",
        prospect_id=None,
        status=status,
        completed_date=completed,
        expiration_date=None,
        created_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        long_gap_approved_at=None,
    )
    values.update(fields)
    return SimpleNamespace(**values)


class TestNextDue:
    @pytest.mark.parametrize(
        ("visit", "due"),
        [
            # Early by up to six months counts for the coming June 30.
            (date(2026, 1, 1), date(2027, 6, 30)),
            (date(2026, 6, 30), date(2027, 6, 30)),
            # Earlier than that, for the June 30 before.
            (date(2025, 12, 20), date(2026, 6, 30)),
            # Late, still for the June 30 just missed.
            (date(2026, 7, 1), date(2027, 6, 30)),
            (date(2026, 12, 29), date(2027, 6, 30)),
        ],
    )
    def test_a_month_for_everyone_is_due_on_its_last_day(self, visit, due):
        assert next_due(visit, _requirement("calendar", 6)).due == due

    def test_a_day_for_everyone(self):
        requirement = _requirement("calendar", 3, 15)
        assert next_due(date(2026, 3, 1), requirement).due == date(2027, 3, 15)

    def test_february_29_falls_on_the_28th_in_other_years(self):
        requirement = _requirement("calendar", 2, 29)
        assert next_due(date(2026, 2, 1), requirement).due == date(2027, 2, 28)
        assert next_due(date(2027, 2, 1), requirement).due == date(2028, 2, 29)

    def test_a_birth_month_is_due_on_its_last_day(self):
        requirement = _requirement("birth_month")
        assert next_due(date(2026, 8, 3), requirement, 8).due == date(2027, 8, 31)

    def test_every_other_year(self):
        requirement = _requirement("calendar", 6, frequency=24)
        assert next_due(date(2026, 5, 1), requirement).due == date(2028, 6, 30)

    def test_no_birthday_gives_no_date_and_says_so(self):
        answer = next_due(date(2026, 8, 3), _requirement("birth_month"))
        assert answer.due is None
        assert answer.missing_birthday is True

    def test_after_the_visit_is_unchanged(self):
        assert next_due(date(2026, 8, 3), _requirement()).due == date(2027, 8, 3)


class TestSettling:
    @pytest.mark.parametrize(
        ("args", "field"),
        [
            (("calendar", None, None, 12), "due_month"),
            (("calendar", 6, 31, 12), "due_day"),
            (("calendar", 6, None, None), "due_basis"),
            (("birth_month", None, None, 18), "due_basis"),
        ],
    )
    def test_a_rule_that_cannot_work_is_refused_on_its_field(self, args, field):
        with pytest.raises(DueRuleError) as refused:
            settle_due_rule(*args)
        assert refused.value.field == field

    def test_a_date_the_basis_does_not_use_is_dropped(self):
        assert settle_due_rule("birth_month", 6, 15, 12) == ("birth_month", None, None)
        assert settle_due_rule("after_visit", 6, 15, 1) == ("after_visit", None, None)


class TestWaitingOnTheDoctor:
    PASS = _record("passed", date(2025, 6, 1), id="pass")

    def _on(self, records, day, **requirement):
        return current_result(records, _requirement(**requirement), day)

    def test_an_on_time_visit_keeps_the_member_compliant(self):
        visit = _record("pending_review", date(2026, 5, 20), id="visit")
        current = self._on([self.PASS, visit], date(2026, 9, 1))
        assert current.is_compliant(date(2026, 9, 1))
        assert current.record is visit
        assert current.waiting is visit
        assert current.deadline.due == date(2027, 5, 20)

    def test_a_visit_in_the_grace_period_is_on_time(self):
        visit = _record("pending_review", date(2026, 6, 20), id="visit")
        current = self._on([self.PASS, visit], date(2026, 9, 1), grace=30)
        assert current.is_compliant(date(2026, 9, 1))

    def test_a_late_visit_waits_without_clearing(self):
        visit = _record("pending_review", date(2026, 6, 20), id="visit")
        current = self._on([self.PASS, visit], date(2026, 9, 1))
        assert not current.is_compliant(date(2026, 9, 1))
        assert current.waiting is visit

    def test_someone_never_cleared_waits_without_clearing(self):
        visit = _record("pending_review", date(2026, 6, 20))
        current = self._on([visit], date(2026, 6, 21))
        assert not current.is_compliant(date(2026, 6, 21))
        assert current.waiting is visit

    def test_a_visit_after_a_failure_does_not_clear(self):
        failed = _record("failed", date(2026, 1, 5), id="failed")
        visit = _record("pending_review", date(2026, 2, 1), id="visit")
        current = self._on([self.PASS, failed, visit], date(2026, 2, 2))
        assert not current.is_compliant(date(2026, 2, 2))

    def test_the_doctor_saying_no_ends_it_at_once(self):
        answered = _record("failed", date(2026, 5, 20), id="visit")
        current = self._on([self.PASS, answered], date(2026, 5, 21))
        assert not current.is_compliant(date(2026, 5, 21))
        assert current.waiting is None

    def test_a_second_on_time_visit_can_follow_an_unanswered_one(self):
        first = _record("pending_review", date(2026, 5, 20), id="first")
        second = _record("pending_review", date(2027, 5, 1), id="second")
        current = self._on([second, first, self.PASS], date(2027, 8, 1))
        assert current.record is second
        assert current.is_compliant(date(2027, 8, 1))

    def test_a_waiting_visit_with_no_date_counts_for_nothing(self):
        undated = _record("pending_review", None, id="undated")
        current = self._on([self.PASS, undated], date(2025, 7, 1))
        assert current.waiting is None
        assert current.record is self.PASS


class TestThirteenMonths:
    ENTRY = dict(prospect_id="applicant")

    def test_the_first_annual_is_due_at_13_months_until_the_chief_allows_more(self):
        entry = _record("passed", date(2026, 1, 10), **self.ENTRY)
        deadline = screening_deadline(entry, _requirement("calendar", 6))
        assert deadline.due == date(2027, 2, 10)
        assert deadline.held_from == date(2027, 6, 30)

    def test_the_requirements_own_date_applies_once_allowed(self):
        entry = _record(
            "passed",
            date(2026, 1, 10),
            long_gap_approved_at=datetime(2026, 2, 1, tzinfo=timezone.utc),
            **self.ENTRY,
        )
        deadline = screening_deadline(entry, _requirement("calendar", 6))
        assert (deadline.due, deadline.held_from) == (date(2027, 6, 30), None)

    def test_a_gap_within_13_months_needs_nobody(self):
        entry = _record("passed", date(2026, 6, 5), **self.ENTRY)
        deadline = screening_deadline(entry, _requirement("calendar", 6))
        assert (deadline.due, deadline.held_from) == (date(2027, 6, 30), None)

    def test_an_annual_visit_months_early_is_not_an_entry_screening(self):
        annual = _record("passed", date(2026, 1, 10))
        deadline = screening_deadline(annual, _requirement("calendar", 6))
        assert (deadline.due, deadline.held_from) == (date(2027, 6, 30), None)
