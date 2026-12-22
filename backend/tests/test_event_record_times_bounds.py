"""Recorded actual times have to be times the event could have had (app
review B17 pass 10, EV2-85).

Saving an actual end finalizes attendance and locks the event. The route
accepted an end still in the future, which credited every member to a time
that had not happened (and on a Training event saved the time, refused the
finalize and answered 200), and an end before the event was scheduled to
start with no actual start beside it, which credited everyone zero minutes
behind the lock. DB mocked; no MySQL.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.event_service import EventService

pytestmark = pytest.mark.unit


def _one(value):
    result = MagicMock()
    result.scalar_one_or_none.return_value = value
    return result


def _now():
    return datetime.now(timezone.utc).replace(microsecond=0)


def _event(start, **overrides):
    fields = {
        "id": "event-1",
        "organization_id": "org-1",
        "custom_fields": {},
        "attendance_finalized_at": None,
        "is_cancelled": False,
        "start_datetime": start,
        "end_datetime": start + timedelta(hours=2),
        "actual_start_time": None,
        "actual_end_time": None,
        "updated_at": None,
    }
    fields.update(overrides)
    return SimpleNamespace(**fields)


def _service(event):
    db = MagicMock()
    db.execute = AsyncMock(side_effect=[_one(event), _one(event)])
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    service = EventService(db)
    service.finalize_event_attendance = AsyncMock(return_value=(0, None))
    # What a new start does to stored attendance: test_event_credit_owner_rules.py.
    service._follow_actual_start = AsyncMock()
    return service


async def _record(service, start=None, end=None):
    return await service.record_actual_times("event-1", "org-1", start, end)


async def test_an_end_still_to_come_is_refused():
    event = _event(_now() - timedelta(hours=1))
    service = _service(event)

    saved, error = await _record(service, end=_now() + timedelta(minutes=20))

    assert saved is None
    assert error == "Actual times cannot be in the future"
    assert event.actual_end_time is None
    service.db.commit.assert_not_awaited()
    service.finalize_event_attendance.assert_not_awaited()


async def test_a_start_still_to_come_is_refused():
    event = _event(_now() + timedelta(hours=1))
    service = _service(event)

    saved, error = await _record(service, start=_now() + timedelta(minutes=20))

    assert saved is None
    assert error == "Actual times cannot be in the future"
    assert event.actual_start_time is None
    service.db.commit.assert_not_awaited()


async def test_an_end_before_the_scheduled_start_needs_an_actual_start():
    start = _now() - timedelta(hours=1)
    event = _event(start)
    service = _service(event)

    saved, error = await _record(service, end=start - timedelta(minutes=30))

    assert saved is None
    assert error == (
        "Actual end time must be after the event's start. If the event began "
        "early, record its actual start time too."
    )
    assert event.actual_end_time is None
    service.finalize_event_attendance.assert_not_awaited()


async def test_an_event_that_began_and_ended_early_is_recorded():
    start = _now() - timedelta(hours=1)
    event = _event(start)
    service = _service(event)
    began = start - timedelta(hours=2)
    ended = start - timedelta(minutes=30)

    saved, error = await _record(service, start=began, end=ended)

    assert error is None
    assert saved is event
    assert (event.actual_start_time, event.actual_end_time) == (began, ended)
    service.finalize_event_attendance.assert_awaited_once()


async def test_an_actual_start_already_recorded_counts():
    start = _now() - timedelta(hours=1)
    event = _event(start, actual_start_time=start - timedelta(hours=2))
    service = _service(event)
    ended = start - timedelta(minutes=30)

    saved, error = await _record(service, end=ended)

    assert error is None
    assert event.actual_end_time == ended


async def test_an_ordinary_end_after_the_start_is_recorded():
    start = _now() - timedelta(hours=3)
    event = _event(start)
    service = _service(event)
    ended = start + timedelta(hours=2, minutes=15)

    saved, error = await _record(service, end=ended)

    assert error is None
    assert event.actual_end_time == ended
    service.finalize_event_attendance.assert_awaited_once()
