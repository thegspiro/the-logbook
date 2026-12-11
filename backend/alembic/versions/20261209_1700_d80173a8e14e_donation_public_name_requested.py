"""Fundraising: the name a donor asked to be shown under

Adds ``donations.public_name_requested``: the wording the donor asked for on
the public website ("The Smith Family"), typed by whoever records the gift.
Where it is set, it is the name offered for review in place of the gift's
own; it still reaches the website only once somebody approves that text.

Existing rows need no settling. The column is nullable and starts empty,
which reads as "nothing asked": every gift already there offers the name it
offered before, and no review decision changes.

The column is added only where it is absent, and a database without the
table is skipped (pitfall #26).

Downgrade drops the column and with it every wording typed there; a name
approved under that wording then no longer matches what the gift offers, so
it leaves the website until reviewed again. Gifts are otherwise untouched.

Revision ID: d80173a8e14e
Revises: bb4e71b335a0
Create Date: 2026-12-09 17:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "d80173a8e14e"
down_revision: Union[str, None] = "bb4e71b335a0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Module constants, so the migration test can run it on a prefixed scratch
# table in the real database.
DONATIONS = "donations"
COLUMN = "public_name_requested"
LENGTH = 255


def _present() -> bool:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(DONATIONS):
        return False
    return COLUMN in {column["name"] for column in inspector.get_columns(DONATIONS)}


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table(DONATIONS) and not _present():
        op.add_column(DONATIONS, sa.Column(COLUMN, sa.String(LENGTH), nullable=True))


def downgrade() -> None:
    if _present():
        op.drop_column(DONATIONS, COLUMN)
