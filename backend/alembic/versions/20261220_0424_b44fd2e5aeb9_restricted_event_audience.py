"""Restricted event audience.

Adds three columns to ``events`` and the ``event_audience_entries`` table that
names who may see a restricted event: positions, members added to one date,
and members removed from one date.

Every existing event is unrestricted and in person, which is what the server
defaults give the rows already there, so no backfill is needed and nothing an
existing member could see is hidden by this upgrade.

Downgrading drops the audience table and the three columns. A restricted event
then becomes visible to every member again, and its virtual link is lost.

Revision ID: b44fd2e5aeb9
Revises: bb6823ce1398
Create Date: 2026-12-20 04:24:43.937297

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "b44fd2e5aeb9"
down_revision: Union[str, None] = "bb6823ce1398"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _has_table(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def _has_column(table: str, column: str) -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(table)
    return any(c["name"] == column for c in columns)


def upgrade() -> None:
    # ``events`` may be built later by create_all from the models, which
    # already declare these columns.
    if _has_table("events"):
        if not _has_column("events", "is_restricted"):
            op.add_column(
                "events",
                sa.Column(
                    "is_restricted",
                    sa.Boolean(),
                    nullable=False,
                    server_default=sa.text("0"),
                ),
            )
        if not _has_column("events", "attendance_mode"):
            op.add_column(
                "events",
                sa.Column(
                    "attendance_mode",
                    sa.String(20),
                    nullable=False,
                    server_default="in_person",
                ),
            )
        if not _has_column("events", "virtual_meeting_url"):
            op.add_column(
                "events",
                sa.Column("virtual_meeting_url", sa.String(500), nullable=True),
            )

    if _has_table("event_audience_entries"):
        return
    if not all(_has_table(t) for t in ("events", "positions", "users")):
        return
    op.create_table(
        "event_audience_entries",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("organization_id", sa.String(36), nullable=False),
        sa.Column("event_id", sa.String(36), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("position_id", sa.String(36), nullable=True),
        sa.Column("user_id", sa.String(36), nullable=True),
        sa.Column("created_by", sa.String(36), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["event_id"], ["events.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["position_id"], ["positions.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.CheckConstraint(
            "(kind = 'position' AND position_id IS NOT NULL AND user_id IS NULL)"
            " OR (kind IN ('member_added', 'member_removed')"
            " AND user_id IS NOT NULL AND position_id IS NULL)",
            name="ck_event_audience_entries_kind",
        ),
        sa.UniqueConstraint(
            "event_id", "kind", "position_id", name="uq_event_audience_position"
        ),
        sa.UniqueConstraint(
            "event_id", "kind", "user_id", name="uq_event_audience_user"
        ),
    )
    op.create_index(
        "ix_event_audience_entries_organization_id",
        "event_audience_entries",
        ["organization_id"],
    )
    op.create_index(
        "ix_event_audience_entries_position_id",
        "event_audience_entries",
        ["position_id"],
    )
    op.create_index(
        "ix_event_audience_entries_user_id", "event_audience_entries", ["user_id"]
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS event_audience_entries")
    if not _has_table("events"):
        return
    for column in ("virtual_meeting_url", "attendance_mode", "is_restricted"):
        if _has_column("events", column):
            op.drop_column("events", column)
