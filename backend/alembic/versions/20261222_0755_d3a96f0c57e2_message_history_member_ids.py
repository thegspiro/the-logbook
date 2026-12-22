"""Message history records which members each email went to

``message_history`` gains ``recipient_user_ids``, a nullable JSON list of the
member ids an email was sent to, written at send time. The Send Log lists a
member's own email from it.

Rows already stored stay NULL and are not listed in anyone's Send Log. They
are not backfilled from today's addresses on purpose: an address can have
changed hands since, and a wrong match would show one member another's
subject lines. They remain in Message History.

Guarded on existence, so a database ``create_all`` built first upgrades
cleanly. Downgrade drops the column and with it the stored ids.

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
COLUMN = "recipient_user_ids"


def _has_column() -> bool:
    inspector = sa.inspect(op.get_bind())
    return COLUMN in {c["name"] for c in inspector.get_columns(TABLE)}


def _has_table() -> bool:
    return sa.inspect(op.get_bind()).has_table(TABLE)


def upgrade() -> None:
    if _has_table() and not _has_column():
        op.add_column(TABLE, sa.Column(COLUMN, sa.JSON(), nullable=True))


def downgrade() -> None:
    if _has_table() and _has_column():
        op.drop_column(TABLE, COLUMN)
