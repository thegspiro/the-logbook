"""Narrow the Community Outreach Manager's assignment grant to signup sheets.

Owner decision, 2026-12-12: the outreach manager fills the volunteer signup
sheets they open and must not be able to change who is on a duty shift.
Revision ``e14ad4643db8`` gave the seeded position ``scheduling.assign``, which
reaches every shift. This replaces it with ``scheduling.assign_outreach``,
which the scheduling endpoints honour only where ``Shift.is_outreach`` is set.
``DEFAULT_POSITIONS`` carries the same change for departments onboarded after
this deploy (CLAUDE.md pitfall #23); ``e14ad4643db8`` is frozen, so the delta
is this child revision.

**Direction: revoking, unconditional; adding, gated on evidence.**
``docs/rules/migrations.md`` makes a revocation unconditional, because nothing
in a row tells a grant the seed wrote from one an administrator added, and
leaving ``scheduling.assign`` on an unrecognized row leaves the outreach
manager able to rewrite duty rosters. Every ``is_system`` ``public_outreach``
row holding ``scheduling.assign`` loses it. When that is wrong, a department
that gave this position shift assignment on purpose loses it, and an
administrator re-adds it on the positions screen.

The sheet-only grant is then added to a row that either held
``scheduling.assign`` (it is strictly narrower than what the row had) or still
holds ``events.manage`` / ``events.*`` — the same evidence ``e14ad4643db8``
used that the row is still the position that opens signup sheets. A row
already covered by ``scheduling.*`` or ``*`` is left as it is: the wildcard
grants both, and it is an administrator's choice, not the seed's.

Idempotent: a second run finds no ``scheduling.assign`` to remove and the
sheet-only grant already present.

The downgrade restores what ``e14ad4643db8`` left: a row holding the sheet-only
grant gets ``scheduling.assign`` back in its place. A row a department gave the
sheet-only grant to itself is widened by that too, which is the unavoidable
cost of reversing a grant nothing distinguishes from the seed.

Revision ID: b7d2f4a91c35
Revises: 99c298b044c6
Create Date: 2026-12-12 16:10:00.000000
"""

import json

import sqlalchemy as sa
from alembic import op

revision = "b7d2f4a91c35"
down_revision = "99c298b044c6"
branch_labels = None
depends_on = None

_REVOKED = "scheduling.assign"
_PERMISSION = "scheduling.assign_outreach"

# Frozen at this revision, not imported: a migration must keep targeting the
# rows it was written for after the registry moves on.
_SLUGS = ("public_outreach",)

# What a row that never held the revoked grant must still hold for the
# sheet-only grant to be added to it.
_EVIDENCE = frozenset({"events.manage", "events.*"})

# Grants that already cover both, and that the seed never wrote.
_WILDCARDS = frozenset({"scheduling.*", "*"})

# The grant keyed by slug: the shape the snapshot tests of earlier grant
# migrations read to learn what this revision adds after them.
_GRANTS = {slug: (_PERMISSION,) for slug in _SLUGS}


def _load_permissions(raw):
    """Normalize JSON values returned by different database drivers."""
    if isinstance(raw, str):
        raw = json.loads(raw or "[]")
    return list(raw or [])


def _rewrite(bind, mutate) -> None:
    for slug in _SLUGS:
        rows = bind.execute(
            sa.text(
                "SELECT id, permissions FROM positions "
                "WHERE slug = :slug AND is_system = :is_system"
            ),
            {"slug": slug, "is_system": True},
        ).fetchall()
        for row in rows:
            updated = mutate(_load_permissions(row.permissions))
            if updated is None:
                continue
            bind.execute(
                sa.text(
                    "UPDATE positions SET permissions = :permissions WHERE id = :id"
                ),
                {"permissions": json.dumps(updated), "id": row.id},
            )


def _narrow(permissions):
    held = set(permissions)
    had_assign = _REVOKED in held
    kept = [item for item in permissions if item != _REVOKED]
    wants_sheet_grant = (
        _PERMISSION not in held
        and not held & _WILDCARDS
        and (had_assign or bool(held & _EVIDENCE))
    )
    if wants_sheet_grant:
        kept.append(_PERMISSION)
    if kept == permissions:
        return None
    return kept


def _widen(permissions):
    if _PERMISSION not in permissions:
        return None
    restored = [item for item in permissions if item != _PERMISSION]
    if _REVOKED not in restored:
        restored.append(_REVOKED)
    return restored


def upgrade() -> None:
    bind = op.get_bind()
    # Defensive only: ``positions`` is built by the migration chain (renamed
    # from ``roles`` in 20260805_0008), so it exists by the time this runs.
    if "positions" not in sa.inspect(bind).get_table_names():
        return
    _rewrite(bind, _narrow)


def downgrade() -> None:
    bind = op.get_bind()
    if "positions" not in sa.inspect(bind).get_table_names():
        return
    _rewrite(bind, _widen)
