"""``afa94e7fe535``: a nullable column linking a series submission's requests.

Run for real against MySQL/MariaDB on a uniquely named scratch table (DDL
cannot ride in a rolled-back transaction), with rows already in it (CLAUDE.md
pitfall #35):

* the upgrade adds the column and its index, NULL on every existing row, and
  touches no other value;
* a re-run of either step, and a missing table, are no-ops (pitfall #26);
* the downgrade drops both and keeps the rows.
"""

import importlib.util
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings
from app.models.attendance_waiver import AttendanceWaiverRequest

_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261210_2143_afa94e7fe535_attendance_waiver_series_batch_id.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("_series_batch", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()


@pytest.mark.unit
def test_the_column_and_index_match_the_model():
    assert MIGRATION.TABLE == AttendanceWaiverRequest.__tablename__
    column = AttendanceWaiverRequest.__table__.c[MIGRATION.COLUMN]
    assert column.nullable
    assert column.type.length == 36
    (index,) = [
        i
        for i in AttendanceWaiverRequest.__table__.indexes
        if i.name == MIGRATION.INDEX
    ]
    assert [c.name for c in index.columns] == ["organization_id", MIGRATION.COLUMN]


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _shape(engine) -> tuple[set, set]:
    inspector = sa.inspect(engine)
    return (
        {c["name"] for c in inspector.get_columns(MIGRATION.TABLE)},
        {i["name"] for i in inspector.get_indexes(MIGRATION.TABLE)},
    )


@pytest.fixture
def scratch(monkeypatch):
    table = f"t{uuid.uuid4().hex[:6]}_attendance_waiver_requests"
    monkeypatch.setattr(MIGRATION, "TABLE", table)
    # Index names are per table in MySQL, but keep the scratch one distinct.
    monkeypatch.setattr(MIGRATION, "INDEX", f"ix_{table}_org_series")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY, "
            "organization_id VARCHAR(36) NOT NULL, "
            "status VARCHAR(20) NOT NULL) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"INSERT INTO {table} (id, organization_id, status) "
            "VALUES ('r1', 'o1', 'pending'), ('r2', 'o1', 'approved')"
        )
        conn.commit()
    try:
        yield engine
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{table}`")
            conn.commit()
        engine.dispose()


@pytest.mark.integration
def test_upgrade_adds_it_null_and_downgrade_keeps_the_rows(scratch):
    _run(scratch, MIGRATION.upgrade)
    _run(scratch, MIGRATION.upgrade)
    columns, indexes = _shape(scratch)
    assert MIGRATION.COLUMN in columns
    assert MIGRATION.INDEX in indexes
    with scratch.connect() as conn:
        rows = conn.exec_driver_sql(
            f"SELECT id, organization_id, status, {MIGRATION.COLUMN} "
            f"FROM {MIGRATION.TABLE} ORDER BY id"
        ).all()
    assert [tuple(r) for r in rows] == [
        ("r1", "o1", "pending", None),
        ("r2", "o1", "approved", None),
    ]

    _run(scratch, MIGRATION.downgrade)
    _run(scratch, MIGRATION.downgrade)
    columns, indexes = _shape(scratch)
    assert MIGRATION.COLUMN not in columns
    assert MIGRATION.INDEX not in indexes
    with scratch.connect() as conn:
        count = conn.exec_driver_sql(f"SELECT COUNT(*) FROM {MIGRATION.TABLE}").scalar()
    assert count == 2


@pytest.mark.integration
def test_a_missing_table_is_a_no_op(monkeypatch):
    monkeypatch.setattr(MIGRATION, "TABLE", f"t{uuid.uuid4().hex[:6]}_absent")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    try:
        _run(engine, MIGRATION.upgrade)
        _run(engine, MIGRATION.downgrade)
    finally:
        engine.dispose()
