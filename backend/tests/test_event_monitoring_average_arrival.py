"""The monitoring page's average arrival, when it is exactly the start (app
review B17 pass 10, EV2-87).

An officer's check-in after the start is recorded at the scheduled start
(owner decision, 2026-11-16), so a roster an officer worked through averages
exactly zero minutes before the start. Zero was tested for truth and
reported as no average at all. DB mocked; no MySQL.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.models.event import CheckInWindowType, EventType, RSVPStatus
from app.services.event_service import EventService

pytestmark = pytest.mark.unit


def _event(start):
    return SimpleNamespace(
        id="event-1",
        organization_id="org-1",
        title="Monthly Drill",
        event_type=EventType.TRAINING,
        created_by=None,
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        actual_start_time=None,
        actual_end_time=None,
        is_restricted=False,
        check_in_window_type=CheckInWindowType.FLEXIBLE,
        check_in_minutes_before=60,
        check_in_minutes_after=60,
    )


def _checked_in(at):
    rsvp = SimpleNamespace(
        checked_in=True,
        checked_in_at=at,
        status=RSVPStatus.GOING,
        guest_count=0,
        early_check_in_minutes=None,
        override_check_in_at=None,
        overridden_by=None,
    )
    user = SimpleNamespace(id="user-1", display_name="Sam Ortiz", email="s@example.org")
    return rsvp, user


async def _stats(start, check_ins):
    event_row = MagicMock()
    event_row.first.return_value = (_event(start), None)
    rsvp_rows = MagicMock()
    rsvp_rows.all.return_value = [_checked_in(at) for at in check_ins]
    eligible = MagicMock()
    eligible.scalar.return_value = 30
    db = AsyncMock()
    db.execute.side_effect = [event_row, rsvp_rows, eligible]

    stats, error = await EventService(db).get_check_in_monitoring_stats(
        event_id="event-1", organization_id="org-1"
    )

    assert error is None
    return stats


async def test_an_average_of_exactly_the_start_is_reported_as_zero():
    start = datetime.now(timezone.utc) - timedelta(minutes=30)

    tap = timedelta(minutes=10)
    stats = await _stats(start, [start - tap, start + tap])

    assert stats["avg_check_in_time_minutes"] == 0


async def test_an_average_before_the_start_is_unchanged():
    start = datetime.now(timezone.utc) - timedelta(minutes=30)

    stats = await _stats(
        start, [start - timedelta(minutes=8), start - timedelta(minutes=2)]
    )

    assert stats["avg_check_in_time_minutes"] == 5.0


async def test_a_member_an_officer_checked_in_is_not_averaged():
    """Checked in after the start, they are stored as arriving at it exactly,
    which pulled everybody's average towards zero (EV2-86)."""
    start = datetime.now(timezone.utc) - timedelta(minutes=30)

    stats = await _stats(start, [start - timedelta(minutes=10), start, start])

    assert stats["avg_check_in_time_minutes"] == 10.0


async def test_no_check_ins_have_no_average():
    start = datetime.now(timezone.utc) - timedelta(minutes=30)

    stats = await _stats(start, [])

    assert stats["avg_check_in_time_minutes"] is None
