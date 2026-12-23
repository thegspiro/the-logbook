"""Let the seeded Chief and President assign the other offices.

An officer can only assign a position whose every permission they hold. The
seeded Chief and President each lacked a few that other offices carry, so
assigning the Secretary, the Quartermaster, the Training Officer and others was
refused and raised a critical security alert. The owner decided on 2026-12-23
that both can assign every office except IT Manager and Treasurer.
``DEFAULT_POSITIONS`` carries the missing grants for departments onboarded
after this deploy; this carries them to the rows already stored (CLAUDE.md
pitfall #23).

**Direction: adding, gated on the row still assigning positions.** An addition
needs positive evidence that it is wanted
(``docs/rules/migrations.md``). These grants exist so that the office can hand
them on, so a row whose ``members.assign_positions`` has been removed is left
alone. When the gate is wrong, a department that kept position assignment but
took one of these grants away on purpose gets it back, and an administrator
removes it again on the positions screen. Only ``is_system`` rows are touched;
a position a department created is theirs.

Physicals Coordinator and, for the President, Youth Firesetter Interventionist
stay out of reach as well: the grants they need open medical screenings and
juvenile case records.

Idempotent: a row already carrying a grant keeps it once. The downgrade takes
the grants back off the same rows, including one a department had added by hand
before the upgrade, because nothing in the row tells the two apart.

Revision ID: 8e2d5c71a9f4
Revises: c6e80b4f1a97
Create Date: 2026-12-23 15:30:00.000000
"""

import json

import sqlalchemy as sa
from alembic import op

revision = "8e2d5c71a9f4"
down_revision = "c6e80b4f1a97"
branch_labels = None
depends_on = None

_ASSIGNS_POSITIONS = "members.assign_positions"

# Frozen at this revision, not imported: a migration must keep writing what it
# wrote the day it ran after the registry moves on.
_GRANTS = {
    "fire_chief": (
        "facilities.view",
        "reports.manage",
        "users.view_consents",
        "scheduling.assign_outreach",
        "history.view",
        "history.manage",
        "history.publish",
    ),
    "president": (
        "facilities.view_sensitive",
        "inventory.check_view",
        "users.view_consents",
        "scheduling.assign_outreach",
        "history.view",
        "history.manage",
        "history.publish",
    ),
}


def _load_permissions(raw):
    """Normalize JSON values returned by different database drivers."""
    if isinstance(raw, str):
        raw = json.loads(raw or "[]")
    return list(raw or [])


def _rewrite(bind, mutate) -> None:
    for slug, grants in _GRANTS.items():
        rows = bind.execute(
            sa.text(
                "SELECT id, permissions FROM positions "
                "WHERE slug = :slug AND is_system = :is_system"
            ),
            {"slug": slug, "is_system": True},
        ).fetchall()
        for row in rows:
            stored = _load_permissions(row.permissions)
            updated = mutate(stored, grants)
            if updated == stored:
                continue
            bind.execute(
                sa.text(
                    "UPDATE positions SET permissions = :permissions WHERE id = :id"
                ),
                {"permissions": json.dumps(updated), "id": row.id},
            )


def _add(permissions, grants):
    if _ASSIGNS_POSITIONS not in permissions:
        return permissions
    return permissions + [grant for grant in grants if grant not in permissions]


def _remove(permissions, grants):
    return [permission for permission in permissions if permission not in grants]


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
