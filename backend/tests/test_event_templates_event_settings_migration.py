"""Migration 7b1f4c9e2a60 adds the event settings templates left out.

Run against a throwaway copy of the table in the suite's own database; the
real table is never altered.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from sqlalchemy import text

pytestmark = [pytest.mark.integration]

_REVISION = "7b1f4c9e2a60"
_TABLE = "x_event_settings_event_templates"
_LISTS = ("custom_category", "mandatory_membership_types", "allowed_rsvp_statuses")
_SWITCHES = ("allow_guest_check_in", "guest_check_in_creates_prospect")


def _load_migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    matches = sorted(versions.glob(f"*_{_REVISION}_*.py"))
    assert len(matches) == 1, matches
    spec = importlib.util.spec_from_file_location("template_settings", matches[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def scratch_engine():
    from app.core.config import settings

    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE IF EXISTS {_TABLE}"))
    yield engine
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE IF EXISTS {_TABLE}"))
    engine.dispose()


def _run(engine, step: str):
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext

    module = _load_migration()
    assert module.TABLE == "event_templates"
    module.TABLE = _TABLE
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, step)()


def _create_with_rows(engine):
    with engine.begin() as conn:
        conn.execute(
            text(
                f"CREATE TABLE {_TABLE} ("
                " id VARCHAR(36) PRIMARY KEY,"
                " name VARCHAR(200) NOT NULL,"
                " is_mandatory BOOLEAN NOT NULL)"
            )
        )
        conn.execute(
            text(
                f"INSERT INTO {_TABLE} (id, name, is_mandatory)"
                " VALUES ('a', 'Drill', 1), ('b', 'Open House', 0)"
            )
        )


def _rows(engine, columns: str):
    with engine.connect() as conn:
        return [
            tuple(r)
            for r in conn.execute(text(f"SELECT {columns} FROM {_TABLE} ORDER BY id"))
        ]


def _columns(engine) -> dict:
    return {c["name"]: c for c in sa.inspect(engine).get_columns(_TABLE)}


def test_upgrade_gives_existing_templates_the_settings_they_acted_on(scratch_engine):
    _create_with_rows(scratch_engine)
    before = _rows(scratch_engine, "id, name, is_mandatory")

    _run(scratch_engine, "upgrade")
    _run(scratch_engine, "upgrade")  # a re-run changes nothing

    columns = _columns(scratch_engine)
    assert all(columns[name]["nullable"] is True for name in _LISTS)
    assert all(columns[name]["nullable"] is False for name in _SWITCHES)
    assert _rows(scratch_engine, ", ".join(_LISTS)) == [(None, None, None)] * 2
    assert _rows(scratch_engine, ", ".join(_SWITCHES)) == [(0, 0)] * 2
    assert _rows(scratch_engine, "id, name, is_mandatory") == before


def test_the_previous_release_can_still_insert(scratch_engine):
    """It names none of the new columns."""
    _create_with_rows(scratch_engine)
    _run(scratch_engine, "upgrade")
    with scratch_engine.begin() as conn:
        conn.execute(
            text(
                f"INSERT INTO {_TABLE} (id, name, is_mandatory) VALUES ('c', 'New', 0)"
            )
        )
    assert _rows(scratch_engine, ", ".join(_SWITCHES))[-1] == (0, 0)


def test_downgrade_drops_them_and_keeps_the_rows(scratch_engine):
    _create_with_rows(scratch_engine)
    before = _rows(scratch_engine, "id, name, is_mandatory")
    _run(scratch_engine, "upgrade")

    _run(scratch_engine, "downgrade")
    assert set(_columns(scratch_engine)) == {"id", "name", "is_mandatory"}
    assert _rows(scratch_engine, "id, name, is_mandatory") == before

    _run(scratch_engine, "upgrade")
    assert set(_columns(scratch_engine)) >= {*_LISTS, *_SWITCHES}


def test_without_the_table_nothing_happens(scratch_engine):
    _run(scratch_engine, "upgrade")
    _run(scratch_engine, "downgrade")
    assert _TABLE not in sa.inspect(scratch_engine).get_table_names()
