"""Store settings: keep the sales-tax rate to a thousandth of a percent.

``store_settings.tax_rate`` is a fraction held as ``NUMERIC(6, 4)``, four
places, so a rate stated to three decimals of a percent could not be stored:
New York City's 8.875% (0.08875) was rounded to 0.0888 and every order was
taxed at 8.88%. The column widens to ``NUMERIC(7, 5)``, which holds every rate
from 0 to 1 to five places.

Widening keeps every value already stored, so the upgrade needs no backfill
(pitfall #35). The downgrade narrows back to four places, and MySQL rounds a
five-place rate to four as it converts: the same loss the old column had.

Revision ID: dc537c0b4489
Revises: 5d393e8331be
Create Date: 2026-12-15 05:29:00.000000
"""

import sqlalchemy as sa
from alembic import op

revision = "dc537c0b4489"
down_revision = "5d393e8331be"
branch_labels = None
depends_on = None

TABLE = "store_settings"


def _alter(precision: int, scale: int, existing: tuple) -> None:
    if not sa.inspect(op.get_bind()).has_table(TABLE):
        return
    op.alter_column(
        TABLE,
        "tax_rate",
        type_=sa.Numeric(precision, scale),
        existing_type=sa.Numeric(*existing),
        existing_nullable=False,
        existing_server_default="0",
    )


def upgrade() -> None:
    _alter(7, 5, (6, 4))


def downgrade() -> None:
    _alter(6, 4, (7, 5))
