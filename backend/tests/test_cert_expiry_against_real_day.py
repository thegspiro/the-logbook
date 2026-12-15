"""
A certificate's expiry is read against the real day, not the evaluation
cut-off.

With "exclude current month" on, hours and counts are graded through the end
of the previous month. Expiry used to be read against that same cut-off, so a
certificate that lapsed on the 3rd of this month still read "completed" until
the month ended. An expiry is a calendar fact: a member whose card lapsed
yesterday is not certified today (owner decision 2026-12-14).

The compliance matrix (``_grade_member_requirement``) and My Training
(``TrainingService.evaluate_requirement_detail``) are both checked, since
they must agree (CLAUDE.md pitfall 29).
"""

from datetime import date
from types import SimpleNamespace

import pytest

from app.services.training_compliance import _grade_member_requirement
from app.services.training_service import TrainingService
from tests.test_training_compliance import _make_record, _make_requirement

pytestmark = pytest.mark.unit

# Excluding the current month, this day is graded through Nov 30, 2026.
TODAY = date(2026, 12, 14)
LAPSED_THIS_MONTH = date(2026, 12, 3)


def _both(req, records, include_current_month):
    grade = _grade_member_requirement(
        req, records, TODAY, org_include_current_month=include_current_month
    )
    detail = TrainingService.evaluate_requirement_detail(
        req, records, TODAY, org_include_current_month=include_current_month
    )
    return grade.status, detail["is_met"], detail["cert_expired"]


class TestCertification:
    def _req(self):
        return _make_requirement(
            requirement_type=SimpleNamespace(value="certification"),
            required_hours=None,
        )

    def _records(self, expires):
        return [
            _make_record(
                course_name="Test Requirement",
                certification_number="CERT-001",
                completion_date=date(2024, 12, 3),
                expiration_date=expires,
            )
        ]

    def test_lapsed_this_month_is_expired_with_the_month_excluded(self):
        records = self._records(LAPSED_THIS_MONTH)
        assert _both(self._req(), records, False) == ("expired", False, True)

    def test_lapsed_this_month_is_expired_with_the_month_included(self):
        records = self._records(LAPSED_THIS_MONTH)
        assert _both(self._req(), records, True) == ("expired", False, True)

    def test_in_force_through_its_expiry_day(self):
        records = self._records(TODAY)
        assert _both(self._req(), records, False) == ("completed", True, False)


class TestBiannualHoursLapsedCertificate:
    def test_a_certificate_lapsed_this_month_fails_the_requirement(self):
        req = _make_requirement(
            frequency=SimpleNamespace(value="biannual"),
            training_type=SimpleNamespace(value="continuing_education"),
            required_hours=8.0,
        )
        records = [
            _make_record(
                completion_date=date(2025, 12, 3),
                expiration_date=LAPSED_THIS_MONTH,
                hours_completed=8.0,
                credit_hours=8.0,
            )
        ]
        status, is_met, expired = _both(req, records, False)
        assert status == "expired"
        assert is_met is False
        assert expired is True
