"""Attendance waiver closing reminders

Revision ID: 28d4027b4355
Revises: 5d393e8331be
Create Date: 2026-12-15 12:06:46.621895

``attendance_waiver_closing_reminders``: one row per pending request listed in
a warning to its deciders that it is about to close undecided (owner decision
2026-12-15: two days before its last open day, and on that day). Unique on
``(request_id, stage, closes_on)`` so a request is listed in each warning once
for each day it is due to close, however many sweeps see it (CLAUDE.md
pitfall #36); a session that moves gives its request a new closing day.

A new, empty table: no existing row is touched, so nothing needs settling
(pitfall #35). The step is guarded on the table being missing and the tables
it points at being there, so it is safe on a database ``create_all`` built and
safe to run twice (pitfall #26).

The downgrade drops the table. The previous release does not read it, so it
boots against the downgraded database; the only loss is the record of which
warnings went out, so a re-upgrade could warn the deciders a second time about
a request still inside its window.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "28d4027b4355"
down_revision: Union[str, None] = "5d393e8331be"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

REMINDERS = "attendance_waiver_closing_reminders"
# The tables the reminder points at, named so a test can point the migration
# at scratch copies.
ORGANIZATIONS = "organizations"
REQUESTS = "attendance_waiver_requests"
UQ_REQUEST_STAGE_DAY = "uq_attendance_waiver_closing_reminders_request_stage_day"
IX_ORG = "ix_attendance_waiver_closing_reminders_org"


def _tables() -> set:
    return set(sa.inspect(op.get_bind()).get_table_names())


def upgrade() -> None:
    existing = _tables()
    if REMINDERS in existing or not {ORGANIZATIONS, REQUESTS} <= existing:
        return
    op.create_table(
        REMINDERS,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "organization_id",
            sa.String(36),
            sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "request_id",
            sa.String(36),
            sa.ForeignKey(f"{REQUESTS}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("stage", sa.String(16), nullable=False),
        sa.Column("closes_on", sa.Date(), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint(
            "request_id", "stage", "closes_on", name=UQ_REQUEST_STAGE_DAY
        ),
    )
    op.create_index(IX_ORG, REMINDERS, ["organization_id"])


def downgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {REMINDERS}")
