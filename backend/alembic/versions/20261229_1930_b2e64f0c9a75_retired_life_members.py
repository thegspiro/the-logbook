"""Retired becomes a mark on a Life member

Owner decision 2026-12-27: a retired member is a living Life member who has
stepped away, and keeps Life.

- ``users.retired_on``: the day they stepped away, NULL for everyone else.
- ``users.retired_recorded_at``: when an officer recorded it. The officer picks
  the day above, so a voting wait counts from this one.
- ``users.retired_ended_at``: when they were brought back, NULL until then.
- A member whose membership status was ``retired`` becomes Life with the mark,
  dated from when that status was recorded, or from when they were added if it
  never was. The two boxes the mark keeps ticked, ``no_longer_rides`` and
  ``compliance_exempt``, are ticked with it: a retired member could not sign up
  for shifts before either.

The account status ``retired`` is a different thing (a former member) and is
not touched. Idempotent: a second run finds nobody left on the old status.

The downgrade gives everyone with the mark the ``retired`` status back and
drops the three columns. The two boxes stay ticked, because it cannot tell whether
one was ticked beforehand.

Revision ID: b2e64f0c9a75
Revises: f7b3c58d2e14
Create Date: 2026-12-29 19:30:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "b2e64f0c9a75"
down_revision: Union[str, None] = "f7b3c58d2e14"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

USERS = "users"


def _columns() -> set:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(USERS):
        return set()
    return {column["name"] for column in inspector.get_columns(USERS)}


def upgrade() -> None:
    columns = _columns()
    if not columns:
        return
    if "retired_on" not in columns:
        op.add_column(USERS, sa.Column("retired_on", sa.Date(), nullable=True))
    if "retired_recorded_at" not in columns:
        op.add_column(
            USERS,
            sa.Column("retired_recorded_at", sa.DateTime(timezone=True), nullable=True),
        )
    if "retired_ended_at" not in columns:
        op.add_column(
            USERS,
            sa.Column("retired_ended_at", sa.DateTime(timezone=True), nullable=True),
        )
    # MySQL assigns left to right, so the date is taken before the status, and
    # with it any column that follows the status, changes.
    op.execute(
        sa.text(
            f"UPDATE {USERS} SET "
            "retired_on = COALESCE(retired_on, DATE(member_status_since), "
            "DATE(created_at), CURRENT_DATE), "
            "retired_recorded_at = COALESCE(retired_recorded_at, "
            "member_status_since, created_at, UTC_TIMESTAMP()), "
            "no_longer_rides = 1, compliance_exempt = 1, "
            "membership_type = CASE WHEN membership_type = 'retired' "
            "THEN 'life' ELSE membership_type END, "
            "member_status = 'life' "
            "WHERE member_status = 'retired' "
            "OR (member_status IS NULL AND membership_type = 'retired')"
        )
    )


def downgrade() -> None:
    columns = _columns()
    if "retired_on" not in columns:
        return
    op.execute(
        sa.text(
            f"UPDATE {USERS} SET "
            "membership_type = CASE WHEN membership_type = 'life' "
            "THEN 'retired' ELSE membership_type END, "
            "member_status = 'retired' WHERE retired_on IS NOT NULL"
        )
    )
    op.drop_column(USERS, "retired_on")
    for name in ("retired_recorded_at", "retired_ended_at"):
        if name in columns:
            op.drop_column(USERS, name)
