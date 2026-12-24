"""The Chief and the President can give out every office but three (owner
decision, 2026-12-23).

An officer can assign a position only when they hold everything it grants
(``_enforce_role_grant_ceiling``), and each was short of a few permissions, so
most offices answered 403 and raised a CRITICAL security alert. The registry
carries the missing grants to departments onboarded from now on; migration
8e2d5c71a9f4 carries them to departments already running (pitfall #23).
"""

import importlib.util
import json
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

from app.core.permissions import (
    DEFAULT_POSITIONS,
    permission_matches,
    position_mirrors_rank,
)

pytestmark = pytest.mark.unit

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MATCHES = sorted(VERSIONS.glob("*_8e2d5c71a9f4_*.py"))

# The System Owner's wildcard and the department's money stay apart from both
# offices. Medical screenings and youth firesetter cases are records the owner
# limited to named holders, so assigning those offices is left to somebody who
# already reads them. The Chief is one of the holders of the youth cases.
WITHHELD = {
    "fire_chief": {"it_manager", "treasurer", "physicals_coordinator"},
    "president": {
        "it_manager",
        "treasurer",
        "physicals_coordinator",
        "youth_firesetter_interventionist",
    },
}


def _held_by(slug: str) -> set[str]:
    # Every member also holds the base Member position, which cannot be taken
    # off, so its grants count towards what an officer may hand on.
    return {
        *DEFAULT_POSITIONS[slug]["permissions"],
        *DEFAULT_POSITIONS["member"]["permissions"],
    }


@pytest.mark.parametrize("officer", sorted(WITHHELD))
def test_every_other_office_can_be_assigned(officer):
    held = _held_by(officer)
    # A rank's mirror position is given through the member's rank.
    refused = {
        slug: beyond
        for slug, definition in DEFAULT_POSITIONS.items()
        if not position_mirrors_rank(slug, definition["is_system"])
        and (
            beyond := sorted(
                permission
                for permission in definition["permissions"]
                if not permission_matches(permission, held)
            )
        )
    }
    assert set(refused) == WITHHELD[officer], refused


def _migration():
    assert len(MATCHES) == 1, f"expected exactly one migration, found {MATCHES}"
    spec = importlib.util.spec_from_file_location("office_grants", MATCHES[0])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _run(engine, direction="upgrade"):
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            getattr(_migration(), direction)()


@pytest.fixture
def engine():
    database = sa.create_engine("sqlite://")
    metadata = sa.MetaData()
    sa.Table(
        "positions",
        metadata,
        sa.Column("id", sa.String, primary_key=True),
        sa.Column("slug", sa.String),
        sa.Column("is_system", sa.Boolean),
        sa.Column("permissions", sa.Text),
    )
    metadata.create_all(database)
    try:
        yield database
    finally:
        database.dispose()


def _position(engine, position_id, slug, permissions, *, is_system=True):
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                "INSERT INTO positions (id, slug, is_system, permissions) "
                "VALUES (:id, :slug, :is_system, :permissions)"
            ),
            {
                "id": position_id,
                "slug": slug,
                "is_system": is_system,
                "permissions": json.dumps(permissions),
            },
        )


def _permissions(engine, position_id):
    with engine.connect() as connection:
        raw = connection.execute(
            sa.text("SELECT permissions FROM positions WHERE id = :id"),
            {"id": position_id},
        ).scalar_one()
    return json.loads(raw)


@pytest.mark.parametrize("officer", sorted(WITHHELD))
def test_a_seeded_row_ends_up_with_what_the_registry_gives(engine, officer):
    registry = DEFAULT_POSITIONS[officer]["permissions"]
    added = _migration()._GRANTS[officer]
    assert set(added) <= set(registry)
    before = [permission for permission in registry if permission not in added]
    _position(engine, "seeded", officer, before)

    _run(engine)
    _run(engine)

    after = _permissions(engine, "seeded")
    assert after == [*before, *added]
    assert set(after) == set(registry)

    _run(engine, "downgrade")
    assert _permissions(engine, "seeded") == before


@pytest.mark.parametrize("officer", sorted(WITHHELD))
def test_a_row_that_no_longer_assigns_positions_is_left_alone(engine, officer):
    _position(engine, "narrowed", officer, ["members.view"])

    _run(engine)

    assert _permissions(engine, "narrowed") == ["members.view"]


def test_department_created_and_other_seeded_positions_are_left_alone(engine):
    kept = ["members.assign_positions"]
    _position(engine, "custom", "president", kept, is_system=False)
    _position(engine, "deputy", "deputy_chief", kept)

    _run(engine)

    assert _permissions(engine, "custom") == kept
    assert _permissions(engine, "deputy") == kept
