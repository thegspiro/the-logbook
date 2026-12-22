"""``a1d7e40c95b2``: the columns and tables of eight money and record decisions.

Run for real against MySQL/MariaDB on uniquely named scratch tables (DDL
cannot ride in a rolled-back transaction, and CI's database user may not
create a database), with rows already in them (CLAUDE.md pitfall #35):

* every added column reads NULL or zero on an existing row;
* the questions of each published checklist are kept, and a draft's are not;
* a check may name a question that has since been deleted;
* a second upgrade changes nothing, and the downgrade puts back the foreign
  keys and the statuses with no row lost.
"""

import importlib.util
import json
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy.dialects import mysql

from app.core.config import settings
from app.core.database import Base
from app.models.email_template import ScheduledEmailStatus
from app.schemas.equipment_check import EquipmentCheckTemplateResponse

_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261222_1715_a1d7e40c95b2_money_and_record_integrity_columns.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("_money_record_columns", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()

_TABLES = (
    "TRAINING_RECORDS",
    "SCHEDULED_EMAILS",
    "SAVED_REPORTS",
    "MEETING_MINUTES",
    "APPROVAL_STEPS",
    "PURCHASE_REQUESTS",
    "STOCK_REQUESTS",
    "CHECK_TEMPLATES",
    "CHECK_COMPARTMENTS",
    "CHECK_ITEMS",
    "CHECK_REVISIONS",
    "CHECKS",
    "CHECK_RESULTS",
    "CHECK_SEALS",
    "STORE_ORDER_ITEMS",
    "ORGANIZATIONS",
    "USERS",
)
_FOREIGN_KEYS = ("OVERRIDE_BY_FK", "RESULT_ITEM_FK", "SEAL_COMPARTMENT_FK")


@pytest.mark.unit
def test_the_added_columns_match_the_models():
    dialect = mysql.dialect()
    for table, columns in MIGRATION._added_columns().items():
        for column in columns:
            model = Base.metadata.tables[table].c[column.name]
            assert model.nullable == column.nullable, (table, column.name)
            assert model.type.compile(dialect) == column.type.compile(dialect)


@pytest.mark.unit
def test_the_widened_statuses_match_the_model():
    assert MIGRATION._WITH_SENDING == tuple(s.value for s in ScheduledEmailStatus)


# The columns the migration reads or alters, as they stood before it.
_BEFORE = """
CREATE TABLE {ORGANIZATIONS} (id VARCHAR(36) PRIMARY KEY);
CREATE TABLE {USERS} (id VARCHAR(36) PRIMARY KEY);
CREATE TABLE {TRAINING_RECORDS} (id VARCHAR(36) PRIMARY KEY);
CREATE TABLE {SAVED_REPORTS} (id VARCHAR(36) PRIMARY KEY);
CREATE TABLE {MEETING_MINUTES} (id VARCHAR(36) PRIMARY KEY);
CREATE TABLE {APPROVAL_STEPS} (id VARCHAR(36) PRIMARY KEY);
CREATE TABLE {PURCHASE_REQUESTS} (id VARCHAR(36) PRIMARY KEY);
CREATE TABLE {STORE_ORDER_ITEMS} (id VARCHAR(36) PRIMARY KEY);
CREATE TABLE {SCHEDULED_EMAILS} (id VARCHAR(36) PRIMARY KEY,
  status ENUM('pending','sent','failed','cancelled') NOT NULL DEFAULT 'pending',
  error_message TEXT);
CREATE TABLE {CHECK_TEMPLATES} (id VARCHAR(36) PRIMARY KEY,
  organization_id VARCHAR(36) NOT NULL, apparatus_id VARCHAR(36),
  apparatus_type VARCHAR(50), name VARCHAR(200) NOT NULL, description TEXT,
  check_timing VARCHAR(30) NOT NULL,
  template_type VARCHAR(30) NOT NULL DEFAULT 'equipment', assigned_positions JSON,
  is_active TINYINT(1) NOT NULL, sort_order INT NOT NULL DEFAULT 0,
  content_revision INT NOT NULL DEFAULT 1);
CREATE TABLE {CHECK_COMPARTMENTS} (id VARCHAR(36) PRIMARY KEY,
  template_id VARCHAR(36) NOT NULL, name VARCHAR(200) NOT NULL, description TEXT,
  sort_order INT NOT NULL DEFAULT 0, image_url VARCHAR(500),
  is_header TINYINT(1) NOT NULL DEFAULT 0,
  container_type VARCHAR(30) NOT NULL DEFAULT 'compartment',
  is_sealed TINYINT(1) NOT NULL DEFAULT 0, is_inline TINYINT(1) NOT NULL DEFAULT 0,
  parent_compartment_id VARCHAR(36));
CREATE TABLE {CHECK_ITEMS} (id VARCHAR(36) PRIMARY KEY,
  compartment_id VARCHAR(36) NOT NULL, name VARCHAR(200) NOT NULL, description TEXT,
  sort_order INT NOT NULL DEFAULT 0, check_type VARCHAR(30) NOT NULL,
  is_required TINYINT(1) NOT NULL DEFAULT 1, required_quantity INT,
  expected_quantity INT, critical_minimum_quantity INT, count_unit VARCHAR(50),
  min_level FLOAT, level_unit VARCHAR(50), serial_number VARCHAR(100),
  lot_number VARCHAR(100), image_url VARCHAR(500), equipment_id VARCHAR(36),
  inventory_item_id VARCHAR(36), has_expiration TINYINT(1) NOT NULL DEFAULT 0,
  expiration_date DATE, expiration_warning_days INT NOT NULL DEFAULT 30);
CREATE TABLE {CHECKS} (id VARCHAR(36) PRIMARY KEY);
CREATE TABLE {CHECK_RESULTS} (id VARCHAR(36) PRIMARY KEY,
  template_item_id VARCHAR(36), KEY by_item (template_item_id),
  CONSTRAINT {RESULT_ITEM_FK} FOREIGN KEY (template_item_id)
  REFERENCES {CHECK_ITEMS} (id) ON DELETE SET NULL);
CREATE TABLE {CHECK_SEALS} (id VARCHAR(36) PRIMARY KEY,
  template_compartment_id VARCHAR(36), KEY by_bag (template_compartment_id),
  CONSTRAINT {SEAL_COMPARTMENT_FK} FOREIGN KEY (template_compartment_id)
  REFERENCES {CHECK_COMPARTMENTS} (id) ON DELETE SET NULL)
"""

_ROWS = """
INSERT INTO {ORGANIZATIONS} VALUES ('o1');
INSERT INTO {TRAINING_RECORDS} VALUES ('t1');
INSERT INTO {SAVED_REPORTS} VALUES ('s1');
INSERT INTO {MEETING_MINUTES} VALUES ('m1');
INSERT INTO {APPROVAL_STEPS} VALUES ('a1');
INSERT INTO {PURCHASE_REQUESTS} VALUES ('p1');
INSERT INTO {STORE_ORDER_ITEMS} VALUES ('i1');
INSERT INTO {CHECKS} VALUES ('c1');
INSERT INTO {SCHEDULED_EMAILS} (id, status) VALUES ('e1', 'pending'), ('e2', 'sent');
INSERT INTO {CHECK_TEMPLATES} (id, organization_id, name, check_timing,
  assigned_positions, is_active, content_revision) VALUES
  ('live', 'o1', 'Engine Daily', 'start_of_shift', '["driver"]', 1, 4),
  ('draft', 'o1', 'Not Yet', 'start_of_shift', NULL, 0, 2);
INSERT INTO {CHECK_COMPARTMENTS} (id, template_id, name, sort_order) VALUES
  ('bag', 'live', 'Drug Bag', 1), ('cab', 'live', 'Cab', 0);
INSERT INTO {CHECK_ITEMS} (id, compartment_id, name, check_type, has_expiration,
  expiration_date) VALUES
  ('helmet', 'cab', 'Helmet', 'present', 0, NULL),
  ('epi', 'bag', 'Epinephrine', 'present', 1, '2027-03-31');
INSERT INTO {CHECK_RESULTS} VALUES ('r1', 'helmet');
INSERT INTO {CHECK_SEALS} VALUES ('x1', 'bag')
"""


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _named() -> dict[str, str]:
    return {name: getattr(MIGRATION, name) for name in _TABLES + _FOREIGN_KEYS}


def _script(engine, script: str) -> None:
    with engine.connect() as conn:
        for statement in script.format(**_named()).split(";\n"):
            conn.execute(sa.text(statement.strip()))
        conn.commit()


def _all(engine, sql: str) -> list[tuple]:
    with engine.connect() as conn:
        return [tuple(r) for r in conn.execute(sa.text(sql.format(**_named())))]


def _shape(engine) -> dict[str, tuple]:
    inspector = sa.inspect(engine)
    shape = {}
    for name in _TABLES:
        table = getattr(MIGRATION, name)
        if not inspector.has_table(table):
            continue
        shape[name] = (
            [
                (c["name"], str(c["type"]), c["nullable"])
                for c in inspector.get_columns(table)
            ],
            sorted(
                (fk["name"], fk["constrained_columns"], fk["referred_table"])
                for fk in inspector.get_foreign_keys(table)
            ),
        )
    return shape


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}"
    for name in _TABLES:
        monkeypatch.setattr(MIGRATION, name, f"{prefix}_{getattr(MIGRATION, name)}")
    for name in _FOREIGN_KEYS:
        # A foreign key's name is unique across the database, and at most 64
        # characters.
        monkeypatch.setattr(MIGRATION, name, f"{prefix}_{name.lower()}")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    try:
        _script(engine, _BEFORE)
        _script(engine, _ROWS)
        yield engine
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 0")
            for name in _TABLES:
                conn.exec_driver_sql(
                    f"DROP TABLE IF EXISTS `{getattr(MIGRATION, name)}`"
                )
            conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 1")
            conn.commit()
        engine.dispose()


