"""Let a tier wait for an officer to confirm it, and remember "Not now"

Owner decision 2026-12-26: each tier is reached automatically or once an officer
confirms it, and Life is confirmed by default.

- ``membership_tier_deferrals`` holds the members an officer set aside, one row
  per member and tier, so they leave the waiting list until someone looks again.
- A saved ladder's ``life`` tier is marked as needing confirmation. Life was
  granted by the monthly job with nobody asked, so a saved ladder that does not
  say otherwise gets the new default. Other tiers stay automatic.

The downgrade drops the table, and with it who was set aside, and removes the
setting from every tier.

Revision ID: b6e1a94d7c30
Revises: 3d8f5b27c914
Create Date: 2026-12-26 21:00:00.000000

"""

import json
from typing import Any, Callable, Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b6e1a94d7c30"
down_revision: Union[str, None] = "3d8f5b27c914"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "membership_tier_deferrals"
SETTING = "requires_confirmation"

organizations = sa.table(
    "organizations", sa.column("id", sa.String), sa.column("settings", sa.JSON)
)


def _confirm_life(tier: dict) -> bool:
    if tier.get("id") != "life" or SETTING in tier:
        return False
    tier[SETTING] = True
    return True


def _forget(tier: dict) -> bool:
    return tier.pop(SETTING, None) is not None


def _each_tier(change: Callable[[dict], bool]) -> None:
    bind = op.get_bind()
    for org_id, settings in bind.execute(
        sa.select(organizations.c.id, organizations.c.settings)
    ).all():
        # Free-form JSON: anything that is not a saved ladder is left alone.
        loaded: Any = json.loads(settings) if isinstance(settings, str) else settings
        section = loaded.get("membership_tiers") if isinstance(loaded, dict) else None
        tiers = section.get("tiers") if isinstance(section, dict) else None
        if not isinstance(tiers, list):
            continue
        # A list, not any(): every tier has to be visited.
        if any([change(tier) for tier in tiers if isinstance(tier, dict)]):
            bind.execute(
                organizations.update()
                .where(organizations.c.id == org_id)
                .values(settings=loaded)
            )


def upgrade() -> None:
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    # The two parents exist on every real database; an empty one builds this
    # table from the models instead.
    if TABLE not in tables and {"organizations", "users"} <= tables:
        op.create_table(
            TABLE,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey("organizations.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "user_id",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("tier_id", sa.String(50), nullable=False),
            sa.Column("note", sa.String(500), nullable=True),
            sa.Column(
                "deferred_by",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("deferred_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint(
                "user_id", "tier_id", name="uq_membership_tier_deferral_member_tier"
            ),
        )
        op.create_index(f"ix_{TABLE}_organization_id", TABLE, ["organization_id"])
    if "organizations" in tables:
        _each_tier(_confirm_life)


def downgrade() -> None:
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    if "organizations" in tables:
        _each_tier(_forget)
    if TABLE in tables:
        op.drop_table(TABLE)
