"""Add the member's "no longer rides" box, and limit Life's training excuse to it

Owner decisions 2026-12-26:

- ``users.no_longer_rides``: an operational member who has stopped riding keeps
  their class (and their ballots) and is left out of shift signup. Every member
  already on file rides, so the column starts false.
- The Life tier's training exemption covers only members who do not ride. The
  shipped ladder now says so; a ladder already saved carries the old Life tier,
  which excused everyone on it, so that tier is given the new limit. Only a tier
  whose id is ``life`` and which excuses all training is changed: an exemption a
  department set up on a tier of its own stays as it was.

The downgrade drops the column and the limit, which puts back the earlier
"everyone on the tier" reading.

Revision ID: 3d8f5b27c914
Revises: c7d25e8f1a36
Create Date: 2026-12-26 20:00:00.000000

"""

import json
from typing import Any, Callable, Optional, Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "3d8f5b27c914"
down_revision: Union[str, None] = "c7d25e8f1a36"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

LIMIT = "training_exempt_non_riding_only"

organizations = sa.table(
    "organizations", sa.column("id", sa.String), sa.column("settings", sa.JSON)
)


def _has_column(table: str, column: str) -> bool:
    return column in {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def _limit(benefits: dict) -> bool:
    if benefits.get("training_exempt") is not True or LIMIT in benefits:
        return False
    benefits[LIMIT] = True
    return True


def _unlimit(benefits: dict) -> bool:
    return benefits.pop(LIMIT, None) is not None


def _each_tier(change: Callable[[dict], bool], only: Optional[str] = None) -> None:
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
        changed = False
        for tier in tiers:
            if not isinstance(tier, dict) or (only and tier.get("id") != only):
                continue
            benefits = tier.get("benefits")
            if isinstance(benefits, dict) and change(benefits):
                changed = True
        if changed:
            bind.execute(
                organizations.update()
                .where(organizations.c.id == org_id)
                .values(settings=loaded)
            )


def upgrade() -> None:
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    if "users" in tables and not _has_column("users", "no_longer_rides"):
        op.add_column(
            "users",
            sa.Column(
                "no_longer_rides", sa.Boolean(), nullable=False, server_default="0"
            ),
        )
    if "organizations" in tables:
        _each_tier(_limit, only="life")


def downgrade() -> None:
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    if "organizations" in tables:
        _each_tier(_unlimit)
    if "users" in tables and _has_column("users", "no_longer_rides"):
        op.drop_column("users", "no_longer_rides")
