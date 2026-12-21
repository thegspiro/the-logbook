"""History: mark past-member records started when a member left

``historical_members`` gains ``departure_revision_number``, nullable: the
revision a record had when the member's departure started it. Undoing the drop
removes the record only while it still has that revision.

Existing rows (pitfall #35): the column starts NULL on every one, which is
right, since none of them was started by a departure.

Skipped where the table is missing or the column is already there, so a
database ``create_all`` built first upgrades cleanly (pitfall #26).

Downgrade drops the column. The records stay; undoing a drop after a
re-upgrade keeps those started before it.

Revision ID: 5b7e1c94a2d6
Revises: 58196fa56cd7
Create Date: 2026-12-21 23:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "5b7e1c94a2d6"
down_revision: Union[str, None] = "58196fa56cd7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "historical_members"
COLUMN = "departure_revision_number"


def _has_table() -> bool:
    return sa.inspect(op.get_bind()).has_table(TABLE)


def _has_column() -> bool:
    return COLUMN in {c["name"] for c in sa.inspect(op.get_bind()).get_columns(TABLE)}


def upgrade() -> None:
    if _has_table() and not _has_column():
        op.add_column(TABLE, sa.Column(COLUMN, sa.Integer(), nullable=True))


def downgrade() -> None:
    if _has_table() and _has_column():
        op.drop_column(TABLE, COLUMN)
