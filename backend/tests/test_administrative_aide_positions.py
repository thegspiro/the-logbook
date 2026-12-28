"""The Chief's and the President's administrative aides (owner decision,
2026-12-28): office work and read-only oversight, never an operational job.

The registry carries both to departments onboarded from now on; migration
3f9b6d20c8e7 carries them to departments already running (pitfall #23).
"""

import importlib.util
import json
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.permissions import DEFAULT_POSITIONS

pytestmark = pytest.mark.unit

CHIEF = "chief_administrative_aide"
PRESIDENT = "president_administrative_aide"
OFFICE_WORK = {
    "users.view",
    "users.view_contact",
    "events.manage",
    "crr.record",
    "meetings.manage",
    "minutes.manage",
    "documents.manage",
    "forms.manage",
    "reports.view",
    "compliance.view",
}
BEYOND_BASELINE = {
    CHIEF: OFFICE_WORK | {"apparatus.view", "facilities.view"},
    PRESIDENT: OFFICE_WORK,
}
MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261228_0250_3f9b6d20c8e7_administrative_aide_positions.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("administrative_aides", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class TestRegistry:
    @pytest.mark.parametrize("slug", [CHIEF, PRESIDENT])
    def test_exactly_the_baseline_and_the_aides_work(self, slug):
        """Spelled out, so widening either aide is a decision and not a side
        effect: no member records, positions, money, health records,
        shifts or crews."""
        position = DEFAULT_POSITIONS[slug]
        baseline = DEFAULT_POSITIONS["member"]["permissions"]
        assert position["permissions"] is not baseline
        assert position["permissions"][: len(baseline)] == baseline
        assert set(position["permissions"]) - set(baseline) == BEYOND_BASELINE[slug]
        assert len(position["permissions"]) == len(set(position["permissions"]))
        assert position["kind"] == "office"

    def test_the_migration_seeds_what_the_registry_does(self):
        seeded = {
            slug: (name, description, permissions)
            for slug, name, description, permissions in _migration()._POSITIONS
        }
        assert seeded == {
            slug: (
                DEFAULT_POSITIONS[slug]["name"],
                DEFAULT_POSITIONS[slug]["description"],
                DEFAULT_POSITIONS[slug]["permissions"],
            )
            for slug in (CHIEF, PRESIDENT)
        }


@pytest.fixture
def engine():
    database = sa.create_engine("sqlite://")
    with database.begin() as connection:
        for statement in (
            "CREATE TABLE organizations (id TEXT PRIMARY KEY)",
            "CREATE TABLE positions (id TEXT PRIMARY KEY, organization_id TEXT, "
            "name TEXT, slug TEXT, description TEXT, permissions TEXT, "
            "is_system BOOLEAN, priority INTEGER, kind TEXT, "
            "UNIQUE (organization_id, slug))",
            "INSERT INTO organizations VALUES ('a'), ('own')",
            # A department that already built the Chief's aide for itself.
            "INSERT INTO positions (id, organization_id, name, slug, permissions, "
            "is_system) VALUES ('theirs', 'own', 'Aide', "
            "'chief_administrative_aide', '[\"events.view\"]', 0)",
        ):
            connection.execute(sa.text(statement))
    try:
        yield database
    finally:
        database.dispose()


def _run(engine, direction):
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            getattr(_migration(), direction)()


def _rows(engine):
    with engine.connect() as connection:
        return {
            (row.organization_id, row.slug): row
            for row in connection.execute(sa.text("SELECT * FROM positions"))
        }


class TestMigration:
    def test_each_department_gets_both_and_an_existing_one_is_kept(self, engine):
        _run(engine, "upgrade")
        first = _rows(engine)
        _run(engine, "upgrade")

        rows = _rows(engine)
        assert rows == first
        assert set(rows) == {
            ("a", CHIEF),
            ("a", PRESIDENT),
            ("own", CHIEF),
            ("own", PRESIDENT),
        }
        for key in (("a", CHIEF), ("a", PRESIDENT), ("own", PRESIDENT)):
            assert rows[key].kind == "office"
            assert rows[key].is_system
            assert (
                json.loads(rows[key].permissions)
                == DEFAULT_POSITIONS[key[1]]["permissions"]
            )
        assert rows["own", CHIEF].id == "theirs"
        assert json.loads(rows["own", CHIEF].permissions) == ["events.view"]

    def test_a_position_of_the_same_name_is_not_doubled(self, engine):
        """The positions screen derives its own slug from the name."""
        with engine.begin() as connection:
            connection.execute(
                sa.text(
                    "INSERT INTO positions (id, organization_id, name, slug) VALUES "
                    "('named', 'a', ' administrative aide to the CHIEF ', "
                    "'administrative_aide_to_the_chief')"
                )
            )
        _run(engine, "upgrade")
        slugs = {slug for org, slug in _rows(engine) if org == "a"}
        assert slugs == {"administrative_aide_to_the_chief", PRESIDENT}

    def test_the_downgrade_keeps_the_positions(self, engine):
        _run(engine, "upgrade")
        before = _rows(engine)
        _run(engine, "downgrade")
        assert _rows(engine) == before
