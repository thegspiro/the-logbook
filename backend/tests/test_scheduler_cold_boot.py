import asyncio
from contextlib import AsyncExitStack
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from fastapi import FastAPI

import main
from app.core import database
from app.core.geoip_sync import geoip_invalidation_listener
from app.core.link_domain_sync import link_domain_listener
from app.core.websocket_manager import ws_manager
from app.models.election import ElectionStatus
from app.services import scheduled_tasks
from app.services.election_service import ElectionService

pytestmark = pytest.mark.unit


async def test_cold_boot_dispatches_overdue_jobs_then_respects_intervals(monkeypatch):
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

    assert passes == [(1, 1, 1), (1, 1, 1), (1, 2, 1), (2, 3, 1)]
    close_election.assert_awaited_once_with(election_id, org_id)
