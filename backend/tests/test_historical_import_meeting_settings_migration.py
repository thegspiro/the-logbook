"""The revision adding ``historical_imports.meeting_settings``.

Run for real against MySQL/MariaDB on a uniquely prefixed scratch table (DDL
cannot ride in a rolled-back transaction), seeded with an import before the
upgrade because CI's empty database cannot show what an existing row does
(CLAUDE.md pitfall #35). Pinned:

* an existing import survives the upgrade and reads NULL for the new column;
* a second upgrade changes nothing;
* the downgrade drops the column and keeps the row;
* both directions are skipped when the table is not there (pitfall #26).
"""

import importlib.util
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings
from app.models.historical_import import HistoricalImport

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_historical_import_meeting_settings.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_meeting_settings", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()


@pytest.mark.unit
def test_the_names_are_the_models():
    assert MIGRATION.IMPORTS == HistoricalImport.__tablename__
    assert MIGRATION.COLUMN in HistoricalImport.__table__.columns


@pytest.fixture
def engine(monkeypatch):
    monkeypatch.setattr(
        MIGRATION, "IMPORTS", f"t{uuid.uuid4().hex[:6]}_{MIGRATION.IMPORTS}"
    )
    eng = sa.create_engine(settings.SYNC_DATABASE_URL)
    try:
        yield eng
    finally:
        with eng.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{MIGRATION.IMPORTS}`")
            conn.commit()
        eng.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _columns(engine) -> set:
    return {c["name"] for c in sa.inspect(engine).get_columns(MIGRATION.IMPORTS)}


@pytest.mark.integration
class TestMeetingSettingsMigration:
    def test_existing_import_survives_both_directions(self, engine):
        with engine.connect() as conn:
            conn.exec_driver_sql(
                f"CREATE TABLE {MIGRATION.IMPORTS} (id VARCHAR(36) PRIMARY KEY, "
                "training_settings JSON NULL) ENGINE=InnoDB"
            )
            conn.exec_driver_sql(
                f"INSERT INTO {MIGRATION.IMPORTS} VALUES ('imp', '{{}}')"
            )
            conn.commit()

        _run(engine, MIGRATION.upgrade)
        _run(engine, MIGRATION.upgrade)
        assert MIGRATION.COLUMN in _columns(engine)
        with engine.connect() as conn:
            rows = conn.exec_driver_sql(
                f"SELECT id, {MIGRATION.COLUMN} FROM {MIGRATION.IMPORTS}"
            ).all()
        assert rows == [("imp", None)]

        _run(engine, MIGRATION.downgrade)
        assert MIGRATION.COLUMN not in _columns(engine)
        with engine.connect() as conn:
            ids = conn.exec_driver_sql(f"SELECT id FROM {MIGRATION.IMPORTS}").all()
        assert ids == [("imp",)]

    def test_missing_table_is_skipped(self, engine):
        _run(engine, MIGRATION.upgrade)
        _run(engine, MIGRATION.downgrade)
        assert MIGRATION.IMPORTS not in sa.inspect(engine).get_table_names()
