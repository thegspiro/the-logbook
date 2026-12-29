"""Migration c4a7d10e8b52: terms already on file keep their exact dates.

Run with rows present (CLAUDE.md pitfall #35).
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MATCHES = sorted(VERSIONS.glob("*_c4a7d10e8b52_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"

ADDED = {"started_precision", "started_circa", "ended_precision", "ended_circa"}


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("past_precision", MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with engine.begin() as connection:
        module.op = Operations(MigrationContext.configure(connection))
        getattr(module, step)()


def _columns(engine):
    return {c["name"] for c in sa.inspect(engine).get_columns("member_position_terms")}


@pytest.fixture
def engine():
    engine = sa.create_engine("sqlite://")
    try:
        yield engine
    finally:
        engine.dispose()


def _with_a_term(engine):
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                "CREATE TABLE member_position_terms (id TEXT, started_at TEXT, "
                "ended_at TEXT)"
            )
        )
        connection.execute(
            sa.text(
                "INSERT INTO member_position_terms VALUES "
                "('term', '2024-01-02', '2025-03-04')"
            )
        )


def test_stored_terms_become_exact_dates_and_a_second_run_changes_nothing(engine):
    _with_a_term(engine)
    _run(engine, "upgrade")
    _run(engine, "upgrade")
    with engine.begin() as connection:
        row = connection.execute(sa.text("SELECT * FROM member_position_terms")).one()
    assert row.started_at == "2024-01-02"
    assert (row.started_precision, row.ended_precision) == ("day", "day")
    assert (int(row.started_circa), int(row.ended_circa)) == (0, 0)


def test_the_downgrade_drops_only_what_was_added(engine):
    _with_a_term(engine)
    _run(engine, "upgrade")
    assert ADDED <= _columns(engine)
    _run(engine, "downgrade")
    assert _columns(engine) == {"id", "started_at", "ended_at"}


def test_a_database_without_the_table_is_left_alone(engine):
    _run(engine, "upgrade")
    assert not sa.inspect(engine).has_table("member_position_terms")
