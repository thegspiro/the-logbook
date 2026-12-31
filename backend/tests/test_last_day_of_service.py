"""``last_day_of_service``: the day a former member is graded through.

Owner decision 2026-12-15: a member who has left keeps their training grade up
to the point they left, so a member who returns finds the figures they left
with.
"""

from datetime import date, datetime, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest

from app.services.member_service_history_service import last_day_of_service

pytestmark = [pytest.mark.unit]

TZ = ZoneInfo("America/New_York")
TODAY = date(2026, 12, 15)


def _member(changed_at=None):
    return SimpleNamespace(status="deceased", status_changed_at=changed_at)


def _stint(start, end):
    return SimpleNamespace(start_date=start, end_date=end)


def test_the_end_of_the_last_closed_stint():
    periods = [
        _stint(date(2015, 1, 1), date(2018, 6, 30)),
        _stint(date(2020, 1, 1), date(2026, 9, 30)),
    ]
    member = _member(datetime(2026, 10, 20, 15, tzinfo=timezone.utc))

    assert last_day_of_service(member, periods, TODAY, TZ) == date(2026, 9, 30)


def test_the_status_change_when_no_stint_is_recorded():
    # 02:00 UTC on Oct 21 is still Oct 20 in New York.
    member = _member(datetime(2026, 10, 21, 2, tzinfo=timezone.utc))

    assert last_day_of_service(member, [], TODAY, TZ) == date(2026, 10, 20)


def test_the_status_change_when_a_stint_is_still_open():
    # Suspended, say: the status changed, the stint was never closed.
    periods = [_stint(date(2020, 1, 1), None)]
    member = _member(datetime(2026, 11, 2, 15, tzinfo=timezone.utc))

    assert last_day_of_service(member, periods, TODAY, TZ) == date(2026, 11, 2)


def test_never_later_than_today():
    periods = [_stint(date(2020, 1, 1), date(2027, 3, 1))]

    assert last_day_of_service(_member(), periods, TODAY, TZ) == TODAY
