"""Migration df95a3406a8d: medical clearance columns on scheduling settings.

Run against a throwaway copy of ``scheduling_module_configs`` that already
holds a department's row, because CI migrates an empty database (pitfall #35):
the row must survive with both new columns NULL, which the settings service
reads as "never saved" — no gated seat, enforcement off.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from sqlalchemy import text

pytestmark = [pytest.mark.integration]

_REVISION = "df95a3406a8d"
_TABLE = "seatclearmig_scheduling_module_configs"
_COLUMNS = {"medical_clearance_positions", "medical_clearance_enforcement"}


def _load_migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    matches = sorted(versions.glob(f"*_{_REVISION}_*.py"))
    assert len(matches) == 1, matches
    spec = importlib.util.spec_from_file_location("seat_clearance", matches[0])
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
                "organization_id VARCHAR(36) NOT NULL, "
                "default_duration_hours INT NULL)"
            )
        )
        conn.execute(text(f"INSERT INTO {_TABLE} VALUES ('c1', 'org-a', 12)"))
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


def _columns(engine) -> set[str]:
    return {c["name"] for c in sa.inspect(engine).get_columns(_TABLE)}


def test_an_existing_row_keeps_its_settings_and_reads_as_never_saved(
    scratch_engine,
):
    _run(scratch_engine, "upgrade")

    assert _COLUMNS <= _columns(scratch_engine)
    with scratch_engine.connect() as conn:
        row = conn.execute(
            text(
                "SELECT default_duration_hours, medical_clearance_positions, "
                f"medical_clearance_enforcement FROM {_TABLE}"
            )
        ).one()
    assert tuple(row) == (12, None, None)


def test_running_it_twice_is_a_no_op(scratch_engine):
    _run(scratch_engine, "upgrade")
    _run(scratch_engine, "upgrade")
    assert _COLUMNS <= _columns(scratch_engine)


def test_downgrade_removes_both_columns_and_keeps_the_row(scratch_engine):
    _run(scratch_engine, "upgrade")
    _run(scratch_engine, "downgrade")
    _run(scratch_engine, "downgrade")

    assert not (_COLUMNS & _columns(scratch_engine))
    with scratch_engine.connect() as conn:
        assert conn.execute(text(f"SELECT COUNT(*) FROM {_TABLE}")).scalar() == 1
