"""The revision adding ``meetings.attendance_review``, run on scratch tables
with rows in them: CI's empty database cannot show what an existing meeting
becomes (CLAUDE.md pitfall #35).
"""

import importlib.util
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_past_meeting_attendance_review.py"
    )
)
_spec = importlib.util.spec_from_file_location("_past_meeting_review", _PATH)
assert _spec is not None
assert _spec.loader is not None
MIGRATION = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(MIGRATION)

pytestmark = pytest.mark.integration


@pytest.fixture
def conn(monkeypatch):
    tag = f"t{uuid.uuid4().hex[:6]}"
    for name in ("MEETINGS", "LEDGER", "USERS"):
        monkeypatch.setattr(MIGRATION, name, f"{tag}_{getattr(MIGRATION, name)}")
    monkeypatch.setattr(MIGRATION, "FOREIGN_KEY", f"{tag}_fk")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as connection:
        yield connection
        connection.rollback()
        for table in (MIGRATION.MEETINGS, MIGRATION.LEDGER, MIGRATION.USERS):
            connection.exec_driver_sql(f"DROP TABLE IF EXISTS `{table}`")
        connection.commit()
    engine.dispose()


def _run(conn, step):
    with Operations.context(MigrationContext.configure(conn)):
        step()
    conn.commit()


def _seed(conn):
    m, ledger, users = MIGRATION.MEETINGS, MIGRATION.LEDGER, MIGRATION.USERS
    for ddl in (
        f"CREATE TABLE {users} (id VARCHAR(36) PRIMARY KEY)",
        f"CREATE TABLE {m} (id VARCHAR(36) PRIMARY KEY, organization_id VARCHAR(36),"
        " status VARCHAR(20), approved_by VARCHAR(36), approved_at DATETIME,"
        " updated_at DATETIME)",
        f"CREATE TABLE {ledger} (record_id VARCHAR(36), record_kind VARCHAR(40),"
        " organization_id VARCHAR(36))",
        f"INSERT INTO {users} VALUES ('boss')",
        f"INSERT INTO {m} VALUES"
        " ('imported', 'o', 'draft', NULL, NULL, '2026-01-02'),"
        " ('settled', 'o', 'approved', 'boss', '2026-01-05', '2026-01-05'),"
        " ('live', 'o', 'draft', NULL, NULL, '2026-01-02')",
        f"INSERT INTO {ledger} VALUES ('imported', 'meeting', 'o'),"
        " ('settled', 'meeting', 'o'), ('live', 'event', 'o')",
    ):
        conn.exec_driver_sql(ddl)
    conn.commit()


def _states(conn):
    rows = conn.exec_driver_sql(
        "SELECT id, attendance_review, attendance_confirmed_by,"
        f" attendance_confirmed_at IS NOT NULL FROM {MIGRATION.MEETINGS}"
    )
    return {r[0]: tuple(r[1:]) for r in rows}


def test_existing_meetings_are_settled_and_a_rerun_keeps_confirmations(conn):
    _seed(conn)
    _run(conn, MIGRATION.upgrade)
    assert _states(conn) == {
        "imported": ("pending", None, 0),
        "settled": ("confirmed", "boss", 1),
        "live": (None, None, 0),
    }

    conn.exec_driver_sql(
        f"UPDATE {MIGRATION.MEETINGS} SET attendance_review = 'confirmed'"
        " WHERE id = 'imported'"
    )
    _run(conn, MIGRATION.upgrade)
    assert _states(conn)["imported"][0] == "confirmed"

    _run(conn, MIGRATION.downgrade)
    columns = {c["name"] for c in sa.inspect(conn).get_columns(MIGRATION.MEETINGS)}
    assert not {c for c in columns if c.startswith("attendance_")}
    count = conn.exec_driver_sql(f"SELECT COUNT(*) FROM {MIGRATION.MEETINGS}")
    assert count.scalar() == 3


def test_a_database_without_the_table_is_left_alone(conn):
    _run(conn, MIGRATION.upgrade)
    _run(conn, MIGRATION.downgrade)
    assert not sa.inspect(conn).has_table(MIGRATION.MEETINGS)
