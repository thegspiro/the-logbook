"""Inventory stock movements: a ledger of every on-hand count change

Revision ID: 7c1e5b92d0a4
Revises: 2d48f7a99f89
Create Date: 2026-12-22 16:00:00.000000

Adds ``inventory_stock_movements`` (owner decision 2026-12-16, INV2-12). See
``app/models/inventory_stock_movement.py`` for how it is filled.

Nothing is written for stock already on file: who counted it, and when, was
never recorded, and each count's first change states what it was before. The
table is created only when absent, for a database ``create_all`` built.

The downgrade drops the table and the recorded history with it. No count is
affected: the quantities live on the lots and items.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import mysql

# revision identifiers, used by Alembic.
revision: str = "7c1e5b92d0a4"
down_revision: Union[str, None] = "2d48f7a99f89"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "inventory_stock_movements"


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table(TABLE):
        return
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
            "item_id",
            sa.String(36),
            sa.ForeignKey("inventory_items.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("lot_id", sa.String(36), nullable=True),
        sa.Column("lot_number", sa.String(100), nullable=True),
        sa.Column("reason", sa.String(30), nullable=False),
        sa.Column("quantity_before", sa.Integer(), nullable=False),
        sa.Column("quantity_after", sa.Integer(), nullable=False),
        sa.Column(
            "member_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "actor_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("detail", sa.String(255), nullable=True),
        sa.Column(
            "moved_at",
            sa.DateTime(timezone=True).with_variant(
                mysql.DATETIME(fsp=6), "mysql", "mariadb"
            ),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_inventory_stock_movements_org_item_moved",
        TABLE,
        ["organization_id", "item_id", "moved_at"],
    )


def downgrade() -> None:
    op.execute(sa.text(f"DROP TABLE IF EXISTS {TABLE}"))
