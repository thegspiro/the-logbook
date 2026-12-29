"""Migration b6e1a94d7c30: a saved Life tier waits for an officer, and the
"Not now" table exists.

Run with rows present (CLAUDE.md pitfall #35).
"""

import importlib.util
import json
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
[PATH] = VERSIONS.glob("*_b6e1a94d7c30_*.py")
SETTING = "requires_confirmation"
TABLE = "membership_tier_deferrals"


def _run(connection, step="upgrade"):
    spec = importlib.util.spec_from_file_location("tier_confirmation", PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with Operations.context(MigrationContext.configure(connection)):
        getattr(module, step)()


@pytest.fixture
def connection():
    engine = sa.create_engine("sqlite://")
    with engine.begin() as conn:
        yield conn
    engine.dispose()


def _settings(connection, org_id):
    return json.loads(
        connection.execute(
            sa.text("SELECT settings FROM organizations WHERE id = :id"),
            {"id": org_id},
        ).scalar_one()
    )


def test_rows_already_there_are_settled_and_can_be_put_back(connection):
    connection.execute(sa.text("CREATE TABLE users (id TEXT PRIMARY KEY)"))
    connection.execute(
        sa.text("CREATE TABLE organizations (id TEXT PRIMARY KEY, settings JSON)")
    )
    ladder = {
        "timezone": "UTC",
        "membership_tiers": {
            "auto_advance": True,
            "tiers": [{"id": "senior", "years_required": 10}, {"id": "life"}],
        },
    }
    chosen = {"membership_tiers": {"tiers": [{"id": "life", SETTING: False}]}}
    untouched = {
        "chosen": chosen,
        "none": None,
        "empty": {},
        "text": {"membership_tiers": "text"},
        "loose": {"membership_tiers": {"tiers": ["life", 3]}},
    }
    for org_id, settings in {"saved": ladder, **untouched}.items():
        connection.execute(
            sa.text("INSERT INTO organizations VALUES (:id, :settings)"),
            {"id": org_id, "settings": json.dumps(settings)},
        )

    _run(connection)
    _run(connection)

    saved = _settings(connection, "saved")
    assert saved["timezone"] == "UTC"
    assert saved["membership_tiers"]["auto_advance"] is True
    assert saved["membership_tiers"]["tiers"] == [
        {"id": "senior", "years_required": 10},
        {"id": "life", SETTING: True},
    ]
    for org_id, settings in untouched.items():
        assert _settings(connection, org_id) == settings
    assert TABLE in sa.inspect(connection).get_table_names()

    _run(connection, "downgrade")

    assert _settings(connection, "saved") == ladder
    assert TABLE not in sa.inspect(connection).get_table_names()


def test_an_empty_database_is_left_alone(connection):
    _run(connection)
    _run(connection, "downgrade")
    assert sa.inspect(connection).get_table_names() == []
