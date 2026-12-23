"""Migration 5a0c7e93d1b6: the new-inventory-request rule and email type.

Run against throwaway tables that already hold a department's rows, because CI
migrates an empty database (pitfall #35): existing rows must survive both
directions, and a row of the new value must not block the downgrade.
"""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from sqlalchemy import text

pytestmark = [pytest.mark.integration]

_REVISION = "5a0c7e93d1b6"
_VALUE = "inventory_request_submitted"
_RULES = "invreqmig_notification_rules"
_TEMPLATES = "invreqmig_email_templates"


def _load_migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    [path] = versions.glob(f"*_{_REVISION}_*.py")
    spec = importlib.util.spec_from_file_location("inventory_request_mig", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _enum(values) -> str:
    return "ENUM(" + ",".join(f"'{v}'" for v in values) + ")"


@pytest.fixture
def scratch_engine():
    from app.core.config import settings

    module = _load_migration()
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.begin() as conn:
        for table, column, values in (
            (_RULES, "trigger", module._EXISTING_TRIGGERS),
            (_TEMPLATES, "template_type", module._EXISTING_TEMPLATE_TYPES),
        ):
            conn.execute(text(f"DROP TABLE IF EXISTS {table}"))
            conn.execute(
                text(
                    f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY, "
                    f"`{column}` {_enum(values)} NOT NULL)"
                )
            )
            conn.execute(
                text(f"INSERT INTO {table} VALUES ('old', 'equipment_request_update')")
            )
    yield engine
    with engine.begin() as conn:
        for table in (_RULES, _TEMPLATES):
            conn.execute(text(f"DROP TABLE IF EXISTS {table}"))
    engine.dispose()


def _run(engine, step: str) -> None:
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext

    module = _load_migration()
    module.RULES_TABLE = _RULES
    module._template_columns = lambda: ((_TEMPLATES, "template_type"),)
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, step)()


def _rows(engine, table: str, column: str) -> dict:
    with engine.connect() as conn:
        rows = conn.execute(text(f"SELECT id, `{column}` FROM {table}"))
        return {row[0]: row[1] for row in rows}


def test_both_columns_accept_the_new_value_and_keep_old_rows(scratch_engine):
    _run(scratch_engine, "upgrade")
    _run(scratch_engine, "upgrade")

    for table, column in ((_RULES, "trigger"), (_TEMPLATES, "template_type")):
        with scratch_engine.begin() as conn:
            conn.execute(text(f"INSERT INTO {table} VALUES ('new', '{_VALUE}')"))
        assert _rows(scratch_engine, table, column) == {
            "old": "equipment_request_update",
            "new": _VALUE,
        }


def test_the_downgrade_drops_only_rows_of_the_new_value(scratch_engine):
    _run(scratch_engine, "upgrade")
    with scratch_engine.begin() as conn:
        for table in (_RULES, _TEMPLATES):
            conn.execute(text(f"INSERT INTO {table} VALUES ('new', '{_VALUE}')"))

    _run(scratch_engine, "downgrade")

    for table, column in ((_RULES, "trigger"), (_TEMPLATES, "template_type")):
        assert _rows(scratch_engine, table, column) == {
            "old": "equipment_request_update"
        }
