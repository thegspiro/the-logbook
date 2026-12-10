"""Scheduling: the training seats that make a shift a training shift

Adds ``shifts.training_positions``: a JSON list, one entry per training
seat, naming the seat it trains for (``[{"position": "driver"}]``). A member
in one is assigned under the ``training:`` token, beside the qualified member
who holds the real seat, and is not counted toward the crew.

Existing rows need no settling. The column is nullable and starts NULL, which
reads as "no training seats": every shift already there is the ordinary shift
it was, and no assignment changes seat.

The column is added only where it is absent, and a database without the
table is skipped (pitfall #26).

Downgrade drops the column, and with it which shifts were training shifts. A
member seated in a training seat keeps their assignment and its
``training:`` seat name, which the older code shows as a crew member in a
seat the shift does not list; it never reads as the driver's or officer's
seat being filled.

Revision ID: 9aceacfc6cb1
Revises: e69886a3794d
Create Date: 2026-12-10 15:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "9aceacfc6cb1"
down_revision: Union[str, None] = "e69886a3794d"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Module constants, so the migration test can run it on a prefixed scratch
# table in the real database.
SHIFTS = "shifts"
COLUMN = "training_positions"


def _present() -> bool:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(SHIFTS):
        return False
    return COLUMN in {column["name"] for column in inspector.get_columns(SHIFTS)}


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table(SHIFTS) and not _present():
        op.add_column(SHIFTS, sa.Column(COLUMN, sa.JSON(), nullable=True))


def downgrade() -> None:
    if _present():
        op.drop_column(SHIFTS, COLUMN)
