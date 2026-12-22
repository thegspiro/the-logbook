"""Message history records which members each email went to

``message_history`` gains two nullable JSON lists of member ids, written at send
time: ``recipient_user_ids``, who an email was sent to, and ``failed_user_ids``,
those of them it did not reach. The Send Log lists a member's own email from
them.

Rows already stored stay NULL and are not listed in anyone's Send Log. They
are not backfilled from today's addresses on purpose: an address can have
changed hands since, and a wrong match would show one member another's
subject lines. They remain in Message History.

Guarded on existence, so a database ``create_all`` built first upgrades
cleanly. Downgrade drops both columns and with it the stored ids.

Revision ID: d3a96f0c57e2
Revises: 58196fa56cd7
Create Date: 2026-12-22 07:55:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "d3a96f0c57e2"
down_revision: Union[str, None] = "58196fa56cd7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "message_history"
COLUMNS = ("recipient_user_ids", "failed_user_ids")


def _has_table() -> bool:
    return sa.inspect(op.get_bind()).has_table(TABLE)


def _columns() -> set:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(TABLE)}


def upgrade() -> None:
    if not _has_table():
        return
    existing = _columns()
    for column in COLUMNS:
        if column not in existing:
            op.add_column(TABLE, sa.Column(column, sa.JSON(), nullable=True))


def downgrade() -> None:
    if not _has_table():
        return
    existing = _columns()
    for column in COLUMNS:
        if column in existing:
            op.drop_column(TABLE, column)
