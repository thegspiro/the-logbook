"""Event templates: add staffing roles

Revision ID: 097ac272f0b8
Revises: afa94e7fe535
Create Date: 2026-12-11 18:45:00.000000

Adds ``event_templates.staffing_roles`` (JSON, nullable): the volunteer signup
sheet an outreach template opens on each event made from it, as a list of
``{"role", "count", "essential"}`` in the canonical shape
``app/utils/outreach_roles`` settles on every write. Only an outreach template
(public education, fundraiser, ceremony, social) may carry it.

Existing rows: the column is nullable with no default, so every existing
template gets NULL, which means "no signup sheet" — an event made from it
opens none, exactly as before. No row is rewritten.

Safe to run twice: the column is added only when the table exists and the
column does not. The downgrade drops the column, which loses the roles saved
on templates; events already created from a template are unaffected, because
their roles live in ``events.staffing_roles``.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "097ac272f0b8"
down_revision: Union[str, None] = "afa94e7fe535"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "event_templates"
COLUMN = "staffing_roles"


def _table_and_column() -> tuple[bool, bool]:
    inspector = sa.inspect(op.get_bind())
    if TABLE not in inspector.get_table_names():
        return False, False
    return True, COLUMN in {c["name"] for c in inspector.get_columns(TABLE)}


def upgrade() -> None:
    has_table, has_column = _table_and_column()
    if has_table and not has_column:
        op.add_column(TABLE, sa.Column(COLUMN, sa.JSON(), nullable=True))


def downgrade() -> None:
    has_table, has_column = _table_and_column()
    if has_table and has_column:
        op.drop_column(TABLE, COLUMN)
