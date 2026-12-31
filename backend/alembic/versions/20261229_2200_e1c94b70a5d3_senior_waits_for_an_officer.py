"""Senior waits for an officer, as Life does

Owner decision 2026-12-27: the app may propose Senior, and an officer confirms
it. Life has worked that way since b6e1a94d7c30; a saved ladder's ``senior`` tier
follows it here. Saving a ladder writes every setting out, so one that says
"automatic" cannot be told apart from one nobody looked at, and both are changed.
A department that wants Senior automatic clears the box again.

Tiers may also ask for hours and calls from this release. Those are optional
keys in the same JSON, so no saved ladder needs them added.

The downgrade returns Senior to automatic and removes the hours and calls a
department set, which the earlier release would not honour.

Revision ID: e1c94b70a5d3
Revises: d6f18b3a7c42
Create Date: 2026-12-29 22:00:00.000000

"""

import json
from typing import Any, Callable, Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e1c94b70a5d3"
down_revision: Union[str, None] = "d6f18b3a7c42"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CONFIRMED = "requires_confirmation"
ADDED = ("hours_required", "calls_required", "criteria_match")

organizations = sa.table(
    "organizations", sa.column("id", sa.String), sa.column("settings", sa.JSON)
)


def _confirm_senior(tier: dict) -> bool:
    if tier.get("id") != "senior" or tier.get(CONFIRMED) is True:
        return False
    tier[CONFIRMED] = True
    return True


def _as_before(tier: dict) -> bool:
    before = dict(tier)
    for key in ADDED:
        tier.pop(key, None)
    if tier.get("id") == "senior":
        tier[CONFIRMED] = False
    return tier != before


def _each_tier(change: Callable[[dict], bool]) -> None:
    bind = op.get_bind()
    if "organizations" not in sa.inspect(bind).get_table_names():
        return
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
    _each_tier(_confirm_senior)


def downgrade() -> None:
    _each_tier(_as_before)
