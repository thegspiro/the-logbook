"""The Community Outreach Manager can fill the signup sheets they open.

Owner decision, 2026-12-12. Revision ``e14ad4643db8`` carried
``scheduling.assign`` to stored rows, gated on the row still managing events.
The same day the owner narrowed the grant to signup sheets: ``b7d2f4a91c35``
replaces it, and the registry carries ``scheduling.assign_outreach`` instead.
This file keeps pinning what the frozen revision does on its own.
"""

import importlib.util
import json
import uuid
from pathlib import Path

import pytest
from sqlalchemy import text

from app.core.permissions import DEFAULT_POSITIONS
from app.models.user import Organization


def _load_migration():
    (path,) = (Path(__file__).resolve().parents[1] / "alembic/versions").glob(
        "*_e14ad4643db8_*.py"
    )
    spec = importlib.util.spec_from_file_location("outreach_assign_grant", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.unit
def test_registry_no_longer_carries_the_grant_this_revision_added():
    # b7d2f4a91c35 narrowed it to signup sheets (owner decision, 2026-12-12);
    # tests/test_outreach_sheet_assignment.py covers what replaced it.
    assert (
        "scheduling.assign" not in DEFAULT_POSITIONS["public_outreach"]["permissions"]
    )


@pytest.mark.unit
def test_migration_targets_the_position_the_registry_changed():
    migration = _load_migration()
    assert migration._SLUGS == ("public_outreach",)
    assert migration._PERMISSION == "scheduling.assign"
    # The evidence the migration looks for is on the seeded position, so a
    # freshly seeded row of an older build is one the migration reaches.
    registry = set(DEFAULT_POSITIONS["public_outreach"]["permissions"])
    assert registry & migration._EVIDENCE


async def _org(db, name: str) -> str:
    org = Organization(
        id=str(uuid.uuid4()), name=name, slug=f"org-{uuid.uuid4().hex[:8]}"
    )
    db.add(org)
    await db.flush()
    return str(org.id)


async def _position(db, org_id, permissions, *, slug, is_system) -> str:
    position_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions, "
            "is_system) VALUES (:id, :org, :name, :slug, :perms, :sys)"
        ),
        {
            "id": position_id,
            "org": org_id,
            "name": slug,
            "slug": slug,
            "perms": json.dumps(list(permissions)),
            "sys": is_system,
        },
    )
    return position_id


@pytest.mark.integration
async def test_migration_adds_the_grant_only_where_the_evidence_holds(db_session):
    migration = _load_migration()
    # Slugs are unique per department, so each case lives in its own.
    seeded = await _position(
        db_session,
        await _org(db_session, "Seeded"),
        ["events.view", "events.manage"],
        slug="public_outreach",
        is_system=True,
    )
    wildcard = await _position(
        db_session,
        await _org(db_session, "Wildcard"),
        ["events.*"],
        slug="public_outreach",
        is_system=True,
    )
    # An administrator took event management off this position: it no longer
    # opens signup sheets, so it is not handed shift assignment.
    stripped = await _position(
        db_session,
        await _org(db_session, "Stripped"),
        ["events.view"],
        slug="public_outreach",
        is_system=True,
    )
    covered = await _position(
        db_session,
        await _org(db_session, "Covered"),
        ["events.manage", "scheduling.*"],
        slug="public_outreach",
        is_system=True,
    )
    custom = await _position(
        db_session,
        await _org(db_session, "Custom"),
        ["events.manage"],
        slug="public_outreach",
        is_system=False,
    )
    other = await _position(
        db_session,
        await _org(db_session, "Other"),
        ["events.manage"],
        slug="communications_officer",
        is_system=True,
    )
    await db_session.flush()

    async def perms(position_id):
        raw = await db_session.scalar(
            text("SELECT permissions FROM positions WHERE id = :id"),
            {"id": position_id},
        )
        return migration._load_permissions(raw)

    for _ in range(2):  # idempotent
        await db_session.run_sync(
            lambda s: migration._rewrite(s.connection(), migration._add)
        )
    assert await perms(seeded) == ["events.view", "events.manage", "scheduling.assign"]
    assert await perms(wildcard) == ["events.*", "scheduling.assign"]
    assert await perms(stripped) == ["events.view"]
    assert await perms(covered) == ["events.manage", "scheduling.*"]
    assert await perms(custom) == ["events.manage"]
    assert await perms(other) == ["events.manage"]

    await db_session.run_sync(
        lambda s: migration._rewrite(s.connection(), migration._remove)
    )
    assert await perms(seeded) == ["events.view", "events.manage"]
    assert await perms(wildcard) == ["events.*"]
    assert await perms(covered) == ["events.manage", "scheduling.*"]
