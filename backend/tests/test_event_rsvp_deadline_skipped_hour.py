"""An RSVP deadline never lands on the wrong side of its event's start (app
review B17 pass 10, EV2-82).

A deadline is kept as a wall-clock lead before the start. When the clock goes
forward, the hour from 2am to 3am does not exist, and a lead that pointed into
it was read with the old offset: a deadline "half an hour before a 3am start"
came out half an hour after the start. The same happened in reverse in the
repeated hour when the clock goes back.
"""

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from app.services.event_service import rsvp_deadline_after_move, rsvp_deadline_at

pytestmark = pytest.mark.unit

EASTERN = ZoneInfo("America/New_York")


def _utc(year, month, day, hour, minute=0):
    return datetime(year, month, day, hour, minute, tzinfo=timezone.utc)


def test_a_deadline_in_the_skipped_hour_closes_at_the_start_not_after_it():
    # 3am EDT on 14 March 2027 is the first minute after the clock goes forward.
    start = _utc(2027, 3, 14, 7)

    deadline = rsvp_deadline_at(start, timedelta(minutes=-30), EASTERN)

    assert deadline == start


def test_a_naive_start_gets_a_naive_deadline_at_the_start():
    start = datetime(2027, 3, 14, 7)

    deadline = rsvp_deadline_at(start, timedelta(minutes=-30), EASTERN)

    assert deadline == start
    assert deadline.tzinfo is None


def test_a_postponed_event_keeps_its_deadline_before_the_new_start():
    # 3am on 7 March with a 2:30am deadline, moved a week to the night the
    # clock goes forward.
    moved = rsvp_deadline_after_move(
        _utc(2027, 3, 7, 7, 30),
        _utc(2027, 3, 7, 8),
        _utc(2027, 3, 14, 7),
        EASTERN,
    )

    assert moved == _utc(2027, 3, 14, 7)


def test_a_deadline_after_the_start_stays_after_it_in_the_repeated_hour():
    # 1:30am EST on 7 November 2027 is the second 1:30 of the night. A deadline
    # 15 minutes after the start reads 1:45am, which exists twice.
    start = _utc(2027, 11, 7, 6, 30)

    deadline = rsvp_deadline_at(start, timedelta(minutes=15), EASTERN)

    assert deadline == start


def test_a_deadline_on_an_ordinary_night_is_unchanged():
    start = _utc(2027, 3, 21, 7)

    deadline = rsvp_deadline_at(start, timedelta(minutes=-30), EASTERN)

    assert deadline == _utc(2027, 3, 21, 6, 30)


def test_a_deadline_at_the_start_stays_at_the_start():
    start = _utc(2027, 3, 14, 7)

    assert rsvp_deadline_at(start, timedelta(0), EASTERN) == start
