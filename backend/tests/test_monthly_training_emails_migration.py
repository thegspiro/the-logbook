"""``e4a7c2b9d1f3`` adds the schema for the monthly training emails.

Run for real against MySQL/MariaDB on uniquely prefixed scratch tables in the
test database (DDL cannot ride in a rolled-back transaction; the pattern of
``test_history_public_settings_migration.py``). Pinned:

* requirement rows already present read NULL — nothing escalates until a
  department sets a limit (pitfall #35: the migration is proven with rows);
* both new tables exist with their unique keys;
* a second upgrade changes nothing, and downgrade removes all of it.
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
from app.models.compliance_config import ComplianceConfig, MonthlyTrainingEmailSend
from app.models.training import TrainingRequirement, TrainingUnmetSince

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_e4a7c2b9d1f3_*.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_monthly_training_emails", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()
_TABLES = (
    "ORGANIZATIONS",
    "USERS",
    "REQUIREMENTS",
    "CONFIGS",
    "UNMET_SINCE",
    "SENDS",
)


@pytest.mark.unit
class TestTheNamesAreTheModels:
    def test_table_names(self):
        assert MIGRATION.REQUIREMENTS == TrainingRequirement.__tablename__
        assert MIGRATION.CONFIGS == ComplianceConfig.__tablename__
        assert MIGRATION.UNMET_SINCE == TrainingUnmetSince.__tablename__
        assert MIGRATION.SENDS == MonthlyTrainingEmailSend.__tablename__


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    for attr in _TABLES:
        monkeypatch.setattr(MIGRATION, attr, f"{prefix}{getattr(MIGRATION, attr)}")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        for table in (MIGRATION.ORGANIZATIONS, MIGRATION.USERS):
            conn.exec_driver_sql(
                f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY) ENGINE=InnoDB"
            )
        conn.exec_driver_sql(
            f"CREATE TABLE {MIGRATION.REQUIREMENTS} "
            "(id VARCHAR(36) PRIMARY KEY, name VARCHAR(50)) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"CREATE TABLE {MIGRATION.CONFIGS} "
            "(id VARCHAR(36) PRIMARY KEY) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(f"INSERT INTO {MIGRATION.ORGANIZATIONS} VALUES ('org1')")
        conn.exec_driver_sql(f"INSERT INTO {MIGRATION.USERS} VALUES ('u1')")
        conn.exec_driver_sql(
            f"INSERT INTO {MIGRATION.REQUIREMENTS} VALUES "
            "('r1', 'CPR'), ('r2', 'Annual hours')"
        )
        conn.exec_driver_sql(f"INSERT INTO {MIGRATION.CONFIGS} VALUES ('c1')")
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine)
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 0")
            for attr in _TABLES:
                conn.exec_driver_sql(
                    f"DROP TABLE IF EXISTS `{getattr(MIGRATION, attr)}`"
                )
            conn.exec_driver_sql("SET FOREIGN_KEY_CHECKS = 1")
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _columns(engine, table: str) -> set[str]:
    return {c["name"] for c in sa.inspect(engine).get_columns(table)}


def _has(engine, table: str) -> bool:
    return sa.inspect(engine).has_table(table)


@pytest.mark.integration
class TestMonthlyTrainingEmailsMigration:
    def test_adds_escalate_after_days_null_on_existing_rows(self, scratch):
        _run(scratch.engine, MIGRATION.upgrade)
        with scratch.engine.connect() as conn:
            rows = conn.exec_driver_sql(
                f"SELECT id, escalate_after_days FROM {MIGRATION.REQUIREMENTS} "
                "ORDER BY id"
            ).all()
            configs = conn.exec_driver_sql(
                f"SELECT monthly_emails FROM {MIGRATION.CONFIGS}"
            ).all()
        assert [tuple(r) for r in rows] == [("r1", None), ("r2", None)]
        assert [tuple(r) for r in configs] == [(None,)]

    def test_creates_both_tables_with_unique_keys(self, scratch):
        _run(scratch.engine, MIGRATION.upgrade)
        insert_send = (
            f"INSERT INTO {MIGRATION.SENDS} "
            "(id, organization_id, kind, period, recipient_key, status) "
            "VALUES ('{id}', 'org1', 'member_summary', '2026-11', 'u1', 'claimed')"
        )
        insert_since = (
            f"INSERT INTO {MIGRATION.UNMET_SINCE} "
            "(id, organization_id, user_id, requirement_id, unmet_since) "
            "VALUES ('{id}', 'org1', 'u1', 'r1', '2026-11-30')"
        )
        for statement in (insert_send, insert_since):
            with scratch.engine.connect() as conn:
                conn.exec_driver_sql(statement.format(id="a"))
                conn.commit()
                with pytest.raises(sa.exc.IntegrityError):
                    conn.exec_driver_sql(statement.format(id="b"))
                conn.rollback()

    def test_send_status_defaults_to_claimed(self, scratch):
        _run(scratch.engine, MIGRATION.upgrade)
        with scratch.engine.connect() as conn:
            conn.exec_driver_sql(
                f"INSERT INTO {MIGRATION.SENDS} "
                "(id, organization_id, kind, period, recipient_key) "
                "VALUES ('a', 'org1', 'officer_report', '2026-11', 'org')"
            )
            status = conn.exec_driver_sql(
                f"SELECT status FROM {MIGRATION.SENDS}"
            ).scalar_one()
            conn.commit()
        assert status == "claimed"

    def test_upgrade_twice_is_a_no_op(self, scratch):
        _run(scratch.engine, MIGRATION.upgrade)
        _run(scratch.engine, MIGRATION.upgrade)
        assert "escalate_after_days" in _columns(scratch.engine, MIGRATION.REQUIREMENTS)
        assert _has(scratch.engine, MIGRATION.SENDS)
        assert _has(scratch.engine, MIGRATION.UNMET_SINCE)

    def test_downgrade_removes_them(self, scratch):
        _run(scratch.engine, MIGRATION.upgrade)
        _run(scratch.engine, MIGRATION.downgrade)
        _run(scratch.engine, MIGRATION.downgrade)
        assert "escalate_after_days" not in _columns(
            scratch.engine, MIGRATION.REQUIREMENTS
        )
        assert "monthly_emails" not in _columns(scratch.engine, MIGRATION.CONFIGS)
        assert not _has(scratch.engine, MIGRATION.SENDS)
        assert not _has(scratch.engine, MIGRATION.UNMET_SINCE)
