"""Seed the Physicals Coordinator position onto existing departments.

Owner request of 2026-12-21. Until now no seeded position held a
``medical_screening`` permission, so only the IT Manager (through ``*``) could
open Medical Screening until a department built a position for it.

Every organization without a position under the ``physicals_coordinator`` slug
gets one, carrying a copy of the baseline ``member`` permissions plus the three
``medical_screening`` permissions. Nobody is assigned to it: these are health
records, so the department chooses who holds it. A department that already made
a position under that slug keeps its own, untouched. No other position gains a
grant.

The registry alone reaches only departments onboarded later (pitfall #23). The
wording and permissions are inlined rather than imported (pitfall #20), and
every step is guarded, so a second run changes nothing.

The downgrade removes the seeded position only where nobody holds it. The
permissions existed before this revision, so no grant is revoked.

Revision ID: 5d1a7c93e0b4
Revises: 58196fa56cd7
Create Date: 2026-12-21 22:45:00.000000
"""

import json
from typing import Sequence, Union
from uuid import uuid4

import sqlalchemy as sa
from alembic import op

revision: str = "5d1a7c93e0b4"
down_revision: Union[str, Sequence[str], None] = "58196fa56cd7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_POSITION_SLUG = "physicals_coordinator"
_POSITION_NAME = "Physicals Coordinator"
_POSITION_DESCRIPTION = "Books physicals, records results and tracks medical clearance"

_PERMISSIONS = [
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
    # What the office is for.
    "medical_screening.view",
    "medical_screening.view_details",
    "medical_screening.manage",
]


def _has_table(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def _seed_position(bind) -> None:
    org_ids = [row[0] for row in bind.execute(sa.text("SELECT id FROM organizations"))]
    having = {
        row[0]
        for row in bind.execute(
            sa.text("SELECT organization_id FROM positions WHERE slug = :slug"),
            {"slug": _POSITION_SLUG},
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
                "name": _POSITION_NAME,
                "slug": _POSITION_SLUG,
                "description": _POSITION_DESCRIPTION,
                "permissions": json.dumps(_PERMISSIONS),
                "is_system": True,
                "priority": 55,
                "kind": "office",
            },
        )


def _remove_unheld_position(bind) -> None:
    bind.execute(
        sa.text(
            "DELETE FROM positions WHERE is_system = :is_system AND slug = :slug "
            "AND id NOT IN (SELECT position_id FROM user_positions)"
        ),
        {"is_system": True, "slug": _POSITION_SLUG},
    )


def upgrade() -> None:
    if _has_table("organizations") and _has_table("positions"):
        _seed_position(op.get_bind())


def downgrade() -> None:
    if _has_table("positions") and _has_table("user_positions"):
        _remove_unheld_position(op.get_bind())
