"""The physicals information page can hold formatted text

One additive step: ``screening_info_pages.content_format``, ``VARCHAR(10)
NOT NULL DEFAULT 'text'``. It says whether the three instruction fields and
the FAQ answers hold plain text or the rich-text subset of
``app/utils/rich_text.py``. Every page already saved was written as plain
text, and the server default settles each existing row to exactly that, so no
row changes meaning (CLAUDE.md pitfall #35).

Skipped when the table does not exist yet (pitfall #26) — ``create_all``
then builds it from the model, which declares the column — and when the
column is already there, so it is safe to run twice.

Downgrade drops the column. A page saved with formatting afterwards still
holds its HTML, which the previous release shows as plain text, tags and all,
until an officer re-saves it.

Revision ID: c9558088051d
Revises: 7a728051b4e5
Create Date: 2026-12-05 05:20:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c9558088051d"
down_revision: Union[str, None] = "7a728051b4e5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "screening_info_pages"
COLUMN = "content_format"


def _has_column() -> bool:
    inspector = sa.inspect(op.get_bind())
    if TABLE not in inspector.get_table_names():
        return False
    return COLUMN in {c["name"] for c in inspector.get_columns(TABLE)}


def _has_table() -> bool:
    return TABLE in sa.inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if not _has_table() or _has_column():
        return
    op.add_column(
        TABLE,
        sa.Column(COLUMN, sa.String(10), nullable=False, server_default="text"),
    )


def downgrade() -> None:
    if _has_column():
        op.drop_column(TABLE, COLUMN)
