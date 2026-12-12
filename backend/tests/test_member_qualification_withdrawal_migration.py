"""``3e5a91c7d2b4`` adds an officer's withdrawal to a member's qualification.

Run for real against MySQL/MariaDB on a uniquely prefixed scratch table:

* existing rows read as not withdrawn;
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
        "*_3e5a91c7d2b4_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_withdrawal", _PATH)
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
        for name in (MIGRATION.AT, MIGRATION.BY, MIGRATION.REASON):
            assert columns[name].nullable
        assert isinstance(columns[MIGRATION.AT].type, sa.DateTime)
        assert isinstance(columns[MIGRATION.BY].type, sa.String)
        assert isinstance(columns[MIGRATION.REASON].type, sa.Text)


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
    def test_existing_rows_read_as_not_withdrawn(self, scratch):
        m = MIGRATION
        _run(scratch.engine, m.upgrade)
        with scratch.engine.connect() as conn:
            rows = conn.exec_driver_sql(
                f"SELECT id, {m.AT}, {m.BY}, {m.REASON} FROM {m.CARDS} ORDER BY id"
            ).all()
        assert [tuple(row) for row in rows] == [
            ("one", None, None, None),
            ("two", None, None, None),
        ]

    def test_runs_and_reruns_both_ways(self, scratch):
        m = MIGRATION
        added = {m.AT, m.BY, m.REASON}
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
