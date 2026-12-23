"""Optional class length, and expiry reminder emails that are tried again

Revision ID: 97f368b567cb
Revises: c6e80b4f1a97
Create Date: 2026-12-23 15:27:00.000000

- ``course_classes.duration_minutes`` may be blank. Every class stored a
  length, so the cohort wizard's "Default class length", used only for classes
  with none of their own, never applied. Lengths already set are kept.
- ``training_records.expiry_alert_in_app_tier`` and
  ``expiry_alert_email_attempts``: which reminder has reached the bell, and how
  often its email has been tried. A failed email used to be stamped as sent.
  Existing records read as nothing waiting.

Each step runs only where it is missing, so a run that stopped part way can be
repeated.

The downgrade gives a class with no length 60 minutes, the length the code
falls back to; which classes had none is not recoverable. It drops the two
reminder columns, so a reminder waiting to be emailed again rings the bell once
more.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "97f368b567cb"
down_revision: Union[str, None] = "c6e80b4f1a97"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CLASSES = "course_classes"
RECORDS = "training_records"


def _columns(table: str) -> set[str]:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(table):
        return set()
    return {column["name"] for column in inspector.get_columns(table)}


def upgrade() -> None:
    if "duration_minutes" in _columns(CLASSES):
        op.alter_column(
            CLASSES, "duration_minutes", existing_type=sa.Integer(), nullable=True
        )

    present = _columns(RECORDS)
    if not present:
        return
    if "expiry_alert_in_app_tier" not in present:
        op.add_column(
            RECORDS,
            sa.Column("expiry_alert_in_app_tier", sa.Integer(), nullable=True),
        )
    if "expiry_alert_email_attempts" not in present:
        op.add_column(
            RECORDS,
            sa.Column(
                "expiry_alert_email_attempts",
                sa.Integer(),
                nullable=False,
                server_default="0",
            ),
        )


def downgrade() -> None:
    present = _columns(RECORDS)
    for name in ("expiry_alert_email_attempts", "expiry_alert_in_app_tier"):
        if name in present:
            op.drop_column(RECORDS, name)

    if "duration_minutes" in _columns(CLASSES):
        classes = sa.table(CLASSES, sa.column("duration_minutes", sa.Integer()))
        op.execute(
            classes.update()
            .where(classes.c.duration_minutes.is_(None))
            .values(duration_minutes=60)
        )
        op.alter_column(
            CLASSES, "duration_minutes", existing_type=sa.Integer(), nullable=False
        )
