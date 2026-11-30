"""The public website: news posts

New table ``public_site_posts`` (a department's news posts: a title, a slug
that is its address, a plain-text body, draft or published) and a
``show_news`` switch on ``public_site_settings``, off by default.

The new column has a server default and the table is new, so no existing row
needs settling: a website that is already published gains a News page that is
switched off.

Each step is skipped where it is already done or cannot apply: the column
where it exists or its table does not, the table where it exists. A database
``create_all`` builds later gets both from the models (pitfall #26).

Downgrade drops the table and the column: every post is lost.

Revision ID: d2f6a8c4e1b7
Revises: 5d2e8a17c4b9
Create Date: 2026-11-30 15:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "d2f6a8c4e1b7"
down_revision: Union[str, None] = "5d2e8a17c4b9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Names as module constants, so the migration test can run it on prefixed
# scratch tables in the real database.
ORGANIZATIONS = "organizations"
USERS = "users"
SETTINGS = "public_site_settings"
POSTS = "public_site_posts"

SWITCH = "show_news"

# A frozen copy of the model's default at this revision.
_DEFAULT_STATUS = "draft"


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _has_switch() -> bool:
    return SWITCH in {c["name"] for c in _inspector().get_columns(SETTINGS)}


def upgrade() -> None:
    if _inspector().has_table(SETTINGS) and not _has_switch():
        op.add_column(
            SETTINGS,
            sa.Column(SWITCH, sa.Boolean(), nullable=False, server_default="0"),
        )
    if _inspector().has_table(POSTS):
        return
    op.create_table(
        POSTS,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "organization_id",
            sa.String(36),
            sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("slug", sa.String(100), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column(
            "status", sa.String(20), nullable=False, server_default=_DEFAULT_STATUS
        ),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_by",
            sa.String(36),
            sa.ForeignKey(f"{USERS}.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "updated_by",
            sa.String(36),
            sa.ForeignKey(f"{USERS}.id", ondelete="SET NULL"),
            nullable=True,
        ),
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
        sa.UniqueConstraint("organization_id", "slug", name=f"uq_{POSTS}_org_slug"),
    )
    op.create_index(
        f"ix_{POSTS}_org_status_published",
        POSTS,
        ["organization_id", "status", "published_at"],
    )


def downgrade() -> None:
    if _inspector().has_table(POSTS):
        op.drop_table(POSTS)
    if _inspector().has_table(SETTINGS) and _has_switch():
        op.drop_column(SETTINGS, SWITCH)
