"""Let a shared station show its room's event check-in while it waits

Adds ``stations.show_check_in``. Additive, and off for stations already
registered, so no screen changes until an IT Manager turns it on.

Revision ID: 5b3e9c7d1f48
Revises: b7f41c06d9e5
Create Date: 2026-12-31 13:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "5b3e9c7d1f48"
down_revision: Union[str, None] = "b7f41c06d9e5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

STATIONS = "stations"
COLUMN = "show_check_in"


def _columns() -> set[str] | None:
    """The table's columns; None where only create_all builds the table."""
    inspector = sa.inspect(op.get_bind())
    if STATIONS not in inspector.get_table_names():
        return None
    return {column["name"] for column in inspector.get_columns(STATIONS)}


def upgrade() -> None:
    columns = _columns()
    if columns is not None and COLUMN not in columns:
        op.add_column(
            STATIONS,
            sa.Column(COLUMN, sa.Boolean(), nullable=False, server_default="0"),
        )


def downgrade() -> None:
    if COLUMN in (_columns() or set()):
        op.drop_column(STATIONS, COLUMN)
