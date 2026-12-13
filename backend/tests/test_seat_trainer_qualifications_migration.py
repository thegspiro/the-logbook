"""``7c0e8d245cf9`` adds the seat -> trainer card setting.

Run for real against MySQL/MariaDB on a uniquely prefixed scratch table:

* existing rows are left NULL, which the service reads as the two rules
  there have always been;
* the step is skipped where it is already done, both ways, and where the
  table is absent.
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
from app.models.scheduling_module_config import SchedulingModuleConfig

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_7c0e8d245cf9_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_seat_trainers", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()


@pytest.mark.unit
class TestTheShapeIsTheModels:
    def test_table_and_column(self):
        assert MIGRATION.CONFIGS == SchedulingModuleConfig.__tablename__
        column = SchedulingModuleConfig.__table__.columns[MIGRATION.COLUMN]
        assert column.nullable
        assert isinstance(column.type, sa.JSON)


@pytest.fixture
def scratch(monkeypatch):
    monkeypatch.setattr(
        MIGRATION, "CONFIGS", f"t{uuid.uuid4().hex[:6]}_{MIGRATION.CONFIGS}"
    )
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE {MIGRATION.CONFIGS} (id VARCHAR(36) PRIMARY KEY, "
            "custom_positions JSON NULL) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"INSERT INTO {MIGRATION.CONFIGS} (id) VALUES ('one'), ('two')"
        )
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine)
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{MIGRATION.CONFIGS}`")
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _columns(engine) -> set:
    with engine.connect() as conn:
        return {c["name"] for c in sa.inspect(conn).get_columns(MIGRATION.CONFIGS)}


@pytest.mark.integration
class TestAgainstARealDatabase:
    def test_existing_rows_are_left_unset(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        with scratch.engine.connect() as conn:
            rows = conn.exec_driver_sql(
                f"SELECT id, {m.COLUMN} FROM {m.CONFIGS} ORDER BY id"
            ).all()
        assert [tuple(row) for row in rows] == [("one", None), ("two", None)]

    def test_runs_and_reruns_both_ways(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        _run(scratch.engine, m.upgrade)
        assert m.COLUMN in _columns(scratch.engine)
        _run(scratch.engine, m.downgrade)
        _run(scratch.engine, m.downgrade)
        assert m.COLUMN not in _columns(scratch.engine)

    def test_skipped_where_the_table_is_absent(self, scratch):
        m = MIGRATION
        with scratch.engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE {m.CONFIGS}")
            conn.commit()
        _run(scratch.engine, m.upgrade)
        _run(scratch.engine, m.downgrade)
