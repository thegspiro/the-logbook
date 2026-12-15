"""Historical import: business meetings

Adds ``historical_imports.meeting_settings``, a nullable JSON column holding
how a historical import finds business meetings in its export: a yes/no column
marking meeting rows, or the department's meeting schedule (week of the month,
weekday and time window), and how many members a date needs to count as a
meeting held.

Existing imports have none and read it as "detect from the headers", as the
other settings columns do; no row is backfilled and no other table is touched.
The downgrade drops the column, losing only those settings; meetings an import
already created are kept.

Revision ID: b0562b9f2e1c
Revises: 28d4027b4355
Create Date: 2026-12-15 18:18:35.544192

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b0562b9f2e1c"
down_revision: Union[str, None] = "28d4027b4355"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

IMPORTS = "historical_imports"
COLUMN = "meeting_settings"


def _has_table() -> bool:
    return IMPORTS in sa.inspect(op.get_bind()).get_table_names()


def _has_column() -> bool:
    inspector = sa.inspect(op.get_bind())
    if IMPORTS not in inspector.get_table_names():
        return False
    return COLUMN in {c["name"] for c in inspector.get_columns(IMPORTS)}


def upgrade() -> None:
    if _has_table() and not _has_column():
        op.add_column(IMPORTS, sa.Column(COLUMN, sa.JSON(), nullable=True))


def downgrade() -> None:
    if _has_column():
        op.drop_column(IMPORTS, COLUMN)
