"""The member's email choices name every screening email the choice stops.

The scheduling confirmation, the day-before reminder and the day-of reminder
all honour "Training and certification reminders"
(``ScreeningScheduleNotices`` and ``ScreeningAppointmentReminderService``
check ``EmailKind.TRAINING_REMINDERS``), so a member reading that choice's
list must see them there, not only the screening falling due.
"""

import pytest

from app.services.email_policy import EMAIL_POLICIES, EmailKind

pytestmark = pytest.mark.unit


def _includes() -> str:
    return " ".join(EMAIL_POLICIES[EmailKind.TRAINING_REMINDERS].includes).lower()


def test_it_names_the_scheduling_confirmation():
    assert "medical screening scheduled for you" in _includes()


def test_it_names_the_appointment_reminders():
    includes = _includes()
    assert "the day before" in includes
    assert "the morning of" in includes
