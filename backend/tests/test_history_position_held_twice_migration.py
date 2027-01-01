"""``b7f41c06d9e5`` gives each title on a past member's record its own id.

Run for real against MySQL/MariaDB on scratch tables under a unique prefix
(DDL cannot ride in a rolled-back transaction), with rows already there:

* every existing row keeps its title and dates and gets an id of its own;
* afterwards one title fits twice in one period;
* going back keeps the latest term of each title, and re-running either step
  changes nothing.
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
from app.models.history import HistoricalMemberPeriodTitle

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_b7f41c06d9e5_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_held_twice", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()


@pytest.mark.unit
def test_the_names_are_the_models():
    table = HistoricalMemberPeriodTitle.__table__
    assert table.name == MIGRATION.TABLE
    assert [c.name for c in table.primary_key] == ["id"]
    assert {i.name for i in table.indexes} == {
        MIGRATION.PERIOD_INDEX,
        MIGRATION.TITLE_INDEX,
    }


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    held, periods, titles = f"{prefix}held", f"{prefix}periods", f"{prefix}titles"
    monkeypatch.setattr(MIGRATION, "TABLE", held)
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    try:
        yield SimpleNamespace(engine=engine, held=held, periods=periods, titles=titles)
    finally:
        with engine.connect() as conn:
            for table in (held, periods, titles):
                conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{table}`")
            conn.commit()
        engine.dispose()


def _existing(s) -> None:
    """The table as it was: keyed on the period and the title, with rows."""
    key = "id VARCHAR(36) PRIMARY KEY"
    _execute(
        s,
        f"CREATE TABLE {s.periods} ({key}) ENGINE=InnoDB",
        f"CREATE TABLE {s.titles} ({key}) ENGINE=InnoDB",
        f"CREATE TABLE {s.held} (period_id VARCHAR(36) NOT NULL, "
        "title_id VARCHAR(36) NOT NULL, held_from_date DATE NULL, "
        "held_to_date DATE NULL, "
        "PRIMARY KEY (period_id, title_id), "
        f"FOREIGN KEY (period_id) REFERENCES {s.periods} (id) ON DELETE CASCADE, "
        f"FOREIGN KEY (title_id) REFERENCES {s.titles} (id) ON DELETE RESTRICT) "
        "ENGINE=InnoDB",
        f"INSERT INTO {s.periods} VALUES ('p1'), ('p2')",
        f"INSERT INTO {s.titles} VALUES ('chief'), ('capt')",
        f"INSERT INTO {s.held} VALUES ('p1', 'chief', '1950-01-01', NULL), "
        "('p1', 'capt', NULL, '1990-01-01'), ('p2', 'capt', '1961-01-01', NULL)",
    )


def _execute(s, *statements) -> None:
    with s.engine.connect() as conn:
        for statement in statements:
            conn.exec_driver_sql(statement)
        conn.commit()


def _run(s, step) -> None:
    with s.engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _rows(s, columns="period_id, title_id, held_from_date") -> list[tuple]:
    with s.engine.connect() as conn:
        rows = conn.exec_driver_sql(f"SELECT {columns} FROM {s.held}").all()
    return sorted(tuple(str(v) for v in row) for row in rows)


def _key(s) -> list[str]:
    with s.engine.connect() as conn:
        return sa.inspect(conn).get_pk_constraint(s.held)["constrained_columns"]


@pytest.mark.integration
class TestAgainstARealDatabase:
    def test_existing_rows_keep_their_values_and_get_an_id(self, scratch):
        _existing(scratch)
        before = _rows(scratch)
        _run(scratch, MIGRATION.upgrade)
        _run(scratch, MIGRATION.upgrade)
        assert _key(scratch) == ["id"]
        assert _rows(scratch) == before
        ids = [row[0] for row in _rows(scratch, "id")]
        assert len(set(ids)) == 3
        assert all(len(i) == 36 for i in ids)

    def test_a_title_then_fits_twice_and_going_back_keeps_the_latest(self, scratch):
        _existing(scratch)
        before = _rows(scratch)
        _run(scratch, MIGRATION.upgrade)
        _execute(
            scratch,
            f"INSERT INTO {scratch.held} (id, period_id, title_id, held_from_date) "
            "VALUES ('x', 'p1', 'chief', '1944-01-01')",
        )
        _run(scratch, MIGRATION.downgrade)
        _run(scratch, MIGRATION.downgrade)
        assert _key(scratch) == ["period_id", "title_id"]
        assert _rows(scratch) == before
        _run(scratch, MIGRATION.upgrade)
        assert _key(scratch) == ["id"]
        assert _rows(scratch) == before

    def test_the_foreign_keys_still_hold(self, scratch):
        _existing(scratch)
        _run(scratch, MIGRATION.upgrade)
        _execute(scratch, f"DELETE FROM {scratch.periods} WHERE id = 'p2'")
        assert len(_rows(scratch)) == 2
        with pytest.raises(sa.exc.IntegrityError):
            _execute(scratch, f"DELETE FROM {scratch.titles} WHERE id = 'capt'")

    def test_a_database_without_the_table_is_left_alone(self, scratch):
        _run(scratch, MIGRATION.upgrade)
        _run(scratch, MIGRATION.downgrade)

    def test_going_back_keeps_the_latest_when_only_the_end_is_known(self, scratch):
        _existing(scratch)
        _run(scratch, MIGRATION.upgrade)
        # One id on each side of the row that ended in 1990.
        _execute(
            scratch,
            f"INSERT INTO {scratch.held} (id, period_id, title_id, held_to_date) "
            "VALUES ('~', 'p1', 'capt', '2010-01-01'), ('!', 'p1', 'capt', '1970-01-01')",
        )
        _run(scratch, MIGRATION.downgrade)
        assert ("p1", "capt", "2010-01-01") in _rows(
            scratch, "period_id, title_id, held_to_date"
        )
