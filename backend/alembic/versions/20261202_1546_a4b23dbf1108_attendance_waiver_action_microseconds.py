"""Store waiver decision-log times to the microsecond.

``attendance_waiver_request_actions.created_at`` was ``DATETIME``, whole
seconds, so two entries on one request written in the same second (a question
then a denial, an override then a reschedule) tied, and the request history
showed them in whatever order the database returned. The service already
stamps each entry with the current time to the microsecond
(``AttendanceWaiverService._action``); the column dropped the fraction. It is
now ``DATETIME(6)``, with a default of ``CURRENT_TIMESTAMP(6)`` to match:
MySQL refuses a default whose precision differs from the column's.

Existing rows: widening keeps every value, with a fraction of zero, so no data
changes and none is lost. Entries already written in the same second still tie
between themselves; their fraction was never stored, so there is nothing to
recover.

Downgrade narrows the column back to whole seconds. MySQL rounds the fraction
rather than refusing it, so it cannot fail on the rows, but it loses the
fraction of entries written since the upgrade, and with it their order within
a second.

Revision ID: a4b23dbf1108
Revises: d2f6a8c4e1b7
Create Date: 2026-12-02 15:46:00.000000

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import mysql

# revision identifiers, used by Alembic.
revision = "a4b23dbf1108"
down_revision = "d2f6a8c4e1b7"
branch_labels = None
depends_on = None

TABLE = "attendance_waiver_request_actions"


def _has_table() -> bool:
    # Created by 8b1cf6f55425, so it exists on every migrated database; the
    # guard only keeps a hand-built schema without it from failing the chain.
    return TABLE in sa.inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if not _has_table():
        return
    op.alter_column(
        TABLE,
        "created_at",
        existing_type=mysql.DATETIME(),
        type_=mysql.DATETIME(fsp=6),
        existing_nullable=False,
        server_default=sa.text("CURRENT_TIMESTAMP(6)"),
    )


def downgrade() -> None:
    if not _has_table():
        return
    op.alter_column(
        TABLE,
        "created_at",
        existing_type=mysql.DATETIME(fsp=6),
        type_=mysql.DATETIME(),
        existing_nullable=False,
        server_default=sa.text("CURRENT_TIMESTAMP"),
    )
