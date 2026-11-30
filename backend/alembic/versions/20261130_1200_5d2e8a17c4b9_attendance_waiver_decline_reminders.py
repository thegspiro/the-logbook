"""Attendance waiver decline reminders

Revision ID: 5d2e8a17c4b9
Revises: b8e4d2a6c1f3
Create Date: 2026-11-30 12:00:00.000000

``attendance_waiver_decline_reminders``: one row per reminder to ask to be
excused, sent to a member who answered Not going to a session that counts
against them (owner decision 2026-11-30). Unique on ``(event_id, user_id,
workflow)`` so a member is reminded about a session once, however many sweeps
see it (CLAUDE.md pitfall #36).

A new, empty table: no existing row is touched, so nothing needs settling
(pitfall #35). The step is guarded on the table being missing and the tables
it points at being there, so it is safe on a database ``create_all`` built and
safe to run twice (pitfall #26).

The downgrade drops the table. The previous release does not read it, so it
boots against the downgraded database; the only loss is the record of which
reminders went out, so a re-upgrade could remind a member a second time about
a session still inside its window.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "5d2e8a17c4b9"
down_revision: Union[str, None] = "b8e4d2a6c1f3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

REMINDERS = "attendance_waiver_decline_reminders"
# The tables the reminder points at, named so a test can point the migration
# at scratch copies.
ORGANIZATIONS = "organizations"
EVENTS = "events"
USERS = "users"
UQ_SESSION_MEMBER = "uq_attendance_waiver_decline_reminders_session_member"
IX_ORG = "ix_attendance_waiver_decline_reminders_org"
IX_USER = "ix_attendance_waiver_decline_reminders_user"
# AttendanceWaiverWorkflow as this revision finds it, written out so a later
# edit to the enum cannot rewrite this step.
WORKFLOWS = ("training_session", "business_meeting")


def _tables() -> set:
    return set(sa.inspect(op.get_bind()).get_table_names())


def upgrade() -> None:
    existing = _tables()
    if REMINDERS in existing or not {ORGANIZATIONS, EVENTS, USERS} <= existing:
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
            "workflow",
            sa.Enum(*WORKFLOWS, name="attendancewaiverworkflow"),
            nullable=False,
        ),
        sa.Column(
            "event_id",
            sa.String(36),
            sa.ForeignKey(f"{EVENTS}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey(f"{USERS}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("event_id", "user_id", "workflow", name=UQ_SESSION_MEMBER),
    )
    op.create_index(IX_ORG, REMINDERS, ["organization_id"])
    op.create_index(IX_USER, REMINDERS, ["user_id"])


def downgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {REMINDERS}")
