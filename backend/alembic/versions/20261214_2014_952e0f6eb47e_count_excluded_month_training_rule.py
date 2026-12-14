"""Compliance: whether training dated in the excluded month still counts.

Adds ``compliance_configs.count_excluded_month``. With "exclude the current
month" on, a requirement is graded as of the end of the previous month. Before
this change, training records were cut at that date while shifts, evaluations
and session attendance were counted through today, so the same month counted
for one kind of credit and not another. The department now chooses (owner
decision 2026-12-14):

- true — credit dated in the excluded month counts toward the requirement
  now; only the deadline moves back.
- false (default) — nothing dated after the cut-off counts until the month
  closes, which is how training records were already graded.

Either way nothing dated after today counts. Existing rows take the default
through ``server_default``. The step is guarded on the table and the column so
it is safe on a database ``create_all`` built and safe to run twice.

Revision ID: 952e0f6eb47e
Revises: d24c57dfaceb
Create Date: 2026-12-14 20:14:00.000000
"""

import sqlalchemy as sa
from alembic import op

revision = "952e0f6eb47e"
down_revision = "d24c57dfaceb"
branch_labels = None
depends_on = None

TABLE = "compliance_configs"
COLUMN = "count_excluded_month"


def _columns() -> set:
    inspector = sa.inspect(op.get_bind())
    if TABLE not in inspector.get_table_names():
        return set()
    return {c["name"] for c in inspector.get_columns(TABLE)}


def _has_table() -> bool:
    return TABLE in sa.inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if not _has_table() or COLUMN in _columns():
        return
    op.add_column(
        TABLE,
        sa.Column(
            COLUMN,
            sa.Boolean(),
            nullable=False,
            server_default="0",
        ),
    )


def downgrade() -> None:
    if COLUMN in _columns():
        op.drop_column(TABLE, COLUMN)
