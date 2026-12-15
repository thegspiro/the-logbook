"""Meeting minutes: record the quorum bar alongside the result.

``quorum_met`` and ``quorum_count`` were stored with each calculation, but the
head count they were graded against was not. Approved minutes therefore showed
their stored result beside a bar rebuilt from today's active roster, so a
department that had grown since could read "quorum met, 20 present, 30
required". ``quorum_required`` and ``quorum_basis`` (the description, such as
"50.0% of 40 active members = 20 required") are now written with every
calculation and reported as they stand once the minutes are approved.

Both columns are nullable with no default: nothing is narrowed, so the rows
already there need no backfill (pitfall #35). A row without a recorded bar is
reported as before, with today's figures. ``meeting_minutes`` is created by an
earlier migration; each step is still guarded so a re-run is a no-op.

Revision ID: 5d393e8331be
Revises: df95a3406a8d
Create Date: 2026-12-15 05:14:00.000000
"""

import sqlalchemy as sa
from alembic import op

revision = "5d393e8331be"
down_revision = "df95a3406a8d"
branch_labels = None
depends_on = None

TABLE = "meeting_minutes"


def _has_column(inspector, table: str, column: str) -> bool:
    return any(c["name"] == column for c in inspector.get_columns(table))


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(TABLE):
        return
    if not _has_column(inspector, TABLE, "quorum_required"):
        op.add_column(TABLE, sa.Column("quorum_required", sa.Integer(), nullable=True))
    if not _has_column(inspector, TABLE, "quorum_basis"):
        op.add_column(TABLE, sa.Column("quorum_basis", sa.String(300), nullable=True))


def downgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(TABLE):
        return
    for column in ("quorum_basis", "quorum_required"):
        if _has_column(inspector, TABLE, column):
            op.drop_column(TABLE, column)
