"""Migration c6e80b4f1a97 on tables that already hold rows.

Run against throwaway tables in the suite's own database; the real ones are
never altered.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

from app.core.config import settings

pytestmark = pytest.mark.integration

_REVISION = "c6e80b4f1a97"
_TABLES = {
    "_RECIPIENTS": "mcmig_recipients",
    "_MESSAGES": "mcmig_messages",
    "_CAMPAIGNS": "mcmig_campaigns",
}


@pytest.fixture
def engine():
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)

    def drop():
        with engine.begin() as conn:
            for table in _TABLES.values():
                conn.execute(sa.text(f"DROP TABLE IF EXISTS {table}"))

    drop()
    yield engine
    drop()
    engine.dispose()


def _run(engine, step):
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    (path,) = versions.glob(f"*_{_REVISION}_*.py")
    spec = importlib.util.spec_from_file_location("message_clears", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    for name, table in _TABLES.items():
        setattr(module, name, table)
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, step)()


def _create(engine):
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE mcmig_recipients (id INT PRIMARY KEY)"))
        conn.execute(sa.text("CREATE TABLE mcmig_messages (id INT PRIMARY KEY)"))
        conn.execute(
            sa.text(
                "CREATE TABLE mcmig_campaigns (id INT PRIMARY KEY, "
                "public_page_enabled TINYINT(1) NOT NULL, updated_at DATETIME)"
            )
        )
        conn.execute(sa.text("INSERT INTO mcmig_recipients VALUES (1)"))
        conn.execute(sa.text("INSERT INTO mcmig_messages VALUES (1)"))
        conn.execute(
            sa.text(
                "INSERT INTO mcmig_campaigns VALUES "
                "(1, 1, '2026-10-01 12:00:00'), (2, 0, '2026-10-01 12:00:00')"
            )
        )


def _rows(engine, sql):
    with engine.connect() as conn:
        return [tuple(row) for row in conn.execute(sa.text(sql))]


def test_rows_already_there_and_a_second_run(engine):
    _create(engine)

    _run(engine, "upgrade")
    _run(engine, "upgrade")

    assert _rows(
        engine, "SELECT cleared_at, previous_acknowledged_at FROM mcmig_recipients"
    ) == [(None, None)]
    assert _rows(engine, "SELECT ack_requests FROM mcmig_messages") == [(0,)]
    # The one marked for the website may be in print, so its address is fixed.
    assert _rows(
        engine,
        "SELECT id, CAST(public_first_listed_at AS CHAR) FROM mcmig_campaigns "
        "ORDER BY id",
    ) == [(1, "2026-10-01 12:00:00"), (2, None)]


def test_the_downgrade_drops_what_it_added(engine):
    _create(engine)
    _run(engine, "upgrade")

    _run(engine, "downgrade")
    _run(engine, "downgrade")

    inspector = sa.inspect(engine)
    assert [c["name"] for c in inspector.get_columns("mcmig_recipients")] == ["id"]
    assert [c["name"] for c in inspector.get_columns("mcmig_messages")] == ["id"]
    assert [c["name"] for c in inspector.get_columns("mcmig_campaigns")] == [
        "id",
        "public_page_enabled",
        "updated_at",
    ]


def test_tables_not_built_yet_are_skipped(engine):
    _run(engine, "upgrade")
    _run(engine, "downgrade")

    assert not sa.inspect(engine).has_table("mcmig_messages")
