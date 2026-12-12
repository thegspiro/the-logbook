"""Grant ``scheduling.assign`` to the seeded Community Outreach Manager.

Owner decision, 2026-12-12: the outreach manager fills the volunteer signup
sheets they open. A sheet is a shift, and seating or removing a member on a
shift is ``scheduling.assign``; ``events.manage`` opens the sheet and nothing
more. ``DEFAULT_POSITIONS`` now carries the grant, but that only reaches
departments onboarded after this deploy (CLAUDE.md pitfall #23). This carries
it to the stored rows.

The grant is not limited to signup sheets: it lets the holder assign members
on any shift, duty shifts included. That breadth is the decision recorded
above, not an accident of this migration.

**Direction: adding, gated on evidence.** ``docs/rules/migrations.md`` requires
an addition to rest on positive evidence that the row is still the position
the seed describes, because an administrator may edit a system position.
``scheduling.assign`` is an existing permission the position editor can emit,
so its absence proves nothing. The evidence is that the row still holds
``events.manage`` (or ``events.*``): a position that still manages events is
still the one that opens signup sheets. A row a department stripped of event
management is left alone. Only ``is_system`` rows are touched.

When the evidence is wrong, a department that edited this position, kept event
management and would not have wanted shift assignment gains it; an
administrator removes it on the positions screen.

Idempotent: a row already holding the grant, or ``scheduling.*``, is not
rewritten. The downgrade removes the grant from the same seeded rows; a
department that granted it to this position itself before the upgrade loses it
too, which is the unavoidable cost of reversing a grant nothing distinguishes
from the seed.

Revision ID: e14ad4643db8
Revises: 7c0e8d245cf9
Create Date: 2026-12-12 05:10:38.267590
"""

import json

import sqlalchemy as sa
from alembic import op

revision = "e14ad4643db8"
down_revision = "7c0e8d245cf9"
branch_labels = None
depends_on = None

_PERMISSION = "scheduling.assign"

# Frozen at this revision, not imported: a migration must keep targeting the
# rows it was written for after the registry moves on.
_SLUGS = ("public_outreach",)

# What a row must still hold for the grant to be added to it.
_EVIDENCE = frozenset({"events.manage", "events.*"})

# Grants that already cover the one being added.
_COVERING = frozenset({_PERMISSION, "scheduling.*", "*"})

# The same grant keyed by slug: the shape the snapshot tests of earlier grant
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


def _add(permissions):
    held = set(permissions)
    if held & _COVERING or not held & _EVIDENCE:
        return None
    return permissions + [_PERMISSION]


def _remove(permissions):
    if _PERMISSION not in permissions:
        return None
    return [item for item in permissions if item != _PERMISSION]


def upgrade() -> None:
    bind = op.get_bind()
    # Defensive only: ``positions`` is built by the migration chain (renamed
    # from ``roles`` in 20260805_0008), so it exists by the time this runs.
    if "positions" not in sa.inspect(bind).get_table_names():
        return
    _rewrite(bind, _add)


def downgrade() -> None:
    bind = op.get_bind()
    if "positions" not in sa.inspect(bind).get_table_names():
        return
    _rewrite(bind, _remove)
