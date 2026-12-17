"""``91eceb9010d2`` adds the columns Finance charges grant lines through.

Run for real against the test database: DDL commits implicitly in MySQL, so it
cannot ride in the rolled-back ``db_session`` transaction. Each test takes the
schema back to the parent revision's shape with the migration's own
``downgrade()``, puts rows in it (CLAUDE.md pitfall #35), runs ``upgrade()``
and leaves the schema at head, with its scratch rows removed.
"""

import importlib.util
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings

_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261216_2224_91eceb9010d2_grant_spend_through_finance.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("_grant_spend_finance", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()

NEW_ITEM_COLUMNS = {
    "amount_committed",
    "qb_account_name",
    "qb_offset_account_name",
    "functional_class",
}
NEW_EXPENDITURE_COLUMNS = {"source", "finance_entity_type", "finance_entity_id"}


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _columns(engine, table: str) -> set:
    with engine.connect() as conn:
        return {c["name"] for c in sa.inspect(conn).get_columns(table)}


@pytest.fixture
def database():
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    ids = {
        "org": str(uuid.uuid4()),
        "app": str(uuid.uuid4()),
        "item": str(uuid.uuid4()),
        "exp": str(uuid.uuid4()),
    }
    try:
        yield engine, ids
    finally:
        # Whatever a test did, leave the schema at head and the rows gone.
        _run(engine, MIGRATION.upgrade)
        with engine.connect() as conn:
            conn.exec_driver_sql(
                f"DELETE FROM grant_expenditures WHERE id = '{ids['exp']}'"
            )
            conn.exec_driver_sql(
                f"DELETE FROM grant_budget_items WHERE id = '{ids['item']}'"
            )
            conn.exec_driver_sql(
                f"DELETE FROM grant_applications WHERE id = '{ids['app']}'"
            )
            conn.exec_driver_sql(f"DELETE FROM organizations WHERE id = '{ids['org']}'")
            conn.commit()
        engine.dispose()


def _insert_rows(engine, ids) -> None:
    """A grant with one budget line and one expenditure, parent-revision shape."""
    with engine.connect() as conn:
        conn.exec_driver_sql(
            "INSERT INTO organizations (id, name, slug) "
            f"VALUES ('{ids['org']}', 'Migration Org', 'm{ids['org'][:8]}')"
        )
        conn.exec_driver_sql(
            "INSERT INTO grant_applications (id, organization_id) "
            f"VALUES ('{ids['app']}', '{ids['org']}')"
        )
        conn.exec_driver_sql(
            "INSERT INTO grant_budget_items (id, application_id, category, "
            "amount_budgeted, amount_spent, amount_remaining) "
            f"VALUES ('{ids['item']}', '{ids['app']}', 'equipment', "
            "1000, 200, 800)"
        )
        conn.exec_driver_sql(
            "INSERT INTO grant_expenditures (id, application_id, budget_item_id, "
            "description, amount, expenditure_date) "
            f"VALUES ('{ids['exp']}', '{ids['app']}', '{ids['item']}', "
            "'Hose', 200, '2026-12-01')"
        )
        conn.commit()


def _fk_columns(engine, table: str) -> set:
    with engine.connect() as conn:
        return {
            c
            for fk in sa.inspect(conn).get_foreign_keys(table)
            for c in fk["constrained_columns"]
        }


@pytest.mark.integration
class TestAgainstARealDatabase:
    def test_upgrade_with_rows_keeps_them_and_fills_defaults(self, database):
        engine, ids = database
        _run(engine, MIGRATION.downgrade)
        _insert_rows(engine, ids)

        _run(engine, MIGRATION.upgrade)

        with engine.connect() as conn:
            item = conn.exec_driver_sql(
                "SELECT amount_committed, amount_remaining, amount_spent, "
                "functional_class FROM grant_budget_items "
                f"WHERE id = '{ids['item']}'"
            ).one()
            expenditure = conn.exec_driver_sql(
                "SELECT source, finance_entity_type, finance_entity_id, amount "
                f"FROM grant_expenditures WHERE id = '{ids['exp']}'"
            ).one()
        assert item.amount_committed == 0
        assert item.amount_remaining == 800
        assert item.amount_spent == 200
        assert item.functional_class is None
        assert expenditure.source == "manual"
        assert expenditure.finance_entity_type is None
        assert expenditure.finance_entity_id is None
        assert expenditure.amount == 200

    def test_downgrade_then_upgrade_round_trips(self, database):
        engine, _ids = database
        _run(engine, MIGRATION.upgrade)

        _run(engine, MIGRATION.downgrade)
        assert not NEW_ITEM_COLUMNS & _columns(engine, "grant_budget_items")
        assert not NEW_EXPENDITURE_COLUMNS & _columns(engine, "grant_expenditures")
        with engine.connect() as conn:
            inspector = sa.inspect(conn)
            assert MIGRATION.UNIQUE_NAME not in {
                u["name"]
                for u in inspector.get_unique_constraints("grant_expenditures")
            }
        for table in MIGRATION.FINANCE_TABLES:
            assert "grant_budget_item_id" not in _columns(engine, table)
            assert "grant_budget_item_id" not in _fk_columns(engine, table)

        _run(engine, MIGRATION.upgrade)
        assert NEW_ITEM_COLUMNS <= _columns(engine, "grant_budget_items")
        assert NEW_EXPENDITURE_COLUMNS <= _columns(engine, "grant_expenditures")
        for table in MIGRATION.FINANCE_TABLES:
            assert "grant_budget_item_id" in _columns(engine, table)
            assert "grant_budget_item_id" in _fk_columns(engine, table)
        with engine.connect() as conn:
            assert MIGRATION.UNIQUE_NAME in {
                u["name"]
                for u in sa.inspect(conn).get_unique_constraints("grant_expenditures")
            }

    def test_upgrade_is_idempotent_when_columns_exist(self, database):
        engine, _ids = database
        _run(engine, MIGRATION.upgrade)
        _run(engine, MIGRATION.upgrade)

        assert NEW_ITEM_COLUMNS <= _columns(engine, "grant_budget_items")

    def test_downgrade_keeps_rows_and_truncates_a_long_vendor(self, database):
        engine, ids = database
        _run(engine, MIGRATION.upgrade)
        _insert_rows(engine, ids)
        with engine.connect() as conn:
            conn.exec_driver_sql(
                f"UPDATE grant_expenditures SET vendor = '{'v' * 300}' "
                f"WHERE id = '{ids['exp']}'"
            )
            conn.commit()

        _run(engine, MIGRATION.downgrade)

        with engine.connect() as conn:
            row = conn.exec_driver_sql(
                f"SELECT CHAR_LENGTH(vendor), amount FROM grant_expenditures "
                f"WHERE id = '{ids['exp']}'"
            ).one()
        assert row[0] == 255
        assert row[1] == 200

    def test_downgrade_releases_reservations_from_the_stored_remaining(self, database):
        engine, ids = database
        _run(engine, MIGRATION.upgrade)
        _insert_rows(engine, ids)
        with engine.connect() as conn:
            conn.exec_driver_sql(
                "UPDATE grant_budget_items SET amount_committed = 80, "
                f"amount_remaining = 720 WHERE id = '{ids['item']}'"
            )
            conn.commit()

        _run(engine, MIGRATION.downgrade)

        with engine.connect() as conn:
            remaining = conn.exec_driver_sql(
                "SELECT amount_remaining FROM grant_budget_items "
                f"WHERE id = '{ids['item']}'"
            ).scalar()
        assert remaining == 800

    def test_one_expenditure_per_finance_document(self, database):
        engine, ids = database
        _run(engine, MIGRATION.upgrade)
        _insert_rows(engine, ids)
        with engine.connect() as conn:
            conn.exec_driver_sql(
                "INSERT INTO grant_expenditures (id, application_id, description, "
                "amount, expenditure_date, source, finance_entity_type, "
                "finance_entity_id) VALUES (%s, %s, 'a', 1, '2026-12-01', "
                "'finance', 'purchase_request', 'pr-1')",
                (str(uuid.uuid4()), ids["app"]),
            )
            with pytest.raises(sa.exc.IntegrityError):
                conn.exec_driver_sql(
                    "INSERT INTO grant_expenditures (id, application_id, "
                    "description, amount, expenditure_date, source, "
                    "finance_entity_type, finance_entity_id) VALUES "
                    "(%s, %s, 'b', 1, '2026-12-01', 'finance', "
                    "'purchase_request', 'pr-1')",
                    (str(uuid.uuid4()), ids["app"]),
                )
            conn.rollback()
            conn.exec_driver_sql(
                "DELETE FROM grant_expenditures WHERE finance_entity_id = 'pr-1'"
            )
            conn.commit()
