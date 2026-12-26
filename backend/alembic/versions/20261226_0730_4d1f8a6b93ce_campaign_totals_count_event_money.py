"""Campaign totals: count what linked fundraising events made

Owner decision 2026-12-26. ``fundraising_campaigns.current_amount`` is a stored
total, recomputed whenever a donation or a linked event changes. It counted
completed donations only; it now also counts each linked event's money raised
less its expenses, never below zero. This works the total out again for every
campaign that has an event, or it would stay at the old figure until the next
change.

A campaign with no event is not touched. Running this twice changes nothing.
The rule is written out here, not imported, because a migration must go on
doing what it did the day it ran.

The downgrade works the same campaigns out from their donations alone, which is
what the earlier release would store.

Revision ID: 4d1f8a6b93ce
Revises: 9e3b7c51d2a8
Create Date: 2026-12-26 07:30:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "4d1f8a6b93ce"
down_revision: Union[str, None] = "9e3b7c51d2a8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLES = ("fundraising_campaigns", "fundraising_events", "donations")

_GIFTS = """COALESCE((
    SELECT SUM(d.amount) FROM donations d
    WHERE d.campaign_id = c.id
      AND d.organization_id = c.organization_id
      AND d.payment_status = 'completed'
), 0)"""
_EVENTS = """COALESCE((
    SELECT SUM(GREATEST(e.actual_revenue - e.expenses, 0)) FROM fundraising_events e
    WHERE e.campaign_id = c.id
      AND e.organization_id = c.organization_id
), 0)"""


def _set_totals(conn: sa.engine.Connection, total: str) -> None:
    existing = sa.inspect(conn).get_table_names()
    if not all(table in existing for table in TABLES):
        return
    # updated_at is named so that MySQL's ON UPDATE, where the column has it,
    # does not make every campaign read as edited today.
    conn.execute(
        sa.text(
            f"UPDATE fundraising_campaigns c SET c.current_amount = {total}, "
            "c.updated_at = c.updated_at WHERE EXISTS "
            "(SELECT 1 FROM fundraising_events x WHERE x.campaign_id = c.id)"
        )
    )


def count_events(conn: sa.engine.Connection) -> None:
    _set_totals(conn, f"{_GIFTS} + {_EVENTS}")


def count_gifts_only(conn: sa.engine.Connection) -> None:
    _set_totals(conn, _GIFTS)


def upgrade() -> None:
    count_events(op.get_bind())


def downgrade() -> None:
    count_gifts_only(op.get_bind())
