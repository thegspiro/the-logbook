"""Migration 3aa46a733fcb: the admin-hours category a physical is credited to.

Run against a real (SQLite) connection with a page already in the table,
because a column that adds cleanly to an empty table proves nothing about the
pages a department has already written (CLAUDE.md Pitfall #35).

SQLite cannot add a foreign key to an existing table, so the constraint calls
are recorded rather than run here; ``test_alembic_migrations`` runs the whole
chain, this step's constraint included, on MySQL.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MATCHES = sorted(VERSIONS.glob("*_3aa46a733fcb_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"


def _migration():
    spec = importlib.util.spec_from_file_location("info_hours_category", MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def engine():
    database = sa.create_engine("sqlite://")
    yield database
    database.dispose()


@pytest.fixture
def constraint_calls(monkeypatch):
    calls = []
    monkeypatch.setattr(
        Operations,
        "create_foreign_key",
        lambda self, name, *args, **kwargs: calls.append(("create", name, kwargs)),
    )
    monkeypatch.setattr(
        Operations,
        "drop_constraint",
        lambda self, name, *args, **kwargs: calls.append(("drop", name, kwargs)),
    )
    return calls


def _create_table(engine):
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                "CREATE TABLE screening_info_pages (id TEXT PRIMARY KEY, "
                "organization_id TEXT, office_name TEXT)"
            )
        )
        connection.execute(
            sa.text(
                "INSERT INTO screening_info_pages VALUES "
                "('page-1', 'org-1', 'Northside Health')"
            )
        )


def _run(engine, step, module=None):
    module = module or _migration()
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            getattr(module, step)()


def _columns(engine):
    return {c["name"] for c in sa.inspect(engine).get_columns("screening_info_pages")}


class TestAdminHoursCategoryMigration:
    def test_an_existing_page_claims_no_hours_and_keeps_its_content(
        self, engine, constraint_calls
    ):
        _create_table(engine)
        _run(engine, "upgrade")
        with engine.begin() as connection:
            row = connection.execute(
                sa.text(
                    "SELECT admin_hours_category_id, office_name "
                    "FROM screening_info_pages"
                )
            ).one()
        assert tuple(row) == (None, "Northside Health")

    def test_the_link_clears_when_its_category_is_deleted(
        self, engine, constraint_calls
    ):
        _create_table(engine)
        _run(engine, "upgrade")
        assert constraint_calls == [
            (
                "create",
                "fk_screening_info_pages_admin_hours_category",
                {"ondelete": "SET NULL"},
            )
        ]

    def test_runs_twice_without_error(self, engine, constraint_calls, monkeypatch):
        _create_table(engine)
        module = _migration()
        _run(engine, "upgrade", module)
        # The recorded constraint is not really there in SQLite; report it
        # present, as MySQL would after the first run.
        monkeypatch.setattr(module, "_has_fk", lambda: True)
        _run(engine, "upgrade", module)
        assert "admin_hours_category_id" in _columns(engine)
        assert len(constraint_calls) == 1

    def test_skips_a_database_without_the_table(self, engine, constraint_calls):
        _run(engine, "upgrade")
        assert "screening_info_pages" not in sa.inspect(engine).get_table_names()
        assert constraint_calls == []

    def test_downgrade_drops_the_column_and_keeps_the_page(
        self, engine, constraint_calls
    ):
        _create_table(engine)
        _run(engine, "upgrade")
        _run(engine, "downgrade")
        assert "admin_hours_category_id" not in _columns(engine)
        with engine.begin() as connection:
            count = connection.execute(
                sa.text("SELECT COUNT(*) FROM screening_info_pages")
            ).scalar_one()
        assert count == 1
