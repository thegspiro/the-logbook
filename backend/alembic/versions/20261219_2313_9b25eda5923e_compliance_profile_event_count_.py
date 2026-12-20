"""Add event_count_requirements to compliance_profiles

A compliance profile can now require members to check in to a number of
events of chosen types each period ("3 community outreach events a year",
owner decisions 2026-12-19). The column is nullable and every existing row
reads as "no event count requirements", so no backfill is needed.

Both steps are guarded so the migration can run twice, and so a database
where ``create_all`` already built the column from the model is left as is.

Revision ID: 9b25eda5923e
Revises: db6514b2f757
Create Date: 2026-12-19 23:13:46.244796

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "9b25eda5923e"
down_revision: Union[str, None] = "db6514b2f757"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "compliance_profiles"
COLUMN = "event_count_requirements"


def _has_column() -> bool:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(TABLE):
        return False
    return COLUMN in {c["name"] for c in inspector.get_columns(TABLE)}


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(TABLE) or _has_column():
        return
    op.add_column(
        TABLE,
        sa.Column(
            COLUMN,
            sa.JSON(),
            nullable=True,
            comment=(
                "List of {id, name, event_types, custom_categories, "
                "required_count, period, period_start_month, period_start_day, "
                "proration, proration_percent} objects: events of those kinds a "
                "member must check in to per period."
            ),
        ),
    )


def downgrade() -> None:
    if _has_column():
        op.drop_column(TABLE, COLUMN)
