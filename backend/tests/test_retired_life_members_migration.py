"""Migration b2e64f0c9a75: the ``retired`` standing becomes a mark on Life.

Run with members present (CLAUDE.md pitfall #35).
"""

import importlib.util
from datetime import date, datetime
from pathlib import Path

import pytest
import sqlalchemy as sa
from sqlalchemy import text

pytestmark = pytest.mark.integration

_TABLE = "retiredmig_users"


def _load():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    [path] = versions.glob("*_b2e64f0c9a75_*.py")
    spec = importlib.util.spec_from_file_location("retired_life", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.USERS = _TABLE
    return module


@pytest.fixture
def engine():
    from app.core.config import settings

    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE IF EXISTS {_TABLE}"))
        conn.execute(
            text(
                f"CREATE TABLE {_TABLE} (id VARCHAR(9) PRIMARY KEY, "
                "status VARCHAR(20), membership_type VARCHAR(50), "
                "member_status VARCHAR(50), member_status_since DATETIME NULL, "
                "created_at DATETIME NOT NULL, "
                "no_longer_rides BOOL NOT NULL DEFAULT 0, "
                "compliance_exempt BOOL NOT NULL DEFAULT 0)"
            )
        )
        conn.execute(
            text(
                f"INSERT INTO {_TABLE} (id, status, membership_type, "
                "member_status, member_status_since, created_at) VALUES "
                "('a', 'active', 'retired', 'retired', '2024-05-06 12:00', "
                "'2001-01-01'), "
                "('b', 'active', 'administrative', 'retired', NULL, '2002-02-02'), "
                "('c', 'active', 'retired', NULL, NULL, '2003-03-03'), "
                "('d', 'active', 'life', 'life', '2020-01-01', '2004-04-04'), "
                "('e', 'retired', 'active', 'regular', NULL, '2005-05-05')"
            )
        )
    yield engine
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE IF EXISTS {_TABLE}"))
    engine.dispose()


def _run(engine, step):
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext

    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(_load(), step)()


def _rows(engine, columns):
    with engine.connect() as conn:
        rows = conn.execute(text(f"SELECT {columns} FROM {_TABLE} ORDER BY id"))
        return [tuple(row) for row in rows]


def test_retired_members_keep_life_and_get_the_mark(engine):
    before = _rows(engine, "id, membership_type, member_status")
    _run(engine, "upgrade")
    _run(engine, "upgrade")
    assert _rows(
        engine,
        "id, status, membership_type, member_status, retired_on, "
        "no_longer_rides, compliance_exempt",
    ) == [
        ("a", "active", "life", "life", date(2024, 5, 6), 1, 1),
        ("b", "active", "administrative", "life", date(2002, 2, 2), 1, 1),
        ("c", "active", "life", "life", date(2003, 3, 3), 1, 1),
        ("d", "active", "life", "life", None, 0, 0),
        ("e", "retired", "active", "regular", None, 0, 0),
    ]
    assert _rows(engine, "id, retired_recorded_at") == [
        ("a", datetime(2024, 5, 6, 12)),
        ("b", datetime(2002, 2, 2)),
        ("c", datetime(2003, 3, 3)),
        ("d", None),
        ("e", None),
    ]
    _run(engine, "downgrade")
    after = _rows(engine, "id, membership_type, member_status")
    # "c" had its standing only in the older column; the downgrade fills both.
    assert after == [
        (row_id, kind, "retired" if row_id == "c" else standing)
        for row_id, kind, standing in before
    ]


def test_a_database_without_the_table_is_left_alone(engine):
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE {_TABLE}"))
    _run(engine, "upgrade")
    _run(engine, "downgrade")
