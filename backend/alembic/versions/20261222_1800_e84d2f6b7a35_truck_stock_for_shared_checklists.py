"""Per-truck stock for checklists several trucks share

Revision ID: e84d2f6b7a35
Revises: b63f0a9c4e17
Create Date: 2026-12-22 18:00:00.000000

Owner decision 2026-12-16 (EC2-49): a shared checklist tracks one running
quantity per truck. Adds ``check_item_truck_stock`` and
``check_item_deployed_lots.truck_stock_id``.

**Figures already on a shared checklist are kept but no longer read.** Its one
count, lots and restock report were written by whichever truck came last, and
nothing stored says which, so they cannot be given to a truck without
guessing. They stay on ``check_template_items`` and in
``check_item_deployed_lots`` with a NULL ``truck_stock_id``; each truck reads
as not counted until its next check. Checklists written for one apparatus are
untouched.

Each step runs only where it is missing, for a database ``create_all`` built.

The downgrade deletes the lots recorded per truck, then the column and table:
the old schema has no truck to file them under, and left behind with the
column gone they would all be added to the shared figure.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e84d2f6b7a35"
down_revision: Union[str, None] = "b63f0a9c4e17"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "check_item_truck_stock"
LOTS = "check_item_deployed_lots"
COLUMN = "truck_stock_id"
FOREIGN_KEY = "fk_check_item_deployed_lots_truck_stock"
INDEX = "ix_check_item_deployed_lots_truck_stock_id"


def _has_table(name: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(name)


def _lots_have_column() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(LOTS)
    return any(c["name"] == COLUMN for c in columns)


def upgrade() -> None:
    if not _has_table(TABLE) and _has_table("check_template_items"):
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
                "template_item_id",
                sa.String(36),
                sa.ForeignKey("check_template_items.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("apparatus_id", sa.String(36), nullable=False),
            sa.Column("quantity_on_truck", sa.Integer(), nullable=True),
            sa.Column("lot_number", sa.String(100), nullable=True),
            sa.Column("expiration_date", sa.Date(), nullable=True),
            sa.Column(
                "restock_needed", sa.Boolean(), nullable=False, server_default="0"
            ),
            sa.Column("restock_reported_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column(
                "restock_reported_by",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("restock_note", sa.Text(), nullable=True),
            sa.Column(
                "created_at", sa.DateTime(timezone=True), server_default=sa.func.now()
            ),
            sa.Column(
                "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()
            ),
            sa.UniqueConstraint(
                "template_item_id", "apparatus_id", name="uq_check_item_truck_stock"
            ),
        )
        op.create_index("ix_check_item_truck_stock_org", TABLE, ["organization_id"])
    if _has_table(LOTS) and _has_table(TABLE) and not _lots_have_column():
        op.add_column(LOTS, sa.Column(COLUMN, sa.String(36), nullable=True))
        op.create_index(INDEX, LOTS, [COLUMN])
        op.create_foreign_key(
            FOREIGN_KEY, LOTS, TABLE, [COLUMN], ["id"], ondelete="CASCADE"
        )


def downgrade() -> None:
    if _has_table(LOTS) and _lots_have_column():
        op.execute(sa.text(f"DELETE FROM {LOTS} WHERE {COLUMN} IS NOT NULL"))
        # Looked up rather than named: a database create_all built carries the
        # name MySQL gave the key.
        for key in sa.inspect(op.get_bind()).get_foreign_keys(LOTS):
            if key["constrained_columns"] == [COLUMN] and key["name"]:
                op.drop_constraint(key["name"], LOTS, type_="foreignkey")
        op.drop_index(INDEX, table_name=LOTS)
        op.drop_column(LOTS, COLUMN)
    op.execute(sa.text(f"DROP TABLE IF EXISTS {TABLE}"))
