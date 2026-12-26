"""``6c2f9d40a7b1``: every file a QuickBooks entry went out in.

CI's migration chain runs against an empty database, so the rows are what this
covers: what an installation that has already exported payments gets.
"""

import importlib.util
import uuid
from pathlib import Path
from unittest.mock import patch

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
[MIGRATION] = sorted(VERSIONS.glob("*_6c2f9d40a7b1_*.py"))

EXPECTED = {
    ("log-1", "purchase_request", "pr-sent"),
    ("log-1", "expense_report", "er-direct"),
    ("log-1", "check_request", "cr-plain"),
    ("log-1", "check_request", "cr-reimburses"),
    ("log-2", "check_void", "cr-plain"),
    ("log-1", "dues_payment", "dp-1"),
    ("log-2", "dues_reversal", "dp-1"),
    ("log-2", "advance_return", "ar-1"),
}


def _run(engine, step: str) -> None:
    spec = importlib.util.spec_from_file_location("export_entries", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with engine.begin() as connection:
        operations = Operations(MigrationContext.configure(connection))
        with patch.object(module, "op", operations):
            getattr(module, step)()


def _entries(engine) -> set[tuple[str, str, str]]:
    with engine.connect() as connection:
        rows = connection.execute(
            sa.text(
                "SELECT export_log_id, entry_type, entry_id, organization_id "
                "FROM finance_export_entries"
            )
        ).all()
    assert {row[3] for row in rows} <= {"org"}
    assert len(rows) == len({tuple(row[:3]) for row in rows})
    return {tuple(row[:3]) for row in rows}


@pytest.fixture
def engine():
    database = sa.create_engine("sqlite://", poolclass=sa.pool.StaticPool)

    @sa.event.listens_for(database, "connect")
    def _uuid(connection, _record):
        connection.create_function("UUID", 0, lambda: str(uuid.uuid4()))

    plain = "(id TEXT PRIMARY KEY, organization_id TEXT, qb_export_log_id TEXT"
    with database.begin() as connection:
        for statement in (
            "CREATE TABLE organizations (id TEXT PRIMARY KEY)",
            "CREATE TABLE finance_export_logs (id TEXT PRIMARY KEY)",
            f"CREATE TABLE purchase_requests {plain})",
            f"CREATE TABLE expense_reports {plain})",
            f"CREATE TABLE check_requests {plain}, qb_void_export_log_id TEXT, "
            "expense_report_id TEXT)",
            f"CREATE TABLE dues_payments {plain}, qb_reversal_export_log_id TEXT)",
            f"CREATE TABLE advance_returns {plain})",
            "INSERT INTO organizations VALUES ('org')",
            "INSERT INTO finance_export_logs VALUES ('log-1'), ('log-2')",
            "INSERT INTO purchase_requests VALUES "
            "('pr-sent', 'org', 'log-1'), ('pr-unsent', 'org', NULL)",
            "INSERT INTO expense_reports VALUES "
            "('er-direct', 'org', 'log-1'), ('er-by-check', 'org', 'log-1')",
            "INSERT INTO check_requests VALUES "
            "('cr-plain', 'org', 'log-1', 'log-2', NULL), "
            "('cr-reimburses', 'org', 'log-1', NULL, 'er-by-check')",
            "INSERT INTO dues_payments VALUES ('dp-1', 'org', 'log-1', 'log-2')",
            "INSERT INTO advance_returns VALUES ('ar-1', 'org', 'log-2')",
        ):
            connection.execute(sa.text(statement))
    try:
        yield database
    finally:
        database.dispose()


def test_each_payment_gets_the_file_it_is_known_to_be_in(engine):
    _run(engine, "upgrade")
    assert _entries(engine) == EXPECTED


def test_an_interrupted_upgrade_finishes_when_run_again(engine):
    _run(engine, "upgrade")
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                "DELETE FROM finance_export_entries WHERE entry_type != 'check_request'"
            )
        )
    _run(engine, "upgrade")
    assert _entries(engine) == EXPECTED


def test_downgrade_drops_the_table_and_can_be_run_again(engine):
    _run(engine, "upgrade")
    _run(engine, "downgrade")
    _run(engine, "downgrade")
    assert "finance_export_entries" not in sa.inspect(engine).get_table_names()


def test_a_database_without_the_finance_tables_is_skipped():
    database = sa.create_engine("sqlite://", poolclass=sa.pool.StaticPool)
    try:
        _run(database, "upgrade")
        assert sa.inspect(database).get_table_names() == []
    finally:
        database.dispose()
