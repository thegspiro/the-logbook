"""add client_request_id to store_orders

Revision ID: b6d15f3a90c7
Revises: f92154b774ce
Create Date: 2026-12-24 03:10:00.000000

A member whose connection dropped after a store order was saved, but before the
answer arrived, submitted again and got a second order, and the stock was taken
twice. The browser now picks an id for a checkout and repeats it on a resend;
the server answers a repeat with the order it already has.

Existing orders are left with NULL: nothing they carry identifies a request,
and a unique index on MySQL admits any number of NULLs, so the constraint holds
on the rows already there without touching them (CLAUDE.md pitfall #35).

The downgrade drops the ids, which matter only in the minutes a checkout may be
sent again. MySQL uses the unique key for the foreign key on ``user_id`` only
where no other index leads with that column; ``ix_store_orders_user_id`` does,
so the key can be dropped.

Every step checks first, because a fresh install builds this table from the
models.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b6d15f3a90c7"
down_revision: Union[str, None] = "f92154b774ce"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "store_orders"
COLUMN = "client_request_id"
CONSTRAINT = "uq_store_orders_member_client_request"


def _has_table() -> bool:
    return TABLE in sa.inspect(op.get_bind()).get_table_names()


def _has_column() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(TABLE)
    return any(column["name"] == COLUMN for column in columns)


def _has_constraint() -> bool:
    inspector = sa.inspect(op.get_bind())
    names = {c["name"] for c in inspector.get_unique_constraints(TABLE)}
    names |= {i["name"] for i in inspector.get_indexes(TABLE) if i.get("unique")}
    return CONSTRAINT in names


def upgrade() -> None:
    if not _has_table():
        return
    if not _has_column():
        op.add_column(TABLE, sa.Column(COLUMN, sa.String(64), nullable=True))
    if not _has_constraint():
        op.create_unique_constraint(CONSTRAINT, TABLE, ["user_id", COLUMN])


def downgrade() -> None:
    if not _has_table():
        return
    if _has_constraint():
        op.drop_constraint(CONSTRAINT, TABLE, type_="unique")
    if _has_column():
        op.drop_column(TABLE, COLUMN)
