"""Record the last month-end report that counted a stored lapse date

* ``training_unmet_since.last_reported_on`` — nullable date, the as-of date of
  the last monthly report that counted the lapse. The monthly send rebuilds a
  month's report on every day of its seven-day window; a row that report
  already counted is kept by a later retry even if its requirement was
  switched off in between, where clearing it would restart the chief's
  escalation clock.

Existing rows need no settling (pitfall #35): NULL reads as "not yet counted
this month", so a row is cleared by the first report that does not count its
lapse, exactly as before this column. The step is skipped when the table is
absent (``create_all`` builds it from the model, which declares the column) or
the column already exists (pitfall #26).

Downgrade drops the column; the dates themselves are kept.

Revision ID: 719128e18512
Revises: 3e5a91c7d2b4
Create Date: 2026-12-12 21:19:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "719128e18512"
down_revision: Union[str, None] = "3e5a91c7d2b4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# A module constant, so the migration test can run it on a scratch table.
UNMET_SINCE = "training_unmet_since"
COLUMN = "last_reported_on"


def _has_column(table: str, column: str) -> bool:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(table):
        return False
    return column in {c["name"] for c in inspector.get_columns(table)}


def upgrade() -> None:
    if not sa.inspect(op.get_bind()).has_table(UNMET_SINCE):
        return
    if not _has_column(UNMET_SINCE, COLUMN):
        op.add_column(UNMET_SINCE, sa.Column(COLUMN, sa.Date(), nullable=True))


def downgrade() -> None:
    if _has_column(UNMET_SINCE, COLUMN):
        op.drop_column(UNMET_SINCE, COLUMN)
