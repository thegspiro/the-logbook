"""Scheduling settings: which seats need medical clearance, and how strictly.

Owner decisions of 2026-12-14: a department marks the seat types a member must
be medically cleared for duty to take, and chooses whether a member who is not
cleared is seated with a warning, refused, or not checked at all.

Both columns are nullable with no server default. ``NULL`` is what the settings
service already reads as "never saved" and folds over its built-in defaults:
no gated seat, enforcement off. So every existing row, and every department
that has never opened the settings screen, keeps scheduling exactly as before
(pitfall #35: nothing is narrowed, so the rows already there need no backfill).

``scheduling_module_configs`` is created by ``20260813_0010``, so it exists when
this runs; each step is still guarded so a re-run is a no-op.

Revision ID: df95a3406a8d
Revises: aafef1947a51
Create Date: 2026-12-14 18:47:00.000000
"""

import sqlalchemy as sa
from alembic import op

revision = "df95a3406a8d"
down_revision = "aafef1947a51"
branch_labels = None
depends_on = None

TABLE = "scheduling_module_configs"


def _has_column(inspector, table: str, column: str) -> bool:
    return any(c["name"] == column for c in inspector.get_columns(table))


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if not _has_column(inspector, TABLE, "medical_clearance_positions"):
        op.add_column(
            TABLE, sa.Column("medical_clearance_positions", sa.JSON(), nullable=True)
        )
    if not _has_column(inspector, TABLE, "medical_clearance_enforcement"):
        op.add_column(
            TABLE,
            sa.Column("medical_clearance_enforcement", sa.String(10), nullable=True),
        )


def downgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    for column in ("medical_clearance_enforcement", "medical_clearance_positions"):
        if _has_column(inspector, TABLE, column):
            op.drop_column(TABLE, column)
