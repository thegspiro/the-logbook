"""Migration 9e3b7c51d2a8: a dues payment can be reversed.

Run against a real (SQLite) connection with payments already present (CLAUDE.md
Pitfall #35). SQLite cannot add a key to an existing table, so those calls are
recorded; what is checked for real is the guards, the columns, and what a
downgrade does to a payment already reversed. CI's migration chain runs the
ALTERs on MySQL.
"""

import importlib.util
from pathlib import Path
from unittest.mock import patch

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
[MIGRATION] = sorted(VERSIONS.glob("*_9e3b7c51d2a8_*.py"))

NEW_COLUMNS = {
    "qb_deposit_account",
    "qb_income_account",
    "reversed_at",
    "reversed_by",
    "reversal_reason",
    "qb_reversal_exported_at",
    "qb_reversal_export_log_id",
}


def _load():
    spec = importlib.util.spec_from_file_location("reverse_dues", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _run(engine, step: str) -> list[str]:
    """Run ``step`` and return the foreign keys it asked to add."""
    module = _load()
    added: list[str] = []
    with engine.begin() as connection:
        operations = Operations(MigrationContext.configure(connection))
        with (
            patch.object(module, "op", operations),
            patch.object(
                operations,
                "create_foreign_key",
                lambda name, *_args, **_kwargs: added.append(name),
            ),
        ):
            getattr(module, step)()
    return added


def _columns(engine) -> set[str]:
    return {c["name"] for c in sa.inspect(engine).get_columns("dues_payments")}


@pytest.fixture
def engine():
    database = sa.create_engine("sqlite://", poolclass=sa.pool.StaticPool)
    with database.begin() as connection:
        for statement in (
            "CREATE TABLE users (id TEXT PRIMARY KEY)",
            "CREATE TABLE finance_export_logs (id TEXT PRIMARY KEY)",
            "CREATE TABLE dues_payments "
            "(id TEXT PRIMARY KEY, amount NUMERIC, qb_exported_at TEXT)",
            "INSERT INTO dues_payments (id, amount) VALUES ('p1', 100), ('p2', 40)",
        ):
            connection.execute(sa.text(statement))
    try:
        yield database
    finally:
        database.dispose()


def test_existing_payments_are_not_reversed(engine):
    added = _run(engine, "upgrade")
    assert NEW_COLUMNS <= _columns(engine)
    assert added == [
        "fk_dues_payments_reversed_by_users",
        "fk_dues_payments_qb_reversal_export_log_id_finance_export_logs",
    ]
    with engine.connect() as connection:
        rows = connection.execute(
            sa.text("SELECT id, amount, reversed_at FROM dues_payments ORDER BY id")
        ).all()
    assert [tuple(row) for row in rows] == [("p1", 100, None), ("p2", 40, None)]


def test_a_second_upgrade_changes_nothing(engine):
    _run(engine, "upgrade")
    before = _columns(engine)
    _run(engine, "upgrade")
    assert _columns(engine) == before


def test_downgrade_leaves_no_reversed_payment_to_be_counted_again(engine):
    _run(engine, "upgrade")
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                "UPDATE dues_payments SET reversed_at = '2026-12-26' WHERE id = 'p2'"
            )
        )
    _run(engine, "downgrade")
    assert not NEW_COLUMNS & _columns(engine)
    with engine.connect() as connection:
        ids = connection.execute(sa.text("SELECT id FROM dues_payments")).scalars()
        assert list(ids) == ["p1"]


def test_downgrade_waits_for_a_reversal_quickbooks_has_not_had(engine):
    """The row is the only record that QuickBooks still counts the payment."""
    _run(engine, "upgrade")
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                "UPDATE dues_payments SET reversed_at = '2026-12-26', "
                "qb_exported_at = '2026-12-01' WHERE id = 'p2'"
            )
        )
    with pytest.raises(RuntimeError, match="1 reversed dues payment"):
        _run(engine, "downgrade")
    assert NEW_COLUMNS <= _columns(engine)
    with engine.begin() as connection:
        connection.execute(
            sa.text("UPDATE dues_payments SET qb_reversal_exported_at = '2026-12-27'")
        )
    _run(engine, "downgrade")
    assert not NEW_COLUMNS & _columns(engine)


def test_an_interrupted_downgrade_can_be_run_again(engine):
    """MySQL commits each dropped column on its own, so a downgrade can stop
    with the export stamp gone and ``reversed_at`` still there."""
    _run(engine, "upgrade")
    with engine.begin() as connection:
        connection.execute(
            sa.text("ALTER TABLE dues_payments DROP COLUMN qb_reversal_exported_at")
        )
    _run(engine, "downgrade")
    assert not NEW_COLUMNS & _columns(engine)


@pytest.mark.parametrize("step", ["upgrade", "downgrade"])
def test_a_missing_table_is_skipped(step):
    database = sa.create_engine("sqlite://", poolclass=sa.pool.StaticPool)
    try:
        assert _run(database, step) == []
        assert sa.inspect(database).get_table_names() == []
    finally:
        database.dispose()
