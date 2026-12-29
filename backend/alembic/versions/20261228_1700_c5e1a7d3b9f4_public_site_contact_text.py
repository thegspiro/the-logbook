"""The public website: the department's own words on its Contact page

Adds ``public_site_settings.contact_text``. It is nullable and NULL means "no
text", so the rows already there need no settling: an existing Contact page
looks as it did.

Added only where it is absent, and skipped where the table does not exist: a
database ``create_all`` builds later gets it from the model (pitfall #26).

Downgrade drops the column, and with it any text written there.

Revision ID: c5e1a7d3b9f4
Revises: f97cbf00c822
Create Date: 2026-12-28 17:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c5e1a7d3b9f4"
down_revision: Union[str, None] = "f97cbf00c822"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# A module constant, so the migration test can run it on a scratch table.
SETTINGS = "public_site_settings"
COLUMN = "contact_text"


def _has_table() -> bool:
    return sa.inspect(op.get_bind()).has_table(SETTINGS)


def _has_column() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(SETTINGS)
    return any(column["name"] == COLUMN for column in columns)


def upgrade() -> None:
    if _has_table() and not _has_column():
        op.add_column(SETTINGS, sa.Column(COLUMN, sa.Text(), nullable=True))


def downgrade() -> None:
    if _has_table() and _has_column():
        op.drop_column(SETTINGS, COLUMN)
