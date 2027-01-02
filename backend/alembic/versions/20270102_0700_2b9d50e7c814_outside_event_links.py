"""Remember which events another application's events are

``outside_event_links`` pairs an upcoming event of the other application with
one of the department's own, so its sign-ups are recorded there. It starts
empty. The downgrade drops it: answers already recorded stay, and the next
upgrade matches the events again.

Revision ID: 2b9d50e7c814
Revises: 7e2c94b1d6a5
Create Date: 2027-01-02 07:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "2b9d50e7c814"
down_revision: Union[str, None] = "7e2c94b1d6a5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

LINKS = "outside_event_links"
PULLS = "outside_database_pulls"
ORGANIZATIONS = "organizations"
EVENTS = "events"
USERS = "users"


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _key(name: str, nullable: bool = True) -> sa.Column:
    return sa.Column(name, sa.String(36), nullable=nullable)


def _moment(name: str) -> sa.Column:
    return sa.Column(
        name, sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
    )


def upgrade() -> None:
    tables = _tables()
    if LINKS in tables or not {PULLS, ORGANIZATIONS, EVENTS, USERS} <= tables:
        # Nothing to refer to yet: create_all builds the table from the models.
        return
    op.create_table(
        LINKS,
        _key("id", nullable=False),
        _key("organization_id", nullable=False),
        _key("pull_id", nullable=False),
        sa.Column("source_event_id", sa.String(100), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("signups", sa.Integer(), server_default="0", nullable=False),
        sa.Column("suggestions", sa.JSON(), nullable=True),
        sa.Column("status", sa.String(20), nullable=False),
        _key("event_id"),
        sa.Column("decided", sa.Boolean(), server_default="0", nullable=False),
        _key("decided_by"),
        _moment("created_at"),
        _moment("updated_at"),
        sa.PrimaryKeyConstraint("id", name=f"pk_{LINKS}"),
        sa.ForeignKeyConstraint(
            ["organization_id"],
            [f"{ORGANIZATIONS}.id"],
            name=f"fk_{LINKS}_organization",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["pull_id"],
            [f"{PULLS}.id"],
            name=f"fk_{LINKS}_pull",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["event_id"],
            [f"{EVENTS}.id"],
            name=f"fk_{LINKS}_event",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["decided_by"],
            [f"{USERS}.id"],
            name=f"fk_{LINKS}_decided_by",
            ondelete="SET NULL",
        ),
        sa.UniqueConstraint(
            "pull_id", "source_event_id", name="uq_outside_event_links_event"
        ),
    )
    op.create_index("ix_outside_event_links_org", LINKS, ["organization_id"])
    op.create_index("ix_outside_event_links_event", LINKS, ["event_id"])


def downgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {LINKS}")
