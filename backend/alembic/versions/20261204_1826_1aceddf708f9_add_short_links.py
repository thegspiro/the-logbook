"""Add the link shortener's tables.

Creates ``short_links`` (a code and the address it redirects to) and
``short_link_clicks`` (one row per visit, holding no IP address).

Both tables are new, so each step is guarded on the table's absence: a fresh
install that already ran ``create_all`` (``main.py``'s fast path) has them,
and the migration must then be a no-op rather than fail on a duplicate.
Nothing existing is altered, so there are no rows to settle.

The downgrade drops both tables, and with them every short link and its click
history. Links already printed or shared stop redirecting.

Revision ID: 1aceddf708f9
Revises: 2ab993dafede
Create Date: 2026-12-04 18:26:39.207247
"""

import sqlalchemy as sa
from alembic import op

revision = "1aceddf708f9"
down_revision = "2ab993dafede"
branch_labels = None
depends_on = None


def _has_table(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if not _has_table("short_links"):
        op.create_table(
            "short_links",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("organization_id", sa.String(36), nullable=False),
            sa.Column("code", sa.String(64), nullable=False),
            sa.Column("destination_url", sa.Text(), nullable=False),
            sa.Column("title", sa.String(200), nullable=True),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default="1"),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("click_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("last_clicked_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_by", sa.String(36), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.Column(
                "updated_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.ForeignKeyConstraint(
                ["organization_id"], ["organizations.id"], ondelete="CASCADE"
            ),
            sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
            sa.UniqueConstraint("code", name="uq_short_links_code"),
        )
        op.create_index(
            "ix_short_links_org_created",
            "short_links",
            ["organization_id", "created_at"],
        )

    if not _has_table("short_link_clicks"):
        op.create_table(
            "short_link_clicks",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("organization_id", sa.String(36), nullable=False),
            sa.Column("link_id", sa.String(36), nullable=False),
            sa.Column(
                "clicked_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.Column("referrer_host", sa.String(255), nullable=True),
            sa.Column(
                "device_type", sa.String(16), nullable=False, server_default="other"
            ),
            sa.Column("browser", sa.String(32), nullable=True),
            sa.Column("os", sa.String(32), nullable=True),
            sa.Column("visitor_hash", sa.String(64), nullable=True),
            sa.ForeignKeyConstraint(
                ["organization_id"], ["organizations.id"], ondelete="CASCADE"
            ),
            sa.ForeignKeyConstraint(
                ["link_id"], ["short_links.id"], ondelete="CASCADE"
            ),
        )
        op.create_index(
            "ix_short_link_clicks_link_time",
            "short_link_clicks",
            ["link_id", "clicked_at"],
        )
        op.create_index(
            "ix_short_link_clicks_time", "short_link_clicks", ["clicked_at"]
        )
        op.create_index(
            "ix_short_link_clicks_org", "short_link_clicks", ["organization_id"]
        )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS short_link_clicks")
    op.execute("DROP TABLE IF EXISTS short_links")
