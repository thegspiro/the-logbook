"""Keep the records that differ between another application and ours

``outside_conflicts`` holds one row per record of the other application that
disagrees with The Logbook's, until a person settles it. It starts empty and
the next pull fills it. The downgrade drops it: no member's record changes, and
what was settled is asked again after the next upgrade.

Revision ID: 9c4f1e83ab27
Revises: 2b9d50e7c814
Create Date: 2027-01-02 09:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "9c4f1e83ab27"
down_revision: Union[str, None] = "2b9d50e7c814"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CONFLICTS = "outside_conflicts"
PULLS = "outside_database_pulls"
ORGANIZATIONS = "organizations"
USERS = "users"


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _key(name: str, nullable: bool = True) -> sa.Column:
    return sa.Column(name, sa.String(36), nullable=nullable)


def upgrade() -> None:
    tables = _tables()
    if CONFLICTS in tables or not {PULLS, ORGANIZATIONS, USERS} <= tables:
        # Nothing to refer to yet: create_all builds the table from the models.
        return
    op.create_table(
        CONFLICTS,
        _key("id", nullable=False),
        _key("organization_id", nullable=False),
        _key("pull_id", nullable=False),
        sa.Column("source_id", sa.String(100), nullable=False),
        sa.Column("reason", sa.String(20), nullable=False),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("person", sa.String(255), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("on_date", sa.Date(), nullable=True),
        sa.Column("theirs", sa.JSON(), nullable=False),
        sa.Column("ours", sa.JSON(), nullable=False),
        sa.Column("answer", sa.JSON(), nullable=True),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("found_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("emailed_on", sa.Date(), nullable=True),
        sa.Column("settled_at", sa.DateTime(timezone=True), nullable=True),
        _key("settled_by"),
        sa.PrimaryKeyConstraint("id", name=f"pk_{CONFLICTS}"),
        sa.ForeignKeyConstraint(
            ["organization_id"],
            [f"{ORGANIZATIONS}.id"],
            name=f"fk_{CONFLICTS}_organization",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["pull_id"],
            [f"{PULLS}.id"],
            name=f"fk_{CONFLICTS}_pull",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["settled_by"],
            [f"{USERS}.id"],
            name=f"fk_{CONFLICTS}_settled_by",
            ondelete="SET NULL",
        ),
        sa.UniqueConstraint("pull_id", "source_id", name="uq_outside_conflicts_record"),
    )
    op.create_index(
        "ix_outside_conflicts_org_status", CONFLICTS, ["organization_id", "status"]
    )


def downgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {CONFLICTS}")
