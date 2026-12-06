"""``REDIS_REQUIRED=true`` stops the backend starting when Redis is unreachable.

``cache_manager.connect()`` already raised once its retries were spent with
``REDIS_REQUIRED`` set, but startup swallowed the error twice: the wrapper in
``lifespan`` caught every exception and logged a warning, and the
``asyncio.gather(..., return_exceptions=True)`` around it would have turned it
into a value anyway. The setting was documented as "refuses to start" and did
nothing, so a deployment with a misconfigured managed Redis ran indefinitely on
per-process rate limiting with caching off.
"""

import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

import main
from app.core import cache, database

pytestmark = pytest.mark.unit


def _cache_manager(connect: AsyncMock, connected: bool = False) -> MagicMock:
    manager = MagicMock()
    manager.connect = connect
    manager.is_connected = connected
    return manager


class TestConnectRedisAtStartup:
    async def test_required_and_unreachable_raises(self):
        failure = ConnectionError("Failed to connect to Redis")
        manager = _cache_manager(AsyncMock(side_effect=failure))

        with (
            patch.object(main, "cache_manager", manager),
            patch.object(main.settings, "REDIS_REQUIRED", True),
        ):
            with pytest.raises(ConnectionError) as raised:
                await main.connect_redis_at_startup()

        assert raised.value is failure

    async def test_not_required_and_unreachable_degrades_without_raising(self):
        manager = _cache_manager(AsyncMock(side_effect=ConnectionError("down")))

        with (
            patch.object(main, "cache_manager", manager),
            patch.object(main.settings, "REDIS_REQUIRED", False),
        ):
            assert await main.connect_redis_at_startup() is None

        manager.connect.assert_awaited_once()

    async def test_not_required_and_connect_returns_disconnected_does_not_raise(self):
        # With REDIS_REQUIRED false, cache_manager.connect() returns normally
        # after its retries and leaves is_connected False.
        manager = _cache_manager(AsyncMock(return_value=None), connected=False)

        with (
            patch.object(main, "cache_manager", manager),
            patch.object(main.settings, "REDIS_REQUIRED", False),
        ):
            assert await main.connect_redis_at_startup() is None

    async def test_required_and_reachable_does_not_raise(self):
        manager = _cache_manager(AsyncMock(return_value=None), connected=True)

        with (
            patch.object(main, "cache_manager", manager),
            patch.object(main.settings, "REDIS_REQUIRED", True),
        ):
            assert await main.connect_redis_at_startup() is None


class TestReadinessAfterStartup:
    @pytest.fixture(autouse=True)
    def _dependencies(self, monkeypatch):
        self.database = MagicMock()
        self.session = (
            self.database.session_factory.return_value.__aenter__.return_value
        )
        self.session.execute = AsyncMock()
        self.cache = _cache_manager(AsyncMock(), connected=True)
        self.cache.redis.ping = AsyncMock()
        monkeypatch.setattr(database, "database_manager", self.database)
        monkeypatch.setattr(cache, "cache_manager", self.cache)
        monkeypatch.setattr(main, "cache_manager", self.cache)
        self.startup = main.StartupStatus()
        monkeypatch.setattr(main, "startup_status", self.startup)
        monkeypatch.setattr(main.settings, "REDIS_REQUIRED", False)

    async def test_optional_redis_unavailable_at_startup_is_ready_but_degraded(self):
        self.cache.is_connected = False
        self.cache.redis = None
        await main.connect_redis_at_startup()
        self.startup.set_ready()

        response = await main.health_check()

        assert response.status_code == 200
        assert json.loads(response.body) == {"status": "degraded", "ready": True}
        self.cache.connect.assert_awaited_once()

    @pytest.mark.parametrize(
        ("failed_dependency", "redis_required", "status_code", "status", "ready"),
        [
            ("database", False, 503, "unhealthy", False),
            ("redis", True, 503, "unhealthy", False),
            ("redis", False, 200, "degraded", True),
        ],
    )
    async def test_dependency_loss_changes_readiness_without_exposing_details(
        self, monkeypatch, failed_dependency, redis_required, status_code, status, ready
    ):
        monkeypatch.setattr(main.settings, "REDIS_REQUIRED", redis_required)
        self.startup.set_ready()
        initial = await main.health_check()
        assert initial.status_code == 200
        assert json.loads(initial.body) == {"status": "healthy", "ready": True}

        if failed_dependency == "database":
            self.session.execute.side_effect = ConnectionError("database down")
        else:
            self.cache.redis.ping.side_effect = ConnectionError("redis down")

        response = await main.health_check()

        assert response.status_code == status_code
        assert json.loads(response.body) == {"status": status, "ready": ready}


async def _run_startup() -> None:
    async with main.lifespan(main.app):
        pytest.fail("startup completed without Redis")


class TestLifespanRefusesToStart:
    async def test_required_and_unreachable_fails_startup(self):
        failure = ConnectionError("Failed to connect to Redis")
        manager = _cache_manager(AsyncMock(side_effect=failure))
        database = MagicMock()
        database.connect = AsyncMock(return_value=None)
        start_listener = AsyncMock()

        with (
            patch.object(main, "validate_security_configuration"),
            patch.object(main, "database_manager", database),
            patch.object(main, "run_migrations"),
            patch.object(main, "cache_manager", manager),
            patch.object(main.settings, "REDIS_REQUIRED", True),
            patch.object(main.settings, "GEOIP_ENABLED", False),
            patch(
                "app.utils.enum_normalization.normalize_legacy_enum_case",
                AsyncMock(return_value=None),
            ),
            patch(
                "app.utils.startup_validators.run_startup_validations",
                AsyncMock(return_value=None),
            ),
            patch(
                "app.core.websocket_manager.ws_manager.start_listener",
                start_listener,
            ),
        ):
            with pytest.raises(ConnectionError) as raised:
                await _run_startup()

        assert raised.value is failure
        # Nothing after the parallel service step ran.
        start_listener.assert_not_awaited()
