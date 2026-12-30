"""Medical screening: hard limit, follow-up owed by the member

The owner's decisions of 2026-12-30.

* ``screening_requirements.hard_limit_months`` -- months after the last
  physical that ended in clearance when it stops counting. Nullable; existing
  requirements have no limit, so nobody's clearance moves on upgrade.
* ``screening_records.follow_up_needed`` (ciphertext) and ``follow_up_due`` --
  what the member still has to provide, and by when. Nullable.
* ``screening_awaiting_reminder_sends.topic`` -- what a reminder was about, now
  that there is more than one kind. Added NOT NULL with the default
  ``waiting``, which is what every existing row is, and made part of the unique
  key. Widening a unique key cannot collide with rows the narrower one allowed.

Each step is skipped when its table is missing (pitfall #26) or already has
the change, so it is safe to run twice.

The downgrade deletes the reminder rows of the new kinds, which the narrower
key could not hold, and loses the limits and the follow-up text.

Revision ID: b7d2c49e61a8
Revises: a5d17c3e9f42
Create Date: 2026-12-30 01:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "b7d2c49e61a8"
down_revision: Union[str, Sequence[str], None] = "a5d17c3e9f42"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_REQUIREMENTS = "screening_requirements"
_RECORDS = "screening_records"
_SENDS = "screening_awaiting_reminder_sends"
_OLD_KEY = "uq_screening_awaiting_reminder"
_NEW_KEY = "uq_screening_awaiting_reminder_topic"


def _inspector():
    return sa.inspect(op.get_bind())


def _add_missing(table: str, columns: Sequence[sa.Column]) -> None:
    present = {column["name"] for column in _inspector().get_columns(table)}
    for column in columns:
        if column.name not in present:
            op.add_column(table, column)


def _drop_present(table: str, names: Sequence[str]) -> None:
    present = {column["name"] for column in _inspector().get_columns(table)}
    for name in names:
        if name in present:
            op.drop_column(table, name)


def _swap_key(add: str, columns: Sequence[str], drop: str) -> None:
    # The new key first: it takes over as the index behind the record's
    # foreign key, without which MySQL refuses to drop the old one.
    present = {key["name"] for key in _inspector().get_unique_constraints(_SENDS)}
    if add not in present:
        op.create_unique_constraint(add, _SENDS, list(columns))
    if drop in present:
        op.drop_constraint(drop, _SENDS, type_="unique")


def upgrade() -> None:
    tables = set(_inspector().get_table_names())
    if _REQUIREMENTS in tables:
        _add_missing(
            _REQUIREMENTS,
            [sa.Column("hard_limit_months", sa.Integer(), nullable=True)],
        )
    if _RECORDS in tables:
        _add_missing(
            _RECORDS,
            [
                sa.Column("follow_up_needed", sa.Text(), nullable=True),
                sa.Column("follow_up_due", sa.Date(), nullable=True),
            ],
        )
    if _SENDS in tables:
        _add_missing(
            _SENDS,
            [
                sa.Column(
                    "topic",
                    sa.String(32),
                    nullable=False,
                    server_default="waiting",
                )
            ],
        )
        _swap_key(
            _NEW_KEY,
            ["screening_record_id", "recipient_id", "topic", "waited_days"],
            _OLD_KEY,
        )


def downgrade() -> None:
    tables = set(_inspector().get_table_names())
    if _SENDS in tables:
        columns = {column["name"] for column in _inspector().get_columns(_SENDS)}
        if "topic" in columns:
            op.execute(sa.text(f"DELETE FROM {_SENDS} WHERE topic <> 'waiting'"))
        _swap_key(
            _OLD_KEY, ["screening_record_id", "recipient_id", "waited_days"], _NEW_KEY
        )
        _drop_present(_SENDS, ("topic",))
    if _RECORDS in tables:
        _drop_present(_RECORDS, ("follow_up_due", "follow_up_needed"))
    if _REQUIREMENTS in tables:
        _drop_present(_REQUIREMENTS, ("hard_limit_months",))
