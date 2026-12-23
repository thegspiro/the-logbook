"""Drop the apparatus report settings table

``apparatus_report_configs`` held schedules for apparatus reports that no task
ever sent. The routes that wrote to it were retired on 2026-12-22 (owner
decision AP2-49), and the owner approved deleting the table on 2026-12-23.

This deletes every row, and the downgrade cannot bring them back: it recreates
the table empty, in the shape the migrations before this one leave it, so the
previous release starts again. Restore a backup to recover the rows.

Revision ID: 1c4857b759ad
Revises: c6e80b4f1a97
Create Date: 2026-12-23 03:01:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "1c4857b759ad"
down_revision: Union[str, None] = "c6e80b4f1a97"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TABLE = "apparatus_report_configs"
_PARENTS = ("organizations", "users")


def upgrade() -> None:
    op.execute(sa.text(f"DROP TABLE IF EXISTS {_TABLE}"))


def downgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table(_TABLE) or not all(
        inspector.has_table(parent) for parent in _PARENTS
    ):
        return
    op.create_table(
        _TABLE,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("organization_id", sa.String(36), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("report_type", sa.String(50), nullable=False),
        sa.Column("is_scheduled", sa.Boolean(), nullable=False, server_default="0"),
        sa.Column("schedule_frequency", sa.String(50), nullable=True),
        sa.Column("schedule_day", sa.Integer(), nullable=True),
        sa.Column("next_run_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_run_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("data_range_type", sa.String(50), nullable=True),
        sa.Column("data_range_days", sa.Integer(), nullable=True),
        sa.Column("include_apparatus_ids", sa.JSON(), nullable=True),
        sa.Column("include_type_ids", sa.JSON(), nullable=True),
        sa.Column("include_status_ids", sa.JSON(), nullable=True),
        sa.Column("include_archived", sa.Boolean(), nullable=False, server_default="0"),
        sa.Column("fields_to_include", sa.JSON(), nullable=True),
        sa.Column("group_by", sa.String(100), nullable=True),
        sa.Column("sort_by", sa.String(100), nullable=True),
        sa.Column("sort_direction", sa.String(10), nullable=True, server_default="asc"),
        sa.Column("output_format", sa.String(50), nullable=True, server_default="pdf"),
        # Text, not JSON: the addresses are encrypted at rest (b8236e29ec44).
        sa.Column("email_recipients", sa.Text(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default="1"),
        sa.Column("created_by", sa.String(36), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP"),
        ),
        sa.ForeignKeyConstraint(
            ["organization_id"],
            ["organizations.id"],
            name="fk_apparatus_report_configs_organization_id_organizations",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name="fk_report_configs_created_by",
            ondelete="SET NULL",
        ),
    )
    op.create_index("idx_apparatus_report_configs_org", _TABLE, ["organization_id"])
    op.create_index("idx_apparatus_report_configs_scheduled", _TABLE, ["is_scheduled"])
    op.create_index("idx_apparatus_report_configs_next_run", _TABLE, ["next_run_date"])
