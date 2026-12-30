"""``5449776f37e4`` links a maintenance record to the equipment check it came from.

Run for real against the test database: DDL commits implicitly in MySQL, so it
cannot ride in the rolled-back ``db_session`` transaction. Each test takes the
schema back to the parent revision's shape with the migration's own
``downgrade()``, puts a maintenance row in it (CLAUDE.md pitfall #35), runs
``upgrade()`` and leaves the schema at head, with its scratch rows removed.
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
MATCHES = sorted(VERSIONS.glob("*_5449776f37e4_*.py"))
assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"


def _migration():
    spec = importlib.util.spec_from_file_location("_check_repair_link", MATCHES[0])
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()
TABLE = MIGRATION.MAINTENANCE
COLUMN = MIGRATION.COLUMN


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _columns(engine) -> set:
    with engine.connect() as conn:
        return {c["name"] for c in sa.inspect(conn).get_columns(TABLE)}


def _fk_columns(engine) -> set:
    with engine.connect() as conn:
        return {
            c
            for fk in sa.inspect(conn).get_foreign_keys(TABLE)
            for c in fk["constrained_columns"]
        }


def _indexed_columns(engine) -> set:
    with engine.connect() as conn:
        return {
            c for ix in sa.inspect(conn).get_indexes(TABLE) for c in ix["column_names"]
        }


@pytest.fixture
def database():
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    ids = {
        key: str(uuid.uuid4())
        for key in ("org", "type", "status", "rig", "mtype", "maint")
    }
    try:
        yield engine, ids
    finally:
        # Whatever a test did, leave the schema at head and the rows gone.
        _run(engine, MIGRATION.upgrade)
        with engine.connect() as conn:
            for table, key in (
                ("apparatus_maintenance", "maint"),
                ("apparatus_maintenance_types", "mtype"),
                ("apparatus", "rig"),
                ("apparatus_statuses", "status"),
                ("apparatus_types", "type"),
                ("organizations", "org"),
            ):
                conn.exec_driver_sql(f"DELETE FROM {table} WHERE id = '{ids[key]}'")
            conn.commit()
        engine.dispose()


def _insert_rows(engine, ids) -> None:
    """One rig with one maintenance record, in the parent revision's shape."""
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
        conn.exec_driver_sql(
            "INSERT INTO apparatus_maintenance_types (id, organization_id, name, "
            f"code) VALUES ('{ids['mtype']}', '{ids['org']}', 'Repair', "
            f"'R{ids['mtype'][:8]}')"
        )
        conn.exec_driver_sql(
            "INSERT INTO apparatus_maintenance (id, organization_id, apparatus_id, "
            "maintenance_type_id, description) "
            f"VALUES ('{ids['maint']}', '{ids['org']}', '{ids['rig']}', "
            f"'{ids['mtype']}', 'Pump leak')"
        )
        conn.commit()


@pytest.mark.integration
class TestAgainstARealDatabase:
    def test_upgrade_with_a_maintenance_row_keeps_it_unlinked(self, database):
        engine, ids = database
        _run(engine, MIGRATION.downgrade)
        assert COLUMN not in _columns(engine)
        _insert_rows(engine, ids)

        _run(engine, MIGRATION.upgrade)

        with engine.connect() as conn:
            row = conn.exec_driver_sql(
                f"SELECT description, {COLUMN} FROM {TABLE} "
                f"WHERE id = '{ids['maint']}'"
            ).one()
        assert row[0] == "Pump leak"
        assert row[1] is None

    def test_upgrade_adds_an_indexed_foreign_key(self, database):
        engine, _ids = database
        _run(engine, MIGRATION.downgrade)

        _run(engine, MIGRATION.upgrade)

        assert COLUMN in _columns(engine)
        assert COLUMN in _fk_columns(engine)
        assert COLUMN in _indexed_columns(engine)

    def test_upgrade_twice_is_a_no_op(self, database):
        engine, _ids = database
        _run(engine, MIGRATION.downgrade)
        _run(engine, MIGRATION.upgrade)
        _run(engine, MIGRATION.upgrade)

        assert COLUMN in _columns(engine)
        with engine.connect() as conn:
            inspector = sa.inspect(conn)
            keys = [
                fk
                for fk in inspector.get_foreign_keys(TABLE)
                if fk["constrained_columns"] == [COLUMN]
            ]
            indexes = [
                ix
                for ix in inspector.get_indexes(TABLE)
                if ix["column_names"] == [COLUMN]
            ]
        assert len(keys) == 1
        assert len(indexes) == 1

    def test_downgrade_drops_key_index_and_column(self, database):
        engine, _ids = database
        _run(engine, MIGRATION.upgrade)

        _run(engine, MIGRATION.downgrade)

        assert COLUMN not in _columns(engine)
        assert COLUMN not in _fk_columns(engine)
        assert COLUMN not in _indexed_columns(engine)
        # Twice is a no-op too.
        _run(engine, MIGRATION.downgrade)


@pytest.mark.unit
class TestATableOnlyCreateAllBuilds:
    def test_missing_tables_are_skipped(self):
        # Neither table exists (pitfall #26): both directions still run.
        engine = sa.create_engine("sqlite://")
        try:
            _run(engine, MIGRATION.upgrade)
            _run(engine, MIGRATION.downgrade)
            assert sa.inspect(engine).get_table_names() == []
        finally:
            engine.dispose()
