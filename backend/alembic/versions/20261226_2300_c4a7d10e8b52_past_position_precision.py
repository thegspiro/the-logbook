"""How much of a position term's dates is known

Earlier offices can now be entered by hand (owner request 2026-12-26), and
those often have only a year or a month. Each side of a term gains a precision
and an "approximate" mark. Every term already on file was stamped by the app
on the day it happened, so the defaults (an exact day, not approximate) are
right for all of them and no row needs settling.

The downgrade drops the four columns: a year-only term then reads as running
from the first to the last day of its years.

Revision ID: c4a7d10e8b52
Revises: 3d8f5b27c914
Create Date: 2026-12-26 23:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c4a7d10e8b52"
down_revision: Union[str, None] = "3d8f5b27c914"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "member_position_terms"
SIDES = ("started", "ended")


def _columns() -> set[str]:
    inspector = sa.inspect(op.get_bind())
    if TABLE not in inspector.get_table_names():
        return set()
    return {column["name"] for column in inspector.get_columns(TABLE)}


def upgrade() -> None:
    present = _columns()
    if not present:
        return
    for side in SIDES:
        if f"{side}_precision" not in present:
            op.add_column(
                TABLE,
                sa.Column(
                    f"{side}_precision",
                    sa.Enum("day", "month", "year", name="dateprecision"),
                    nullable=False,
                    server_default="day",
                ),
            )
        if f"{side}_circa" not in present:
            op.add_column(
                TABLE,
                sa.Column(
                    f"{side}_circa", sa.Boolean(), nullable=False, server_default="0"
                ),
            )


def downgrade() -> None:
    present = _columns()
    for side in SIDES:
        for column in (f"{side}_circa", f"{side}_precision"):
            if column in present:
                op.drop_column(TABLE, column)
