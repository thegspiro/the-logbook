"""Ask dietary restrictions only where an event says so; save a member's needs.

Owner decisions 2026-12-02, streamlining the RSVP form:

* ``events.ask_dietary_restrictions`` and ``event_templates.ask_dietary_restrictions``
  (boolean, default false): the RSVP form asks about dietary restrictions only
  on an event that turns this on, since not every event serves food.
* ``users.event_dietary_restrictions`` and ``users.event_accessibility_needs``
  (encrypted text, nullable): a member's needs, kept on their profile so an
  RSVP starts filled in instead of being typed every time. Encrypted at rest
  (``EncryptedText``) like other health-adjacent free text, which is why they
  are TEXT rather than the RSVP's VARCHAR(500).

Existing rows. The new columns are added with a default (false) or nullable,
so nothing existing is narrowed (CLAUDE.md pitfall #35). One backfill: an
event whose RSVPs already hold a dietary answer was collecting them, so it
keeps asking (``ask_dietary_restrictions`` set true); every other event stops
asking until its organizer turns the switch on. The profile columns start
empty: an RSVP's answer is about that event, and copying the latest one onto
the profile would guess at what the member wants kept.

Downgrade drops the four columns. The backfill is lost with them, and so are
needs members saved since the upgrade; the RSVPs' own answers are untouched.

Revision ID: 35e2ddbe31ae
Revises: a4b23dbf1108
Create Date: 2026-12-02 17:13:58.995418

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "35e2ddbe31ae"
down_revision: Union[str, None] = "a4b23dbf1108"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SWITCH = "ask_dietary_restrictions"
PROFILE = ("event_dietary_restrictions", "event_accessibility_needs")

# Module-level so the migration test can run it against scratch copies.
EVENTS = "events"
TEMPLATES = "event_templates"
RSVPS = "event_rsvps"
USERS = "users"


def _columns(table: str) -> set:
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        # Absent on a hand-built schema; whatever builds it later builds it
        # from the models, which declare the columns.
        return {"__missing__"}
    return {c["name"] for c in inspector.get_columns(table)}


def upgrade() -> None:
    for table in (EVENTS, TEMPLATES):
        existing = _columns(table)
        if "__missing__" not in existing and SWITCH not in existing:
            op.add_column(
                table,
                sa.Column(
                    SWITCH, sa.Boolean(), nullable=False, server_default=sa.false()
                ),
            )
    users = _columns(USERS)
    if "__missing__" not in users:
        for name in PROFILE:
            if name not in users:
                op.add_column(USERS, sa.Column(name, sa.Text(), nullable=True))

    # The RSVP dietary column comes from scripts/repair_schema.py at startup.
    # Until that has run on a database the column is absent, and such a
    # database holds no answers to carry over.
    if "__missing__" not in _columns(EVENTS) and "dietary_restrictions" in _columns(
        RSVPS
    ):
        # The derived table lets MySQL read the answered events while the
        # UPDATE writes events; a bare subquery on another table would do too,
        # but this shape stays valid if the two ever share a name.
        op.execute(
            sa.text(
                f"UPDATE {EVENTS} SET {SWITCH} = 1 WHERE id IN ("
                "SELECT event_id FROM ("
                f"SELECT DISTINCT event_id FROM {RSVPS} "
                "WHERE dietary_restrictions IS NOT NULL "
                "AND TRIM(dietary_restrictions) <> '') AS answered)"
            )
        )


def downgrade() -> None:
    users = _columns(USERS)
    for name in PROFILE:
        if name in users:
            op.drop_column(USERS, name)
    for table in (EVENTS, TEMPLATES):
        if SWITCH in _columns(table):
            op.drop_column(table, SWITCH)
