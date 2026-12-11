"""Qualifications a department defines for itself

New table ``organization_qualifications``: one row per qualification a
department added to the built-in list (a speciality it trains for and staffs
a seat of its own with). A row holds the code members and seats store, the
name shown for it and an optional description.

The table is new and nothing else changes shape, so no existing row needs
settling: ``member_qualifications`` and the Position Names column already
store qualification codes as strings, and every code in them today is a
built-in one.

The table is created only where it is absent. A database ``create_all``
builds later gets it from the model (pitfall #26).

Downgrade drops the table. The department's definitions are lost; a member's
grant of one, and a seat that lists one, keep the bare code, which the older
code does not recognise and so counts for nothing.

Revision ID: d82278ce6a85
Revises: 9aceacfc6cb1
Create Date: 2026-12-11 15:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "d82278ce6a85"
down_revision: Union[str, None] = "9aceacfc6cb1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Names as module constants, so the migration test can run it on prefixed
# scratch tables in the real database.
ORGANIZATIONS = "organizations"
USERS = "users"
QUALIFICATIONS = "organization_qualifications"
UNIQUE_CODE = "uq_org_qualification_code"
UNIQUE_NAME = "uq_org_qualification_name"


def _exists() -> bool:
    return bool(sa.inspect(op.get_bind()).has_table(QUALIFICATIONS))


def upgrade() -> None:
    if _exists():
        return
    op.create_table(
        QUALIFICATIONS,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "organization_id",
            sa.String(36),
            sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("code", sa.String(50), nullable=False),
        sa.Column("label", sa.String(100), nullable=False),
        sa.Column("name_key", sa.String(200, collation="utf8mb4_bin"), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column(
            "created_by",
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
        sa.UniqueConstraint("organization_id", "code", name=UNIQUE_CODE),
        sa.UniqueConstraint("organization_id", "name_key", name=UNIQUE_NAME),
    )


def downgrade() -> None:
    if _exists():
        op.drop_table(QUALIFICATIONS)
