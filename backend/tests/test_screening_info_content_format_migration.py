"""Migration c9558088051d: the physicals information page's content format.

Run against a real (SQLite) connection with a page already in the table,
because a column that adds cleanly to an empty table proves nothing about the
pages a department has already written (CLAUDE.md Pitfall #35).
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MATCHES = sorted(VERSIONS.glob("*_c9558088051d_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"


def _migration():
    spec = importlib.util.spec_from_file_location("info_content_format", MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def engine():
    database = sa.create_engine("sqlite://")
    yield database
    database.dispose()


def _create_table(engine):
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                "CREATE TABLE screening_info_pages (id TEXT PRIMARY KEY, "
                "organization_id TEXT, preparation_instructions TEXT)"
            )
        )
        connection.execute(
            sa.text(
                "INSERT INTO screening_info_pages VALUES "
                "('page-1', 'org-1', 'Bring <ID> & glasses')"
            )
        )


def _run(engine, step):
    module = _migration()
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            getattr(module, step)()


def _columns(engine):
    return {c["name"] for c in sa.inspect(engine).get_columns("screening_info_pages")}


class TestContentFormatMigration:
    def test_an_existing_page_reads_as_plain_text_unchanged(self, engine):
        _create_table(engine)
        _run(engine, "upgrade")
        with engine.begin() as connection:
            row = connection.execute(
                sa.text(
                    "SELECT content_format, preparation_instructions "
                    "FROM screening_info_pages"
                )
            ).one()
        # Plain text, so "<ID>" is still shown as typed, never read as markup.
        assert tuple(row) == ("text", "Bring <ID> & glasses")

    def test_runs_twice_without_error(self, engine):
        _create_table(engine)
        _run(engine, "upgrade")
        _run(engine, "upgrade")
        assert "content_format" in _columns(engine)

    def test_skips_a_database_without_the_table(self, engine):
        _run(engine, "upgrade")
        assert "screening_info_pages" not in sa.inspect(engine).get_table_names()

    def test_downgrade_drops_the_column_and_keeps_the_page(self, engine):
        _create_table(engine)
        _run(engine, "upgrade")
        _run(engine, "downgrade")
        assert "content_format" not in _columns(engine)
        with engine.begin() as connection:
            count = connection.execute(
                sa.text("SELECT COUNT(*) FROM screening_info_pages")
            ).scalar_one()
        assert count == 1
