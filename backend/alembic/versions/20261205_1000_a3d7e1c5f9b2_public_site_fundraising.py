"""The public website: a fundraising goals switch

Adds ``show_fundraising`` to ``public_site_settings``, off. It lets the
Support page list the campaigns Fundraising has marked for the public
website; which campaigns, and which of their figures, is decided on each
campaign, which this revision does not touch.

The column has a server default, so the rows already there need no settling:
an existing website gains a switch that is off, and lists no campaign.

The column is added only where it is absent, and the step is skipped where
the table does not exist: a database ``create_all`` builds later gets the
column from the model (pitfall #26).

Downgrade drops the column: the Support page stops listing campaigns.
Nothing in Fundraising is changed either way.

Revision ID: a3d7e1c5f9b2
Revises: d4e371e0032e
Create Date: 2026-12-05 10:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "a3d7e1c5f9b2"
down_revision: Union[str, None] = "d4e371e0032e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# A module constant, so the migration test can run it on a prefixed scratch
# table in the real database.
SETTINGS = "public_site_settings"

SWITCH = "show_fundraising"


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _has_switch() -> bool:
    return SWITCH in {column["name"] for column in _inspector().get_columns(SETTINGS)}


def upgrade() -> None:
    if not _inspector().has_table(SETTINGS):
        return
    if not _has_switch():
        op.add_column(
            SETTINGS,
            sa.Column(SWITCH, sa.Boolean(), nullable=False, server_default="0"),
        )


def downgrade() -> None:
    if not _inspector().has_table(SETTINGS):
        return
    if _has_switch():
        op.drop_column(SETTINGS, SWITCH)
