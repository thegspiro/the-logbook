"""Migration e1c94b70a5d3: a saved Senior tier waits for an officer.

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
[PATH] = VERSIONS.glob("*_e1c94b70a5d3_*.py")


def _run(connection, step="upgrade"):
    spec = importlib.util.spec_from_file_location("senior_confirmation", PATH)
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


def test_saved_ladders_are_changed_and_can_be_put_back(connection):
    connection.execute(
        sa.text("CREATE TABLE organizations (id TEXT PRIMARY KEY, settings JSON)")
    )
    life = {"id": "life", "requires_confirmation": True}
    active = {"id": "active", "requires_confirmation": False}
    automatic = {"id": "senior", "requires_confirmation": False, "years_required": 10}
    ladder = {
        "timezone": "UTC",
        "membership_tiers": {"tiers": [active, automatic, life]},
    }
    untouched = {
        "no_senior": {"membership_tiers": {"tiers": [active, life]}},
        "none": None,
        "text": {"membership_tiers": "text"},
        "loose": {"membership_tiers": {"tiers": ["senior", 3]}},
    }
    for org_id, settings in {"saved": ladder, **untouched}.items():
        connection.execute(
            sa.text("INSERT INTO organizations VALUES (:id, :settings)"),
            {"id": org_id, "settings": json.dumps(settings)},
        )

    _run(connection)
    _run(connection)

    confirmed = {**automatic, "requires_confirmation": True}
    assert _settings(connection, "saved") == {
        "timezone": "UTC",
        "membership_tiers": {"tiers": [active, confirmed, life]},
    }
    for org_id, settings in untouched.items():
        assert _settings(connection, org_id) == settings

    # Hours and calls set since are dropped with the release that reads them.
    asks = {
        **confirmed,
        "hours_required": 500,
        "calls_required": None,
        "criteria_match": "any",
    }
    connection.execute(
        sa.text("UPDATE organizations SET settings = :s WHERE id = 'saved'"),
        {"s": json.dumps({**ladder, "membership_tiers": {"tiers": [asks, life]}})},
    )
    _run(connection, "downgrade")
    assert _settings(connection, "saved")["membership_tiers"]["tiers"] == [
        automatic,
        life,
    ]


def test_an_empty_database_is_left_alone(connection):
    _run(connection)
    _run(connection, "downgrade")
    assert sa.inspect(connection).get_table_names() == []
