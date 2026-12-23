"""Equipment check occasions: which checklists each shift owed

Revision ID: b63f0a9c4e17
Revises: 7c1e5b92d0a4
Create Date: 2026-12-22 17:00:00.000000

Owner decision 2026-12-15 (EC2-22): history is judged against the checklist
that applied at the time. Adds ``equipment_check_occasions``,
``shifts.checks_recorded_for`` and ``shift_equipment_checks.template_revision``.

**Existing shifts are not settled here.** What an old shift owed was never
recorded, and working it out needs the application's own resolution rules, so
the ``equipment_occasion_recording`` task does it on its first runs after the
upgrade: from the checklists published then, plus any a check was filed on.
Until it reaches a shift, the shift reads as it did before. Checks already
filed keep a NULL revision, because it was never stored.

Each step runs only where it is missing, for a database ``create_all`` built.
The downgrade drops the table and both columns; checks and shifts are
otherwise untouched, and past shifts are judged against today's checklists
again.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b63f0a9c4e17"
down_revision: Union[str, None] = "7c1e5b92d0a4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "equipment_check_occasions"
COLUMNS = (
    ("shifts", "checks_recorded_for", sa.String(36)),
    ("shift_equipment_checks", "template_revision", sa.Integer()),
)


def _has_table(name: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(name)


def _has_column(table: str, column: str) -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(table)
    return any(c["name"] == column for c in columns)


def upgrade() -> None:
    for table, column, column_type in COLUMNS:
        if _has_table(table) and not _has_column(table, column):
            op.add_column(table, sa.Column(column, column_type, nullable=True))
    if _has_table(TABLE):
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
            "shift_id",
            sa.String(36),
            sa.ForeignKey("shifts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("template_id", sa.String(36), nullable=False),
        sa.Column("template_name", sa.String(200), nullable=False),
        sa.Column("check_timing", sa.String(30), nullable=False),
        sa.Column("template_revision", sa.Integer(), nullable=True),
        sa.Column("source", sa.String(30), nullable=False),
        sa.Column(
            "check_id",
            sa.String(36),
            sa.ForeignKey("shift_equipment_checks.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "recorded_at", sa.DateTime(timezone=True), server_default=sa.func.now()
        ),
        sa.UniqueConstraint(
            "shift_id",
            "template_id",
            name="uq_equipment_check_occasion_shift_template",
        ),
    )
    op.create_index(
        "ix_equipment_check_occasions_org_template",
        TABLE,
        ["organization_id", "template_id"],
    )


def downgrade() -> None:
    op.execute(sa.text(f"DROP TABLE IF EXISTS {TABLE}"))
    for table, column, _ in COLUMNS:
        if _has_table(table) and _has_column(table, column):
            op.drop_column(table, column)
