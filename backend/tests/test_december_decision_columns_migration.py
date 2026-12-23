"""Migration c4e8b1f7a620 against tables that already hold rows (pitfall #35).

The DDL autocommits, so it runs on throwaway tables in the suite's database,
under a prefix the module's table names are pointed at.
"""

import importlib.util
import json
from datetime import datetime
from pathlib import Path

import pytest
import sqlalchemy as sa
from sqlalchemy import text

pytestmark = [pytest.mark.integration]

_REVISION = "c4e8b1f7a620"
_PREFIX = "decmig_"
# Children first, so they drop in this order.
_TABLES = {
    "LOTS": "lots",
    "TRUCK_STOCK": "truck_stock",
    "ITEMS": "items",
    "COMPARTMENTS": "compartments",
    "TEMPLATES": "templates",
    "SHELF_LOTS": "shelf_lots",
    "CATALOG": "catalog",
    "HOURS": "hours",
    "REMINDERS": "reminders",
    "EVENTS": "events",
    "ORGANIZATIONS": "organizations",
}
_KEYS = {
    "LOT_ITEM_KEY": "decmig_fk_lot_item",
    "LOT_ITEM_INDEX": "decmig_ix_lot_item",
}

_SCHEMA = """
CREATE TABLE decmig_organizations (id VARCHAR(36) PRIMARY KEY, settings JSON NULL);
CREATE TABLE decmig_events (id VARCHAR(36) PRIMARY KEY,
  start_datetime DATETIME NOT NULL, end_datetime DATETIME NOT NULL);
CREATE TABLE decmig_reminders (id VARCHAR(36) PRIMARY KEY,
  organization_id VARCHAR(36) NOT NULL, workflow VARCHAR(30) NOT NULL,
  event_id VARCHAR(36) NOT NULL, user_id VARCHAR(36) NOT NULL,
  CONSTRAINT uq_attendance_waiver_decline_reminders_session_member
    UNIQUE (event_id, user_id, workflow),
  FOREIGN KEY (event_id) REFERENCES decmig_events (id) ON DELETE CASCADE);
CREATE TABLE decmig_hours (id VARCHAR(36) PRIMARY KEY, description TEXT NULL);
CREATE TABLE decmig_catalog (id VARCHAR(36) PRIMARY KEY);
CREATE TABLE decmig_shelf_lots (id VARCHAR(36) PRIMARY KEY,
  inventory_item_id VARCHAR(36) NOT NULL);
CREATE TABLE decmig_templates (id VARCHAR(36) PRIMARY KEY, is_active BOOL NOT NULL);
CREATE TABLE decmig_compartments (id VARCHAR(36) PRIMARY KEY,
  template_id VARCHAR(36) NOT NULL);
CREATE TABLE decmig_items (id VARCHAR(36) PRIMARY KEY,
  compartment_id VARCHAR(36) NOT NULL, name VARCHAR(200) NOT NULL,
  check_type VARCHAR(30) NOT NULL, inventory_item_id VARCHAR(36) NULL,
  required_quantity INT NULL, expected_quantity INT NULL,
  critical_minimum_quantity INT NULL, has_expiration BOOL NOT NULL);
CREATE TABLE decmig_truck_stock (id VARCHAR(36) PRIMARY KEY);
CREATE TABLE decmig_lots (id VARCHAR(36) PRIMARY KEY,
  template_item_id VARCHAR(36) NOT NULL, truck_stock_id VARCHAR(36) NULL,
  inventory_lot_id VARCHAR(36) NULL);
"""

_ROWS = """
INSERT INTO decmig_organizations VALUES
  ('org', '{"training": {"session_waiver_policy": {"deadline": "24h_after_end"}}}'),
  ('bare', NULL);
INSERT INTO decmig_events VALUES
  ('drill', '2026-11-20 23:00:00', '2026-11-21 01:00:00'),
  ('meeting', '2026-11-22 00:00:00', '2026-11-22 02:00:00');
INSERT INTO decmig_reminders VALUES
  ('r-drill', 'org', 'training_session', 'drill', 'sam'),
  ('r-meeting', 'org', 'business_meeting', 'meeting', 'sam'),
  ('r-bare', 'bare', 'training_session', 'drill', 'ann');
INSERT INTO decmig_hours VALUES ('h', 'Filing — Session ended by admin');
INSERT INTO decmig_catalog VALUES ('gauze'), ('oxygen');
INSERT INTO decmig_shelf_lots VALUES ('shelf', 'gauze');
INSERT INTO decmig_templates VALUES ('live', 1), ('draft', 0), ('empty', 1);
INSERT INTO decmig_compartments VALUES ('c-live', 'live'), ('c-draft', 'draft');
INSERT INTO decmig_items VALUES
  ('i-live', 'c-live', 'Masks', 'quantity', 'oxygen', 4, NULL, 2, 1),
  ('i-draft', 'c-draft', 'Tape', 'present', NULL, NULL, NULL, NULL, 0);
INSERT INTO decmig_truck_stock VALUES ('with-lot'), ('without-lot');
INSERT INTO decmig_lots VALUES
  ('l-shelf', 'i-live', 'with-lot', 'shelf'),
  ('l-line', 'i-live', NULL, NULL),
  ('l-unlinked', 'i-draft', NULL, NULL);
"""


