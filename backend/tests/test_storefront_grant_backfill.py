"""The storefront backfill migration must mirror the permission registry.

``DEFAULT_POSITIONS`` is materialized into ``positions`` only at onboarding, so
a grant added to the registry afterwards reaches fresh installs and nobody
else. Migration ``a4f8c1b92d17`` writes the storefront grants onto the rows
already stored — and it carries a hand-transcribed copy of the registry's
slug-to-grant map, which is exactly the kind of copy that goes stale silently.

If this test fails, the registry and the migration disagree: either a position
gained or lost a storefront grant and the migration was not updated, or the
migration lists a slug the registry does not seed.
"""

import importlib.util
from pathlib import Path

import pytest

from app.core.permissions import DEFAULT_POSITIONS, LEGACY_PERMISSION_ALIASES

# Current name -> the spelling a migration frozen before the rename wrote.
# Derived from the alias map so it cannot fall out of step with it.
_RENAMED_SINCE: dict[str, str] = {
    new: legacy
    for legacy, replacements in LEGACY_PERMISSION_ALIASES.items()
    if not legacy.endswith(".*")
    for new in replacements
}

_MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20260825_1500_a4f8c1b92d17_backfill_storefront_member_grants.py"
)

_STOREFRONT_GRANTS = ("storefront.view", "storefront.order", "storefront.manage")

# Migrations that run *after* the backfill and take a permission back off some
# of the same slugs. See ``_pristine_registry_set``. Each one leaves today's
# registry one grant shorter than the row the backfill actually meets, so each
# has to be added back here rather than trimmed out of the frozen snapshot.
#
# The seeded permission is named here rather than read off the migration,
# because a migration may revoke more strings than the registry ever seeded:
# ``b6e4a0d17c93`` removes ``apparatus.manage`` and ``apparatus.*`` alongside
# ``apparatus.view`` to close the wildcard, and a pristine row carried only the
# last of those. The slug list still comes from the migration itself.
_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
_LATER_REVOCATIONS = (
    (
        _VERSIONS / "20260825_2015_a1f7c34e9b02_revoke_baseline_notifications_view.py",
        "notifications.view",
    ),
    (
        _VERSIONS
        / "20260826_1700_e4f5a6b7c8d9_revoke_regular_member_facilities_view.py",
        "facilities.view",
    ),
    (
        _VERSIONS / "20260827_1000_c7e2b9a41f83_revoke_officer_facilities_view.py",
        "facilities.view",
    ),
    (
        _VERSIONS / "20260905_1420_b6e4a0d17c93_revoke_baseline_apparatus_view.py",
        "apparatus.view",
    ),
)
# Later grant backfills, each exposing ``_SLUGS`` and ``_PERMISSION`` — or,
# for one that adds several grants, a ``_GRANTS`` map of slug to permissions,
# ``_EVIDENCE_GRANTS`` pairs, ``_SLUG_GRANTS`` pairs, or both of the last two.
_LATER_GRANTS = (
    _VERSIONS / "20260923_2219_394600cbfae2_grant_suggestions_manage.py",
    _VERSIONS / "20260930_0327_f73b449bdb8b_add_quartermaster_check_manage.py",
    _VERSIONS / "20261002_2303_5bed4c485d2f_grant_nfc_tag_writers.py",
    _VERSIONS / "20261004_1459_84819ea78a79_grant_training_view_analytics_to_.py",
    _VERSIONS / "20261007_2305_7db20aa49329_grant_finance_request_to_members.py",
    _VERSIONS / "20261011_2305_9e8b0b6f3fe8_grant_quartermaster_locations_create.py",
    _VERSIONS / "20261031_1200_c588f525fdbb_prospect_assignments_and_view_all.py",
    _VERSIONS / "20261031_2054_b65eaef983b9_grant_evaluation_setup_to_chief.py",
    _VERSIONS / "20261101_1930_1476abf56dd3_grant_evaluation_conduct_to_chief.py",
    _VERSIONS / "20261102_0500_857291750c67_evaluation_deletion.py",
    _VERSIONS / "20261116_1602_3f8a1c6e2b94_apparatus_events_tables_and_grants.py",
    _VERSIONS / "20261122_1613_5c2e8a417d90_crr_activities_and_grants.py",
    _VERSIONS / "20261129_1500_7e4b1c9d2a63_youth_firesetter_cases.py",
    _VERSIONS / "20261204_1827_d4e371e0032e_grant_links_permissions.py",
    _VERSIONS / "20261212_0510_e14ad4643db8_grant_scheduling_assign_to_outreach_.py",
    _VERSIONS / "20261212_1610_b7d2f4a91c35_narrow_outreach_assignment_to_sheets.py",
    _VERSIONS / "20261222_1700_8b2f6d1e94a7_screening_due_rules.py",
    _VERSIONS / "20261223_1530_8e2d5c71a9f4_chief_and_president_assign_offices.py",
    _VERSIONS / "20261227_1700_a5d17c3e9f42_staffing_holds.py",
)