@pytest.mark.integration
class TestUpgrade:
    def test_existing_rows_read_empty_or_zero(self, scratch):
        _run(scratch, MIGRATION.upgrade)

        assert _all(
            scratch,
            "SELECT escalation_in_app_sent_at, escalation_email_attempts "
            "FROM {TRAINING_RECORDS}",
        ) == [(None, 0)]
        assert _all(
            scratch,
            "SELECT retry_recipients, retry_run_date, retry_count, next_retry_at "
            "FROM {SAVED_REPORTS}",
        ) == [(None, None, 0, None)]
        assert _all(scratch, "SELECT superseded_at FROM {APPROVAL_STEPS}") == [(None,)]
        assert _all(scratch, "SELECT template_revision FROM {CHECKS}") == [(None,)]
        assert _all(
            scratch,
            "SELECT product_stock_taken, variant_stock_taken FROM {STORE_ORDER_ITEMS}",
        ) == [(0, 0)]
        assert _all(scratch, "SELECT id, status FROM {SCHEDULED_EMAILS}") == [
            ("e1", "pending"),
            ("e2", "sent"),
        ]

    def test_each_published_checklist_is_kept_whole(self, scratch):
        _run(scratch, MIGRATION.upgrade)

        ((template, revision, content),) = _all(
            scratch,
            "SELECT template_id, content_revision, content FROM {CHECK_REVISIONS}",
        )
        assert (template, revision) == ("live", 4)
        # Read as the application reads it.
        checklist = EquipmentCheckTemplateResponse.model_validate(json.loads(content))
        assert checklist.assigned_positions == ["driver"]
        assert [
            (c.name, [(i.name, str(i.expiration_date or "")) for i in c.items])
            for c in checklist.compartments
        ] == [
            ("Cab", [("Helmet", "")]),
            ("Drug Bag", [("Epinephrine", "2027-03-31")]),
        ]

    def test_a_result_keeps_the_id_of_a_deleted_question(self, scratch):
        _run(scratch, MIGRATION.upgrade)
        _script(scratch, "DELETE FROM {CHECK_ITEMS} WHERE id = 'helmet'")

        assert _all(scratch, "SELECT template_item_id FROM {CHECK_RESULTS}") == [
            ("helmet",)
        ]

    def test_a_key_is_taken_once(self, scratch):
        _run(scratch, MIGRATION.upgrade)
        claim = (
            "INSERT INTO {STOCK_REQUESTS} (id, organization_id, kind, "
            "idempotency_key) VALUES ('%s', 'o1', 'delivery', 'k1')"
        )
        _script(scratch, claim % "k-a")

        with pytest.raises(sa.exc.IntegrityError):
            _script(scratch, claim % "k-b")

    def test_a_second_run_changes_nothing(self, scratch):
        _run(scratch, MIGRATION.upgrade)
        shape = _shape(scratch)
        kept = _all(scratch, "SELECT id FROM {CHECK_REVISIONS}")

        _run(scratch, MIGRATION.upgrade)

        assert _shape(scratch) == shape
        assert _all(scratch, "SELECT id FROM {CHECK_REVISIONS}") == kept


