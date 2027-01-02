"""Remember what was pulled from another application's database

Two tables: ``outside_database_pulls`` holds how the other application's tables
are read, one row per department and kind of record; ``outside_source_rows``
holds what each row looked like when it was pulled, so a later pull can tell
which ones changed there.

Both start empty. The downgrade drops them: records already imported stay, and
``imported_source_records`` still recognizes their rows, but how to read the
other database has to be set up again.

Revision ID: 7e2c94b1d6a5
Revises: c3a86e19f4d2
Create Date: 2027-01-02 05:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7e2c94b1d6a5"
down_revision: Union[str, None] = "c3a86e19f4d2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

PULLS = "outside_database_pulls"
ROWS = "outside_source_rows"
IMPORTS = "historical_imports"
ORGANIZATIONS = "organizations"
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
    if not {ORGANIZATIONS, USERS, IMPORTS} <= tables:
        # Nothing to refer to yet: create_all builds the tables from the models.
        return
    if PULLS not in tables:
        op.create_table(
            PULLS,
            _key("id", nullable=False),
            _key("organization_id", nullable=False),
            sa.Column("kind", sa.String(20), nullable=False),
            sa.Column("source_system", sa.String(100), nullable=False),
            sa.Column("mapping", sa.JSON(), nullable=False),
            sa.Column("hashed_under", sa.String(64), nullable=True),
            sa.Column("nightly", sa.Boolean(), server_default="0", nullable=False),
            _key("nightly_by"),
            sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_result", sa.JSON(), nullable=True),
            sa.Column("last_error", sa.Text(), nullable=True),
            _key("last_import_id"),
            _moment("created_at"),
            _moment("updated_at"),
            sa.PrimaryKeyConstraint("id", name=f"pk_{PULLS}"),
            sa.ForeignKeyConstraint(
                ["organization_id"],
                [f"{ORGANIZATIONS}.id"],
                name=f"fk_{PULLS}_organization",
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["nightly_by"],
                [f"{USERS}.id"],
                name=f"fk_{PULLS}_nightly_by",
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["last_import_id"],
                [f"{IMPORTS}.id"],
                name=f"fk_{PULLS}_last_import",
                ondelete="SET NULL",
            ),
            sa.UniqueConstraint(
                "organization_id", "kind", name="uq_outside_database_pulls_org_kind"
            ),
        )
    if ROWS not in tables:
        op.create_table(
            ROWS,
            _key("id", nullable=False),
            _key("organization_id", nullable=False),
            _key("pull_id", nullable=False),
            sa.Column("source_id", sa.String(100), nullable=False),
            sa.Column("content_hash", sa.String(64), nullable=False),
            _key("historical_import_id"),
            _moment("created_at"),
            sa.PrimaryKeyConstraint("id", name=f"pk_{ROWS}"),
            sa.ForeignKeyConstraint(
                ["organization_id"],
                [f"{ORGANIZATIONS}.id"],
                name=f"fk_{ROWS}_organization",
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["pull_id"],
                [f"{PULLS}.id"],
                name=f"fk_{ROWS}_pull",
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["historical_import_id"],
                [f"{IMPORTS}.id"],
                name=f"fk_{ROWS}_import",
                ondelete="SET NULL",
            ),
            sa.UniqueConstraint(
                "pull_id", "source_id", name="uq_outside_source_rows_pull_id"
            ),
        )
        op.create_index("ix_outside_source_rows_org", ROWS, ["organization_id"])
        op.create_index("ix_outside_source_rows_import", ROWS, ["historical_import_id"])


def downgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {ROWS}")
    op.execute(f"DROP TABLE IF EXISTS {PULLS}")
