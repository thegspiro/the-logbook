"""Migration 1c4857b759ad: the apparatus report settings table is dropped.

No model declares the table any more, so the test database starts without it and
nothing else in the suite can touch it. The downgrade builds it, a row goes in,
and the upgrade has to drop it with that row present.
"""

import importlib.util
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from sqlalchemy import text

from app.core.database import Base

pytestmark = [pytest.mark.integration]

_REVISION = "1c4857b759ad"
_TABLE = "apparatus_report_configs"


def _run(engine, step: str) -> None:
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext

    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    matches = sorted(versions.glob(f"*_{_REVISION}_*.py"))
    assert len(matches) == 1, matches
    spec = importlib.util.spec_from_file_location("drop_report_configs", matches[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, step)()


@pytest.fixture
def engine_and_org(_initialize_database):
    from app.core.config import settings

    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    org_id = str(uuid.uuid4())
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE IF EXISTS {_TABLE}"))
        conn.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug, "
                "timezone) VALUES (:id, 'Mig FD', 'fire_department', :slug, 'UTC')"
            ),
            {"id": org_id, "slug": f"mig-{org_id[:8]}"},
        )
    yield engine, org_id
    with engine.begin() as conn:
        conn.execute(text(f"DROP TABLE IF EXISTS {_TABLE}"))
        conn.execute(text("DELETE FROM organizations WHERE id = :id"), {"id": org_id})
    engine.dispose()


def test_no_model_declares_the_table():
    assert _TABLE not in Base.metadata.tables


def test_the_table_is_dropped_with_rows_in_it_and_comes_back_empty(engine_and_org):
    engine, org_id = engine_and_org
    _run(engine, "downgrade")
    with engine.begin() as conn:
        conn.execute(
            text(
                f"INSERT INTO {_TABLE} (id, organization_id, name, report_type, "
                "email_recipients) VALUES ('row-1', :org, 'Fleet', 'fleet_status', "
                "'ciphertext')"
            ),
            {"org": org_id},
        )

    _run(engine, "upgrade")
    assert not sa.inspect(engine).has_table(_TABLE)
    # A re-run after a crash finds nothing left to drop.
    _run(engine, "upgrade")

    _run(engine, "downgrade")
    with engine.connect() as conn:
        assert conn.execute(text(f"SELECT COUNT(*) FROM {_TABLE}")).scalar_one() == 0
        assert (
            conn.execute(text("SELECT COUNT(*) FROM organizations")).scalar_one() >= 1
        )


def test_the_recreated_table_has_its_keys_and_indexes(engine_and_org):
    engine, _ = engine_and_org
    _run(engine, "downgrade")
    inspector = sa.inspect(engine)
    keys = {
        key["constrained_columns"][0]: (
            key["referred_table"],
            key["options"].get("ondelete"),
        )
        for key in inspector.get_foreign_keys(_TABLE)
    }
    assert keys == {
        "organization_id": ("organizations", "CASCADE"),
        "created_by": ("users", "SET NULL"),
    }
    assert {
        "idx_apparatus_report_configs_org",
        "idx_apparatus_report_configs_scheduled",
        "idx_apparatus_report_configs_next_run",
    } <= {index["name"] for index in inspector.get_indexes(_TABLE)}
    recipients = {c["name"]: c["type"] for c in inspector.get_columns(_TABLE)}[
        "email_recipients"
    ]
    assert isinstance(recipients, sa.Text)
