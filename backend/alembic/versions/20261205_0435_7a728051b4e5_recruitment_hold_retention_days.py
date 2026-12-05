"""Recruitment hold retention days

``membership_pipelines`` gains ``recruitment_hold_retention_days``: how many
days a paused pipeline keeps an application on file before it is made
inactive. NULL keeps it until recruitment re-opens.

Existing rows (CLAUDE.md pitfall #35). The column is nullable with no default,
so every existing pipeline, paused or not, starts with NULL and keeps its held
applications exactly as before. The step checks first, so the revision is safe
to run twice and safe on a database ``create_all`` built (pitfall #26).

Downgrade drops the column. A limit a department set is lost with it; no
application changes, because the limit is only acted on by the hourly task of
the release that reads it.

Revision ID: 7a728051b4e5
Revises: d4e371e0032e
Create Date: 2026-12-05 04:35:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7a728051b4e5"
down_revision: Union[str, None] = "d4e371e0032e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Module-level so the migration test can point the steps at a scratch copy.
PIPELINES = "membership_pipelines"
COLUMN = "recruitment_hold_retention_days"


def _has_column() -> bool | None:
    """Whether the column is there; None when the table itself is not."""
    inspector = sa.inspect(op.get_bind())
    if PIPELINES not in inspector.get_table_names():
        return None
    return COLUMN in {c["name"] for c in inspector.get_columns(PIPELINES)}


def upgrade() -> None:
    if _has_column() is False:
        op.add_column(PIPELINES, sa.Column(COLUMN, sa.Integer(), nullable=True))


def downgrade() -> None:
    if _has_column() is True:
        op.drop_column(PIPELINES, COLUMN)
