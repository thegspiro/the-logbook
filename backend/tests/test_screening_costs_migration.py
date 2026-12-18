"""Migration 7ae174f4c2a9: prices and billing cadence on screening requirements.

Run against a throwaway copy of ``screening_requirements`` that already holds
rows, because CI migrates an empty database (pitfall #35): the existing rows
must read as unpriced and billed per visit.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from sqlalchemy import text

pytestmark = [pytest.mark.integration]

_REVISION = "7ae174f4c2a9"
_TABLE = "costmig_screening_requirements"


def _load_migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    matches = sorted(versions.glob(f"*_{_REVISION}_*.py"))
    assert len(matches) == 1, matches
    spec = importlib.util.spec_from_file_location("screening_costs", matches[0])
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
        for row_id in ("r1", "r2"):
            conn.execute(
                text(f"INSERT INTO {_TABLE} VALUES (:id, 'org', 'Physical')"),
                {"id": row_id},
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
        return [
            tuple(r)
            for r in conn.execute(
                text(
                    "SELECT id, standard_cost, position_costs, billing_cadence "
                    f"FROM {_TABLE} ORDER BY id"
                )
            ).all()
        ]


class TestUpgradeWithRowsPresent:
    def test_existing_requirements_are_unpriced_and_billed_per_visit(
        self, scratch_engine
    ):
        _run(scratch_engine, "upgrade")

        assert _rows(scratch_engine) == [
            ("r1", None, None, "per_visit"),
            ("r2", None, None, "per_visit"),
        ]

    def test_a_second_upgrade_changes_nothing(self, scratch_engine):
        _run(scratch_engine, "upgrade")
        first = _rows(scratch_engine)

        _run(scratch_engine, "upgrade")

        assert _rows(scratch_engine) == first

    def test_downgrade_removes_the_columns_and_keeps_the_rows(self, scratch_engine):
        _run(scratch_engine, "upgrade")

        _run(scratch_engine, "downgrade")

        columns = {c["name"] for c in sa.inspect(scratch_engine).get_columns(_TABLE)}
        assert columns == {"id", "organization_id", "name"}
        with scratch_engine.connect() as conn:
            assert conn.execute(text(f"SELECT COUNT(*) FROM {_TABLE}")).scalar() == 2
