"""When a physical is due, and what a visit counts for meanwhile.

Owner decisions of 2026-12-22: a requirement counts from the last visit, or is
due on a shared date or month, or in the member's birth month; a visit up to
six months early keeps the coming due date; an on-time visit keeps the member
compliant until the doctor answers, a late one does not; and the first annual
after an entry screening is due by 13 months unless the Chief allows more.

And of 2026-12-30: a requirement may have a hard limit, counted from the last
physical that ended in clearance, which nothing outlasts.
"""

from datetime import date, datetime, timezone
from types import SimpleNamespace

import pytest

from app.services.medical_screening_service import current_result, screening_deadline
from app.services.screening_due_rule import (
    DueRuleError,
    next_due,
    settle_due_rule,
    settle_hard_limit,
)

pytestmark = pytest.mark.unit


def _requirement(
    basis="after_visit", month=None, day=None, frequency=12, grace=0, limit=None
):
    return SimpleNamespace(
        id="req",
        due_basis=basis,
        due_month=month,
        due_day=day,
        frequency_months=frequency,
        grace_period_days=grace,
        hard_limit_months=limit,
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
        follow_up_needed=None,
        follow_up_due=None,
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


class TestTheHardLimit:
    """Fifteen months from the last physical that ended in clearance."""

    CLEARED = date(2025, 6, 1)
    LAST_DAY = date(2026, 9, 1)

    def _result(self, records, day, **requirement):
        rule = {"grace": 30, "limit": 15, **requirement}
        return current_result(records, _requirement(**rule), day)

    def _waiting(self, **fields):
        cleared = _record("passed", self.CLEARED, id="cleared")
        visit = _record("pending_review", date(2026, 5, 20), id="visit", **fields)
        return [cleared, visit]

    def test_a_waiting_visit_counts_through_the_last_day_and_no_longer(self):
        now = self._result(self._waiting(), self.LAST_DAY)
        assert now.is_compliant(self.LAST_DAY)
        assert now.deadline.due == now.deadline.lapses_on == self.LAST_DAY
        assert now.deadline.due_before_limit == date(2027, 5, 20)
        assert not now.is_compliant(date(2026, 9, 2))

    def test_without_one_it_waits_on(self):
        now = self._result(self._waiting(), date(2026, 9, 2), limit=None)
        assert now.is_compliant(date(2026, 9, 2))
        assert now.deadline.limit_on is None

    def test_a_second_visit_does_not_restart_the_clock(self):
        again = _record("pending_review", date(2026, 8, 20), id="again")
        now = self._result([*self._waiting(), again], date(2026, 8, 25))
        assert now.is_compliant(date(2026, 8, 25))
        assert now.deadline.lapses_on == self.LAST_DAY

    def test_the_doctors_clearance_does(self):
        cleared, visit = self._waiting()
        visit.status = "passed"
        now = self._result([cleared, visit], date(2026, 9, 2))
        assert now.is_compliant(date(2026, 9, 2))
        assert now.deadline.limit_on == date(2027, 8, 20)

    def test_it_cuts_short_a_grace_period_and_a_later_expiration(self):
        cleared = _record("passed", self.CLEARED, expiration_date=date(2028, 1, 1))
        assert not self._result([cleared], self.LAST_DAY).is_compliant(date(2026, 9, 2))
        plain = _record("passed", self.CLEARED)
        now = self._result([plain], self.LAST_DAY, grace=200)
        assert now.deadline.due == date(2026, 6, 1)
        assert now.deadline.lapses_on == self.LAST_DAY

    def test_a_visit_after_the_limit_does_not_clear(self):
        cleared = _record("passed", self.CLEARED, id="cleared")
        late = _record("pending_review", date(2026, 9, 2), id="late")
        now = self._result([cleared, late], date(2026, 9, 2), grace=200)
        assert now.waiting is late
        assert not now.is_compliant(date(2026, 9, 2))

    def test_a_waiver_excuses_while_it_runs_and_is_no_physical(self):
        cleared = _record("passed", self.CLEARED, id="cleared")
        waiver = _record(
            "waived", date(2026, 6, 1), id="w", expiration_date=date(2026, 12, 1)
        )
        day = date(2026, 11, 1)
        assert self._result([cleared, waiver], day, grace=0).is_compliant(day)
        visit = _record("pending_review", day, id="visit")
        now = self._result([cleared, waiver, visit], day, grace=0)
        assert now.deadline.lapses_on == date(2026, 12, 1)

    def test_a_failure_shows_no_date_from_the_earlier_clearance(self):
        cleared = _record("passed", self.CLEARED, id="cleared")
        failed = _record("failed", date(2026, 5, 20), id="failed")
        now = self._result([cleared, failed], date(2026, 5, 25))
        assert not now.satisfying
        assert now.deadline.due is None
        assert now.deadline.limit_on is None

    def test_a_visit_on_time_under_a_waiver_waits_until_the_physicals_limit(self):
        # The waiver kept them compliant on the day of the visit, so the visit
        # waits like any other; the limit still runs from the last clearance.
        cleared = _record("passed", self.CLEARED, id="cleared")
        waiver = _record(
            "waived", date(2026, 6, 1), id="w", expiration_date=date(2026, 8, 1)
        )
        visit = _record("pending_review", date(2026, 7, 28), id="visit")
        now = self._result([cleared, waiver, visit], date(2026, 8, 2), grace=0)
        assert now.is_compliant(self.LAST_DAY)
        assert not now.is_compliant(date(2026, 9, 2))

    def test_a_replaced_waiver_leaves_nothing_behind(self):
        cleared = _record("passed", self.CLEARED, id="cleared")
        longer = _record(
            "waived", date(2026, 1, 5), id="long", expiration_date=date(2026, 12, 1)
        )
        shorter = _record(
            "waived", date(2026, 2, 5), id="short", expiration_date=date(2026, 8, 1)
        )
        visit = _record("pending_review", date(2026, 7, 1), id="visit")
        now = self._result([cleared, longer, shorter, visit], date(2026, 7, 5), grace=0)
        assert now.deadline.lapses_on == self.LAST_DAY

    def test_one_shorter_than_the_frequency_is_refused_on_its_field(self):
        with pytest.raises(DueRuleError) as refused:
            settle_hard_limit(11, 12)
        assert refused.value.field == "hard_limit_months"
        assert settle_hard_limit(12, 12) == 12
        assert settle_hard_limit(6, None) == 6
        assert settle_hard_limit(None, 12) is None


class TestFollowUp:
    def _result(self, *records, day=date(2026, 5, 25)):
        return current_result(records, _requirement(), day)

    def test_it_does_not_touch_the_clearance(self):
        cleared = _record("passed", date(2025, 6, 1), id="cleared")
        visit = _record(
            "pending_review",
            date(2026, 5, 20),
            id="visit",
            follow_up_needed="Stress test report",
            follow_up_due=date(2026, 5, 22),
        )
        now = self._result(cleared, visit)
        assert now.follow_up is visit
        assert now.is_compliant(date(2026, 5, 25))

    def test_failed_takes_them_off_duty_with_the_follow_up_still_open(self):
        failed = _record("failed", date(2026, 5, 20), follow_up_needed="Eye exam")
        now = self._result(failed)
        assert now.follow_up is failed
        assert not now.is_compliant(date(2026, 5, 25))

    def test_the_doctors_answer_closes_it(self):
        first = _record(
            "pending_review", date(2026, 5, 1), id="a", follow_up_needed="Eye exam"
        )
        passed = _record(
            "passed", date(2026, 5, 20), id="b", follow_up_needed="Eye exam"
        )
        assert self._result(first).follow_up is first
        assert self._result(first, passed).follow_up is None

    def test_a_second_visit_keeps_what_is_owed_on_the_first(self):
        first = _record(
            "pending_review", date(2026, 5, 1), id="a", follow_up_needed="Eye exam"
        )
        second = _record("pending_review", date(2026, 5, 20), id="b")
        now = self._result(first, second)
        assert now.waiting is second
        assert now.follow_up is first
