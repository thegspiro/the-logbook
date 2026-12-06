"""Fundraising: what the public website may say about a campaign's donors

Adds ``fundraising_campaigns.public_donor_display`` ("off", "count" or
"names"; default "off") and, on ``donations``, ``public_name`` and
``public_name_decision``, which record the name somebody reviewed for the
public website and what they decided.

Existing rows need no settling. The campaign column has a server default of
"off", so every campaign already there says nothing about its donors. The
two donation columns are nullable and start empty, which reads as "not yet
reviewed": no name recorded before this revision can reach the public
website until somebody approves it.

Each column is added only where it is absent, and a table that does not
exist is skipped (pitfall #26).

Downgrade drops the three columns and with them every choice and every
review decision; campaigns and donations are otherwise untouched.

Revision ID: c9f4b7e2a6d3
Revises: c9558088051d
Create Date: 2026-12-05 11:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c9f4b7e2a6d3"
down_revision: Union[str, None] = "c9558088051d"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Module constants, so the migration test can run it on prefixed scratch
# tables in the real database.
CAMPAIGNS = "fundraising_campaigns"
DONATIONS = "donations"

DISPLAY = "public_donor_display"
REVIEW_COLUMNS = (("public_name", 255), ("public_name_decision", 10))


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _present(table: str) -> set[str]:
    return {column["name"] for column in _inspector().get_columns(table)}


def upgrade() -> None:
    inspector = _inspector()
    if inspector.has_table(CAMPAIGNS) and DISPLAY not in _present(CAMPAIGNS):
        op.add_column(
            CAMPAIGNS,
            sa.Column(DISPLAY, sa.String(10), nullable=False, server_default="off"),
        )
    if inspector.has_table(DONATIONS):
        present = _present(DONATIONS)
        for name, length in REVIEW_COLUMNS:
            if name not in present:
                op.add_column(
                    DONATIONS, sa.Column(name, sa.String(length), nullable=True)
                )


def downgrade() -> None:
    inspector = _inspector()
    if inspector.has_table(CAMPAIGNS) and DISPLAY in _present(CAMPAIGNS):
        op.drop_column(CAMPAIGNS, DISPLAY)
    if inspector.has_table(DONATIONS):
        present = _present(DONATIONS)
        for name, _length in REVIEW_COLUMNS:
            if name in present:
                op.drop_column(DONATIONS, name)
