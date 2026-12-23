"""Migration f3a8d15c7e42 adds the three decisions' columns to live rows.

Run against throwaway tables in the suite's own database. Rows are inserted
first (CLAUDE.md pitfall #35): a pending exchange must wait for its colleague,
and a member already checked in must keep the seat they were given.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from sqlalchemy import text

pytestmark = [pytest.mark.integration]

_REVISION = "f3a8d15c7e42"
_SWAPS = "x_exchange_swaps"
_RSVPS = "x_exchange_rsvps"


def _drop(conn):
    for table in (_SWAPS, _RSVPS):
        conn.execute(text(f"DROP TABLE IF EXISTS {table}"))


@pytest.fixture
def scratch_engine():
    from app.core.config import settings

    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.begin() as conn:
        _drop(conn)
        conn.execute(
            text(f"CREATE TABLE {_SWAPS} (id VARCHAR(36) PRIMARY KEY, status TEXT)")
        )
        conn.execute(text(f"INSERT INTO {_SWAPS} VALUES ('s1', 'pending')"))
        conn.execute(
            text(
                f"CREATE TABLE {_RSVPS} (id VARCHAR(36) PRIMARY KEY, "
                "guest_count INT NOT NULL, checked_in BOOL NOT NULL)"
            )
        )
        conn.execute(text(f"INSERT INTO {_RSVPS} VALUES ('r1', 2, 1), ('r2', 0, 0)"))
    yield engine
    with engine.begin() as conn:
        _drop(conn)
    engine.dispose()


def _run(engine, step: str):
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext

    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    (path,) = versions.glob(f"*_{_REVISION}_*.py")
    spec = importlib.util.spec_from_file_location("exchange_answers", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.SWAPS, module.RSVPS = _SWAPS, _RSVPS
    # The history table is new and has no rows to settle; the suite's own
    # database already holds the real one, which must not be dropped here.
    module.EVALUATIONS = module.VERSIONS = "x_exchange_absent"
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, step)()


def _columns(engine, table) -> set:
    return {c["name"] for c in sa.inspect(engine).get_columns(table)}


def test_existing_rows_keep_what_they_said(scratch_engine):
    _run(scratch_engine, "upgrade")
    _run(scratch_engine, "upgrade")

    with scratch_engine.connect() as conn:
        assert conn.execute(text(f"SELECT * FROM {_SWAPS}")).all() == [
            ("s1", "pending", None)
        ]
        assert conn.execute(text(f"SELECT * FROM {_RSVPS} ORDER BY id")).all() == [
            ("r1", 2, 1, None, None, 0),
            ("r2", 0, 0, None, None, 0),
        ]


def test_downgrade_restores_the_old_shape(scratch_engine):
    _run(scratch_engine, "upgrade")
    _run(scratch_engine, "downgrade")

    assert _columns(scratch_engine, _SWAPS) == {"id", "status"}
    assert _columns(scratch_engine, _RSVPS) == {"id", "guest_count", "checked_in"}


def test_tables_not_yet_built_are_left_to_create_all(scratch_engine):
    with scratch_engine.begin() as conn:
        _drop(conn)

    _run(scratch_engine, "upgrade")
    _run(scratch_engine, "downgrade")

    assert not {_SWAPS, _RSVPS} & set(sa.inspect(scratch_engine).get_table_names())
