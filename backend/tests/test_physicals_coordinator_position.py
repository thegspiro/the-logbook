"""The seeded Physicals Coordinator office (owner request, 2026-12-21).

It is the one seeded position that opens Medical Screening besides the IT
Manager's wildcard. The registry carries it for departments onboarded from now
on; migration 5d1a7c93e0b4 carries it to departments already running (pitfall
#23).
"""

import importlib.util
import json
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core.permissions import DEFAULT_POSITIONS, OPERATIONAL_RANKS

pytestmark = pytest.mark.unit

SLUG = "physicals_coordinator"
SCREENING = [
    "medical_screening.view",
    "medical_screening.view_details",
    "medical_screening.manage",
]
MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261221_2245_5d1a7c93e0b4_physicals_coordinator_position.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("physicals_coordinator", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _reads_screenings(permissions) -> bool:
    # Not medical_screening.approve_gap, the Chief's: it opens a list of names
    # and dates, never a record.
    return any(p in SCREENING for p in permissions)


class TestRegistry:
    def test_no_other_seeded_position_or_rank_reads_screenings(self):
        """Health records: a department widens this itself, the seed does not."""
        holders = {
            slug
            for slug, definition in DEFAULT_POSITIONS.items()
            if _reads_screenings(definition["permissions"])
        }
        assert holders == {SLUG}
        assert not [
            slug
            for slug, rank in OPERATIONAL_RANKS.items()
            if _reads_screenings(rank["default_permissions"])
        ]

    def test_it_carries_the_baseline_as_its_own_copy(self):
        position = DEFAULT_POSITIONS[SLUG]
        baseline = DEFAULT_POSITIONS["member"]["permissions"]
        assert position["permissions"] is not baseline
        assert position["permissions"] == [*baseline, *SCREENING]
        assert position["kind"] == "office"

    def test_the_migration_seeds_what_the_registry_does(self):
        module = _migration()
        position = DEFAULT_POSITIONS[SLUG]
        assert module._PERMISSIONS == position["permissions"]
        assert module._POSITION_NAME == position["name"]
        assert module._POSITION_DESCRIPTION == position["description"]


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
            "CREATE TABLE user_positions (user_id TEXT, position_id TEXT)",
            "INSERT INTO organizations VALUES ('a'), ('b'), ('own')",
            # A department that already built the position for itself.
            "INSERT INTO positions (id, organization_id, name, slug, permissions, "
            "is_system) VALUES ('theirs', 'own', 'Physicals', "
            "'physicals_coordinator', '[\"medical_screening.view\"]', 0)",
        ):
            connection.execute(sa.text(statement))
    try:
        yield database
    finally:
        database.dispose()


def _rows(engine):
    with engine.connect() as connection:
        return {
            row.organization_id: row
            for row in connection.execute(sa.text("SELECT * FROM positions"))
        }


class TestMigration:
    def test_each_department_gets_one_and_an_existing_one_is_kept(self, engine):
        module = _migration()
        for _ in range(2):
            with engine.begin() as connection:
                module._seed_position(connection)

        with engine.connect() as connection:
            total = connection.scalar(sa.text("SELECT COUNT(*) FROM positions"))
        assert total == 3
        rows = _rows(engine)
        for org in ("a", "b"):
            assert rows[org].kind == "office"
            assert rows[org].is_system
            assert json.loads(rows[org].permissions)[-3:] == SCREENING
        assert rows["own"].id == "theirs"
        assert json.loads(rows["own"].permissions) == ["medical_screening.view"]

    def test_the_downgrade_keeps_the_positions(self, engine):
        """An org chart seat or event audience may name one nobody holds yet."""
        module = _migration()
        with engine.begin() as connection:
            module._seed_position(connection)
        before = {org: row.id for org, row in _rows(engine).items()}

        with engine.begin() as connection:
            with Operations.context(MigrationContext.configure(connection)):
                module.downgrade()
                module.upgrade()

        assert {org: row.id for org, row in _rows(engine).items()} == before
