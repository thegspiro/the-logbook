"""Exchange acceptance, the answer behind a check-in, evaluation history

Columns for three owner decisions:

* ``shift_swap_requests.target_accepted_at`` (SCH2-87): when the colleague a
  two-way exchange names agreed to it. NULL on every existing row, so an
  exchange already pending waits for its colleague before an officer decides
  it. Nothing recorded whether they had agreed.
* ``event_rsvps.answer_before_check_in``, ``guests_before_check_in`` and
  ``present_without_seat`` (EV2-83): what a member had answered before a
  check-in made them Going, and whether they are present at a full event
  without a seat. Existing check-ins keep NULL and 0: their earlier answer was
  overwritten and cannot be recovered, and they keep the seat they were given.
* ``shift_evaluation_versions`` (SCH2-42): what a submitted evaluation said
  before each change. Changes made before this are not in it.

Every step is guarded on existence (pitfall #26). No existing row is
rewritten.

Downgrade drops the columns and the table, and with them which exchanges were
accepted, the answers a postponement would restore, and every evaluation's
history. Members recorded as present without a seat take one again.

Revision ID: f3a8d15c7e42
Revises: 58196fa56cd7
Create Date: 2026-12-22 18:50:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "f3a8d15c7e42"
down_revision: Union[str, None] = "58196fa56cd7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SWAPS = "shift_swap_requests"
RSVPS = "event_rsvps"
EVALUATIONS = "shift_evaluations"
VERSIONS = "shift_evaluation_versions"


def _has_table(table: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(table)


def _add(table: str, *columns: sa.Column) -> None:
    if not _has_table(table):
        return
    existing = {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}
    for column in columns:
        if column.name not in existing:
            op.add_column(table, column)


def _drop(table: str, *names: str) -> None:
    if not _has_table(table):
        return
    existing = {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}
    for name in names:
        if name in existing:
            op.drop_column(table, name)


def upgrade() -> None:
    _add(
        SWAPS,
        sa.Column("target_accepted_at", sa.DateTime(timezone=True), nullable=True),
    )
    _add(
        RSVPS,
        sa.Column("answer_before_check_in", sa.String(20), nullable=True),
        sa.Column("guests_before_check_in", sa.Integer(), nullable=True),
        sa.Column(
            "present_without_seat", sa.Boolean(), nullable=False, server_default="0"
        ),
    )
    if _has_table(EVALUATIONS) and not _has_table(VERSIONS):
        op.create_table(
            VERSIONS,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey("organizations.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "evaluation_id",
                sa.String(36),
                sa.ForeignKey(
                    "shift_evaluations.id",
                    ondelete="CASCADE",
                    name="fk_shift_evaluation_versions_evaluation",
                ),
                nullable=False,
            ),
            sa.Column("number", sa.Integer(), nullable=False),
            sa.Column(
                "changed_by",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("changed_by_name", sa.String(200), nullable=True),
            sa.Column("changed_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("replaced", sa.Text(), nullable=False),
            sa.UniqueConstraint(
                "evaluation_id", "number", name="uq_shift_evaluation_version_number"
            ),
        )
        op.create_index(
            "idx_shift_evaluation_version_org", VERSIONS, ["organization_id"]
        )


def downgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {VERSIONS}")
    _drop(
        RSVPS,
        "present_without_seat",
        "guests_before_check_in",
        "answer_before_check_in",
    )
    _drop(SWAPS, "target_accepted_at")
