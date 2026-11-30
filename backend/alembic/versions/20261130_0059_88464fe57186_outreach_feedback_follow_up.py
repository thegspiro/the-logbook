"""Following up a low outreach feedback rating

Three nullable columns on ``event_request_feedback``, so an events manager can
record that a low rating was followed up (owner decision 2026-11-29: officers
with ``events.manage`` mark it; low means the bottom three-fifths of the
rating's scale):

- ``followed_up_at`` — when it was marked; NULL means still open.
- ``followed_up_by`` — who marked it, ``SET NULL`` if that member is deleted.
- ``follow_up_note`` — what was done, optional.

Purely additive: every existing response stays NULL, i.e. not followed up,
which is true of all of them (pitfall #35). The table is created by
0a4667186b2d, but each step still checks the table and column first, so the
revision is safe to run twice and on a database built by ``create_all``
(pitfall #26).

Downgrade drops the three columns, forgetting which low ratings were followed
up and the notes left on them.

Revision ID: 88464fe57186
Revises: 7e4b1c9d2a63
Create Date: 2026-11-30 00:59:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "88464fe57186"
down_revision: Union[str, None] = "7e4b1c9d2a63"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "event_request_feedback"
FK_NAME = "fk_event_req_feedback_followed_up_by"


def _has_table(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def _columns(table: str) -> set:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def _foreign_keys(table: str) -> set:
    return {fk["name"] for fk in sa.inspect(op.get_bind()).get_foreign_keys(table)}


def upgrade() -> None:
    if not _has_table(TABLE):
        return
    present = _columns(TABLE)
    if "followed_up_at" not in present:
        op.add_column(
            TABLE,
            sa.Column("followed_up_at", sa.DateTime(timezone=True), nullable=True),
        )
    if "followed_up_by" not in present:
        op.add_column(TABLE, sa.Column("followed_up_by", sa.String(36), nullable=True))
    if FK_NAME not in _foreign_keys(TABLE):
        op.create_foreign_key(
            FK_NAME, TABLE, "users", ["followed_up_by"], ["id"], ondelete="SET NULL"
        )
    if "follow_up_note" not in present:
        op.add_column(TABLE, sa.Column("follow_up_note", sa.Text(), nullable=True))


def downgrade() -> None:
    if not _has_table(TABLE):
        return
    if FK_NAME in _foreign_keys(TABLE):
        op.drop_constraint(FK_NAME, TABLE, type_="foreignkey")
    present = _columns(TABLE)
    for column in ("follow_up_note", "followed_up_by", "followed_up_at"):
        if column in present:
            op.drop_column(TABLE, column)
