"""Add users.dashboard_work, a member's own "Your work" layout.

The dashboard now shows each member what is waiting on them because of the
positions they hold, grouped by area. A member can reorder the areas and hide
some. This column stores that choice on their account so it follows them to
every device.

Stored shape is ``{"areas": [{"id", "visible"}]}``, written only as a whole by
``PUT /dashboard/work-layout``. NULL means the member has never chosen and
their positions decide the order, so there is nothing to backfill.

**Reversible.** The downgrade drops the column, and a member who had chosen
returns to the order their positions give them.

Revision ID: d7b3f05c9e18
Revises: a91c5e7d2b48
Create Date: 2026-12-26 07:20:00.000000
"""

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "d7b3f05c9e18"
down_revision = "a91c5e7d2b48"
branch_labels = None
depends_on = None


def _has_column() -> bool | None:
    """Whether the column is there, or ``None`` when ``users`` itself is not."""
    inspector = sa.inspect(op.get_bind())
    if "users" not in inspector.get_table_names():
        return None
    return "dashboard_work" in {c["name"] for c in inspector.get_columns("users")}


def upgrade() -> None:
    if _has_column() is False:
        op.add_column("users", sa.Column("dashboard_work", sa.JSON(), nullable=True))


def downgrade() -> None:
    if _has_column():
        op.drop_column("users", "dashboard_work")
