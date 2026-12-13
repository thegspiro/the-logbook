"""Waiver requests: link the requests one series submission made

Revision ID: afa94e7fe535
Revises: 9aceacfc6cb1
Create Date: 2026-12-10 21:43:54.882677

Adds to ``attendance_waiver_requests``:

* ``series_batch_id`` (VARCHAR(36), nullable): shared by the requests a member
  made for every session of a series in one submission;
* ``ix_attendance_waiver_requests_org_series`` on
  (``organization_id``, ``series_batch_id``), for finding a submission's
  requests.

Owner decision of 2026-12-10: a series submission tells each decider once,
not once per session, and the queue shows its requests together. Each
request is still decided on its own.

Existing rows: the column is nullable with no default, so every existing
request gets NULL, which means "made on its own". Requests sent one by one
for a series before this revision cannot be told apart from separate
requests, so no backfill is attempted. No row is rewritten.

Safe to run twice, and tolerant of a database where the table does not
exist yet (CLAUDE.md pitfall #26): the column and the index are each added
only when the table exists and they do not. The downgrade drops whichever
exists, which loses only the grouping; every request stays.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "afa94e7fe535"
down_revision: Union[str, None] = "9aceacfc6cb1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Named so the migration's test can point it at a scratch copy.
TABLE = "attendance_waiver_requests"
COLUMN = "series_batch_id"
INDEX = "ix_attendance_waiver_requests_org_series"


def _state() -> tuple[set[str], set[str]] | None:
    """The table's column and index names, or None when it does not exist."""
    inspector = sa.inspect(op.get_bind())
    if TABLE not in inspector.get_table_names():
        return None
    return (
        {c["name"] for c in inspector.get_columns(TABLE)},
        {i["name"] for i in inspector.get_indexes(TABLE)},
    )


def upgrade() -> None:
    state = _state()
    if state is None:
        return
    columns, indexes = state
    if COLUMN not in columns:
        op.add_column(TABLE, sa.Column(COLUMN, sa.String(36), nullable=True))
    if INDEX not in indexes:
        op.create_index(INDEX, TABLE, ["organization_id", COLUMN])


def downgrade() -> None:
    state = _state()
    if state is None:
        return
    columns, indexes = state
    if INDEX in indexes:
        op.drop_index(INDEX, table_name=TABLE)
    if COLUMN in columns:
        op.drop_column(TABLE, COLUMN)
