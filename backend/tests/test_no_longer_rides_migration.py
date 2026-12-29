"""Migration 3d8f5b27c914: every member rides, and a saved Life tier's training
exemption is limited to members who do not.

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
[PATH] = VERSIONS.glob("*_3d8f5b27c914_*.py")
LIMIT = "training_exempt_non_riding_only"


def _run(connection, step="upgrade"):
    spec = importlib.util.spec_from_file_location("no_longer_rides", PATH)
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


def _organization(connection, org_id, settings):
    connection.execute(
        sa.text("INSERT INTO organizations VALUES (:id, :settings)"),
        {"id": org_id, "settings": json.dumps(settings)},
    )


def _settings(connection, org_id):
    return json.loads(
        connection.execute(
            sa.text("SELECT settings FROM organizations WHERE id = :id"),
            {"id": org_id},
        ).scalar_one()
    )


def _ladder(*tiers):
    return {"timezone": "UTC", "membership_tiers": {"tiers": list(tiers)}}


def test_rows_already_there_are_settled_and_can_be_put_back(connection):
    connection.execute(sa.text("CREATE TABLE users (id TEXT)"))
    connection.execute(sa.text("INSERT INTO users VALUES ('m1')"))
    connection.execute(sa.text("CREATE TABLE organizations (id TEXT, settings JSON)"))
    ladder = _ladder(
        {"id": "senior", "benefits": {"training_exempt": True}},
        {"id": "life", "benefits": {"training_exempt": True, "voting_eligible": True}},
    )
    _organization(connection, "exempt", ladder)
    graded = _ladder({"id": "life", "benefits": {"training_exempt": False}})
    _organization(connection, "graded", graded)
    malformed = [
        None,
        {},
        {"membership_tiers": "text"},
        {"membership_tiers": {"tiers": ["life", {"id": "life", "benefits": None}]}},
    ]
    for number, settings in enumerate(malformed):
        _organization(connection, f"odd-{number}", settings)

    _run(connection)
    _run(connection)

    assert connection.execute(sa.text("SELECT * FROM users")).all() == [("m1", 0)]
    senior, life = _settings(connection, "exempt")["membership_tiers"]["tiers"]
    assert senior["benefits"] == {"training_exempt": True}
    assert life["benefits"] == {
        "training_exempt": True,
        "voting_eligible": True,
        LIMIT: True,
    }
    assert _settings(connection, "graded") == graded
    for number, settings in enumerate(malformed):
        assert _settings(connection, f"odd-{number}") == settings

    _run(connection, "downgrade")

    assert connection.execute(sa.text("SELECT * FROM users")).all() == [("m1",)]
    assert _settings(connection, "exempt") == ladder


def test_an_empty_database_is_left_alone(connection):
    _run(connection)
    _run(connection, "downgrade")
    assert sa.inspect(connection).get_table_names() == []
