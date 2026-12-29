"""Link an office copied onto a history record to the term it came from

A member's offices are copied onto their history record, and the ones still
held are ended there when the member leaves. The link says which entry on the
record each office is, whatever its name and dates are corrected to later.
``historical_members.departure_closed_offices`` keeps which of them the latest
departure ended, so that undoing a drop gives back those and no others.

No row needs settling: a title without a link is matched by its name and start
day, as before. The downgrade drops both columns: the links are lost,
and undoing a drop made before it leaves the ended offices as they are.

Revision ID: e2f60b8a37d5
Revises: c5e1a7d3b9f4
Create Date: 2026-12-27 01:30:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e2f60b8a37d5"
down_revision: Union[str, None] = "c5e1a7d3b9f4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "historical_member_period_titles"
TERMS = "member_position_terms"
COLUMN = "position_term_id"
PEOPLE = "historical_members"
CLOSED_OFFICES = "departure_closed_offices"
FK_NAME = "fk_history_period_titles_position_term"


def _inspector() -> sa.engine.reflection.Inspector:
    return sa.inspect(op.get_bind())


def _present() -> tuple[bool, bool]:
    """Whether the column is there, and whether anything links it."""
    columns = {c["name"] for c in _inspector().get_columns(TABLE)}
    linked = any(
        COLUMN in key["constrained_columns"]
        for key in _inspector().get_foreign_keys(TABLE)
    )
    return COLUMN in columns, linked


def _people_have_it() -> bool:
    return CLOSED_OFFICES in {c["name"] for c in _inspector().get_columns(PEOPLE)}


def upgrade() -> None:
    if PEOPLE in _inspector().get_table_names() and not _people_have_it():
        op.add_column(PEOPLE, sa.Column(CLOSED_OFFICES, sa.JSON(), nullable=True))
    if not {TABLE, TERMS} <= set(_inspector().get_table_names()):
        return
    has_column, linked = _present()
    if not has_column:
        op.add_column(TABLE, sa.Column(COLUMN, sa.String(36), nullable=True))
    if not linked:
        op.create_foreign_key(
            FK_NAME, TABLE, TERMS, [COLUMN], ["id"], ondelete="SET NULL"
        )


def downgrade() -> None:
    if PEOPLE in _inspector().get_table_names() and _people_have_it():
        op.drop_column(PEOPLE, CLOSED_OFFICES)
    if TABLE not in _inspector().get_table_names():
        return
    for key in _inspector().get_foreign_keys(TABLE):
        if COLUMN in key["constrained_columns"]:
            op.drop_constraint(key["name"], TABLE, type_="foreignkey")
    if _present()[0]:
        op.drop_column(TABLE, COLUMN)
