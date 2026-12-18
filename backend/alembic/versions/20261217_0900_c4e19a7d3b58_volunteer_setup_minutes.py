"""Volunteer setup time on outreach events, requests and templates.

Revision ID: c4e19a7d3b58
Revises: 7ae174f4c2a9
Create Date: 2026-12-17 09:00:00.000000

Owner decision, 2026-12-17: an outreach event has two times. The public is
told when it starts; the volunteers staffing it are told to arrive some
minutes earlier to set up. The event (and the public request it may have
come from) stores that lead as whole minutes, and the volunteer signup
sheet starts that much before the event.

* ``events.volunteer_setup_minutes``
* ``event_requests.volunteer_setup_minutes``
* ``event_templates.default_volunteer_setup_minutes``

All three are nullable integers with no default. NULL means no setup time,
which is what every existing row gets, so no event, request, template or
signup sheet changes on upgrade. Each step is guarded on its result, so a
re-run changes nothing, and on the table existing, so a database built by
``create_all()`` (which already has the columns) passes straight through.

**Downgrade** drops the three columns. Setup times that were entered are
lost; signup sheets keep the start time they have at that moment.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c4e19a7d3b58"
down_revision: Union[str, None] = "7ae174f4c2a9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

COLUMNS = (
    ("events", "volunteer_setup_minutes"),
    ("event_requests", "volunteer_setup_minutes"),
    ("event_templates", "default_volunteer_setup_minutes"),
)


def _has_column(inspector, table: str, column: str) -> bool:
    if table not in inspector.get_table_names():
        return False
    return any(c["name"] == column for c in inspector.get_columns(table))


def upgrade() -> None:
    for table, column in COLUMNS:
        inspector = sa.inspect(op.get_bind())
        if table not in inspector.get_table_names():
            continue
        if not _has_column(inspector, table, column):
            op.add_column(table, sa.Column(column, sa.Integer(), nullable=True))


def downgrade() -> None:
    for table, column in reversed(COLUMNS):
        inspector = sa.inspect(op.get_bind())
        if _has_column(inspector, table, column):
            op.drop_column(table, column)
