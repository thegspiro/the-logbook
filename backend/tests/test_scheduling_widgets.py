"""Scheduling-widget window, lifecycle, and configuration regressions."""

from datetime import date, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

from app.services.scheduling_service import SchedulingService
from app.services.scheduling_widget_service import (
    SchedulingWidgetService,
    organization_window,
)


def _rows(items):
    result = MagicMock()
    result.scalars.return_value.all.return_value = items
    return result


def _nothing():
    """The queries after the roster: no requests waiting, no backlog."""
    result = _rows([])
    result.scalar.return_value = 0
    return result


def test_day_bounds_follow_dst_instead_of_assuming_24_hours():
    spring_start, spring_end = organization_window(
        "America/New_York", date(2026, 3, 8), date(2026, 3, 8)
    )
    fall_start, fall_end = organization_window(
        "America/New_York", date(2026, 11, 1), date(2026, 11, 1)
    )
    assert (spring_end - spring_start).total_seconds() == 23 * 3600
    assert (fall_end - fall_start).total_seconds() == 25 * 3600


async def test_disabled_scheduling_returns_zero_without_reading_shifts():
    db = MagicMock()
    db.get = AsyncMock(
        return_value=SimpleNamespace(
            timezone="America/Chicago", settings={"modules": {"scheduling": False}}
        )
    )
    db.execute = AsyncMock()
    result = await SchedulingWidgetService(db).summarize(
        "org-1", date(2026, 8, 21), date(2026, 8, 27)
    )
    assert result["scheduling_enabled"] is False
    assert result["open_slots"] == 0
    db.execute.assert_not_awaited()


async def test_overnight_shift_counts_for_today_and_finalized_shift_is_closed():
    db = MagicMock()
    db.get = AsyncMock(
        return_value=SimpleNamespace(timezone="UTC", settings={"modules": {}})
    )
    overnight = SimpleNamespace(
        id="shift-1",
        # MySQL commonly returns timezone-aware columns as naive UTC values.
        start_time=datetime(2026, 8, 20, 22),
        end_time=datetime(2026, 8, 21, 8),
        positions=[{"position": "officer", "required": True}],
        min_staffing=1,
        is_finalized=True,
        activities={},
    )
    assignment = SimpleNamespace(
        id="assignment-1",
        shift_id="shift-1",
        user_id="user-1",
        position="officer",
        assignment_status="assigned",
    )
    db.execute = AsyncMock(
        side_effect=[
            _rows([overnight]),
            _rows([assignment]),
            *(_nothing() for _ in range(5)),
        ]
    )
    result = await SchedulingWidgetService(db).summarize(
        "org-1", date(2026, 8, 21), date(2026, 8, 21)
    )
    assert result["today_staffing"] == 1
    assert result["incomplete_closeouts"] == 0
    assert result["open_slots"] == 0


async def test_widget_preferences_offer_only_filters_the_department_has():
    """The dashboard picks a platoon from this list, not free text.

    A typed value the department has no shifts for is refused on save, so the
    form must be told which values exist.
    """
    from app.api.v1.endpoints.scheduling import get_scheduling_widget_preferences

    db = MagicMock()
    db.scalars = AsyncMock(return_value=["B", "A"])
    user = SimpleNamespace(
        organization_id="org-1",
        notification_preferences={
            "scheduling_dashboard_widgets": {
                "open_slots": {"platoon": "A", "horizon_days": 7},
                "workload_balance": {"platoon": "gone", "horizon_days": 7},
                "special_operations": {"horizon_days": 7},
            }
        },
    )

    result = await get_scheduling_widget_preferences(db=db, current_user=user)

    assert result["available_platoons"] == ["A", "B"]
    assert result["widgets"] == {
        "open_slots": {"platoon": "A", "horizon_days": 7},
        "workload_balance": {"horizon_days": 7},
    }


