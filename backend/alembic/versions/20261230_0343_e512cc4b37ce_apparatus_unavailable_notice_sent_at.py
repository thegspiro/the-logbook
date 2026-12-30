"""Record when a rig's out-of-service notice was last sent

* ``apparatus.unavailable_notice_sent_at`` -- nullable. The notice to
  schedulers has a 30-minute cool-down for each rig, measured from this.

An addition only: a rig already stored reads NULL, "never sent", so its next
notice goes out as before (pitfall #35). Both directions check for the table
and the column first, so the revision is safe to run twice and on a database
``create_all`` built (pitfall #26).

Downgrade drops the column. The previous release does not read it.

Revision ID: e512cc4b37ce
Revises: 5449776f37e4
Create Date: 2026-12-30 03:43:31.990597
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e512cc4b37ce"
down_revision: Union[str, None] = "5449776f37e4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "apparatus"
COLUMN = "unavailable_notice_sent_at"


def _columns() -> set[str]:
    inspector = sa.inspect(op.get_bind())
    if TABLE not in inspector.get_table_names():
        return set()
    return {c["name"] for c in inspector.get_columns(TABLE)}


def upgrade() -> None:
    columns = _columns()
    if columns and COLUMN not in columns:
        op.add_column(
            TABLE, sa.Column(COLUMN, sa.DateTime(timezone=True), nullable=True)
        )


def downgrade() -> None:
    if COLUMN in _columns():
        op.drop_column(TABLE, COLUMN)
