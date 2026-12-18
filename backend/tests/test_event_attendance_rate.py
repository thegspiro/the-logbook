"""The one definition of an event's attendance rate (W21-6), which the events
dashboard and the event attendance report both read."""

from datetime import datetime, timedelta, timezone

import pytest

from app.services.event_attendance_rate import (
    average_attendance_rate,
    event_attendance_rate,
)

pytestmark = pytest.mark.unit

NOW = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
ENDED = NOW - timedelta(hours=1)
UPCOMING = NOW + timedelta(hours=1)


def test_rate_is_checked_in_over_going():
    assert event_attendance_rate(4, 3, ENDED, NOW) == 0.75


def test_an_event_still_to_come_has_no_rate():
    assert event_attendance_rate(4, 0, UPCOMING, NOW) is None


def test_an_event_nobody_said_they_would_attend_has_no_rate():
    assert event_attendance_rate(0, 2, ENDED, NOW) is None


def test_an_event_ending_now_has_ended():
    assert event_attendance_rate(2, 1, NOW, NOW) == 0.5


def test_a_naive_end_time_is_read_as_utc():
    naive = ENDED.replace(tzinfo=None)
    assert event_attendance_rate(2, 2, naive, NOW) == 1.0


def test_average_is_over_events_with_a_rate_only():
    assert average_attendance_rate([1.0, None, 0.5]) == 0.75


def test_average_with_no_rated_event_is_zero():
    assert average_attendance_rate([None, None]) == 0.0
