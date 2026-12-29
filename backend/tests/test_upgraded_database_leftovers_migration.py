"""``4d9b2e7c61f8``: what older upgrades left behind is settled.

Run for real against MySQL/MariaDB on uniquely named scratch tables (DDL cannot
ride in a rolled-back transaction), with rows already in them (CLAUDE.md
pitfall #35).
"""

import importlib.util
import json
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings
from app.core.database import Base

_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261223_1600_4d9b2e7c61f8_settle_upgraded_database_leftovers.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("_leftovers", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()


@pytest.mark.unit
def test_no_dropped_index_is_one_the_models_declare():
    for table, name, *_ in (*MIGRATION.SPARE_INDEXES, MIGRATION.UNUSED_INDEX):
        assert name not in {i.name for i in Base.metadata.tables[table].indexes}


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _index_names(engine, table: str) -> set:
    return {i["name"] for i in sa.inspect(engine).get_indexes(table)}


def _timezone_default(engine) -> object:
    (column,) = [
        c
        for c in sa.inspect(engine).get_columns(MIGRATION.ONBOARDING)
        if c["name"] == "timezone"
    ]
    # MariaDB reports "no default" on a nullable column as the text NULL.
    return None if column["default"] in (None, "NULL") else column["default"]


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    prospects, log, onboarding, sessions, checks = (
        prefix + name
        for name in ("prospects", "log", "onboarding", "sessions", "checks")
    )
    monkeypatch.setattr(MIGRATION, "PROSPECTS", prospects)
    monkeypatch.setattr(MIGRATION, "LOG", log)
    monkeypatch.setattr(MIGRATION, "ONBOARDING", onboarding)
    monkeypatch.setattr(
        MIGRATION, "SPARE_INDEXES", ((sessions, "idx_spare", True, ["token"]),)
    )
    monkeypatch.setattr(
        MIGRATION, "UNUSED_INDEX", (checks, "idx_unused", ["apparatus_id"])
    )
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.begin() as conn:
        for ddl in (
            f"CREATE TABLE {prospects} (id VARCHAR(36) PRIMARY KEY, "
            "withdrawal_reason TEXT, deactivated_reason TEXT)",
            f"CREATE TABLE {log} (id INT AUTO_INCREMENT PRIMARY KEY, "
            "prospect_id VARCHAR(36), action VARCHAR(100), details JSON)",
            f"CREATE TABLE {onboarding} (id INT PRIMARY KEY, timezone "
            "VARCHAR(50) DEFAULT '''America/New_York''')",
            f"CREATE TABLE {sessions} (id INT PRIMARY KEY, token VARCHAR(64) "
            "NOT NULL, UNIQUE KEY uq_kept (token), UNIQUE KEY idx_spare (token))",
            f"CREATE TABLE {checks} (id INT PRIMARY KEY, apparatus_id "
            "VARCHAR(36), KEY idx_unused (apparatus_id))",
            f"INSERT INTO {onboarding} VALUES (1, 'America/Chicago')",
            f"INSERT INTO {sessions} VALUES (1, 'a'), (2, 'b')",
        ):
            conn.execute(sa.text(ddl))
    try:
        yield engine
    finally:
        with engine.begin() as conn:
            for table in (prospects, log, onboarding, sessions, checks):
                conn.execute(sa.text(f"DROP TABLE IF EXISTS {table}"))
        engine.dispose()


def _add_applicant(engine, key: str, column: str, stored: str, change: dict) -> None:
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                f"INSERT INTO {MIGRATION.PROSPECTS} (id, {column}) VALUES (:i, :v)"
            ),
            {"i": key, "v": stored},
        )
        conn.execute(
            sa.text(
                f"INSERT INTO {MIGRATION.LOG} (prospect_id, action, details) "
                "VALUES (:i, 'prospect_status_changed', :d)"
            ),
            {"i": key, "d": json.dumps(change)},
        )


def _reasons(engine) -> dict:
    with engine.connect() as conn:
        return {
            row.id: (row.withdrawal_reason, row.deactivated_reason)
            for row in conn.execute(sa.text(f"SELECT * FROM {MIGRATION.PROSPECTS}"))
        }


@pytest.mark.integration
class TestTheLeftovers:
    def test_only_a_reason_that_was_never_given_is_cleared(self, scratch):
        withdrawn = {"from": "active", "to": "withdrawn"}
        inactive = {"from": "active", "to": "inactive"}
        for key, column, stored, change in (
            ("w", "withdrawal_reason", "null", {**withdrawn, "reason": None}),
            ("i", "deactivated_reason", "null", {**inactive, "reason": None}),
            ("typed", "withdrawal_reason", "null", {**withdrawn, "reason": "null"}),
            ("moved", "withdrawal_reason", "Moved", {**withdrawn, "reason": None}),
        ):
            _add_applicant(scratch, key, column, stored, change)

        for _ in range(2):
            _run(scratch, MIGRATION.upgrade)
            assert _reasons(scratch) == {
                "w": (None, None),
                "i": (None, None),
                "typed": ("null", None),
                "moved": ("Moved", None),
            }

    def test_the_indexes_and_the_default_go_and_come_back(self, scratch):
        (sessions, *_), checks = MIGRATION.SPARE_INDEXES[0], MIGRATION.UNUSED_INDEX[0]
        assert _timezone_default(scratch) is not None

        for _ in range(2):
            _run(scratch, MIGRATION.upgrade)
            assert _index_names(scratch, sessions) == {"uq_kept"}
            assert _index_names(scratch, checks) == set()
            assert _timezone_default(scratch) is None

        # MySQL's DROP DEFAULT leaves a column that refuses an insert naming no
        # value for it, even one that allows NULL.
        with scratch.begin() as conn:
            conn.execute(sa.text(f"INSERT INTO {MIGRATION.ONBOARDING} (id) VALUES (2)"))
            assert (
                conn.scalar(
                    sa.text(f"SELECT timezone FROM {MIGRATION.ONBOARDING} WHERE id = 2")
                )
                is None
            )
            conn.execute(sa.text(f"DELETE FROM {MIGRATION.ONBOARDING} WHERE id = 2"))

        _run(scratch, MIGRATION.downgrade)
        assert _index_names(scratch, sessions) == {"uq_kept", "idx_spare"}
        assert _index_names(scratch, checks) == {"idx_unused"}
        assert _timezone_default(scratch) is not None
        with scratch.connect() as conn:
            assert conn.scalar(
                sa.text(f"SELECT timezone FROM {MIGRATION.ONBOARDING}")
            ) == ("America/Chicago")

    def test_an_index_nothing_else_covers_is_kept(self, scratch):
        sessions = MIGRATION.SPARE_INDEXES[0][0]
        with scratch.begin() as conn:
            conn.execute(sa.text(f"ALTER TABLE {sessions} DROP INDEX uq_kept"))
        _run(scratch, MIGRATION.upgrade)
        assert _index_names(scratch, sessions) == {"idx_spare"}

    def test_missing_tables_are_skipped(self, scratch):
        with scratch.begin() as conn:
            for table in (
                MIGRATION.PROSPECTS,
                MIGRATION.LOG,
                MIGRATION.ONBOARDING,
                MIGRATION.SPARE_INDEXES[0][0],
                MIGRATION.UNUSED_INDEX[0],
            ):
                conn.execute(sa.text(f"DROP TABLE {table}"))
        _run(scratch, MIGRATION.upgrade)
        _run(scratch, MIGRATION.downgrade)
