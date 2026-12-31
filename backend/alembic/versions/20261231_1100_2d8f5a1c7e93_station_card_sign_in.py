"""Add signing in at a shared station with a member card and PIN

Adds ``station_pins``, one row for each member who has set a PIN, and
``stations.card_sign_in``, which switches the card off for one station.

Additive. Stations already registered take cards, which changes nothing until a
member sets a PIN. The downgrade drops the PINs; members would set them again.

Revision ID: 2d8f5a1c7e93
Revises: 7c4e19b0a6d2
Create Date: 2026-12-31 11:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "2d8f5a1c7e93"
down_revision: Union[str, None] = "7c4e19b0a6d2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

STATIONS = "stations"
USERS = "users"
PINS = "station_pins"


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _takes_cards_already() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(STATIONS)
    return "card_sign_in" in {column["name"] for column in columns}


def upgrade() -> None:
    tables = _tables()
    # Both exist on every real database; an empty one builds these from the
    # models instead.
    if STATIONS in tables and not _takes_cards_already():
        op.add_column(
            STATIONS,
            sa.Column("card_sign_in", sa.Boolean(), nullable=False, server_default="1"),
        )
    if USERS in tables and PINS not in tables:
        op.create_table(
            PINS,
            sa.Column(
                "user_id",
                sa.String(36),
                sa.ForeignKey(f"{USERS}.id", ondelete="CASCADE"),
                primary_key=True,
            ),
            sa.Column("pin_hash", sa.String(255), nullable=False),
            sa.Column("wrong_tries", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("turned_off_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("sign_in_provider", sa.String(50), nullable=True),
            sa.Column("set_at", sa.DateTime(timezone=True), nullable=False),
        )


def downgrade() -> None:
    op.execute(sa.text(f"DROP TABLE IF EXISTS {PINS}"))
    if STATIONS in _tables() and _takes_cards_already():
        op.drop_column(STATIONS, "card_sign_in")
