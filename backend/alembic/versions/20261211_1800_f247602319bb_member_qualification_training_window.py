"""A hand-entered qualification keeps training's dates beside its own

Three new columns on ``member_qualifications``: ``training_supported``,
``training_granted_on`` and ``training_expires_on`` (owner decision,
2026-12-11).

A card an officer entered had one validity window. When a completed course
also supported the qualification, the only place to put the course's dates was
on top of the officer's, and once written there they could not be told apart:
voiding or unmapping the completion left the officer's card carrying a date
nothing supported any more. Leaving the card alone instead would have kept a
member with current training off a seat because an older card had lapsed.

The training-derived window is now stored separately, on the same row, and the
member is qualified while either window is in force. Only a hand-entered row
uses the new columns; a card that came from training alone keeps its dates in
``granted_on`` and ``expires_on`` as before. So no existing row needs
changing: every one reads as "not supported by training" until the next sync
of one of the member's records says otherwise.

Each column is added only where it is absent, and the step is skipped where
the table itself is absent: a database ``create_all`` builds later gets the
columns from the model (pitfall #26).

Downgrade drops the three columns. A hand-entered card then counts on the
officer's dates alone, as it did before.

Revision ID: f247602319bb
Revises: bd1d36c26e86
Create Date: 2026-12-11 18:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "f247602319bb"
down_revision: Union[str, None] = "bd1d36c26e86"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Names as module constants, so the migration test can run it on a prefixed
# scratch table in the real database.
CARDS = "member_qualifications"
SUPPORTED = "training_supported"
GRANTED = "training_granted_on"
EXPIRES = "training_expires_on"


def _columns() -> set:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(CARDS):
        return set()
    return {column["name"] for column in inspector.get_columns(CARDS)}


def upgrade() -> None:
    if not sa.inspect(op.get_bind()).has_table(CARDS):
        return
    present = _columns()
    if SUPPORTED not in present:
        op.add_column(
            CARDS,
            sa.Column(
                SUPPORTED, sa.Boolean(), nullable=False, server_default=sa.false()
            ),
        )
    if GRANTED not in present:
        op.add_column(CARDS, sa.Column(GRANTED, sa.Date(), nullable=True))
    if EXPIRES not in present:
        op.add_column(CARDS, sa.Column(EXPIRES, sa.Date(), nullable=True))


def downgrade() -> None:
    present = _columns()
    for column in (EXPIRES, GRANTED, SUPPORTED):
        if column in present:
            op.drop_column(CARDS, column)
