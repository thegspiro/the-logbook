"""``719128e18512`` adds ``training_unmet_since.last_reported_on``.

Run for real on a uniquely named scratch table, with rows present (pitfall
#35): existing dates survive and read NULL, a second upgrade changes nothing,
and downgrade removes the column and keeps the dates.
"""

import importlib.util
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings
from app.models.training import TrainingUnmetSince

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_719128e18512_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_last_reported_on", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()


@pytest.mark.unit
def test_the_names_are_the_models():
    assert MIGRATION.UNMET_SINCE == TrainingUnmetSince.__tablename__
    assert MIGRATION.COLUMN in TrainingUnmetSince.__table__.columns


@pytest.fixture
def engine(monkeypatch):
    table = f"t{uuid.uuid4().hex[:6]}_training_unmet_since"
    monkeypatch.setattr(MIGRATION, "UNMET_SINCE", table)
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY, "
            "unmet_since DATE NOT NULL) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"INSERT INTO {table} VALUES ('a', '2026-10-31'), ('b', '2026-11-30')"
        )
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


def _rows(engine):
    with engine.connect() as conn:
        return [
            tuple(r)
            for r in conn.exec_driver_sql(
                f"SELECT * FROM {MIGRATION.UNMET_SINCE} ORDER BY id"
            ).all()
        ]


@pytest.mark.integration
class TestLastReportedOnMigration:
    def test_existing_dates_survive_and_read_null(self, engine):
        from datetime import date

        _run(engine, MIGRATION.upgrade)
        _run(engine, MIGRATION.upgrade)
        assert _rows(engine) == [
            ("a", date(2026, 10, 31), None),
            ("b", date(2026, 11, 30), None),
        ]

    def test_downgrade_drops_the_column_and_keeps_the_dates(self, engine):
        from datetime import date

        _run(engine, MIGRATION.upgrade)
        _run(engine, MIGRATION.downgrade)
        _run(engine, MIGRATION.downgrade)
        assert _rows(engine) == [
            ("a", date(2026, 10, 31)),
            ("b", date(2026, 11, 30)),
        ]

    def test_an_absent_table_is_skipped(self, monkeypatch):
        monkeypatch.setattr(MIGRATION, "UNMET_SINCE", f"t{uuid.uuid4().hex[:6]}_none")
        engine = sa.create_engine(settings.SYNC_DATABASE_URL)
        try:
            _run(engine, MIGRATION.upgrade)
            _run(engine, MIGRATION.downgrade)
        finally:
            engine.dispose()
