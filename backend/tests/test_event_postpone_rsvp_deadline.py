"""A postponed event's RSVP deadline moves with it (app review B17 pass 10,
EV2-79).

Postponing wrote the new start and end and left ``rsvp_deadline`` on the old
date. A drill moved three weeks out then had a deadline three weeks stale, and
nobody could RSVP or change their answer for the new date.
"""

from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import pytest

from app.services.event_service import rsvp_deadline_after_move

pytestmark = pytest.mark.unit

EASTERN = ZoneInfo("America/New_York")


def _utc(year, month, day, hour, minute=0):
    return datetime(year, month, day, hour, minute, tzinfo=timezone.utc)


def test_the_deadline_keeps_its_lead_before_the_new_start():
    # 7pm on 20 January, deadline 7pm on the 18th; moved to 6:30pm on 10 February.
    moved = rsvp_deadline_after_move(
        _utc(2027, 1, 19, 0),
        _utc(2027, 1, 21, 0),
        _utc(2027, 2, 10, 23, 30),
        EASTERN,
    )

    assert moved == _utc(2027, 2, 8, 23, 30)


def test_the_lead_is_kept_on_the_clock_across_a_daylight_saving_change():
    # 7pm EDT on 30 October, deadline 7pm EDT on the 28th; moved to 7pm EST on
    # 20 November. The deadline stays at 7pm, which is an hour later in UTC.
    moved = rsvp_deadline_after_move(
        _utc(2027, 10, 28, 23),
        _utc(2027, 10, 30, 23),
        _utc(2027, 11, 21, 0),
        EASTERN,
    )

    assert moved == _utc(2027, 11, 19, 0)


def test_an_event_with_no_deadline_still_has_none():
    assert (
        rsvp_deadline_after_move(
            None, _utc(2027, 1, 21, 0), _utc(2027, 2, 10, 23), EASTERN
        )
        is None
    )