def _load_module(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _load_migration():
    return _load_module(_MIGRATION, "_backfill_storefront")


def _pristine_registry_set(slug: str) -> set[str]:
    """The registry as the backfill meets it, not as it stands today.

    ``_PRIOR_DEFAULTS`` freezes what a pristine pre-storefront row looks like
    at the point ``a4f8c1b92d17`` runs, and it is matched against real stored
    rows — so it must keep describing them exactly. ``a1f7c34e9b02`` and
    ``e4f5a6b7c8d9`` run later in the chain and revoke ``notifications.view``
    and ``facilities.view`` from some of the same slugs, which leaves today's
    registry short of the row the backfill actually encounters. Add them back
    rather than editing the frozen snapshot: the snapshot is right, and
    trimming it to match a registry that moved on afterwards is what would stop
    it matching a pristine row and quietly turn the backfill into a no-op that
    still reports success.

    A permission *rename* lands here for the same reason. ``ff8076f4987a``
    renames ``equipment_check.*`` to ``inventory.check_*`` and also runs later
    in the chain, so the rows this backfill meets still carry the old spelling.
    The names are translated back rather than the snapshot being respelled.
    """
    permissions = set(DEFAULT_POSITIONS[slug].get("permissions") or [])
    # The mirror case: a grant added later in the chain, with its own
    # backfill, is not on the row this backfill meets. Undone before the
    # revocations, which are all older: the Chief lost ``facilities.view`` in
    # August and got it back in December.
    for index, path in enumerate(_LATER_GRANTS):
        grant = _load_module(path, f"_later_grant_{index}")
        if hasattr(grant, "_GRANTS"):
            permissions.difference_update(grant._GRANTS.get(slug, ()))
        elif hasattr(grant, "_EVIDENCE_GRANTS"):
            # Several grants, each gated on its own evidence in the row.
            for permission, evidence in grant._EVIDENCE_GRANTS:
                if permissions & evidence:
                    permissions.discard(permission)
        elif hasattr(grant, "_EVIDENCE"):
            # Gated on what the row holds rather than on its slug.
            if permissions & grant._EVIDENCE:
                permissions.discard(grant._PERMISSION)
        elif slug in grant._SLUGS:
            permissions.discard(grant._PERMISSION)
        # Not an alternative to the shapes above: a migration may grant by
        # evidence and by slug at once, as 5c2e8a417d90 does.
        for permission, slugs in getattr(grant, "_SLUG_GRANTS", ()):
            if slug in slugs:
                permissions.discard(permission)
    for index, (path, permission) in enumerate(_LATER_REVOCATIONS):
        revocation = _load_module(path, f"_later_revocation_{index}")
        if slug in revocation._SLUGS:
            permissions.add(permission)
    return {_RENAMED_SINCE.get(p, p) for p in permissions}


def _registry_grants(slug: str) -> tuple[str, ...]:
    permissions = DEFAULT_POSITIONS[slug].get("permissions") or []
    return tuple(g for g in _STOREFRONT_GRANTS if g in permissions)


# A migration that runs *after* this backfill and gives the storefront grants
# to thirteen more positions. Those slugs belong to it, not to this one.
_LATER_CORPORATE_GRANT = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20260826_0345_b3e8d1f45a27_grant_corporate_storefront_access.py"
)


def _granted_later() -> set[str]:
    """Slugs whose storefront grants arrive in a later revision."""
    return set(_load_module(_LATER_CORPORATE_GRANT, "_corp_storefront")._PRIOR_DEFAULTS)


