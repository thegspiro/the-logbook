"""Per-member message clears, repeat acknowledgment requests, campaign address

* ``department_message_recipients`` gains ``cleared_at`` (this member took a
  standing message off their dashboard) and ``previous_acknowledged_at`` (their
  acknowledgment from before the message was last sent back for a fresh one).
  Both are nullable and NULL on every existing row: nobody had cleared a
  message for themselves, and none had been sent back.
* ``department_messages`` gains ``ack_requests``, how many times members were
  told that a published message needs acknowledging. 0 on existing rows.
* ``fundraising_campaigns`` gains ``public_first_listed_at``. Its presence
  fixes the campaign's public address, so an existing campaign marked for the
  website is stamped with its last change: its address may already be printed
  somewhere. A campaign that was marked once and unmarked since cannot be told
  apart from one never marked, and is left NULL.

Each step is guarded on existence (pitfall #26). Downgrade drops the columns,
and with them who cleared what and the earlier acknowledgments; the audit log
still holds each acknowledgment.

Revision ID: c6e80b4f1a97
Revises: c4e8b1f7a620
Create Date: 2026-12-22 20:45:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c6e80b4f1a97"
down_revision: Union[str, None] = "c4e8b1f7a620"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_RECIPIENTS = "department_message_recipients"
_MESSAGES = "department_messages"
_CAMPAIGNS = "fundraising_campaigns"


def _columns(table: str) -> set:
    """The table's columns, or none where the table is not there yet."""
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(table):
        return set()
    return {c["name"] for c in inspector.get_columns(table)}


def upgrade() -> None:
    existing = _columns(_RECIPIENTS)
    for name in ("cleared_at", "previous_acknowledged_at"):
        if existing and name not in existing:
            op.add_column(
                _RECIPIENTS,
                sa.Column(name, sa.DateTime(timezone=True), nullable=True),
            )

    existing = _columns(_MESSAGES)
    if existing and "ack_requests" not in existing:
        op.add_column(
            _MESSAGES,
            sa.Column("ack_requests", sa.Integer(), nullable=False, server_default="0"),
        )

    existing = _columns(_CAMPAIGNS)
    if existing and "public_first_listed_at" not in existing:
        op.add_column(
            _CAMPAIGNS,
            sa.Column(
                "public_first_listed_at", sa.DateTime(timezone=True), nullable=True
            ),
        )
        op.execute(
            sa.text(
                f"UPDATE {_CAMPAIGNS} SET public_first_listed_at = updated_at "
                "WHERE public_page_enabled = 1"
            )
        )


def downgrade() -> None:
    for table, names in (
        (_CAMPAIGNS, ("public_first_listed_at",)),
        (_MESSAGES, ("ack_requests",)),
        (_RECIPIENTS, ("previous_acknowledged_at", "cleared_at")),
    ):
        existing = _columns(table)
        for name in names:
            if name in existing:
                op.drop_column(table, name)
