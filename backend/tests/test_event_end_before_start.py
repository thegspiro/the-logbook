"""End Event is refused before the event starts (app review B17 pass 10, EV2-73).

Ending an event that had not begun stored an actual end ahead of its actual
start, the pair Record Times refuses, and then finalized attendance: every
early check-in was credited zero minutes and the roster locked before the
doors opened.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.event_service import EventService

pytestmark = pytest.mark.unit


def _event(start_in: timedelta, actual_start_in: timedelta | None = None):
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id="event-1",
        organization_id="org-1",
        custom_fields={},
        attendance_finalized_at=None,
        attendance_finalized_by=None,
        start_datetime=now + start_in,
        end_datetime=now + start_in + timedelta(hours=2),
        actual_start_time=None if actual_start_in is None else now + actual_start_in,
        actual_end_time=None,
        is_cancelled=False,
        updated_at=now,
    )


def _result(*, one=None, rows=None):
    result = MagicMock()
    result.scalar_one_or_none.return_value = one
    result.scalars.return_value.all.return_value = rows or []
    return result


def _service(event):
    db = MagicMock()
    db.execute = AsyncMock(side_effect=[_result(one=event), _result(rows=[])])
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    service = EventService(db)
    service.finalize_event_attendance = AsyncMock(return_value=(0, None))
    return service, db


async def test_an_event_that_has_not_started_cannot_be_ended():
    event = _event(start_in=timedelta(hours=1))
    service, db = _service(event)

    ended, count, error = await service.end_event("event-1", "org-1")

    assert ended is None
    assert count == 0
    assert error == "Cannot end an event that has not started yet"
    assert event.actual_start_time is None
    assert event.actual_end_time is None
    db.commit.assert_not_awaited()
    service.finalize_event_attendance.assert_not_awaited()


async def test_a_recorded_start_still_ahead_refuses_the_end():
    event = _event(start_in=timedelta(hours=-1), actual_start_in=timedelta(minutes=30))
    service, db = _service(event)

    ended, _, error = await service.end_event("event-1", "org-1")

    assert ended is None
    assert error == "Cannot end an event that has not started yet"
    assert event.actual_end_time is None
    db.commit.assert_not_awaited()


async def test_an_event_recorded_as_started_early_can_be_ended():
    event = _event(
        start_in=timedelta(minutes=30), actual_start_in=timedelta(minutes=-10)
    )
    service, db = _service(event)

    _, _, error = await service.end_event("event-1", "org-1")

    assert error is None
    assert event.actual_end_time is not None
    assert event.actual_end_time > event.actual_start_time


async def test_a_running_event_is_ended_as_before():
    event = _event(start_in=timedelta(hours=-1))
    service, db = _service(event)

    _, _, error = await service.end_event("event-1", "org-1")

    assert error is None
    assert event.actual_start_time == event.start_datetime
    assert event.actual_end_time > event.actual_start_time
