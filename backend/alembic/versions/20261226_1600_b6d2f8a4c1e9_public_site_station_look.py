"""The public website: the department's colors and photos

Adds five columns to ``public_site_settings`` (the garage door's color, the
engine's body, cab and stripe colors, and the lettering on its cab), and the
``public_site_photos`` table.

Every new column is nullable and NULL means "the look's own default", so the
rows already there need no settling: an existing website looks as it did.

The columns are added only where they are absent, and that step is skipped
where the settings table does not exist: a database ``create_all`` builds
later gets them from the model (pitfall #26). The photos table refers to the
news posts, so it is created only where those exist, and only once.

Downgrade drops the columns and the photos table. The photos themselves are
lost: they are kept nowhere else.

Revision ID: b6d2f8a4c1e9
Revises: 6c2f9d40a7b1
Create Date: 2026-12-26 16:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "b6d2f8a4c1e9"
down_revision: Union[str, None] = "6c2f9d40a7b1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Module constants, so the migration test can run them on prefixed scratch
# tables in the real database.
ORGANIZATIONS = "organizations"
USERS = "users"
SETTINGS = "public_site_settings"
POSTS = "public_site_posts"
PHOTOS = "public_site_photos"

COLUMNS = (
    ("door_color", 7),
    ("apparatus_color", 7),
    ("apparatus_cab_color", 7),
    ("apparatus_stripe_color", 7),
    ("apparatus_lettering", 16),
)

_MEDIUMBLOB = 16_777_215


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _settings_columns() -> set[str]:
    return {column["name"] for column in _inspector().get_columns(SETTINGS)}


def upgrade() -> None:
    if _inspector().has_table(SETTINGS):
        present = _settings_columns()
        for name, length in COLUMNS:
            if name not in present:
                op.add_column(
                    SETTINGS, sa.Column(name, sa.String(length), nullable=True)
                )
    if _inspector().has_table(POSTS) and not _inspector().has_table(PHOTOS):
        op.create_table(
            PHOTOS,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("slot", sa.String(20), nullable=True),
            sa.Column(
                "post_id",
                sa.String(36),
                sa.ForeignKey(f"{POSTS}.id", ondelete="CASCADE"),
                nullable=True,
            ),
            sa.Column("alt_text", sa.String(200), nullable=False),
            sa.Column("focus", sa.String(10), nullable=False, server_default="center"),
            sa.Column("width", sa.Integer(), nullable=False),
            sa.Column("height", sa.Integer(), nullable=False),
            sa.Column("small_width", sa.Integer(), nullable=False),
            sa.Column("digest", sa.String(64), nullable=False),
            sa.Column("data", sa.LargeBinary(length=_MEDIUMBLOB), nullable=False),
            sa.Column("small_data", sa.LargeBinary(length=_MEDIUMBLOB), nullable=False),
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
            sa.UniqueConstraint(
                "organization_id", "slot", name=f"uq_{PHOTOS}_org_slot"
            ),
            sa.UniqueConstraint("post_id", name=f"uq_{PHOTOS}_post"),
        )


def downgrade() -> None:
    if _inspector().has_table(PHOTOS):
        op.drop_table(PHOTOS)
    if _inspector().has_table(SETTINGS):
        present = _settings_columns()
        for name, _ in COLUMNS:
            if name in present:
                op.drop_column(SETTINGS, name)
