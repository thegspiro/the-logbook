"""``f247602319bb`` adds the training-derived window to a member's qualification.

Run for real against MySQL/MariaDB on a uniquely prefixed scratch table:

* existing rows read as not supported by training, with no training dates;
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
from app.models.qualification import MemberQualification

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_f247602319bb_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_training_window", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()


@pytest.mark.unit
class TestTheShapeIsTheModels:
    def test_table_and_columns(self):
        assert MIGRATION.CARDS == MemberQualification.__tablename__
        columns = MemberQualification.__table__.columns
        assert not columns[MIGRATION.SUPPORTED].nullable
        assert isinstance(columns[MIGRATION.SUPPORTED].type, sa.Boolean)
        for name in (MIGRATION.GRANTED, MIGRATION.EXPIRES):
            assert columns[name].nullable
            assert isinstance(columns[name].type, sa.Date)


@pytest.fixture
def scratch(monkeypatch):
    monkeypatch.setattr(
        MIGRATION, "CARDS", f"t{uuid.uuid4().hex[:6]}_{MIGRATION.CARDS}"
    )
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE {MIGRATION.CARDS} (id VARCHAR(36) PRIMARY KEY, "
            "expires_on DATE NULL) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"INSERT INTO {MIGRATION.CARDS} (id, expires_on) "
            "VALUES ('one', '2028-06-01'), ('two', NULL)"
        )
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine)
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{MIGRATION.CARDS}`")
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _columns(engine) -> set:
    with engine.connect() as conn:
        return {c["name"] for c in sa.inspect(conn).get_columns(MIGRATION.CARDS)}


@pytest.mark.integration
class TestAgainstARealDatabase:
    def test_existing_rows_read_as_not_supported_by_training(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        with scratch.engine.connect() as conn:
            rows = conn.exec_driver_sql(
                f"SELECT id, {m.SUPPORTED}, {m.GRANTED}, {m.EXPIRES} "
                f"FROM {m.CARDS} ORDER BY id"
            ).all()
        assert [tuple(row) for row in rows] == [
            ("one", 0, None, None),
            ("two", 0, None, None),
        ]

    def test_runs_and_reruns_both_ways(self, scratch):
        m = MIGRATION
        added = {m.SUPPORTED, m.GRANTED, m.EXPIRES}
        _run(scratch.engine, m.upgrade)
        _run(scratch.engine, m.upgrade)
        assert added <= _columns(scratch.engine)
        _run(scratch.engine, m.downgrade)
        _run(scratch.engine, m.downgrade)
        assert not added & _columns(scratch.engine)

    def test_skipped_where_the_table_is_absent(self, scratch):
        m = MIGRATION
        with scratch.engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE {m.CARDS}")
            conn.commit()
        _run(scratch.engine, m.upgrade)
        _run(scratch.engine, m.downgrade)