@pytest.mark.integration
class TestDowngrade:
    def test_it_puts_back_what_was_there(self, scratch):
        before = _shape(scratch)
        _run(scratch, MIGRATION.upgrade)
        assert _shape(scratch) != before
        _script(
            scratch,
            "UPDATE {SCHEDULED_EMAILS} SET status = 'sending' WHERE id = 'e1';\n"
            "DELETE FROM {CHECK_ITEMS} WHERE id = 'helmet'",
        )

        _run(scratch, MIGRATION.downgrade)
        _run(scratch, MIGRATION.downgrade)

        assert _shape(scratch) == before
        # Not pending: the older code would send it again.
        ((status, message),) = _all(
            scratch,
            "SELECT status, error_message FROM {SCHEDULED_EMAILS} WHERE id = 'e1'",
        )
        assert status == "failed"
        assert "may have been delivered" in message
        assert _all(scratch, "SELECT id, template_item_id FROM {CHECK_RESULTS}") == [
            ("r1", None)
        ]
        assert _all(
            scratch, "SELECT id, template_compartment_id FROM {CHECK_SEALS}"
        ) == [("x1", "bag")]


@pytest.mark.integration
def test_missing_tables_are_a_no_op(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}"
    for name in _TABLES:
        monkeypatch.setattr(MIGRATION, name, f"{prefix}_{getattr(MIGRATION, name)}")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    try:
        _run(engine, MIGRATION.upgrade)
        assert not [
            t for t in sa.inspect(engine).get_table_names() if t.startswith(prefix)
        ]
        _run(engine, MIGRATION.downgrade)
    finally:
        engine.dispose()
