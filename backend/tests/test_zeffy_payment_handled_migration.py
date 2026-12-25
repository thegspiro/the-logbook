"""Migration c4e8a1d7f253: a Zeffy payment can be marked as handled.

Run against a real (SQLite) connection with payments already present, one in
the state being changed (CLAUDE.md Pitfall #35). SQLite has no ENUM and cannot
alter a column or add a key, so those steps are recorded rather than run; what
is checked for real is the guards, the new columns and what a downgrade does to
a payment already marked as handled. The ALTERs themselves run in CI's
migration chain, on MySQL.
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
MATCHES = sorted(VERSIONS.glob("*_c4e8a1d7f253_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"

NEW_COLUMNS = {"handled_by", "handled_at", "handled_note", "handled_net"}


@pytest.fixture
def engine():
    database = sa.create_engine("sqlite://")
    with database.begin() as connection:
        connection.execute(
            sa.text("CREATE TABLE zeffy_payments (id TEXT PRIMARY KEY, state TEXT)")
        )
        connection.execute(
            sa.text(
                "INSERT INTO zeffy_payments VALUES "
                "('p1', 'needs_review'), ('p2', 'applied')"
            )
        )
    try:
        yield database
    finally:
        database.dispose()


class _Migration:
    """The migration with the state's values tracked in place of the ENUM."""

    def __init__(self, engine):
        spec = importlib.util.spec_from_file_location("zeffy_handled", MATCHES[0])
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.engine = engine
        self.states = self.module._OLD_STATES
        self.keys: list[str] = []
        self.alters = 0

    def _columns(self):
        found = {
            column["name"]: column
            for column in sa.inspect(self.module.op.get_bind()).get_columns(
                "zeffy_payments"
            )
        }
        found["state"]["type"] = sa.Enum(*self.states)
        return found

    def _alter(self, table, column, *, type_, **kwargs):
        assert (table, column) == ("zeffy_payments", "state")
        assert kwargs["existing_nullable"] is False
        assert kwargs["existing_server_default"] == "unlinked"
        rows = self.module.op.get_bind().execute(
            sa.text("SELECT DISTINCT state FROM zeffy_payments")
        )
        # What MySQL refuses in strict mode: narrowing past a stored value.
        assert {row[0] for row in rows} <= set(type_.enums)
        self.states = tuple(type_.enums)
        self.alters += 1

    def run(self, step):
        module = self.module
        with self.engine.begin() as connection:
            with Operations.context(MigrationContext.configure(connection)):
                with (
                    patch.object(module, "_columns", self._columns),
                    patch.object(module, "_handler_fks", return_value=list(self.keys)),
                    patch.object(module.op, "alter_column", self._alter),
                    patch.object(
                        module.op,
                        "create_foreign_key",
                        lambda name, *a, **k: self.keys.append(name),
                    ),
                    patch.object(
                        module.op,
                        "drop_constraint",
                        lambda name, *a, **k: self.keys.remove(name),
                    ),
                ):
                    getattr(module, step)()


def _rows(engine):
    with engine.begin() as connection:
        return [
            tuple(row)
            for row in connection.execute(
                sa.text("SELECT id, state FROM zeffy_payments ORDER BY id")
            )
        ]


def _column_names(engine):
    return {c["name"] for c in sa.inspect(engine).get_columns("zeffy_payments")}


class TestZeffyPaymentHandledMigration:
    def test_existing_payments_keep_their_state(self, engine):
        migration = _Migration(engine)
        migration.run("upgrade")

        assert _rows(engine) == [("p1", "needs_review"), ("p2", "applied")]
        assert NEW_COLUMNS <= _column_names(engine)
        assert migration.states[-1] == "handled"
        assert len(migration.keys) == 1

    def test_running_it_twice_changes_nothing(self, engine):
        migration = _Migration(engine)
        migration.run("upgrade")
        migration.run("upgrade")

        assert migration.alters == 1
        assert len(migration.keys) == 1

    def test_downgrade_puts_a_handled_payment_back_to_needs_review(self, engine):
        migration = _Migration(engine)
        migration.run("upgrade")
        with engine.begin() as connection:
            connection.execute(
                sa.text("UPDATE zeffy_payments SET state = 'handled' WHERE id = 'p1'")
            )

        migration.run("downgrade")

        assert _rows(engine) == [("p1", "needs_review"), ("p2", "applied")]
        assert _column_names(engine) == {"id", "state"}
        assert migration.keys == []

    def test_a_database_without_the_table_is_left_alone(self):
        empty = sa.create_engine("sqlite://")
        try:
            migration = _Migration(empty)
            migration.run("upgrade")
            migration.run("downgrade")
            assert sa.inspect(empty).get_table_names() == []
        finally:
            empty.dispose()
