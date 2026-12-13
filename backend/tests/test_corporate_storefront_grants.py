"""Every seeded position can reach the store.

The store is a member amenity, not an officer tool: whoever holds a position
can buy a job shirt. Thirteen corporate positions carried no storefront grant
at all, and the omission hid because permissions union across positions and
every operational rank grants the store — so it only bit a member whose *only*
position was one of these and who had no rank recorded.
"""

import importlib.util
from pathlib import Path

import pytest

from app.core.permissions import (
    DEFAULT_POSITIONS,
    LEGACY_PERMISSION_ALIASES,
    OPERATIONAL_RANKS,
)

# Current name -> the name a migration frozen before the rename would have
# written. Built from the alias map so it cannot fall out of step with it.
_RENAMED_SINCE: dict[str, str] = {
    new: legacy
    for legacy, replacements in LEGACY_PERMISSION_ALIASES.items()
    if not legacy.endswith(".*")
    for new in replacements
}


#: Grants added to a seeded position *after* this migration was written, and
#: carried to existing departments by a later migration of their own. They are
#: not drift: this snapshot has to keep matching the rows it will actually
#: meet, which is what a department's row looks like at revision
#: ``b3e8d1f45a27`` — before the later migration runs. Subtracting them here
#: keeps the drift check meaningful for everything else rather than freezing
#: the registry, which is what an unqualified equality would do.
#:
#: ``finance.approve`` / ``finance.configure_approvals`` reach the treasurer's
#: stored row through ``20260906_2141_ee7390dcdf47``.
_ADDED_SINCE: dict[str, set[str]] = {
    "treasurer": {"finance.approve", "finance.configure_approvals"},
    # 394600cbfae2 and d4e371e0032e, each with its own backfill.
    "communications_officer": {"suggestions.manage", "links.view", "links.manage"},
    # d4e371e0032e, and e14ad4643db8 as b7d2f4a91c35 narrowed it, each with
    # its own backfill.
    "public_outreach": {"links.view", "links.manage", "scheduling.assign_outreach"},
    # 84819ea78a79, with its own backfill.
    "training_officer": {"training.view_analytics"},
    # c588f525fdbb, with its own backfill: every holder of
    # prospective_members.view or .manage gains view_all.
    "membership_coordinator": {"prospective_members.view_all"},
    "secretary": {"prospective_members.view_all"},
    # 02c94bb742d6, with its own backfill.
    "historian": {"history.view", "history.manage", "history.publish"},
}


#: Later revisions that add a grant to every seeded position holding some
#: other grant (``_EVIDENCE_GRANTS``), to named slugs (``_SLUG_GRANTS``), or
#: both. What each adds to a position is derived from the revision's own pairs
#: so the subtraction below is exactly what that revision does.
_LATER_EVIDENCE_GRANT_REVISIONS = (
    "20261116_1602_3f8a1c6e2b94_apparatus_events_tables_and_grants.py",
    "20261122_1613_5c2e8a417d90_crr_activities_and_grants.py",
)


def _evidence_grants_added_since(slug: str, registry: set[str]) -> set[str]:
    added: set[str] = set()
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    for index, name in enumerate(_LATER_EVIDENCE_GRANT_REVISIONS):
        spec = importlib.util.spec_from_file_location(
            f"_later_evidence_grant_{index}", versions / name
        )
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        for permission, evidence in module._EVIDENCE_GRANTS:
            if registry & evidence:
                added.add(permission)
        for permission, slugs in getattr(module, "_SLUG_GRANTS", ()):
            if slug in slugs:
                added.add(permission)
    return added


def _as_frozen(permissions: set[str]) -> set[str]:
    """Spell *permissions* the way a migration older than the rename would.

    A migration's snapshot is frozen: it has to keep matching the rows it will
    actually meet, and this one runs before the equipment_check -> inventory
    rename, so the rows it reads still carry the old names (CLAUDE.md pitfall
    #20). Translating the live registry back is therefore the correct
    comparison — updating the snapshot to today's names would leave it matching
    nothing and turn the backfill into a silent no-op, which is the exact
    failure these tests exist to catch.
    """
    return {_RENAMED_SINCE.get(p, p) for p in permissions}


_MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20260826_0345_b3e8d1f45a27_grant_corporate_storefront_access.py"
)


def _load_migration():
    spec = importlib.util.spec_from_file_location("_corp_storefront", _MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _granted(slug: str) -> set[str]:
    permissions = set(DEFAULT_POSITIONS[slug]["permissions"])
    return {"*"} if "*" in permissions else permissions


class TestEverySeededPositionReachesTheStore:
    @pytest.mark.parametrize("slug", sorted(DEFAULT_POSITIONS))
    def test_position_can_browse_and_order(self, slug):
        permissions = _granted(slug)
        if "*" in permissions:
            return
        assert "storefront.view" in permissions, f"{slug} cannot open /store"
        # view without order is the worse dead end: browse, fill a cart, reach
        # checkout, then fail on submit.
        assert "storefront.order" in permissions, f"{slug} cannot submit an order"

    @pytest.mark.parametrize("rank", sorted(OPERATIONAL_RANKS))
    def test_every_rank_still_reaches_the_store(self, rank):
        defaults = set(OPERATIONAL_RANKS[rank]["default_permissions"])
        assert "storefront.view" in defaults
        assert "storefront.order" in defaults

    def test_managing_the_store_stays_restricted(self):
        # The admin console is catalog, pricing, other members' orders and
        # payment reconciliation — not something a grant sweep should widen.
        managers = {
            slug
            for slug in DEFAULT_POSITIONS
            if "storefront.manage" in _granted(slug) or "*" in _granted(slug)
        }
        assert managers == {
            "fire_chief",
            "deputy_chief",
            "assistant_chief",
            "it_manager",
            "president",
            "quartermaster",
            "apparatus_officer",
            "facilities_manager",
        }


class TestBackfillMirrorsTheRegistry:
    """The frozen snapshot is matched against real stored rows.

    A snapshot that has drifted matches nothing, which makes the backfill a
    no-op that still reports success — so the drift is what this checks.
    """

    def test_migration_file_exists(self):
        assert _MIGRATION.exists(), f"missing migration: {_MIGRATION.name}"

    def test_it_adds_browsing_but_never_management(self):
        assert _load_migration()._GRANTS == ("storefront.view", "storefront.order")

    @pytest.mark.parametrize(
        "slug",
        sorted(_load_migration()._PRIOR_DEFAULTS),
    )
    def test_snapshot_is_the_registry_set_minus_the_added_grants(self, slug):
        module = _load_migration()
        registry = _as_frozen(set(DEFAULT_POSITIONS[slug]["permissions"]))
        expected = (
            registry
            - set(module._GRANTS)
            - _ADDED_SINCE.get(slug, set())
            - _evidence_grants_added_since(slug, registry)
        )
        assert module._PRIOR_DEFAULTS[slug] == expected

    @pytest.mark.parametrize("slug", sorted(_ADDED_SINCE))
    def test_a_later_grant_is_recorded_rather_than_folded_into_the_snapshot(self, slug):
        """The exemption above must name a grant the registry actually holds.

        Otherwise it silently widens: a stale entry would subtract a permission
        the registry no longer has, and the equality would stop catching real
        drift for that position.
        """
        registry = _as_frozen(set(DEFAULT_POSITIONS[slug]["permissions"]))

        assert _ADDED_SINCE[slug] <= registry

    def test_snapshot_never_already_carries_a_grant(self):
        # If it did, a pristine row would never match and nothing would be
        # backfilled — the silent-no-op this guard exists to catch.
        module = _load_migration()
        for slug, prior in module._PRIOR_DEFAULTS.items():
            assert not (prior & set(module._GRANTS)), slug

    def test_downgrade_does_not_revoke(self):
        module = _load_migration()
        body = _MIGRATION.read_text()
        downgrade = body[body.index("def downgrade() -> None:") :]
        assert "UPDATE positions" not in downgrade
        assert module.downgrade() is None
