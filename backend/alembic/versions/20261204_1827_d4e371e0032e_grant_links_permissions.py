"""Grant the link shortener's permissions to the seeded officer positions.

``links.view`` and ``links.manage`` are new. ``DEFAULT_POSITIONS`` now grants
both to the Chief, Deputy Chief, Assistant Chief, President, Community
Outreach Manager and Communications Officer, but that only reaches departments
onboarded after this deploy: every existing installation keeps the permission
list its positions were seeded with (CLAUDE.md pitfall #23). This carries the
grants to the stored rows.

**Direction: adding, gated on each grant's own absence.** The rule in
``docs/rules/migrations.md`` is that an addition needs positive evidence the
row is an unrepaired seed, because an unconditional add would override a
department that removed the grant on purpose. No department can have removed
these: the permissions did not exist before this revision, so the position
editor could never have offered them. Their absence is therefore true of every
seeded row and says nothing about a department's choice. Only ``is_system``
rows are touched; a position a department created is theirs.

The grants open nothing until a department switches the Link Shortener module
on under Settings > Modules, which is off by default.

Idempotent: a row already carrying a grant keeps it once. The downgrade takes
both grants back off the same seeded rows; a department that granted one to
one of those positions deliberately after the upgrade loses it too, which is
the unavoidable cost of reversing a grant nothing distinguishes from the seed.

Revision ID: d4e371e0032e
Revises: 1aceddf708f9
Create Date: 2026-12-04 18:27:41.000000
"""

import json

import sqlalchemy as sa
from alembic import op

revision = "d4e371e0032e"
down_revision = "1aceddf708f9"
branch_labels = None
depends_on = None

_PERMISSIONS = ("links.view", "links.manage")

# Frozen at this revision, not imported: a migration must keep targeting the
# rows it was written for after the registry moves on.
_SLUGS = (
    "fire_chief",
    "deputy_chief",
    "assistant_chief",
    "president",
    "public_outreach",
    "communications_officer",
)

# The same grants keyed by slug: the shape the snapshot tests of earlier grant
# migrations read to learn what this revision adds after them.
_GRANTS = {slug: _PERMISSIONS for slug in _SLUGS}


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
    missing = [item for item in _PERMISSIONS if item not in permissions]
    if not missing:
        return None
    return permissions + missing


def _remove(permissions):
    if not any(item in permissions for item in _PERMISSIONS):
        return None
    return [item for item in permissions if item not in _PERMISSIONS]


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