def _load_migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    (path,) = versions.glob(f"*_{_REVISION}_*.py")
    spec = importlib.util.spec_from_file_location("december_columns", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _script(conn, statements: str) -> None:
    for statement in statements.split(";\n"):
        if statement.strip():
            # Driver SQL: the JSON in these rows holds colons, which text()
            # would read as parameters.
            conn.exec_driver_sql(statement.strip().rstrip(";"))


def _drop(conn) -> None:
    for name in _TABLES.values():
        conn.execute(text(f"DROP TABLE IF EXISTS {_PREFIX}{name}"))


@pytest.fixture
def engine():
    from app.core.config import settings

    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.begin() as conn:
        _drop(conn)
    yield engine
    with engine.begin() as conn:
        _drop(conn)
    engine.dispose()


@pytest.fixture
def scratch(engine):
    with engine.begin() as conn:
        _script(conn, _SCHEMA)
        _script(conn, _ROWS)
    return engine


def _run(engine, step: str) -> None:
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext

    module = _load_migration()
    for attribute, name in _TABLES.items():
        setattr(module, attribute, _PREFIX + name)
    for attribute, name in _KEYS.items():
        setattr(module, attribute, name)
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, step)()


def _column(engine, table: str, column: str) -> dict:
    with engine.connect() as conn:
        rows = conn.execute(text(f"SELECT id, {column} FROM {_PREFIX}{table}"))
        return {row[0]: row[1] for row in rows}


def _columns(engine, table: str) -> set:
    return {c["name"] for c in sa.inspect(engine).get_columns(_PREFIX + table)}


def _unique(engine) -> set:
    return {
        tuple(k["column_names"])
        for k in sa.inspect(engine).get_unique_constraints(_PREFIX + "reminders")
    }


def _assert_upgraded(engine) -> None:
    assert _column(engine, "truck_stock", "lots_recorded") == {
        "with-lot": 1,
        "without-lot": 0,
    }
    # The shelf lot says what the units are; the line's link only stands in.
    assert _column(engine, "lots", "inventory_item_id") == {
        "l-shelf": "gauze",
        "l-line": "oxygen",
        "l-unlinked": None,
    }
    published = _column(engine, "templates", "published_items")
    assert published["draft"] is None
    assert json.loads(published["empty"]) == {}
    assert json.loads(published["live"]) == {
        "i-live": {
            "name": "Masks",
            "check_type": "quantity",
            "inventory_item_id": "oxygen",
            "required_quantity": 4,
            "expected_quantity": None,
            "critical_minimum_quantity": 2,
            "has_expiration": True,
        }
    }
    assert _column(engine, "hours", "description") == {
        "h": "Filing — Session ended by admin"
    }
    assert _column(engine, "hours", "system_note") == {"h": None}
    assert _column(engine, "hours", "times_changed_by_member") == {"h": 0}
    assert _column(engine, "reminders", "deadline_at") == {
        "r-drill": datetime(2026, 11, 22, 1),
        "r-meeting": datetime(2026, 11, 22, 0),
        "r-bare": datetime(2026, 11, 20, 23),
    }
    assert _unique(engine) == {("event_id", "user_id", "workflow", "deadline_at")}


def test_upgrade_settles_the_rows_already_there(scratch):
    _run(scratch, "upgrade")
    _assert_upgraded(scratch)


def test_a_second_run_changes_nothing(scratch):
    _run(scratch, "upgrade")
    _run(scratch, "upgrade")
    _assert_upgraded(scratch)


def test_the_published_version_matches_what_the_app_records(scratch):
    """The migration's copied field list is the app's on the day it shipped."""
    from app.services.published_checklists import _VERSIONED_FIELDS

    assert _load_migration()._PUBLISHED_FIELDS == _VERSIONED_FIELDS


def test_a_moved_session_can_be_reminded_about_again(scratch):
    _run(scratch, "upgrade")
    insert = text(
        "INSERT INTO decmig_reminders "
        "(id, organization_id, workflow, event_id, user_id, deadline_at) "
        "VALUES (:id, 'org', 'training_session', 'drill', 'sam', :at)"
    )
    with scratch.begin() as conn:
        conn.execute(insert, {"id": "moved", "at": datetime(2026, 12, 1)})
    with pytest.raises(sa.exc.IntegrityError), scratch.begin() as conn:
        conn.execute(insert, {"id": "again", "at": datetime(2026, 12, 1)})


def test_downgrade_restores_the_old_shape(scratch):
    before = {name: _columns(scratch, name) for name in _TABLES.values()}
    _run(scratch, "upgrade")
    with scratch.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO decmig_reminders "
                "(id, organization_id, workflow, event_id, user_id, deadline_at) "
                "VALUES ('moved', 'org', 'training_session', 'drill', 'sam', "
                "'2026-12-01 00:00:00')"
            )
        )

    _run(scratch, "downgrade")

    assert {name: _columns(scratch, name) for name in _TABLES.values()} == before
    assert _unique(scratch) == {("event_id", "user_id", "workflow")}
    assert set(_column(scratch, "reminders", "user_id")) == {
        "moved",
        "r-meeting",
        "r-bare",
    }
    _run(scratch, "downgrade")


def test_a_database_without_the_tables_is_left_alone(engine):
    _run(engine, "upgrade")
    _run(engine, "downgrade")
