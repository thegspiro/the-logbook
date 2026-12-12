"""Add the waiting list for full volunteer signup sheets.

Creates ``shift_waitlist_entries``: one row per member waiting for a role on a
signup sheet (owner decision, 2026-12-12). A row is deleted when the member is
seated or leaves the list, so the table only ever holds people still waiting.

The table is new, so the step is guarded on its absence: a fresh install that
already ran ``create_all`` (``main.py``'s fast path) has it, and the migration
must then be a no-op rather than fail on a duplicate. Nothing existing is
altered, so there are no rows to settle.

The downgrade drops the table, and with it every member's place in line. No
seat is affected: a waiting member holds none.

Revision ID: 99c298b044c6
Revises: 7c0e8d245cf9
Create Date: 2026-12-12 05:28:00.000000
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import mysql

revision = "99c298b044c6"
down_revision = "7c0e8d245cf9"
branch_labels = None
depends_on = None


def _has_table(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if _has_table("shift_waitlist_entries"):
        return
    op.create_table(
        "shift_waitlist_entries",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("organization_id", sa.String(36), nullable=False),
        sa.Column("shift_id", sa.String(36), nullable=False),
        sa.Column("user_id", sa.String(36), nullable=False),
        sa.Column("outreach_role", sa.String(100), nullable=False),
        # To the microsecond: this is the order of the line.
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
        ),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["shift_id"], ["shifts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("shift_id", "user_id", name="uq_shift_waitlist_shift_user"),
    )
    op.create_index(
        "idx_shift_waitlist_org", "shift_waitlist_entries", ["organization_id"]
    )
    op.create_index("idx_shift_waitlist_user", "shift_waitlist_entries", ["user_id"])


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS shift_waitlist_entries")
