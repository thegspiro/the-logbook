"""``main.py`` states the cases it used to assume away.

mypy reported nine errors in ``main.py`` that CI never saw, because the ratchet
only checks ``app/``. Four of them were values that really can be ``None`` or an
unexpected type at runtime, and each was handled by an accident rather than a
decision:

* a migration file Python cannot load gave an ``AttributeError`` on ``None``;
* an empty ``alembic/versions`` made ``get_current_head()`` return ``None``,
  which flowed on to ``command.upgrade()``;
* a health check that found the database or Redis "connected" with no client
  to use called ``None`` and reported ``unhealthy`` for a state that is
  ``disconnected``;
* the rate-limit handler was typed for ``RateLimitExceeded`` while Starlette
  hands every handler an ``Exception``.

These pin the behaviour that now replaces each accident.
"""

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded

import main

pytestmark = pytest.mark.unit


class TestMigrationFileThatCannotBeLoaded:
    def test_an_unloadable_file_raises_import_error(self, tmp_path):
        # An unrecognised suffix makes spec_from_file_location return None.
        migration = tmp_path / "revision.unknown"
        migration.write_text("revision = 'abc'\n")

        with pytest.raises(ImportError, match="Cannot load migration module"):
            main._run_migration_file(MagicMock(), str(migration))


class TestNoHeadRevision:
    def test_a_missing_head_skips_migrations_instead_of_upgrading_to_none(self):
        script_dir = MagicMock()
        script_dir.walk_revisions.return_value = []
        script_dir.get_current_head.return_value = None

        # _cleanup_duplicate_revisions deletes files from the real versions
        # directory, so it must never run against it from a test.
        with (
            patch.object(main, "_cleanup_duplicate_revisions"),
            patch.object(main, "startup_status", MagicMock()),
            patch(
                "alembic.script.ScriptDirectory.from_config", return_value=script_dir
            ),
            patch("sqlalchemy.create_engine") as create_engine,
            patch("alembic.command.upgrade") as upgrade,
        ):
            main.run_migrations()

        create_engine.assert_not_called()
        upgrade.assert_not_called()


def _assert_backup_first(message: str) -> None:
    guidance = message.lower()
    steps = [
        "stop application writes",
        "verify a backup",
        "alembic revision",
        "schema differences",
        "restore a verified pre-upgrade backup",
        "deleting volumes is destructive",
        "last resort for a verified disposable installation",
    ]
    positions = [guidance.index(step) for step in steps]
    assert positions == sorted(positions)
    assert "docs/BACKUP.md" in message
    assert "down -v" not in message


@pytest.mark.parametrize("path", ["fresh", "upgrade", "stamped_upgrade"])
def test_failed_schema_repair_preserves_backup_recovery(path: str) -> None:
    current_revision = main.INITIAL_SQL_REVISION if path == "fresh" else "old"
    script_dir = MagicMock()
    script_dir.walk_revisions.return_value = []
    script_dir.get_current_head.return_value = "new"
    engine = MagicMock()
    revision_query = engine.connect.return_value.__enter__.return_value.execute
    revision_query.return_value.fetchone.return_value = (current_revision,)
    engine.connect.return_value.execute.return_value.scalar.return_value = 1
    skipped = [SimpleNamespace(revision="new")] if path == "stamped_upgrade" else []

    with (
        patch.object(main, "_cleanup_duplicate_revisions"),
        patch.object(main, "startup_status", main.StartupStatus()),
        patch("alembic.script.ScriptDirectory.from_config", return_value=script_dir),
        patch("sqlalchemy.create_engine", return_value=engine),
        patch.object(main, "_wait_for_mysql"),
        patch.object(main, "_fast_path_init") as initialize,
        patch.object(
            main, "upgrade_skipping_duplicates", return_value=skipped
        ) as upgrade,
        patch.object(main, "validate_schema", return_value=(False, ["missing table"])),
        patch.object(
            main, "_attempt_schema_repair", return_value=(False, ["missing table"])
        ),
        patch.object(main, "logger") as logger,
    ):
        with pytest.raises(RuntimeError, match="SCHEMA INCONSISTENCY") as raised:
            main.run_migrations()

    if path == "fresh":
        initialize.assert_called_once()
        upgrade.assert_not_called()
    else:
        upgrade.assert_called_once()
        initialize.assert_not_called()
    _assert_backup_first(str(raised.value))
    logger.error.assert_called_once_with(str(raised.value))
    if path == "stamped_upgrade":
        logger.critical.assert_called_once()
        _assert_backup_first(logger.critical.call_args.args[0])


async def test_startup_schema_health_error_points_to_backup_recovery() -> None:
    startup = main.StartupStatus()
    startup.add_error("Schema validation failed")
    database = MagicMock(is_connected=True)
    database.session_factory.return_value.__aenter__.return_value.execute = AsyncMock()
    cache = MagicMock(is_connected=True)
    cache.redis.ping = AsyncMock()

    with (
        patch.object(main, "startup_status", startup),
        patch("app.core.database.database_manager", database),
        patch("app.core.cache.cache_manager", cache),
    ):
        response = await main.health_check()

    assert response.status_code == 503
    _assert_backup_first(json.loads(response.body)["schema_error"])


class TestHealthCheckWithoutAClient:
    @staticmethod
    def _startup_status():
        return SimpleNamespace(
            phase="running", errors=[], ready=False, to_dict=lambda: {}
        )

    async def _check(self, database, cache) -> dict:
        with (
            patch.object(main, "startup_status", self._startup_status()),
            patch("app.core.database.database_manager", database),
            patch("app.core.cache.cache_manager", cache),
        ):
            response = await main.health_check()
        assert isinstance(response, JSONResponse)
        body: object = json.loads(bytes(response.body))
        assert isinstance(body, dict)
        return body

    async def test_connected_database_without_a_session_factory_is_disconnected(self):
        body = await self._check(
            SimpleNamespace(is_connected=True, session_factory=None),
            SimpleNamespace(is_connected=False, redis=None),
        )

        assert body["checks"]["database"] == "disconnected"
        assert body["status"] == "degraded"

    async def test_connected_cache_without_a_client_is_disconnected(self):
        class _Session:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *exc):
                return False

            async def execute(self, *args, **kwargs):
                return None

        body = await self._check(
            SimpleNamespace(is_connected=True, session_factory=_Session),
            SimpleNamespace(is_connected=True, redis=None),
        )

        assert body["checks"]["database"] == "connected"
        assert body["checks"]["redis"] == "disconnected"
        assert body["status"] == "degraded"


class TestRateLimitHandlerTypedForAnyException:
    @staticmethod
    def _request():
        return SimpleNamespace(state=SimpleNamespace(), app=SimpleNamespace())

    def test_a_rate_limit_error_still_gets_the_support_code(self):
        limit = SimpleNamespace(error_message=None, limit="5 per 1 minute")

        response = main._rate_limit_handler_with_code(
            self._request(), RateLimitExceeded(limit)
        )

        assert response.status_code == 429
        body = json.loads(response.body)
        assert body["detail"].startswith("Rate limit exceeded")
        assert body["code"] == main.ErrorCode.SYS_RATE_LIMITED.value

    def test_any_other_exception_is_raised_untouched(self):
        problem = ValueError("not a rate limit")

        with pytest.raises(ValueError, match="not a rate limit") as raised:
            main._rate_limit_handler_with_code(self._request(), problem)

        assert raised.value is problem
