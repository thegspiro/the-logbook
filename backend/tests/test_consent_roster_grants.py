"""Who can read the photo-use consent roster, asserted by name.

The roster lists every member's answer to a privacy question. Which seeded
positions reach it is a decision worth failing a build over, not something to
infer from a permission list months later — the first version of this endpoint
shipped gated on ``users.view`` on exactly that kind of inference, and 25 of
the 30 default positions turned out to hold it.
"""

import importlib.util
from pathlib import Path

from app.core.permissions import (
    ALL_PERMISSIONS,
    DEFAULT_POSITIONS,
    get_all_permissions,
    permission_matches,
)

PERMISSION = "users.view_consents"

# The endpoint's accepted set, restated here so a change to it has to be made
# twice, on purpose.
ROSTER_ACCEPTS = {
    "users.view_consents",
    "notifications.manage",
    "members.manage",
    "users.edit",
}

# Seeded positions whose job touches publication or the photo archive.
PUBLICATION_HOLDERS = {"communications_officer", "historian", "public_outreach"}

# These two assign those positions, and an officer can only assign what they
# hold (owner decision, 2026-12-23; migration 8e2d5c71a9f4 backfills them).
# Both already reached the roster through members.manage.
EXPECTED_HOLDERS = PUBLICATION_HOLDERS | {"fire_chief", "president"}

# Named individually rather than derived: these are the positions the 2026-08-25
# review found reaching the roster through users.view, and the point of the
# change was that they stop.
MUST_NOT_REACH = (
    "ems_supply_officer",
    "apparatus_officer",
    "quartermaster",
    "safety_officer",
    "training_officer",
    "member",
    "firefighter",
)


def _reaches_roster(slug: str) -> bool:
    granted = set(DEFAULT_POSITIONS[slug]["permissions"])
    return any(permission_matches(required, granted) for required in ROSTER_ACCEPTS)


def test_permission_is_registered():
    assert PERMISSION in get_all_permissions()
    assert any(p.name == PERMISSION for p in ALL_PERMISSIONS)


def test_exactly_these_positions_are_seeded_with_it():
    holders = {
        slug
        for slug, position in DEFAULT_POSITIONS.items()
        if PERMISSION in position["permissions"]
    }
    assert holders == EXPECTED_HOLDERS


def test_publication_positions_reach_the_roster():
    for slug in sorted(EXPECTED_HOLDERS):
        assert _reaches_roster(slug), slug


def test_broad_view_grants_do_not_reach_the_roster():
    for slug in MUST_NOT_REACH:
        assert not _reaches_roster(slug), (
            f"{slug} reaches the photo-use consent roster. users.view is held by "
            "most default positions and must never be an accepted permission on it."
        )


def _load_module(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _load_migration():
    path = (
        Path(__file__).resolve().parents[1]
        / "alembic/versions/20260825_1900_c4a91b7e2f08_grant_users_view_consents.py"
    )
    spec = importlib.util.spec_from_file_location("grant_view_consents", path)
    assert spec is not None
    assert spec.loader is not None
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def test_migration_backfills_every_publication_position():
    """A registry grant reaches only *new* departments (CLAUDE.md pitfall 23).

    The backfill migration has to cover those slugs, or the Historian on
    every existing installation silently never gets the page.
    """
    migration = _load_migration()

    assert migration._PERMISSION == PERMISSION
    assert set(migration._PRIOR_DEFAULTS) == PUBLICATION_HOLDERS


def test_migration_snapshot_matches_the_registry_it_was_written_against():
    """The backfill only rewrites rows still equal to the pre-change default.

    ``is_system = True`` does not mean untouched — RoleService.update_role
    edits a system position's permissions in place — so the snapshot is what
    separates "never customized" from "a department's own decision". If it
    drifts from what the registry held at that revision, the migration stops
    matching the rows it was written for and silently backfills nothing.
    """
    migration = _load_migration()
    # The storefront grants reached historian, public outreach and
    # communications officer in a *later* revision, which carries its own
    # backfill. Today's registry therefore holds two permissions this
    # migration's frozen snapshot is right not to have: subtract them rather
    # than editing the snapshot, which must keep matching the pristine rows
    # this migration actually meets.
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    later_grants = set(
        _load_module(
            versions
            / "20260826_0345_b3e8d1f45a27_grant_corporate_storefront_access.py",
            "_corp_storefront",
        )._GRANTS
    )
    # suggestions.manage reached the communications officer later still, with
    # its own backfill revision — the same case as the storefront grants.
    later_grants.add(
        _load_module(
            versions / "20260923_2219_394600cbfae2_grant_suggestions_manage.py",
            "_suggestions_manage",
        )._PERMISSION
    )
    # The history permissions reached the historian with the History module,
    # again through a backfill revision of their own.
    later_grants.update(
        _load_module(
            versions
            / "20261103_0200_02c94bb742d6_grant_history_permissions_to_historian.py",
            "_history_grants",
        )._PERMISSIONS
    )
    # The apparatus event grants reached every position holding events.view
    # or events.manage with the apparatus events tables, in their own
    # evidence-gated revision.
    later_grants.update(
        permission
        for permission, _evidence in _load_module(
            versions
            / "20261116_1602_3f8a1c6e2b94_apparatus_events_tables_and_grants.py",
            "_apparatus_event_grants",
        )._EVIDENCE_GRANTS
    )
    # The CRR grants reached the events managers, the Community Outreach Team
    # and the outreach manager's line in their own revision.
    crr_grants = _load_module(
        versions / "20261122_1613_5c2e8a417d90_crr_activities_and_grants.py",
        "_crr_grants",
    )
    later_grants.update(p for p, _evidence in crr_grants._EVIDENCE_GRANTS)
    later_grants.update(p for p, _slugs in crr_grants._SLUG_GRANTS)
    # The link shortener's two permissions reached the officers who publish
    # for the department with that module, in their own revision.
    later_grants.update(
        _load_module(
            versions / "20261204_1827_d4e371e0032e_grant_links_permissions.py",
            "_links_grants",
        )._PERMISSIONS
    )
    # scheduling.assign reached the outreach manager, who fills the signup
    # sheets they open, in its own evidence-gated revision.
    later_grants.add(
        _load_module(
            versions
            / "20261212_0510_e14ad4643db8_grant_scheduling_assign_to_outreach_.py",
            "_outreach_assign_grant",
        )._PERMISSION
    )
    later_grants.add(
        _load_module(
            versions
            / "20261212_1610_b7d2f4a91c35_narrow_outreach_assignment_to_sheets.py",
            "_outreach_sheet_assign_grant",
        )._PERMISSION
    )
    for slug, expected in migration._PRIOR_DEFAULTS.items():
        current = set(DEFAULT_POSITIONS[slug]["permissions"]) - later_grants
        assert current == expected | {PERMISSION}, (
            f"{slug}'s registry grants no longer equal the migration's frozen "
            "snapshot plus the new permission. If this position's defaults "
            "changed on purpose, the backfill needs its own revision rather "
            "than an edit to the frozen one."
        )
