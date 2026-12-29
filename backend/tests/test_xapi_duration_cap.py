"""An xAPI completion is credited at most 48 hours (owner decision 2026-12-15).

A learning system that reports a duration over 48 hours is almost always
reporting how long the course stayed open, not time spent on it. The record
is credited 48 hours and says so in its notes, so an officer can enter the
real figure. The parser also reads the days part of a duration, which it used
to drop: ``P1DT2H`` is 26 hours, not 2.
"""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from zoneinfo import ZoneInfo

import pytest

from app.models.training import TrainingRecord
from app.services.training_enhancement_service import XAPIService
from tests.cpu_time_support import cpu_time

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ("duration", "seconds"),
    [
        ("P1DT2H", 26 * 3600),
        ("P3D", 3 * 86400),
        ("P1W", 7 * 86400),
        ("PT1H30M", 5400),
        # Zero years and months are no time at all, not a calendar span.
        ("P0Y0M0DT1H30M0S", 5400),
    ],
)
def test_the_days_part_of_a_duration_is_read(duration, seconds):
    assert XAPIService._parse_iso_duration(duration) == seconds


@pytest.mark.parametrize(
    "duration", ["P" + "1" * 20000, "PT" + "9" * 20000, "P1D" + "T" * 20000]
)
def test_an_oversized_duration_is_refused_without_scanning_it(duration):
    """A duration is a short string. The unanchored per-unit searches took
    quadratic time on a long run of digits, so a crafted statement could hold
    the API worker for seconds; anything this long is unreadable instead."""
    with cpu_time() as taken:
        seconds = XAPIService._parse_iso_duration(duration)
    assert seconds is None
    assert taken.seconds < 0.05


async def _process(duration_seconds):
    statement = SimpleNamespace(
        user_id="user-1",
        object_name="Hazmat Awareness",
        duration_seconds=duration_seconds,
        statement_timestamp=datetime(2026, 12, 1, 15, 0, tzinfo=timezone.utc),
        score_raw=None,
        success=True,
        context_platform="Example LMS",
        processed=False,
        training_record_id=None,
    )
    result = MagicMock()
    result.scalars.return_value.all.return_value = [statement]
    db = MagicMock()
    db.execute = AsyncMock(return_value=result)
    db.flush = AsyncMock()
    with (
        patch(
            "app.services.training_enhancement_service.resolve_scheduling_timezone",
            AsyncMock(return_value=ZoneInfo("UTC")),
        ),
        # Compared with imported sign-ups in tests/test_imported_signups.py.
        patch(
            "app.services.training_enhancement_service.ImportedSignupService",
            return_value=MagicMock(recheck_records=AsyncMock(return_value=0)),
        ),
    ):
        await XAPIService(db).process_unprocessed("org-1")
    record = db.add.call_args[0][0]
    assert isinstance(record, TrainingRecord)
    return record


async def test_a_duration_over_48_hours_is_credited_48_and_noted():
    record = await _process(72 * 3600)
    assert record.hours_completed == 48
    assert "72" in record.notes
    assert "48 hours" in record.notes


async def test_a_duration_of_exactly_48_hours_is_not_noted():
    record = await _process(48 * 3600)
    assert record.hours_completed == 48
    assert "capped" not in record.notes


async def test_an_ordinary_duration_is_credited_as_reported():
    record = await _process(5400)
    assert record.hours_completed == 1.5
    assert "capped" not in record.notes
