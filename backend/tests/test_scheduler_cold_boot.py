import asyncio
from contextlib import AsyncExitStack
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI

import main
from app.core import database
from app.core.background_claim import LAST_RUN_KEY_PREFIX
from app.core.geoip_sync import geoip_invalidation_listener
from app.core.link_domain_sync import link_domain_listener
from app.core.websocket_manager import ws_manager
from app.models.election import ElectionStatus
from app.services import scheduled_task_timetable, scheduled_tasks
from app.services.election_service import ElectionService

pytestmark = pytest.mark.unit


DEPARTMENT_TZ = ZoneInfo("America/Chicago")


class _FixedDatetime(datetime):
    """``main``'s clock, held at the boot time under test."""

    at: datetime

    @classmethod
    def now(cls, tz=None):
        return cls.at.astimezone(tz) if tz else cls.at.replace(tzinfo=None)


class _RecordedDays:
    """The Redis calls the scheduler makes: a claim always held, and the day
    the one daily task here last covered."""

    def __init__(self, day):
        self.day = day

    async def set(self, key, value, nx=False, ex=None):
        if key == f"{LAST_RUN_KEY_PREFIX}leave_ending_reminders":
            self.day = value
        return True

    async def mget(self, keys):
        assert keys == [f"{LAST_RUN_KEY_PREFIX}leave_ending_reminders"]
        return [self.day]

    async def eval(self, *_args):
        return 1


# ``leave_ending_reminders`` is set for 07:20. Since 2026-12-09 (owner
# decision) a daily task runs at its set time on the department's clock: at
# startup only if that time has already passed today, and not again until its
# next slot. Interval tasks still all run at startup. A day recorded in Redis
# says whether that slot already ran before the restart (CI2-11).
@pytest.mark.parametrize(
    ("boot_hour", "recorded", "daily_runs"),
    [
        (15, None, (1, 1, 1, 1)),
        (3, None, (0, 0, 0, 0)),
        (15, "2026-12-08", (1, 1, 1, 1)),
        (15, "2026-12-09", (0, 0, 0, 0)),
    ],
    ids=[
        "after_its_time_it_catches_up",
        "before_its_time_it_waits",
        "missed_today_it_catches_up",
        "already_run_today_it_does_not_repeat",
    ],
)
async def test_cold_boot_dispatches_overdue_jobs_then_respects_intervals(
    monkeypatch, boot_hour, recorded, daily_runs
):
    now = datetime.now(timezone.utc)
    org_id = uuid4()
    election_id = uuid4()
    overdue = SimpleNamespace(
        id=election_id,
        title="Overdue election",
        status=ElectionStatus.OPEN,
        start_date=now - timedelta(days=2),
        end_date=now - timedelta(days=1),
    )
    organizations = MagicMock()
    organizations.scalars.return_value.all.return_value = [SimpleNamespace(id=org_id)]
    db = AsyncMock()
    db.execute.side_effect = [
        organizations,
        MagicMock(**{"all.return_value": [(election_id, ElectionStatus.OPEN)]}),
        MagicMock(**{"scalar_one_or_none.return_value": overdue}),
        organizations,
        MagicMock(**{"all.return_value": []}),
    ]
    session = MagicMock()
    session.__aenter__.return_value = db
    close_election = AsyncMock(return_value=(overdue, None))
    monkeypatch.setattr(ElectionService, "close_election", close_election)
    monkeypatch.setattr(
        ElectionService, "get_feature_flags", AsyncMock(return_value={})
    )
    monkeypatch.setattr(ElectionService, "_audit", AsyncMock())

    runners = {
        "election_lifecycle": AsyncMock(wraps=scheduled_tasks.run_election_lifecycle),
        "calendar_sync": AsyncMock(return_value={}),
        "leave_ending_reminders": AsyncMock(return_value={}),
    }
    monkeypatch.setattr(scheduled_tasks, "TASK_RUNNERS", runners)
    monkeypatch.setattr(
        scheduled_tasks,
        "TASK_INTERVALS_SECONDS",
        {name: scheduled_tasks.TASK_INTERVALS_SECONDS[name] for name in runners},
    )

    clock = SimpleNamespace(monotonic=MagicMock(side_effect=[5.0, 65.0, 305.0, 905.0]))
    monkeypatch.setattr(main, "time", clock)
    # Fifteen minutes of loop passes never reach the daily task's next slot.
    _FixedDatetime.at = datetime(2026, 12, 9, boot_hour, 0, tzinfo=DEPARTMENT_TZ)
    monkeypatch.setattr(main, "datetime", _FixedDatetime)
    # The timezone is read from its own query, which would otherwise take the
    # replies queued above for the election job.
    monkeypatch.setattr(
        scheduled_task_timetable,
        "department_timezone",
        AsyncMock(return_value=DEPARTMENT_TZ),
    )
    passes = []

    async def advance_scheduler(delay):
        if delay == 60:
            passes.append(tuple(runner.await_count for runner in runners.values()))
            if len(passes) == 4:
                raise asyncio.CancelledError

    cron = []

    def capture_scheduler(coro):
        if coro.__name__ == "_scheduled_task_loop":
            cron.append(coro)
        else:
            coro.close()

    with monkeypatch.context() as startup:
        startup.setattr(main, "startup_status", MagicMock())
        startup.setattr(main, "validate_security_configuration", MagicMock())
        startup.setattr(main, "run_migrations", MagicMock())
        startup.setattr(main.settings, "ENVIRONMENT", "testing")
        startup.setattr(main.settings, "GEOIP_ENABLED", False)
        startup.setattr(main, "database_manager", AsyncMock())
        startup.setattr(main, "cache_manager", AsyncMock(is_connected=False))
        store = _RecordedDays(recorded)
        if recorded is not None:
            startup.setattr(
                main,
                "cache_manager",
                AsyncMock(is_connected=True, redis_client=store),
            )
        startup.setattr(main, "create_mcp_session_manager", MagicMock())
        startup.setattr(
            database, "async_session_factory", MagicMock(return_value=session)
        )
        for listener, methods in (
            (ws_manager, ("start_listener", "stop_listener")),
            (geoip_invalidation_listener, ("start", "stop")),
            (link_domain_listener, ("start", "stop")),
        ):
            for method in methods:
                startup.setattr(listener, method, AsyncMock())

        async with AsyncExitStack() as stack:
            stack.enter_context(
                patch(
                    "app.utils.enum_normalization.normalize_legacy_enum_case",
                    AsyncMock(),
                )
            )
            stack.enter_context(
                patch(
                    "app.utils.startup_validators.run_startup_validations", AsyncMock()
                )
            )
            stack.enter_context(
                patch("app.core.link_domain_sync.refresh_link_domain", AsyncMock())
            )
            stack.enter_context(
                patch("app.services.push_dispatch.wait_for_queued_pushes", AsyncMock())
            )
            with patch.object(asyncio, "create_task", side_effect=capture_scheduler):
                await stack.enter_async_context(main.lifespan(FastAPI()))
            with patch.object(asyncio, "sleep", side_effect=advance_scheduler):
                with pytest.raises(asyncio.CancelledError):
                    await cron.pop()

    assert [(election, sync) for election, sync, _ in passes] == [
        (1, 1),
        (1, 1),
        (1, 2),
        (2, 3),
    ]
    assert tuple(daily for _, _, daily in passes) == daily_runs
    if recorded is not None:
        assert store.day == "2026-12-09"
    close_election.assert_awaited_once_with(election_id, org_id)
