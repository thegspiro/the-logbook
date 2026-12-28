"""Imported sign-ups for officers to review

A staffing roster says who signed up; the hours files say who recorded time.
A past sign-up that no recorded time backs is now listed for officers to
settle, instead of being taken as attendance (owner decisions, 2026-12-28).

New table, additive:

* ``imported_signup_reviews`` — one row per roster seat no shift hours were
  paired with: what the seat was, the seat, event and answer the roster wrote,
  whether other recorded time backs it, and what an officer decided. Unique on
  (organization, source system, seat), so committing the roster again lists
  nothing twice.

And one column:

* ``external_shift_hours.vouched_for`` — whether somebody other than the
  member stands behind an outside shift. Set here on shifts another person
  reviewed and on imported ones the member has not edited since; a shift whose
  history cannot be told stays unset, so an officer is asked. An import file
  without row ids left no trace of its shifts, and those stay unset too.

A roster imported before this release is not
listed until it is committed again.

The downgrade drops the table, losing which sign-ups were still open and who
settled the others. The attendance, seats and hours officers recorded from the
list are ordinary records in their own tables, and stay. It drops the column
too, which upgrading again works out afresh.

Revision ID: f97cbf00c822
Revises: b6d41f0e7c25
Create Date: 2026-12-28 03:21:54.390437

"""

from datetime import timedelta
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f97cbf00c822"
down_revision: Union[str, None] = "b6d41f0e7c25"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "imported_signup_reviews"
# Each is one create_all may build after this runs (pitfall #26); it then
# builds this table from the models too.
PARENTS = (
    "organizations",
    "historical_imports",
    "users",
    "shift_assignments",
    "events",
    "event_rsvps",
)


HOURS = "external_shift_hours"
VOUCHED = "vouched_for"
LEDGER = "imported_source_records"
# Saving a review stamps ``updated_at`` just after ``reviewed_at``.
REVIEW_SAVES_WITHIN = timedelta(seconds=5)


def _hours_columns() -> set[str]:
    """Empty when create_all has yet to build the table."""
    inspector = sa.inspect(op.get_bind())
    if HOURS not in inspector.get_table_names():
        return set()
    return {column["name"] for column in inspector.get_columns(HOURS)}


def _add_vouched_for() -> None:
    columns = _hours_columns()
    if not columns or VOUCHED in columns:
        return
    op.add_column(
        HOURS,
        sa.Column(VOUCHED, sa.Boolean(), nullable=False, server_default="0"),
    )
    connection = op.get_bind()
    imported: set[str] = set()
    if LEDGER in sa.inspect(connection).get_table_names():
        ledger = sa.table(LEDGER, sa.column("record_kind"), sa.column("record_id"))
        imported = set(
            connection.scalars(
                sa.select(ledger.c.record_id).where(ledger.c.record_kind == HOURS)
            )
        )
    hours = sa.table(
        HOURS,
        sa.column("id"),
        sa.column("user_id"),
        sa.column("status"),
        sa.column("reviewed_by"),
        sa.column("reviewed_at", sa.DateTime()),
        sa.column("created_at", sa.DateTime()),
        sa.column("updated_at", sa.DateTime()),
        sa.column(VOUCHED, sa.Boolean()),
    )
    rows = connection.execute(sa.select(hours).where(hours.c.status == "counted"))
    vouched = [
        {"entry_id": row.id}
        for row in rows
        if (row.id in imported and row.updated_at <= row.created_at)
        or (
            row.reviewed_by not in (None, row.user_id)
            and row.reviewed_at is not None
            and row.updated_at - row.reviewed_at <= REVIEW_SAVES_WITHIN
        )
    ]
    if vouched:
        # ``updated_at`` is not the member's or an officer's edit here, and is
        # left as it was: undoing an import reads it as one.
        connection.execute(
            sa.update(hours)
            .where(hours.c.id == sa.bindparam("entry_id"))
            .values({VOUCHED: True}),
            vouched,
        )


def upgrade() -> None:
    _add_vouched_for()
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    if TABLE in tables or not tables.issuperset(PARENTS):
        return
    op.create_table(
        TABLE,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "organization_id",
            sa.String(36),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "historical_import_id",
            sa.String(36),
            sa.ForeignKey("historical_imports.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("source_system", sa.String(100), nullable=False),
        sa.Column("seat_key", sa.String(100), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="open"),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "shift_assignment_id",
            sa.String(36),
            sa.ForeignKey("shift_assignments.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column(
            "event_id",
            sa.String(36),
            sa.ForeignKey("events.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column(
            "event_rsvp_id",
            sa.String(36),
            sa.ForeignKey("event_rsvps.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("activity", sa.String(200), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("has_times", sa.Boolean(), nullable=False, server_default="1"),
        sa.Column("matched_kind", sa.String(40), nullable=True),
        sa.Column("matched_record_id", sa.String(36), nullable=True),
        sa.Column(
            "covered_by_user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_seat_id", sa.String(36), nullable=True),
        sa.Column("created_time_id", sa.String(36), nullable=True),
        sa.Column("recorded_start_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("recorded_end_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("previous_status", sa.String(20), nullable=True),
        sa.Column("note", sa.String(500), nullable=True),
        sa.Column(
            "resolved_by",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint(
            "organization_id",
            "source_system",
            "seat_key",
            name=f"uq_{TABLE}_seat",
        ),
        sa.CheckConstraint("kind IN ('shift', 'event')", name=f"ck_{TABLE}_kind"),
        sa.CheckConstraint(
            "status IN ('open', 'matched', 'recorded', 'absent', 'covered', "
            "'dismissed')",
            name=f"ck_{TABLE}_status",
        ),
    )
    op.create_index(
        f"ix_{TABLE}_list",
        TABLE,
        ["organization_id", "kind", "status", "starts_at"],
    )


def downgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {TABLE}")
    if VOUCHED in _hours_columns():
        op.drop_column(HOURS, VOUCHED)
