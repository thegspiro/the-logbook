"""Ranked choice: what a tie for last place in a middle round means.

Adds ``elections.rcv_last_place_tie``. When two or more candidates tie for
the fewest votes in a round that is not the last, the department chooses
how the count settles it (owner decisions 2026-12-14 and 2026-12-15). Each
election stores the rule, starting from the department's default:

- ``earlier_rounds`` (default) — the tied candidate with fewer votes in the
  most recent round that separated them is dropped, then a fixed draw. This
  is the rule the count used before the choice existed (#5255), so existing
  elections keep their results.
- ``eliminate_all`` — every candidate tied for last is dropped in that round
  together.
- ``runoff`` — the count stops with no winner, the tie is flagged, and the
  candidates still in the count go to a runoff under the election's runoff
  settings.

Existing rows take the default through ``server_default``. ``elections`` is
created by a migration, but the step is still guarded on the table and the
column so it is safe on a database ``create_all`` built and safe to run
twice.

Revision ID: d24c57dfaceb
Revises: 28d4027b4355
Create Date: 2026-12-14 19:33:00.000000
"""

import sqlalchemy as sa
from alembic import op

revision = "d24c57dfaceb"
down_revision = "28d4027b4355"
branch_labels = None
depends_on = None

TABLE = "elections"
COLUMN = "rcv_last_place_tie"


def _columns() -> set:
    inspector = sa.inspect(op.get_bind())
    if TABLE not in inspector.get_table_names():
        return set()
    return {c["name"] for c in inspector.get_columns(TABLE)}


def _has_table() -> bool:
    return TABLE in sa.inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if not _has_table() or COLUMN in _columns():
        return
    op.add_column(
        TABLE,
        sa.Column(
            COLUMN,
            sa.String(20),
            nullable=False,
            server_default="earlier_rounds",
        ),
    )


def downgrade() -> None:
    if COLUMN in _columns():
        op.drop_column(TABLE, COLUMN)
