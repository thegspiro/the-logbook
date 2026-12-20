"""Cancelling or deleting a series takes back the hours its occurrences
credited (app review B17 pass 10, EV2-89).

An occurrence that was finalized and then reopened still has its attendees'
admin hours on the ledger, waiting for a re-finalize to correct them.
Cancelling or deleting that one event removes them. The series doors voided
the training credit and left the admin hours, so every attendee kept hours
for an event that was cancelled, or that no longer exists. DB mocked; no
MySQL.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.services.admin_hours_service import AdminHoursService
from app.services.event_service import EventService

pytestmark = pytest.mark.unit


def _occurrence(event_id, days):
    start = datetime.now(timezone.utc) + timedelta(days=days)
    return SimpleNamespace(
        id=event_id,
        organization_id="org-1",
        is_cancelled=False,
        is_restricted=False,
        is_recurring=False,
        recurrence_parent_id="e1",
        custom_fields={},
        attendance_finalized_at=None,
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        staffing_shift_id=None,
        attachments=None,
        cancellation_reason=None,
        cancelled_at=None,
        updated_at=None,
    )


def _series():
    return [_occurrence("e1", -7), _occurrence("e2", 7)]


def _service():
    db = MagicMock()
    db.execute = AsyncMock()
    db.commit = AsyncMock()
    db.flush = AsyncMock()
    db.delete = AsyncMock()
    service = EventService(db)
    service._void_training_credit_before_removal = AsyncMock(return_value=[])
    service._void_waiver_requests = AsyncMock(return_value=[])
    service._reverse_pipeline_after_commit = AsyncMock()
    service._send_waiver_notices = AsyncMock()
    service._queue_attachment_files = MagicMock(return_value=[])
    service._remove_queued_files = AsyncMock()
    return service


async def test_cancelling_a_series_removes_its_occurrences_admin_hours():
    series = _series()
    service = _service()
    rows = MagicMock()
    rows.scalars.return_value.all.return_value = series
    service.db.execute.return_value = rows

    with patch.object(
        AdminHoursService,
        "delete_event_attendance_entries_for_events",
        AsyncMock(return_value=2),
    ) as removed:
        cancelled = await service.cancel_series("e1", "org-1", "Hall closed")

    assert cancelled == 2
    removed.assert_awaited_once_with(["e1", "e2"], "org-1")


async def test_deleting_a_series_removes_its_occurrences_admin_hours():
    series = _series()
    service = _service()
    service._lock_series = AsyncMock(return_value=series)

    with patch.object(
        AdminHoursService,
        "delete_event_attendance_entries_for_events",
        AsyncMock(return_value=2),
    ) as removed:
        deleted = await service.delete_event_series("e1", "org-1")

    assert deleted == 2
    removed.assert_awaited_once_with(["e1", "e2"], "org-1")


async def test_only_the_occurrences_being_deleted_lose_their_hours():
    series = _series()
    service = _service()
    service._lock_series = AsyncMock(return_value=series)

    with patch.object(
        AdminHoursService,
        "delete_event_attendance_entries_for_events",
        AsyncMock(return_value=1),
    ) as removed:
        deleted = await service.delete_event_series(
            "e1", "org-1", delete_future_only=True
        )

    assert deleted == 1
    removed.assert_awaited_once_with(["e2"], "org-1")


async def test_the_batch_removal_deletes_what_it_finds():
    entries = [SimpleNamespace(id="h1"), SimpleNamespace(id="h2")]
    rows = MagicMock()
    rows.scalars.return_value.all.return_value = entries
    db = MagicMock()
    db.execute = AsyncMock(return_value=rows)
    db.delete = AsyncMock()

    removed = await AdminHoursService(db).delete_event_attendance_entries_for_events(
        ["e1", "e2"], "org-1"
    )

    assert removed == 2
    assert [call.args[0] for call in db.delete.await_args_list] == entries


async def test_the_batch_removal_of_no_events_reads_nothing():
    db = MagicMock()
    db.execute = AsyncMock()

    removed = await AdminHoursService(db).delete_event_attendance_entries_for_events(
        [], "org-1"
    )

    assert removed == 0
    db.execute.assert_not_awaited()
