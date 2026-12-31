"""``2d8f5a1c7e93``: member card sign-in at shared stations.

Run for real on uniquely named scratch tables with rows in them (CLAUDE.md
pitfall #35), since DDL cannot ride in a rolled-back transaction.
"""

import importlib.util
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings
from app.models.station import Station, StationPin

_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261231_1100_2d8f5a1c7e93_station_card_sign_in.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("_station_card_sign_in", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    names = {
        name: prefix + getattr(MIGRATION, name) for name in ("STATIONS", "USERS")
    } | {"PINS": prefix + "pins"}
    for name, table in names.items():
        monkeypatch.setattr(MIGRATION, name, table)
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        for name in ("STATIONS", "USERS"):
            conn.exec_driver_sql(
                f"CREATE TABLE {names[name]} (id VARCHAR(36) PRIMARY KEY) ENGINE=InnoDB"
            )
            conn.exec_driver_sql(f"INSERT INTO {names[name]} VALUES ('one'), ('two')")
        conn.commit()
    try:
        yield engine
    finally:
        with engine.connect() as conn:
            for name in ("PINS", "STATIONS", "USERS"):
                conn.exec_driver_sql(f"DROP TABLE IF EXISTS {names[name]}")
            conn.commit()
        engine.dispose()


@pytest.mark.integration
def test_registered_stations_take_cards_and_a_pin_goes_with_its_member(scratch):
    _run(scratch, MIGRATION.upgrade)
    _run(scratch, MIGRATION.upgrade)
    columns = {c["name"] for c in sa.inspect(scratch).get_columns(MIGRATION.PINS)}
    assert columns == set(StationPin.__table__.c.keys())
    assert "card_sign_in" in Station.__table__.c
    with scratch.connect() as conn:
        taken = conn.exec_driver_sql(f"SELECT card_sign_in FROM {MIGRATION.STATIONS}")
        assert [row[0] for row in taken] == [1, 1]
        conn.exec_driver_sql(
            f"INSERT INTO {MIGRATION.PINS} (user_id, pin_hash, set_at) "
            "VALUES ('one', 'hash', NOW())"
        )
        conn.exec_driver_sql(f"DELETE FROM {MIGRATION.USERS} WHERE id = 'one'")
        left = conn.exec_driver_sql(f"SELECT COUNT(*) FROM {MIGRATION.PINS}")
        assert left.scalar() == 0
        conn.commit()


@pytest.mark.integration
def test_the_downgrade_keeps_the_stations(scratch):
    _run(scratch, MIGRATION.upgrade)
    _run(scratch, MIGRATION.downgrade)
    _run(scratch, MIGRATION.downgrade)
    inspector = sa.inspect(scratch)
    assert MIGRATION.PINS not in inspector.get_table_names()
    assert [c["name"] for c in inspector.get_columns(MIGRATION.STATIONS)] == ["id"]
    with scratch.connect() as conn:
        count = conn.exec_driver_sql(f"SELECT COUNT(*) FROM {MIGRATION.STATIONS}")
        assert count.scalar() == 2


@pytest.mark.integration
def test_missing_tables_are_a_no_op(monkeypatch):
    for name in ("STATIONS", "USERS", "PINS"):
        monkeypatch.setattr(MIGRATION, name, f"t{uuid.uuid4().hex[:6]}_absent")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    try:
        _run(engine, MIGRATION.upgrade)
        assert MIGRATION.PINS not in sa.inspect(engine).get_table_names()
        _run(engine, MIGRATION.downgrade)
    finally:
        engine.dispose()