#: Registered after this migration was written, and with nothing for it to
#: repair. The rule this module enforces — a seeded position holding the
#: storefront grants must be backfilled, or existing departments are left
#: without what fresh installs get — rests on the row having come from the
#: seed. ``emt`` never did: until 2026-09-05 the registry had no EMT position,
#: so every stored EMT row was written by the onboarding editor's create
#: branch, and ``expand_module_checkboxes`` emits ``storefront.order``
#: alongside ``storefront.view`` for a ticked View box
#: (``_VIEW_IMPLIED_PERMISSIONS``). Those rows already hold both grants. A
#: position registered later that *would* be seeded belongs in a backfill of
#: its own, not in this frozen one (CLAUDE.md pitfall #20).
#:
#: ``assistant_membership_coordinator`` (2026-09-24) is that case: revision
#: ``43e9df281412`` creates it on existing departments with the storefront
#: grants already in place, so there is no stored row missing them.
#: ``compliance_officer`` (2026-09-24) likewise, by revision ``3c918c06466d``.
#: The four seeded committees (2026-10-29) likewise, by revision
#: ``d8f1a4c27b93``, which inserts each with a copy of the baseline list.
#: ``youth_firesetter_interventionist`` (2026-11-29) likewise, by revision
#: ``7e4b1c9d2a63``, and ``physicals_coordinator`` (2026-12-21) by revision
#: ``5d1a7c93e0b4``. The two administrative aides (2026-12-28) likewise, by
#: revision ``3f9b6d20c8e7``.
_REGISTERED_AFTER_THIS_MIGRATION = frozenset(
    {
        "youth_firesetter_interventionist",
        "physicals_coordinator",
        "chief_administrative_aide",
        "president_administrative_aide",
        "emt",
        "assistant_membership_coordinator",
        "compliance_officer",
        "community_outreach_team",
        "history_committee",
        "fundraising_committee",
        "membership_committee",
    }
)


def _seeded_slugs_with_storefront() -> set[str]:
    later = _granted_later()
    return {
        slug
        for slug, entry in DEFAULT_POSITIONS.items()
        if slug not in later and slug not in _REGISTERED_AFTER_THIS_MIGRATION
        # A wildcard position already covers every storefront grant, so the
        # migration deliberately leaves it out rather than cluttering it.
        and "*" not in (entry.get("permissions") or []) and _registry_grants(slug)
    }


def test_migration_file_exists():
    assert _MIGRATION.exists(), f"missing migration: {_MIGRATION.name}"


def test_backfill_covers_every_position_the_registry_seeds():
    backfill = _load_migration()._BACKFILL
    assert set(backfill) == _seeded_slugs_with_storefront()


@pytest.mark.parametrize("slug", sorted(_seeded_slugs_with_storefront()))
def test_backfill_grants_match_the_registry(slug):
    backfill = _load_migration()._BACKFILL
    assert backfill[slug] == _registry_grants(slug)


def test_wildcard_positions_are_left_out():
    backfill = _load_migration()._BACKFILL
    for slug, entry in DEFAULT_POSITIONS.items():
        if "*" in (entry.get("permissions") or []):
            assert slug not in backfill


def test_plain_member_is_backfilled_with_browsing_but_not_management():
    backfill = _load_migration()._BACKFILL
    assert backfill["member"] == ("storefront.view", "storefront.order")


class TestFrozenPriorDefaults:
    """The snapshot must describe a pristine row at the moment this runs.

    ``_PRIOR_DEFAULTS`` is frozen rather than imported, so it can drift from
    the registry silently — and a drifted snapshot matches nothing, which makes
    the backfill a no-op that still reports success. These assertions are the
    thing that notices.
    """

    def test_snapshot_covers_exactly_the_backfilled_slugs(self):
        module = _load_migration()
        assert set(module._PRIOR_DEFAULTS) == set(module._BACKFILL)

    @pytest.mark.parametrize("slug", sorted(_seeded_slugs_with_storefront()))
    def test_snapshot_is_the_registry_set_minus_the_added_grants(self, slug):
        module = _load_migration()
        registry = _pristine_registry_set(slug)
        assert module._PRIOR_DEFAULTS[slug] == registry - set(module._BACKFILL[slug])

    def test_the_snapshot_never_already_carries_a_grant(self):
        # If it did, a pristine row would never match and nothing would be
        # backfilled — the silent-no-op failure this guard exists to catch.
        module = _load_migration()
        for slug, grants in module._BACKFILL.items():
            assert not (module._PRIOR_DEFAULTS[slug] & set(grants)), slug
