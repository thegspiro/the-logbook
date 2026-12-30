"""Migration f7b3c58d2e14: warnings on ``staffing_holds``.

Run against a throwaway copy of the table that already holds rows, because CI
migrates an empty database (CLAUDE.md pitfall #35).
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from sqlalchemy import text

pytestmark = [pytest.mark.integration]

_TABLE = "holdwarnmig_staffing_holds"
_NEW = {"label", "lapses_on", "fixed_at", "officers_told_at"}


def _load():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    [path] = versions.glob("*_f7b3c58d2e14_*.py")
    spec = importlib.util.spec_from_file_location("hold_warnings", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def engine():
    from app.core.config import settings

    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    states = ", ".join(f"'{state}'" for state in _load().OLD_STATES)
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE IF EXISTS {_TABLE}"))
        conn.execute(
            text(
                f"CREATE TABLE {_TABLE} (id VARCHAR(36) PRIMARY KEY, "
                f"state ENUM({states}) NOT NULL, note TEXT NULL)"
            )
        )
        conn.execute(
            text(
                f"INSERT INTO {_TABLE} VALUES "
                "('a', 'in_effect', 'n1'), ('b', 'ended', NULL)"
            )
        )
    yield engine
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE IF EXISTS {_TABLE}"))
    engine.dispose()


def _run(engine, step: str):
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext

    module = _load()
    module.HOLDS = _TABLE
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, step)()


def _rows(engine) -> list[tuple]:
    with engine.connect() as conn:
        rows = conn.execute(text(f"SELECT id, state, note FROM {_TABLE} ORDER BY id"))
        return [tuple(row) for row in rows]


def _columns(engine) -> set[str]:
    return {c["name"] for c in sa.inspect(engine).get_columns(_TABLE)}


def test_existing_holds_are_kept_both_ways(engine):
    before = _rows(engine)
    _run(engine, "upgrade")
    _run(engine, "upgrade")
    assert _NEW <= _columns(engine)
    assert _rows(engine) == before
    with engine.begin() as conn:
        conn.execute(text(f"INSERT INTO {_TABLE} (id, state) VALUES ('c', 'warned')"))
    _run(engine, "downgrade")
    assert not _NEW & _columns(engine)
    # The warning goes: the older list has no word for it.
    assert _rows(engine) == before


def test_a_database_without_the_table_is_left_alone(engine):
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE {_TABLE}"))
    _run(engine, "upgrade")
    _run(engine, "downgrade")
    assert not sa.inspect(engine).has_table(_TABLE)
