"""Migration 6ed5ac5705eb: purchase and check requests record when submitted.

Run against a real (SQLite) connection with rows already in the tables,
because a column that adds cleanly to an empty table proves nothing about the
rows a department already holds (CLAUDE.md Pitfall #35).
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MATCHES = sorted(VERSIONS.glob("*_6ed5ac5705eb_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"
CREATED = "2026-03-01 12:00:00"
SENT = "2026-04-02 09:30:00"


def _migration():
    spec = importlib.util.spec_from_file_location("submitted_at", MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def engine():
    database = sa.create_engine("sqlite://")
    yield database
    database.dispose()


def _create_tables(engine):
    with engine.begin() as connection:
        for table in ("purchase_requests", "check_requests"):
            connection.execute(
                sa.text(
                    f"CREATE TABLE {table} (id TEXT PRIMARY KEY, status TEXT, "
                    "created_at TEXT, approved_at TEXT, first_approved_at TEXT)"
                )
            )
            connection.execute(
                sa.text(
                    f"INSERT INTO {table} VALUES "
                    f"('draft', 'draft', '{CREATED}', NULL, NULL), "
                    f"('pending', 'pending_approval', '{CREATED}', NULL, NULL), "
                    f"('paid', 'paid', '{CREATED}', '{SENT}', NULL), "
                    f"('cancelled-draft', 'cancelled', '{CREATED}', NULL, NULL), "
                    f"('cancelled-routed', 'cancelled', '{CREATED}', NULL, NULL), "
                    f"('cancelled-covered', 'cancelled', '{CREATED}', NULL, NULL), "
                    f"('cancelled-approved', 'cancelled', '{CREATED}', '{SENT}', "
                    "NULL), "
                    f"('cancelled-half', 'cancelled', '{CREATED}', NULL, '{SENT}')"
                )
            )
        for table in ("expense_reports", "reimbursement_requests"):
            connection.execute(
                sa.text(
                    f"CREATE TABLE {table} (id TEXT PRIMARY KEY, status TEXT, "
                    "created_at TEXT, submitted_at TEXT)"
                )
            )
            connection.execute(
                sa.text(
                    f"INSERT INTO {table} VALUES "
                    f"('draft', 'draft', '{CREATED}', NULL), "
                    f"('legacy', 'approved', '{CREATED}', NULL), "
                    f"('recorded', 'approved', '{CREATED}', '{SENT}'), "
                    f"('cancelled', 'cancelled', '{CREATED}', NULL)"
                )
            )
        connection.execute(
            sa.text(
                "CREATE TABLE approval_step_records (id TEXT PRIMARY KEY, "
                "entity_type TEXT, entity_id TEXT)"
            )
        )
        # A step record for each routed request, and one whose id matches a
        # cancelled draft but belongs to the other kind of request.
        connection.execute(
            sa.text(
                "INSERT INTO approval_step_records VALUES "
                "('r1', 'purchase_request', 'cancelled-routed'), "
                "('r2', 'check_request', 'cancelled-routed'), "
                "('r3', 'expense_report', 'cancelled-draft')"
            )
        )
        # A cover decision is asked for at submit, before any chain step.
        connection.execute(
            sa.text(
                "CREATE TABLE grant_cover_approvals (id TEXT PRIMARY KEY, "
                "entity_type TEXT, entity_id TEXT)"
            )
        )
        connection.execute(
            sa.text(
                "INSERT INTO grant_cover_approvals VALUES "
                "('c1', 'purchase_request', 'cancelled-covered'), "
                "('c2', 'check_request', 'cancelled-covered'), "
                "('c3', 'expense_report', 'cancelled-draft')"
            )
        )


def _run(engine, step):
    module = _migration()
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            getattr(module, step)()


def _submitted(engine, table):
    with engine.begin() as connection:
        return dict(
            connection.execute(
                sa.text(f"SELECT id, submitted_at FROM {table}")
            ).fetchall()
        )


def _columns(engine, table):
    return {c["name"] for c in sa.inspect(engine).get_columns(table)}


@pytest.mark.parametrize("table", ["purchase_requests", "check_requests"])
def test_rows_that_were_submitted_are_settled(engine, table):
    _create_tables(engine)
    _run(engine, "upgrade")

    assert _submitted(engine, table) == {
        "draft": None,
        "pending": CREATED,
        "paid": CREATED,
        # Cancelled with nothing of its own kind to show a submit: it may
        # never have been submitted, so it stays closed to approvers.
        "cancelled-draft": None,
        "cancelled-routed": CREATED,
        "cancelled-covered": CREATED,
        # Approved by hand, with no chain, before it was cancelled.
        "cancelled-approved": CREATED,
        "cancelled-half": CREATED,
    }


@pytest.mark.parametrize("table", ["expense_reports", "reimbursement_requests"])
def test_older_rows_of_the_tables_that_had_it_are_settled(engine, table):
    _create_tables(engine)
    _run(engine, "upgrade")

    assert _submitted(engine, table) == {
        "draft": None,
        "legacy": CREATED,
        "recorded": SENT,
        "cancelled": None,
    }


def test_running_twice_is_a_no_op(engine):
    _create_tables(engine)
    _run(engine, "upgrade")
    _run(engine, "upgrade")
    assert _submitted(engine, "purchase_requests")["pending"] == CREATED


def test_a_table_create_all_has_not_built_is_skipped(engine):
    _run(engine, "upgrade")
    assert sa.inspect(engine).get_table_names() == []
    _run(engine, "downgrade")


def test_downgrade_drops_the_new_columns_and_keeps_the_rows(engine):
    _create_tables(engine)
    _run(engine, "upgrade")
    _run(engine, "downgrade")
    for table in ("purchase_requests", "check_requests"):
        assert "submitted_at" not in _columns(engine, table)
        assert len(_submitted_ids(engine, table)) == 8
    assert "submitted_at" in _columns(engine, "expense_reports")


def _submitted_ids(engine, table):
    with engine.begin() as connection:
        return connection.execute(sa.text(f"SELECT id FROM {table}")).fetchall()
