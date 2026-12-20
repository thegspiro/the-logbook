"""Event count requirements: the quarterly reminder send record

* ``event_count_reminder_sends`` — one row per event count requirement,
  quarter and member reminded; its unique key makes a rerun send nothing
  (pitfall #36).

The table is new, so there are no existing rows to settle (pitfall #35), and
the switch that turns reminders on lives in the requirement's JSON, where an
absent key reads as off. Skipped when the table already exists, so a database
``create_all`` built first upgrades cleanly (pitfall #26).

Downgrade drops the table, losing the record of which reminders went out; a
later upgrade inside a quarter's first week would then send that quarter's
reminders again.

Revision ID: 3c12c630ac5a
Revises: 9b25eda5923e
Create Date: 2026-12-20 00:10:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "3c12c630ac5a"
down_revision: Union[str, None] = "9b25eda5923e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

ORGANIZATIONS = "organizations"
SENDS = "event_count_reminder_sends"


def _has_table(table: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(table)


def upgrade() -> None:
    if _has_table(SENDS):
        return
    op.create_table(
        SENDS,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "organization_id",
            sa.String(36),
            sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("requirement_id", sa.String(36), nullable=False),
        sa.Column("quarter_start", sa.Date(), nullable=False),
        # Not a foreign key; see EventCountReminderSend.recipient_key.
        sa.Column("recipient_key", sa.String(36), nullable=False),
        sa.Column("status", sa.String(10), nullable=False, server_default="claimed"),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=True,
        ),
        sa.UniqueConstraint(
            "organization_id",
            "requirement_id",
            "quarter_start",
            "recipient_key",
            name="uq_event_count_reminder_send",
        ),
    )


def downgrade() -> None:
    if _has_table(SENDS):
        op.drop_table(SENDS)
