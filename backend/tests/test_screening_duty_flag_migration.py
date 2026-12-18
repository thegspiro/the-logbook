"""Migration aafef1947a51: duty flag and standard provenance on requirements.

Run against a throwaway copy of ``screening_requirements`` that already holds
rows, because CI migrates an empty database (pitfall #35): the existing rows
must read as not required for duty, carry no standard, and the new unique key
must accept them all, NULLs included.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from sqlalchemy import text

pytestmark = [pytest.mark.integration]

_REVISION = "aafef1947a51"
_TABLE = "dutyflagmig_screening_requirements"


def _load_migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    matches = sorted(versions.glob(f"*_{_REVISION}_*.py"))
    assert len(matches) == 1, matches
    spec = importlib.util.spec_from_file_location("duty_flag", matches[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def scratch_engine():
    from app.core.config import settings

    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE IF EXISTS {_TABLE}"))
        conn.execute(
            text(
                f"CREATE TABLE {_TABLE} (id VARCHAR(36) PRIMARY KEY, "
                "organization_id VARCHAR(36) NOT NULL, name VARCHAR(255) NOT NULL)"
            )
        )
        # Two departments, two requirements in one of them: the rows the
        # unique key on (organization_id, standard_component_key) must accept.
        for row_id, org in (("r1", "org-a"), ("r2", "org-a"), ("r3", "org-b")):
            conn.execute(
                text(f"INSERT INTO {_TABLE} VALUES (:id, :org, 'Physical')"),
                {"id": row_id, "org": org},
            )
    yield engine
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE IF EXISTS {_TABLE}"))
    engine.dispose()


def _run(engine, step: str):
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext

    module = _load_migration()
    module.TABLE = _TABLE
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, step)()


def _rows(engine):
    with engine.connect() as conn:
        return conn.execute(
            text(
                "SELECT id, required_for_duty, standard_reference, "
                f"standard_component_key FROM {_TABLE} ORDER BY id"
            )
        ).all()


def _columns(engine) -> set[str]:
    return {c["name"] for c in sa.inspect(engine).get_columns(_TABLE)}


class TestUpgradeWithRowsPresent:
    def test_existing_requirements_are_not_required_for_duty(self, scratch_engine):
        _run(scratch_engine, "upgrade")

        assert [tuple(r) for r in _rows(scratch_engine)] == [
            ("r1", 0, None, None),
            ("r2", 0, None, None),
            ("r3", 0, None, None),
        ]

    def test_the_unique_key_refuses_a_component_adopted_twice(self, scratch_engine):
        _run(scratch_engine, "upgrade")
        with scratch_engine.begin() as conn:
            conn.execute(
                text(
                    f"UPDATE {_TABLE} SET standard_component_key = 'k' WHERE id = 'r1'"
                )
            )
            # Another department may adopt the same component.
            conn.execute(
                text(
                    f"UPDATE {_TABLE} SET standard_component_key = 'k' WHERE id = 'r3'"
                )
            )

        duplicate = text(
            f"UPDATE {_TABLE} SET standard_component_key = 'k' WHERE id = 'r2'"
        )
        with scratch_engine.connect() as conn:
            with pytest.raises(sa.exc.IntegrityError):
                conn.execute(duplicate)

    def test_a_second_upgrade_changes_nothing(self, scratch_engine):
        _run(scratch_engine, "upgrade")
        first = _rows(scratch_engine)

        _run(scratch_engine, "upgrade")

        assert _rows(scratch_engine) == first

    def test_downgrade_removes_the_columns_and_keeps_the_rows(self, scratch_engine):
        _run(scratch_engine, "upgrade")

        _run(scratch_engine, "downgrade")

        assert _columns(scratch_engine) == {"id", "organization_id", "name"}
        with scratch_engine.connect() as conn:
            assert conn.execute(text(f"SELECT COUNT(*) FROM {_TABLE}")).scalar() == 3
