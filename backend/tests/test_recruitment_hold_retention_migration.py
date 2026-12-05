"""``7a728051b4e5`` adds ``recruitment_hold_retention_days``.

Run for real against MySQL/MariaDB on a uniquely prefixed scratch table (DDL
cannot ride in a rolled-back transaction), with a row already present
(CLAUDE.md pitfall #35): an existing pipeline gets no limit, so its held
applications are kept as before; and upgrade, downgrade, upgrade adds and
drops the column, with a re-run of either step changing nothing.
"""

import importlib.util
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings

_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261205_0435_7a728051b4e5_recruitment_hold_retention_days.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("_hold_retention", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()

pytestmark = pytest.mark.integration


@pytest.fixture
def engine(monkeypatch):
    table = f"t{uuid.uuid4().hex[:6]}_membership_pipelines"
    monkeypatch.setattr(MIGRATION, "PIPELINES", table)
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE {table} "
            "(id VARCHAR(36) PRIMARY KEY, name VARCHAR(50)) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(f"INSERT INTO {table} VALUES ('p', 'Standard')")
        conn.commit()
    try:
        yield engine
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{table}`")
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _columns(engine) -> set:
    with engine.connect() as conn:
        return {c["name"] for c in sa.inspect(conn).get_columns(MIGRATION.PIPELINES)}


def test_an_existing_pipeline_gets_no_limit(engine):
    _run(engine, MIGRATION.upgrade)

    with engine.connect() as conn:
        rows = conn.exec_driver_sql(
            f"SELECT name, {MIGRATION.COLUMN} FROM {MIGRATION.PIPELINES}"
        ).all()
    assert rows == [("Standard", None)]


def test_each_step_can_run_twice(engine):
    _run(engine, MIGRATION.upgrade)
    _run(engine, MIGRATION.upgrade)
    assert MIGRATION.COLUMN in _columns(engine)

    _run(engine, MIGRATION.downgrade)
    _run(engine, MIGRATION.downgrade)
    assert _columns(engine) == {"id", "name"}

    _run(engine, MIGRATION.upgrade)
    assert MIGRATION.COLUMN in _columns(engine)


def test_a_missing_table_is_skipped(monkeypatch):
    """``create_all`` builds it later, from a model that has the column."""
    monkeypatch.setattr(MIGRATION, "PIPELINES", f"t{uuid.uuid4().hex[:6]}_absent")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    try:
        _run(engine, MIGRATION.upgrade)
        _run(engine, MIGRATION.downgrade)
    finally:
        engine.dispose()
