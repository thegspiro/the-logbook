"""The event settings a template left out.

Adds five columns to ``event_templates`` so an event saved as a template, and
an event made from it, keep them: ``custom_category``,
``mandatory_membership_types`` and ``allowed_rsvp_statuses`` (JSON lists of
strings, the shape ``events`` stores them in), ``allow_guest_check_in`` and
``guest_check_in_creates_prospect``.

Existing templates get no category, no member types (a mandatory one stays
mandatory for every member), no stored answers (Going and Not Going) and guest
sign-in off. That is what an event made from them opened with before, so no
backfill is needed.

Downgrading drops the five columns and what templates stored in them.

Revision ID: 7b1f4c9e2a60
Revises: b6d15f3a90c7
Create Date: 2026-12-24 03:30:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "7b1f4c9e2a60"
down_revision: Union[str, None] = "b6d15f3a90c7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "event_templates"
NULLABLE = (
    ("custom_category", sa.String(100)),
    ("mandatory_membership_types", sa.JSON()),
    ("allowed_rsvp_statuses", sa.JSON()),
)
SWITCHES = ("allow_guest_check_in", "guest_check_in_creates_prospect")


def _columns() -> set[str] | None:
    """The table's columns, or None where only create_all has yet to build it."""
    inspector = sa.inspect(op.get_bind())
    if TABLE not in inspector.get_table_names():
        return None
    return {c["name"] for c in inspector.get_columns(TABLE)}


def upgrade() -> None:
    present = _columns()
    if present is None:
        return
    for name, kind in NULLABLE:
        if name not in present:
            op.add_column(TABLE, sa.Column(name, kind, nullable=True))
    for name in SWITCHES:
        if name not in present:
            op.add_column(
                TABLE,
                sa.Column(
                    name, sa.Boolean(), nullable=False, server_default=sa.text("0")
                ),
            )


def downgrade() -> None:
    present = _columns()
    if present is None:
        return
    for name in (*reversed(SWITCHES), *(n for n, _ in reversed(NULLABLE))):
        if name in present:
            op.drop_column(TABLE, name)
