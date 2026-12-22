"""
Tests for the event analytics summary
(app/services/event_service.py :: get_analytics_summary).

The aggregation SQL needs a database, but the per-query Python math and
shaping (attendance/check-in rates, avg check-in lead time, type
distribution, monthly buckets, and top-events attendance rate) are tested
here by mocking the seven query results in order. DB mocked; no MySQL.
"""

from datetime import datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from zoneinfo import ZoneInfo

import pytest

from app.models.event import EventType
from app.services.event_service import EventService


@pytest.fixture(autouse=True)
def _new_york(monkeypatch):
    monkeypatch.setattr(
        "app.services.event_service.resolve_reporting_timezone",
        AsyncMock(return_value=ZoneInfo("America/New_York")),
    )


def _scalar(value):
    return MagicMock(scalar=MagicMock(return_value=value))


def _one(row):
    return MagicMock(one=MagicMock(return_value=row))


def _rows(rows):
    return MagicMock(all=MagicMock(return_value=rows))


def _starts(values):
    return MagicMock(scalars=MagicMock(return_value=iter(values)))


def _db(side_effect):
    db = MagicMock()
    db.execute = AsyncMock(side_effect=side_effect)
    return db


def _full_db():
    """A db whose seven executes return a representative analytics dataset."""
    agg_row = SimpleNamespace(total_rsvps=20, going_count=16, checked_in_count=12)
    # Two past events: 9/10 and 1/2 -> per-event mean 0.7, and the Check-in
    # Rate pools them, 10/12. Upcoming events are excluded by the query itself.
    per_event_rows = [
        SimpleNamespace(going_count=10, checked_in_count=9),
        SimpleNamespace(going_count=2, checked_in_count=1),
    ]
    type_rows = [
        SimpleNamespace(event_type=EventType.TRAINING, cnt=5),
        SimpleNamespace(event_type=EventType.SOCIAL, cnt=3),
    ]
    # Stored UTC start times. The last January one is 10 PM on January 31 in
    # New York -- February 1 in UTC -- and belongs to the department's January.
    month_starts = [
        datetime(2026, 1, 5, 23, 0),
        datetime(2026, 1, 12, 23, 0),
        datetime(2026, 1, 19, 23, 0),
        datetime(2026, 2, 1, 3, 0),
    ] + [datetime(2026, 2, day, 23, 0) for day in (2, 9, 16, 23, 24, 25)]
    top_rows = [
        SimpleNamespace(
            event_id="e1",
            title="FF1 Drill",
            event_type=EventType.TRAINING,
            start_datetime=datetime(2026, 1, 10, 19, 0),
            going_count=10,
            checked_in_count=8,
        )
    ]
    return _db(
        [
            _scalar(10),  # total events
            _one(agg_row),  # rsvp/checkin aggregates
            _rows(per_event_rows),  # per past event going / checked-in
            _scalar(900),  # avg seconds before start (15 min)
            _rows(type_rows),  # type distribution
            _starts(month_starts),  # event start times, for monthly counts
            _rows(top_rows),  # top events
        ]
    )


class TestAnalyticsSummary:
    async def test_rates_and_lead_time(self):
        out = await EventService(_full_db()).get_analytics_summary("org-1")
        assert out["total_events"] == 10
        assert out["total_rsvps"] == 20
        assert out["total_checked_in"] == 12
        # mean of per-past-event rates (0.9, 0.5), and the same two pooled
        assert out["avg_attendance_rate"] == 0.7
        assert out["check_in_rate"] == round(10 / 12, 4)
        # 900 seconds / 60 = 15.0 minutes before start
        assert out["avg_checkin_minutes_before"] == 15.0

    async def test_distribution_and_monthly_shaping(self):
        out = await EventService(_full_db()).get_analytics_summary("org-1")
        assert out["event_type_distribution"] == [
            {"event_type": "training", "count": 5},
            {"event_type": "social", "count": 3},
        ]
        assert out["monthly_event_counts"] == [
            {"month": "2026-01", "count": 4},
            {"month": "2026-02", "count": 6},
        ]

    async def test_top_events_attendance_rate(self):
        out = await EventService(_full_db()).get_analytics_summary("org-1")
        top = out["top_events"][0]
        assert top["event_id"] == "e1"
        assert top["going_count"] == 10
        assert top["checked_in_count"] == 8
        assert top["attendance_rate"] == 0.8
        assert top["event_type"] == "training"

    async def test_zero_division_guards(self):
        # No going RSVPs and no check-in times -> rates 0.0, lead time None.
        agg_row = SimpleNamespace(total_rsvps=0, going_count=0, checked_in_count=0)
        db = _db(
            [
                _scalar(0),  # total events
                _one(agg_row),  # aggregates all zero
                _rows([]),  # no past events with anyone Going
                _scalar(None),  # no avg seconds
                _rows([]),  # no types
                _starts([]),  # no months
                _rows([]),  # no top events
            ]
        )
        out = await EventService(db).get_analytics_summary("org-1")
        assert out["avg_attendance_rate"] == 0.0
        assert out["check_in_rate"] == 0.0
        assert out["avg_checkin_minutes_before"] is None
        assert out["top_events"] == []

    async def test_attendance_rate_query_covers_only_ended_events(self):
        """W21-6: the per-event query is restricted to events that have ended,
        grouped per event, so an upcoming event's Going RSVPs are not read
        as no-shows."""
        db = _full_db()
        await EventService(db).get_analytics_summary("org-1")
        per_event_sql = str(db.execute.await_args_list[2].args[0])
        assert "end_datetime <=" in per_event_sql
        assert "GROUP BY events.id" in per_event_sql
        assert "HAVING" in per_event_sql

    async def test_one_upcoming_event_does_not_drag_the_average(self):
        """The review case: one past event at 100%, one upcoming at 0%.
        Only the past event reaches the per-event query."""
        agg_row = SimpleNamespace(total_rsvps=3, going_count=3, checked_in_count=1)
        db = _db(
            [
                _scalar(2),
                _one(agg_row),
                _rows([SimpleNamespace(going_count=1, checked_in_count=1)]),
                _scalar(None),
                _rows([]),
                _starts([]),
                _rows([]),
            ]
        )
        out = await EventService(db).get_analytics_summary("org-1")
        assert out["avg_attendance_rate"] == 1.0


if __name__ == "__main__":  # pragma: no cover
    import pytest

    raise SystemExit(pytest.main([__file__, "-v"]))
