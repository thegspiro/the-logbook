"""``35e2ddbe31ae`` adds the dietary switch and the saved event needs.

Run for real against MySQL/MariaDB, on uniquely prefixed scratch tables (DDL
cannot ride in a rolled-back transaction; the pattern of
``test_attendance_waiver_migration.py``), with rows already present (CLAUDE.md
pitfall #35):

* an event whose RSVPs already hold a dietary answer keeps asking; one whose
  answers are blank or absent stops; a template starts off;
* existing users get empty saved needs, and nothing they held changes;
* upgrade, downgrade, upgrade: the columns come and go, and a re-run of
  either step changes nothing.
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

_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261202_1713_35e2ddbe31ae_rsvp_dietary_switch_and_saved_event_.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("_rsvp_needs", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()
_TABLES = ("EVENTS", "TEMPLATES", "RSVPS", "USERS")

pytestmark = pytest.mark.integration


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    for attr in _TABLES:
        monkeypatch.setattr(MIGRATION, attr, f"{prefix}{getattr(MIGRATION, attr)}")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        for attr in ("EVENTS", "TEMPLATES", "USERS"):
            conn.exec_driver_sql(
                f"CREATE TABLE {getattr(MIGRATION, attr)} "
                "(id VARCHAR(36) PRIMARY KEY, name VARCHAR(50)) ENGINE=InnoDB"
            )
        conn.exec_driver_sql(
            f"CREATE TABLE {MIGRATION.RSVPS} (id VARCHAR(36) PRIMARY KEY, "
            "event_id VARCHAR(36), dietary_restrictions VARCHAR(500)) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"INSERT INTO {MIGRATION.EVENTS} VALUES "
            "('banquet', 'Banquet'), ('blank', 'Drill'), ('none', 'Meeting')"
        )
        conn.exec_driver_sql(
            f"INSERT INTO {MIGRATION.RSVPS} VALUES "
            "('r1', 'banquet', 'Vegetarian'), ('r2', 'banquet', NULL), "
            "('r3', 'blank', '   '), ('r4', 'blank', NULL)"
        )
        conn.exec_driver_sql(f"INSERT INTO {MIGRATION.TEMPLATES} VALUES ('t', 'Tpl')")
        conn.exec_driver_sql(f"INSERT INTO {MIGRATION.USERS} VALUES ('u', 'Pat')")
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine)
    finally:
        with engine.connect() as conn:
            for attr in _TABLES:
                conn.exec_driver_sql(
                    f"DROP TABLE IF EXISTS `{getattr(MIGRATION, attr)}`"
                )
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _columns(engine, table) -> set:
    with engine.connect() as conn:
        return {c["name"] for c in sa.inspect(conn).get_columns(table)}


def _rows(engine, sql):
    with engine.connect() as conn:
        return conn.exec_driver_sql(sql).all()


def test_existing_rows_are_settled(scratch):
    engine = scratch.engine

    _run(engine, MIGRATION.upgrade)

    asks = dict(
        _rows(
            engine,
            f"SELECT id, ask_dietary_restrictions FROM {MIGRATION.EVENTS}",
        )
    )
    assert asks == {"banquet": 1, "blank": 0, "none": 0}
    assert _rows(
        engine, f"SELECT ask_dietary_restrictions FROM {MIGRATION.TEMPLATES}"
    ) == [(0,)]
    assert _rows(
        engine,
        f"SELECT name, event_dietary_restrictions, event_accessibility_needs "
        f"FROM {MIGRATION.USERS}",
    ) == [("Pat", None, None)]


def test_rsvps_without_the_dietary_column_skip_the_backfill(scratch):
    """``event_rsvps.dietary_restrictions`` is added by repair_schema at
    startup, not by a migration, so a database built by ``alembic upgrade
    head`` alone (CI's contract job) does not have it yet. The upgrade must
    not fail there; such a database holds no answers to carry over."""
    engine = scratch.engine
    with engine.connect() as conn:
        conn.exec_driver_sql(
            f"ALTER TABLE {MIGRATION.RSVPS} DROP COLUMN dietary_restrictions"
        )
        conn.commit()

    _run(engine, MIGRATION.upgrade)

    assert "ask_dietary_restrictions" in _columns(engine, MIGRATION.EVENTS)
    assert set(
        _rows(engine, f"SELECT ask_dietary_restrictions FROM {MIGRATION.EVENTS}")
    ) == {(0,)}


def test_upgrade_downgrade_upgrade(scratch):
    engine = scratch.engine
    added = {
        MIGRATION.EVENTS: {"ask_dietary_restrictions"},
        MIGRATION.TEMPLATES: {"ask_dietary_restrictions"},
        MIGRATION.USERS: {"event_dietary_restrictions", "event_accessibility_needs"},
    }

    for _ in range(2):  # a re-run is a no-op
        _run(engine, MIGRATION.upgrade)
        for table, columns in added.items():
            assert columns <= _columns(engine, table)
    for _ in range(2):
        _run(engine, MIGRATION.downgrade)
        for table, columns in added.items():
            assert not columns & _columns(engine, table)
    _run(engine, MIGRATION.upgrade)
    for table, columns in added.items():
        assert columns <= _columns(engine, table)
