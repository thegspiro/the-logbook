"""Let an officer withdraw a qualification that completed training earned.

Adds three nullable columns to ``member_qualifications``:

* ``withdrawn_at``      -- when an officer withdrew the card; NULL on a card
                           that counts
* ``withdrawn_by``      -- the id of the user who did (no foreign key: the
                           audit log is the lasting record)
* ``withdrawn_reason``  -- the reason they gave, if any

A withdrawn card stays on record and no reader counts it. Removing a
training-earned card used to delete it, and the next save of any of the
member's records on the course handed it back.

Existing rows: every column is added NULL, so every card on record reads as
not withdrawn and counts exactly as it did. No row is rewritten.

Each column is added only where it is absent, and the step is skipped where
the table itself is absent: a database ``create_all`` builds later gets the
columns from the model.

Downgrade drops the three columns. Cards withdrawn in the meantime count
again from that moment, because the decision is what the columns hold; take
note of them first (``SELECT ... WHERE withdrawn_at IS NOT NULL``).

Revision ID: 3e5a91c7d2b4
Revises: 7c0e8d245cf9
Create Date: 2026-12-12 01:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "3e5a91c7d2b4"
down_revision: Union[str, None] = "7c0e8d245cf9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Names as module constants, so the migration test can run it on a prefixed
# scratch table in the real database.
CARDS = "member_qualifications"
AT = "withdrawn_at"
BY = "withdrawn_by"
REASON = "withdrawn_reason"


def _columns() -> set:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(CARDS):
        return set()
    return {column["name"] for column in inspector.get_columns(CARDS)}


def upgrade() -> None:
    if not sa.inspect(op.get_bind()).has_table(CARDS):
        return
    present = _columns()
    if AT not in present:
        op.add_column(CARDS, sa.Column(AT, sa.DateTime(timezone=True), nullable=True))
    if BY not in present:
        op.add_column(CARDS, sa.Column(BY, sa.String(36), nullable=True))
    if REASON not in present:
        op.add_column(CARDS, sa.Column(REASON, sa.Text(), nullable=True))


def downgrade() -> None:
    present = _columns()
    for name in (REASON, BY, AT):
        if name in present:
            op.drop_column(CARDS, name)
