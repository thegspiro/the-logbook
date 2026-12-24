"""Migration 97f368b567cb against tables that already hold rows (pitfall #35).

DDL autocommits, so it runs on throwaway tables in the suite's database.
"""

import importlib.util
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings

pytestmark = [pytest.mark.integration]


def _migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    (path,) = versions.glob("*_97f368b567cb_*.py")
    spec = importlib.util.spec_from_file_location("class_length", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    monkeypatch.setattr(MIGRATION, "CLASSES", f"{prefix}classes")
    monkeypatch.setattr(MIGRATION, "RECORDS", f"{prefix}records")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    yield engine
    with engine.begin() as conn:
        conn.execute(sa.text(f"DROP TABLE IF EXISTS {prefix}classes"))
        conn.execute(sa.text(f"DROP TABLE IF EXISTS {prefix}records"))
    engine.dispose()


def _execute(engine, *statements):
    with engine.begin() as conn:
        for statement in statements:
            conn.execute(sa.text(statement))


def _rows(engine, table):
    with engine.connect() as conn:
        found = conn.execute(sa.text(f"SELECT * FROM {table} ORDER BY id"))
        return [tuple(row) for row in found]


def _run(engine, step):
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()


def test_lengths_are_kept_and_a_blank_one_survives_the_round_trip(scratch):
    classes, records = MIGRATION.CLASSES, MIGRATION.RECORDS
    _execute(
        scratch,
        f"CREATE TABLE {classes} (id VARCHAR(36) PRIMARY KEY,"
        " duration_minutes INT NOT NULL)",
        f"CREATE TABLE {records} (id VARCHAR(36) PRIMARY KEY)",
        f"INSERT INTO {classes} VALUES ('a', 180)",
        f"INSERT INTO {records} VALUES ('r')",
    )

    _run(scratch, MIGRATION.upgrade)
    _run(scratch, MIGRATION.upgrade)
    _execute(scratch, f"INSERT INTO {classes} VALUES ('b', NULL)")

    assert _rows(scratch, classes) == [("a", 180), ("b", None)]
    assert _rows(scratch, records) == [("r", None, 0)]

    _run(scratch, MIGRATION.downgrade)
    _run(scratch, MIGRATION.downgrade)

    assert _rows(scratch, classes) == [("a", 180), ("b", 60)]
    assert _rows(scratch, records) == [("r",)]


def test_a_database_without_the_tables_is_left_alone(scratch):
    _run(scratch, MIGRATION.upgrade)
    _run(scratch, MIGRATION.downgrade)

    assert not sa.inspect(scratch).has_table(MIGRATION.CLASSES)
