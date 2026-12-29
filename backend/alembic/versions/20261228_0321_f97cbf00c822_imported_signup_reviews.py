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

And two columns:

* ``external_shift_hours.vouched_for`` — whether somebody other than the
  member stands behind an outside shift. Unset on every shift already on
  record: the timestamps cannot prove that a member did not change one just
  after it was imported or reviewed, so an officer is asked instead.

* ``admin_hours_entries.times_assumed`` — whether imported office hours came
  with no clock times, so that their times are fillers from midnight. Unset on
  entries already on record: a filler there cannot be told from hours that did
  begin at midnight, so they are compared by the times they carry.

A roster imported before this release is not listed until it is committed again.

The downgrade drops the table, losing which sign-ups were still open and who
settled the others. The attendance, seats and hours officers recorded from the
list are ordinary records in their own tables, and stay. It drops the columns
too, and upgrading again leaves them unset on every record.

Revision ID: f97cbf00c822
Revises: 3f9b6d20c8e7
Create Date: 2026-12-28 03:21:54.390437

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f97cbf00c822"
down_revision: Union[str, None] = "3f9b6d20c8e7"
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
OFFICE = "admin_hours_entries"
ASSUMED = "times_assumed"


def _columns(table: str) -> set[str]:
    """Empty when create_all has yet to build the table."""
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return set()
    return {column["name"] for column in inspector.get_columns(table)}


def _add_flag(table: str, name: str) -> None:
    columns = _columns(table)
    if not columns or name in columns:
        return
    op.add_column(
        table,
        sa.Column(name, sa.Boolean(), nullable=False, server_default="0"),
    )


def upgrade() -> None:
    _add_flag(HOURS, VOUCHED)
    _add_flag(OFFICE, ASSUMED)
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
        # Ciphertext (EncryptedText on the model), longer than the note itself.
        sa.Column("note", sa.Text(), nullable=True),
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
    for table, name in ((HOURS, VOUCHED), (OFFICE, ASSUMED)):
        if name in _columns(table):
            op.drop_column(table, name)
