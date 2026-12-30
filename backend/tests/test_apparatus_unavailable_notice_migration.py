"""``e512cc4b37ce`` records when a rig's out-of-service notice was last sent.

Run for real against the test database: DDL commits implicitly in MySQL, so it
cannot ride in the rolled-back ``db_session`` transaction. The schema is taken
back with the migration's own ``downgrade()``, given a rig (CLAUDE.md pitfall
#35), upgraded, and left at head with the scratch rows removed.
"""

import importlib.util
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.config import settings

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MATCHES = sorted(VERSIONS.glob("*_e512cc4b37ce_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"


def _migration():
    spec = importlib.util.spec_from_file_location("_notice_sent_at", MATCHES[0])
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()
TABLE = MIGRATION.TABLE
COLUMN = MIGRATION.COLUMN


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _columns(engine) -> set:
    with engine.connect() as conn:
        return {c["name"] for c in sa.inspect(conn).get_columns(TABLE)}


@pytest.fixture
def database():
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    ids = {key: str(uuid.uuid4()) for key in ("org", "type", "status", "rig")}
    try:
        yield engine, ids
    finally:
        # Whatever a test did, leave the schema at head and the rows gone.
        _run(engine, MIGRATION.upgrade)
        with engine.connect() as conn:
            for table, key in (
                ("apparatus", "rig"),
                ("apparatus_statuses", "status"),
                ("apparatus_types", "type"),
                ("organizations", "org"),
            ):
                conn.exec_driver_sql(f"DELETE FROM {table} WHERE id = '{ids[key]}'")
            conn.commit()
        engine.dispose()


def _insert_rig(engine, ids) -> None:
    with engine.connect() as conn:
        conn.exec_driver_sql(
            "INSERT INTO organizations (id, name, slug) "
            f"VALUES ('{ids['org']}', 'Migration Org', 'm{ids['org'][:8]}')"
        )
        conn.exec_driver_sql(
            "INSERT INTO apparatus_types (id, organization_id, name, code) "
            f"VALUES ('{ids['type']}', '{ids['org']}', 'Engine', "
            f"'E{ids['type'][:8]}')"
        )
        conn.exec_driver_sql(
            "INSERT INTO apparatus_statuses (id, organization_id, name, code) "
            f"VALUES ('{ids['status']}', '{ids['org']}', 'In Service', "
            f"'S{ids['status'][:8]}')"
        )
        conn.exec_driver_sql(
            "INSERT INTO apparatus (id, organization_id, unit_number, "
            "apparatus_type_id, status_id) "
            f"VALUES ('{ids['rig']}', '{ids['org']}', 'E1', '{ids['type']}', "
            f"'{ids['status']}')"
        )
        conn.commit()


@pytest.mark.integration
class TestAgainstARealDatabase:
    def test_a_stored_rig_reads_as_never_notified(self, database):
        engine, ids = database
        _run(engine, MIGRATION.downgrade)
        assert COLUMN not in _columns(engine)
        _insert_rig(engine, ids)

        _run(engine, MIGRATION.upgrade)

        with engine.connect() as conn:
            row = conn.exec_driver_sql(
                f"SELECT unit_number, {COLUMN} FROM {TABLE} "
                f"WHERE id = '{ids['rig']}'"
            ).one()
        assert tuple(row) == ("E1", None)

    def test_each_direction_twice_is_a_no_op(self, database):
        engine, _ids = database
        _run(engine, MIGRATION.downgrade)
        _run(engine, MIGRATION.downgrade)
        assert COLUMN not in _columns(engine)

        _run(engine, MIGRATION.upgrade)
        _run(engine, MIGRATION.upgrade)
        assert COLUMN in _columns(engine)


@pytest.mark.unit
class TestATableOnlyCreateAllBuilds:
    def test_a_missing_table_is_skipped(self):
        engine = sa.create_engine("sqlite://")
        try:
            _run(engine, MIGRATION.upgrade)
            _run(engine, MIGRATION.downgrade)
            assert sa.inspect(engine).get_table_names() == []
        finally:
            engine.dispose()
