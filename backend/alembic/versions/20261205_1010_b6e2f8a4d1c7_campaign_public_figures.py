"""Fundraising campaigns: which figures the public website may show

Adds three switches to ``fundraising_campaigns``, all off:
``public_show_goal``, ``public_show_raised`` and ``public_show_progress``.
The department's public website reads them for a campaign marked for it.

Each column has a server default, so the campaigns already there need no
settling: every one of them shows no figure until somebody chooses one. The
existing ``public_page_enabled`` value on a campaign is left as it is; the
website's own switch, added off by the revision before this one, is what
keeps a campaign that already carries it from appearing on upgrade.

Each column is added only where it is absent, and the step is skipped where
the table does not exist (pitfall #26).

Downgrade drops the three columns and with them the choices made; the
campaigns themselves are untouched.

Revision ID: b6e2f8a4d1c7
Revises: a3d7e1c5f9b2
Create Date: 2026-12-05 10:10:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "b6e2f8a4d1c7"
down_revision: Union[str, None] = "a3d7e1c5f9b2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# A module constant, so the migration test can run it on a prefixed scratch
# table in the real database.
CAMPAIGNS = "fundraising_campaigns"

SWITCHES = ("public_show_goal", "public_show_raised", "public_show_progress")


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _present() -> set[str]:
    return {column["name"] for column in _inspector().get_columns(CAMPAIGNS)}


def upgrade() -> None:
    if not _inspector().has_table(CAMPAIGNS):
        return
    present = _present()
    for switch in SWITCHES:
        if switch not in present:
            op.add_column(
                CAMPAIGNS,
                sa.Column(switch, sa.Boolean(), nullable=False, server_default="0"),
            )


def downgrade() -> None:
    if not _inspector().has_table(CAMPAIGNS):
        return
    present = _present()
    for switch in SWITCHES:
        if switch in present:
            op.drop_column(CAMPAIGNS, switch)
