"""``2ab993dafede`` adds the recruitment pause columns.

Run for real against MySQL/MariaDB, on uniquely prefixed scratch tables (DDL
cannot ride in a rolled-back transaction; the pattern of
``test_rsvp_needs_migration.py``), with rows already present (CLAUDE.md
pitfall #35):

* an existing pipeline reads as not paused, mode ``hold``, not freezing, so
  recruitment stays open across the upgrade;
* an existing application is held by nothing;
* upgrade, downgrade, upgrade: the columns come and go, and a re-run of
  either step changes nothing.
"""

import importlib.util
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings

_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261204_1410_2ab993dafede_recruitment_pause_for_membership_.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("_recruitment_pause", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()
_TABLES = ("PROSPECTS", "PIPELINES", "USERS")
_PIPELINE_COLUMNS = {
    "recruitment_paused",
    "recruitment_pause_mode",
    "recruitment_pause_freezes_applicants",
    "recruitment_pause_message",
    "recruitment_paused_at",
    "recruitment_paused_by",
    "recruitment_reopens_at",
}

pytestmark = pytest.mark.integration


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    for attr in _TABLES:
        monkeypatch.setattr(MIGRATION, attr, f"{prefix}{getattr(MIGRATION, attr)}")
    monkeypatch.setattr(MIGRATION, "FK_PAUSED_BY", f"{prefix}fk_paused_by")
    # The enum step has its own tests in the chain; keep it off the real
    # template tables here.
    monkeypatch.setattr(MIGRATION, "_template_columns", lambda: ())
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        for attr in reversed(_TABLES):
            conn.exec_driver_sql(
                f"CREATE TABLE {getattr(MIGRATION, attr)} "
                "(id VARCHAR(36) PRIMARY KEY, name VARCHAR(50)) ENGINE=InnoDB"
            )
        conn.exec_driver_sql(f"INSERT INTO {MIGRATION.USERS} VALUES ('u', 'Pat')")
        conn.exec_driver_sql(
            f"INSERT INTO {MIGRATION.PIPELINES} VALUES ('p', 'Standard')"
        )
        conn.exec_driver_sql(f"INSERT INTO {MIGRATION.PROSPECTS} VALUES ('a', 'Alex')")
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine)
    finally:
        with engine.connect() as conn:
            for attr in _TABLES:
                conn.exec_driver_sql(
                    f"DROP TABLE IF EXISTS `{getattr(MIGRATION, attr)}`"
                )
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _columns(engine, table) -> set:
    with engine.connect() as conn:
        return {c["name"] for c in sa.inspect(conn).get_columns(table)}


def _rows(engine, sql):
    with engine.connect() as conn:
        return conn.exec_driver_sql(sql).all()


def test_an_existing_pipeline_stays_open(scratch):
    engine = scratch.engine

    _run(engine, MIGRATION.upgrade)

    assert _rows(
        engine,
        "SELECT recruitment_paused, recruitment_pause_mode, "
        "recruitment_pause_freezes_applicants, recruitment_pause_message, "
        "recruitment_paused_at, recruitment_paused_by, recruitment_reopens_at "
        f"FROM {MIGRATION.PIPELINES}",
    ) == [(0, "hold", 0, None, None, None, None)]
    assert _rows(
        engine, f"SELECT name, recruitment_hold FROM {MIGRATION.PROSPECTS}"
    ) == [("Alex", None)]


def test_the_pausing_officer_is_kept_until_the_account_is_deleted(scratch):
    engine = scratch.engine
    _run(engine, MIGRATION.upgrade)
    with engine.connect() as conn:
        conn.exec_driver_sql(
            f"UPDATE {MIGRATION.PIPELINES} SET recruitment_paused_by = 'u'"
        )
        conn.exec_driver_sql(f"DELETE FROM {MIGRATION.USERS}")
        conn.commit()

    assert _rows(
        engine, f"SELECT recruitment_paused_by FROM {MIGRATION.PIPELINES}"
    ) == [(None,)]


def test_it_runs_twice_and_reverses(scratch):
    engine = scratch.engine

    _run(engine, MIGRATION.upgrade)
    _run(engine, MIGRATION.upgrade)
    assert _PIPELINE_COLUMNS <= _columns(engine, MIGRATION.PIPELINES)
    assert "recruitment_hold" in _columns(engine, MIGRATION.PROSPECTS)

    _run(engine, MIGRATION.downgrade)
    _run(engine, MIGRATION.downgrade)
    assert not _PIPELINE_COLUMNS & _columns(engine, MIGRATION.PIPELINES)
    assert "recruitment_hold" not in _columns(engine, MIGRATION.PROSPECTS)
    assert _rows(engine, f"SELECT id, name FROM {MIGRATION.PIPELINES}") == [
        ("p", "Standard")
    ]

    _run(engine, MIGRATION.upgrade)
    assert _PIPELINE_COLUMNS <= _columns(engine, MIGRATION.PIPELINES)


def test_a_missing_table_is_skipped(scratch):
    engine = scratch.engine
    with engine.connect() as conn:
        conn.exec_driver_sql(f"DROP TABLE {MIGRATION.PROSPECTS}")
        conn.exec_driver_sql(f"DROP TABLE {MIGRATION.PIPELINES}")
        conn.commit()

    _run(engine, MIGRATION.upgrade)
    _run(engine, MIGRATION.downgrade)
