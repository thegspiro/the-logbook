"""Clearance to staff: warnings before a lapse is proposed

``staffing_holds`` gains the ``warned`` state and what a warning has to
remember: ``label`` (what lapsed, encrypted by the application), ``lapses_on``,
``fixed_at`` and ``officers_told_at``.

Adding only. Existing rows keep every value; the new columns are NULL on them,
which reads as "no lapse behind this", and that is true of every hold placed
before this revision, since an officer placed each one by hand.

Idempotent: a column that exists is left alone, and setting the state column
to the same list again changes nothing.

Downgrade deletes rows still in the ``warned`` state, because the older list
has no value for them. None of those members was marked not cleared, so
nobody's clearance changes, but the record that they were warned is lost.

Revision ID: f7b3c58d2e14
Revises: b7d2c49e61a8
Create Date: 2026-12-27 18:30:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "f7b3c58d2e14"
down_revision: Union[str, None] = "b7d2c49e61a8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

HOLDS = "staffing_holds"
OLD_STATES = ("proposed", "in_effect", "dismissed", "ended")
NEW_STATES = ("warned", *OLD_STATES)
COLUMNS = {
    "label": sa.Text(),
    "lapses_on": sa.Date(),
    "fixed_at": sa.DateTime(timezone=True),
    "officers_told_at": sa.DateTime(timezone=True),
}


def _columns() -> set:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(HOLDS):
        return set()
    return {column["name"] for column in inspector.get_columns(HOLDS)}


def _set_states(old: Sequence[str], new: Sequence[str]) -> None:
    op.alter_column(
        HOLDS,
        "state",
        existing_type=sa.Enum(*old),
        type_=sa.Enum(*new),
        existing_nullable=False,
    )


def upgrade() -> None:
    present = _columns()
    if not present:
        return
    _set_states(OLD_STATES, NEW_STATES)
    for name, kind in COLUMNS.items():
        if name not in present:
            op.add_column(HOLDS, sa.Column(name, kind, nullable=True))


def downgrade() -> None:
    present = _columns()
    if not present:
        return
    op.execute(f"DELETE FROM {HOLDS} WHERE state = 'warned'")
    _set_states(NEW_STATES, OLD_STATES)
    for name in COLUMNS:
        if name in present:
            op.drop_column(HOLDS, name)
