"""Existing session digests must match the application's token lookup."""

from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.config import Config
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory

from app.core.security import hash_data_sha256


@pytest.mark.unit
def test_session_migration_hashes_tokens_and_preserves_session_metadata(monkeypatch):
    config = Config()
    config.set_main_option(
        "script_location", str(Path(__file__).resolve().parents[1] / "alembic")
    )
    migration = ScriptDirectory.from_config(config).get_revision("d3cdca675759").module
    monkeypatch.setattr(migration, "_BATCH_SIZE", 1)

    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE sessions (id VARCHAR(36) PRIMARY KEY, "
            "token VARCHAR(512) NOT NULL UNIQUE, refresh_token VARCHAR(512), "
            "last_activity DATETIME)"
        )
        connection.exec_driver_sql(
            "INSERT INTO sessions VALUES "
            "('a', 'access-a', 'refresh-a', '2026-12-01 02:00:00'), "
            "('b', 'access-b', NULL, '2026-12-02 03:00:00')"
        )

        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
            assert connection.exec_driver_sql(
                "SELECT id, token, refresh_token, last_activity FROM sessions ORDER BY id"
            ).all() == [
                (
                    "a",
                    hash_data_sha256("access-a"),
                    hash_data_sha256("refresh-a"),
                    "2026-12-01 02:00:00",
                ),
                ("b", hash_data_sha256("access-b"), None, "2026-12-02 03:00:00"),
            ]

            migration.downgrade()
        assert (
            connection.exec_driver_sql("SELECT COUNT(*) FROM sessions").scalar_one()
            == 0
        )
