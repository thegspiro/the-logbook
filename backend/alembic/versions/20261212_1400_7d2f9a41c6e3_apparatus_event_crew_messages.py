"""Record each "Message crew" send for an apparatus night

Revision ID: 7d2f9a41c6e3
Revises: 82352ca576a9
Create Date: 2026-12-12 10:00:00.000000

Adds one table, ``apparatus_event_crew_messages``. Nothing existing is altered
and no row is written, so the upgrade is the same on an empty database and a
populated one, and the downgrade drops only what this revision created.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import mysql

revision: str = "7d2f9a41c6e3"
down_revision: Union[str, None] = "82352ca576a9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TABLE = "apparatus_event_crew_messages"


def upgrade() -> None:
    # A database that ran ``create_all`` after the model landed already has
    # the table; creating it again would fail the whole upgrade.
    if _TABLE in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        _TABLE,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "organization_id",
            sa.String(36),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "event_id",
            sa.String(36),
            sa.ForeignKey("events.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "sent_by",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        # To the microsecond, so two sends in one second do not tie on the
        # crew card's "last messaged".
        sa.Column(
            "sent_at",
            sa.DateTime(timezone=True).with_variant(
                mysql.DATETIME(fsp=6), "mysql", "mariadb"
            ),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
        ),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("recipients", sa.Integer(), nullable=False),
        sa.Column("emailed", sa.Integer(), nullable=False, server_default="0"),
        mysql_charset="utf8mb4",
        mysql_collate="utf8mb4_unicode_ci",
    )
    op.create_index(
        "ix_apparatus_event_crew_messages_event",
        _TABLE,
        ["organization_id", "event_id", "sent_at"],
    )


def downgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {_TABLE}")
