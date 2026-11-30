"""A screening date past the end of the calendar must not stop every read.

App review B1 pass 7, MS2-16. ``screening_deadline`` is the one due-date rule
behind the roster, a member's own dashboard, the expiring list and the daily
reminders. A record entered with ``expiration_date = 9999-12-31`` ("never
expires") raised ``OverflowError`` when its grace period was added, and a
requirement with an outsized frequency raised ``ValueError`` from the month
arithmetic, so one row returned 500 for the whole department's compliance.
"""

from datetime import date
from types import SimpleNamespace

import pytest

from app.services.medical_screening_service import screening_deadline

pytestmark = pytest.mark.unit


def _record(**kw):
    values = dict(expiration_date=None, completed_date=None)
    values.update(kw)
    return SimpleNamespace(**values)


def _requirement(frequency_months=None, grace_period_days=30):
    return SimpleNamespace(
        frequency_months=frequency_months, grace_period_days=grace_period_days
    )


def test_a_never_expiring_date_with_a_grace_period_stays_compliant():
    deadline = screening_deadline(
        _record(expiration_date=date(9999, 12, 31)), _requirement()
    )
    assert deadline.due == date(9999, 12, 31)
    assert deadline.lapses_on == date.max
    assert deadline.is_compliant(date(2026, 11, 30))


def test_a_frequency_past_the_calendar_never_falls_due():
    deadline = screening_deadline(
        _record(completed_date=date(2026, 1, 15)),
        _requirement(frequency_months=120_000),
    )
    assert deadline.due is None
    assert deadline.is_compliant(date(2026, 11, 30))


def test_an_outsized_grace_period_never_lapses():
    deadline = screening_deadline(
        _record(expiration_date=date(2026, 6, 1)),
        _requirement(grace_period_days=3_000_000),
    )
    assert deadline.due == date(2026, 6, 1)
    assert deadline.lapses_on == date.max


def test_an_ordinary_record_is_unchanged():
    deadline = screening_deadline(
        _record(completed_date=date(2026, 1, 31)),
        _requirement(frequency_months=1, grace_period_days=10),
    )
    assert deadline.due == date(2026, 2, 28)
    assert deadline.from_frequency is True
    assert deadline.lapses_on == date(2026, 3, 10)
