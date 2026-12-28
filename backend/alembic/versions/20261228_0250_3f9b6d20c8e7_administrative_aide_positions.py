"""Seed the Chief's and the President's administrative aide positions.

Owner decision of 2026-12-28. Every organization without a position under the
slug ``chief_administrative_aide`` or ``president_administrative_aide`` gets
it, carrying a copy of the baseline ``member`` permissions plus the aide's
office work and read-only oversight. Nobody is assigned to either. A department
that already made a position under one of those slugs, or with the same name,
keeps its own, untouched, and no other position gains a grant.

The registry alone reaches only departments onboarded later (pitfall #23). The
wording and permissions are inlined rather than imported (pitfall #20), and
every step is guarded, so a second run changes nothing.

The downgrade keeps the positions, as 5d1a7c93e0b4 does and for its reason: the
previous release already knows every permission in them, and an org chart seat
or a restricted event may name one before anyone holds it.

Revision ID: 3f9b6d20c8e7
Revises: 87d438b7c5da
Create Date: 2026-12-28 02:50:00.000000
"""

import json
from typing import Sequence, Union
from uuid import uuid4

import sqlalchemy as sa
from alembic import op

revision: str = "3f9b6d20c8e7"
down_revision: Union[str, Sequence[str], None] = "87d438b7c5da"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_OFFICE_WORK = [
    # The baseline `member` permissions as of this revision (pitfall #20).
    "members.view",
    "organization.view",
    "training.view",
    "scheduling.view",
    "scheduling.swap",
    "inventory.check_submit",
    "inventory.view",
    "storefront.view",
    "storefront.order",
    "meetings.view",
    "elections.view",
    "events.view",
    "apparatus_events.signup",
    "forms.view",
    "minutes.view",
    "documents.view",
    "locations.view",
    "finance.request",
    # What an aide is for.
    "users.view",
    "users.view_contact",
    "events.manage",
    "crr.record",
    "meetings.manage",
    "minutes.manage",
    "documents.manage",
    "forms.manage",
    "reports.view",
    "compliance.view",
]

# (slug, name, description, permissions)
_POSITIONS = [
    (
        "chief_administrative_aide",
        "Administrative Aide to the Chief",
        "Handles the Chief's office work; not an operational position",
        [*_OFFICE_WORK, "apparatus.view", "facilities.view"],
    ),
    (
        "president_administrative_aide",
        "Administrative Aide to the President",
        "Handles the President's office work; not an operational position",
        _OFFICE_WORK,
    ),
]


def _has_table(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def _seed_positions(bind) -> None:
    org_ids = [row[0] for row in bind.execute(sa.text("SELECT id FROM organizations"))]
    for slug, name, description, permissions in _POSITIONS:
        # The name counts as well as the slug: the positions screen refuses two
        # of one name, and the member import finds a position by its name.
        having = {
            row[0]
            for row in bind.execute(
                sa.text(
                    "SELECT organization_id FROM positions "
                    "WHERE slug = :slug OR LOWER(TRIM(name)) = :name"
                ),
                {"slug": slug, "name": name.lower()},
            )
        }
        for org_id in org_ids:
            if org_id in having:
                continue
            bind.execute(
                sa.text(
                    "INSERT INTO positions (id, organization_id, name, slug, "
                    "description, permissions, is_system, priority, kind) "
                    "VALUES (:id, :organization_id, :name, :slug, "
                    ":description, :permissions, :is_system, :priority, :kind)"
                ),
                {
                    "id": str(uuid4()),
                    "organization_id": org_id,
                    "name": name,
                    "slug": slug,
                    "description": description,
                    "permissions": json.dumps(permissions),
                    "is_system": True,
                    "priority": 55,
                    "kind": "office",
                },
            )


def upgrade() -> None:
    if _has_table("organizations") and _has_table("positions"):
        _seed_positions(op.get_bind())


def downgrade() -> None:
    # Deliberately does nothing: see the docstring for why the positions stay.
    return None
