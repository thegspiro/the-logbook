"""History: mark past-member records started when a member left

``historical_members`` gains two nullable columns. ``departure_revision_number``
is the revision a record had when the member's departure started it: undoing the
drop removes the record only while it still has that revision.
``departure_closed_on`` is the end date the departure wrote to a service period:
undoing the drop reopens only that period.

Existing rows (pitfall #35): both start NULL on every one, which is right, since
no departure has started or closed any of them.

Skipped where the table is missing or a column is already there, so a
database ``create_all`` built first upgrades cleanly (pitfall #26).

Downgrade drops both columns. The records stay; undoing a drop after a
re-upgrade keeps those started before it.

Revision ID: 5b7e1c94a2d6
Revises: 4e54a410f5a1
Create Date: 2026-12-21 23:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "5b7e1c94a2d6"
down_revision: Union[str, None] = "4e54a410f5a1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "historical_members"
COLUMNS = {
    "departure_revision_number": sa.Integer,
    "departure_closed_on": sa.Date,
}


def _has_table() -> bool:
    return sa.inspect(op.get_bind()).has_table(TABLE)


def _existing_columns() -> set[str]:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(TABLE)}


def upgrade() -> None:
    if not _has_table():
        return
    existing = _existing_columns()
    for name, column_type in COLUMNS.items():
        if name not in existing:
            op.add_column(TABLE, sa.Column(name, column_type(), nullable=True))


def downgrade() -> None:
    if not _has_table():
        return
    existing = _existing_columns()
    for name in COLUMNS:
        if name in existing:
            op.drop_column(TABLE, name)
