"""Migration bb6823ce1398: the screening charges table.

Run against scratch copies of the tables it points at, which already hold
rows (pitfall #35): the new table must build beside them, a second run must
change nothing, and the downgrade must remove it.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from sqlalchemy import text

pytestmark = [pytest.mark.integration]

_REVISION = "bb6823ce1398"
_PREFIX = "chargemig_"
_PARENTS = ("organizations", "screening_records", "users")


def _load_migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    matches = sorted(versions.glob(f"*_{_REVISION}_*.py"))
    assert len(matches) == 1, matches
    spec = importlib.util.spec_from_file_location("screening_charges", matches[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _drop_all(conn):
    conn.execute(text(f"DROP TABLE IF EXISTS {_PREFIX}screening_charges"))
    for parent in _PARENTS:
        conn.execute(text(f"DROP TABLE IF EXISTS {_PREFIX}{parent}"))


@pytest.fixture
def scratch_engine():
    from app.core.config import settings

    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.begin() as conn:
        _drop_all(conn)
        for parent in _PARENTS:
            conn.execute(
                text(f"CREATE TABLE {_PREFIX}{parent} (id VARCHAR(36) PRIMARY KEY)")
            )
            conn.execute(text(f"INSERT INTO {_PREFIX}{parent} VALUES ('row-1')"))
    yield engine
    with engine.begin() as conn:
        _drop_all(conn)
    engine.dispose()


def _run(engine, step: str):
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext

    module = _load_migration()
    module.CHARGES = f"{_PREFIX}screening_charges"
    module.ORGANIZATIONS = f"{_PREFIX}organizations"
    module.RECORDS = f"{_PREFIX}screening_records"
    module.USERS = f"{_PREFIX}users"
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, step)()


def _tables(engine):
    return set(sa.inspect(engine).get_table_names())


class TestTheChargesTable:
    def test_a_charge_defaults_to_the_department_paying_per_visit(self, scratch_engine):
        _run(scratch_engine, "upgrade")

        with scratch_engine.begin() as conn:
            conn.execute(
                text(
                    f"INSERT INTO {_PREFIX}screening_charges "
                    "(id, organization_id, screening_record_id, visit_date) "
                    "VALUES ('c1', 'row-1', 'row-1', '2027-03-01')"
                )
            )
            row = conn.execute(
                text(f"SELECT paid_by, billing_cadence FROM {_PREFIX}screening_charges")
            ).one()
        assert tuple(row) == ("department", "per_visit")

    def test_a_visit_cannot_be_charged_twice(self, scratch_engine):
        _run(scratch_engine, "upgrade")
        insert = text(
            f"INSERT INTO {_PREFIX}screening_charges "
            "(id, organization_id, screening_record_id, visit_date) "
            "VALUES (:id, 'row-1', 'row-1', '2027-03-01')"
        )
        with scratch_engine.begin() as conn:
            conn.execute(insert, {"id": "c1"})

        with scratch_engine.connect() as conn:
            with pytest.raises(sa.exc.IntegrityError):
                conn.execute(insert, {"id": "c2"})

    def test_a_second_run_changes_nothing(self, scratch_engine):
        _run(scratch_engine, "upgrade")
        _run(scratch_engine, "upgrade")

        assert f"{_PREFIX}screening_charges" in _tables(scratch_engine)

    def test_the_downgrade_removes_it_and_leaves_its_parents(self, scratch_engine):
        _run(scratch_engine, "upgrade")
        _run(scratch_engine, "downgrade")

        tables = _tables(scratch_engine)
        assert f"{_PREFIX}screening_charges" not in tables
        assert {f"{_PREFIX}{p}" for p in _PARENTS} <= tables