async def test_a_trainee_does_not_fill_a_crew_gap():
    """SCH2-65: the widget counted a trainee in a training seat as crew.

    A two-seat shift with one firefighter and a driver trainee has one crew
    seat empty. The shift list, calendar, staffing-gap list and coverage
    report all leave the trainee out of the crew; the widget's open-seat and
    gap figures must agree with them.
    """
    db = MagicMock()
    db.get = AsyncMock(
        return_value=SimpleNamespace(timezone="UTC", settings={"modules": {}})
    )
    shift = SimpleNamespace(
        id="shift-1",
        start_time=datetime(2099, 8, 21, 8),
        end_time=datetime(2099, 8, 21, 20),
        positions=None,
        training_positions=[{"position": "driver"}],
        min_staffing=2,
        is_finalized=False,
        activities={},
    )
    crew = SimpleNamespace(
        id="assignment-2",
        shift_id="shift-1",
        user_id="user-1",
        position="firefighter",
        assignment_status="assigned",
    )
    trainee = SimpleNamespace(
        id="assignment-3",
        shift_id="shift-1",
        user_id="user-2",
        position="training:driver",
        assignment_status="confirmed",
    )
    db.execute = AsyncMock(
        side_effect=[
            _rows([shift]),
            _rows([crew, trainee]),
            *(_nothing() for _ in range(5)),
        ]
    )
    result = await SchedulingWidgetService(db).summarize(
        "org-1", date(2099, 8, 20), date(2099, 8, 27)
    )
    assert result["open_slots"] == 1
    assert result["future_coverage_gaps"] == 1


async def test_a_trainee_cleared_for_the_seat_they_ride_in_fills_it(monkeypatch):
    """Owner decision, 2026-12-22: a firefighter learning to drive still fills
    the firefighter's seat they gave up to the training seat."""
    db = MagicMock()
    db.get = AsyncMock(
        return_value=SimpleNamespace(timezone="UTC", settings={"modules": {}})
    )
    shift = SimpleNamespace(
        id="shift-1",
        start_time=datetime(2099, 8, 21, 8),
        end_time=datetime(2099, 8, 21, 20),
        positions=[
            {"position": "driver", "required": True},
            {"position": "firefighter", "required": True},
        ],
        training_positions=[{"position": "driver", "in_place_of": "firefighter"}],
        min_staffing=2,
        is_finalized=False,
        activities={},
    )
    trainee = SimpleNamespace(
        id="trainee",
        shift_id="shift-1",
        user_id="user-2",
        position="training:driver",
        assignment_status="confirmed",
    )

    async def cleared(_self, _org, _shifts, _assignments):
        return {"trainee": "firefighter"}

    monkeypatch.setattr(SchedulingService, "trainee_crew_seats", cleared)
    for position, missing in ((None, 1), ("firefighter", 0), ("driver", 1)):
        db.execute = AsyncMock(
            side_effect=[
                _rows([shift]),
                _rows([trainee]),
                *(_nothing() for _ in range(5)),
            ]
        )
        result = await SchedulingWidgetService(db).summarize(
            "org-1", date(2099, 8, 20), date(2099, 8, 27), position=position
        )
        assert result["open_slots"] == missing, position


async def test_a_member_in_an_optional_seat_does_not_fill_a_required_one():
    db = MagicMock()
    db.get = AsyncMock(
        return_value=SimpleNamespace(timezone="UTC", settings={"modules": {}})
    )
    shift = SimpleNamespace(
        id="shift-1",
        start_time=datetime(2099, 8, 21, 8),
        end_time=datetime(2099, 8, 21, 20),
        positions=[
            {"position": "driver", "required": True},
            {"position": "firefighter", "required": False},
        ],
        min_staffing=1,
        is_finalized=False,
        activities={},
    )
    rider = SimpleNamespace(
        id="rider",
        shift_id="shift-1",
        user_id="user-1",
        position="firefighter",
        assignment_status="confirmed",
    )
    db.execute = AsyncMock(
        side_effect=[
            _rows([shift]),
            _rows([rider]),
            *(_nothing() for _ in range(5)),
        ]
    )
    result = await SchedulingWidgetService(db).summarize(
        "org-1", date(2099, 8, 20), date(2099, 8, 27)
    )
    assert result["open_slots"] == 1
