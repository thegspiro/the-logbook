"""Zeffy payments: mark one that needs review as handled.

Revision ID: c4e8a1d7f253
Revises: abe8f723731a
Create Date: 2026-12-25 17:00:00.000000

Nothing cleared a Zeffy payment that needed review, so the count of payments
waiting on someone never went down. A treasurer can now mark one as handled
(owner decision 2026-12-25).

* ``zeffy_payments.state`` -- gains ``handled``.
* ``handled_by`` (users, SET NULL), ``handled_at``, ``handled_note`` -- who,
  when and why.
* ``handled_net`` -- what the payment stood at in Zeffy then, so reading the
  same payment again does not ask for a second review.

Widening the state changes no stored value, and the new columns are nullable
with no backfill: no payment has been handled yet (CLAUDE.md pitfall #35).
Each step is guarded, so a re-run changes nothing, and the table is absent on
a database whose dues tables ``create_all`` has not built yet (pitfall #26).

**Downgrade** puts handled payments back to ``needs_review``, which is what
they were before, and drops who handled them and the note. The audit log keeps
both.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c4e8a1d7f253"
down_revision: Union[str, None] = "abe8f723731a"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

PAYMENTS = "zeffy_payments"
HANDLER_FK = "fk_zeffy_payments_handled_by"

_OLD_STATES = (
    "pending",
    "ignored",
    "unlinked",
    "before_start",
    "unmatched",
    "applied",
    "reversed",
    "needs_review",
)
_NEW_STATES = _OLD_STATES + ("handled",)
_COLUMNS: tuple[tuple[str, sa.types.TypeEngine], ...] = (
    ("handled_by", sa.String(36)),
    ("handled_at", sa.DateTime(timezone=True)),
    ("handled_note", sa.String(500)),
    ("handled_net", sa.Numeric(12, 2)),
)


def _inspector():
    return sa.inspect(op.get_bind())


def _has_table() -> bool:
    return PAYMENTS in _inspector().get_table_names()


def _columns() -> dict:
    return {column["name"]: column for column in _inspector().get_columns(PAYMENTS)}


def _handler_fks() -> list[str]:
    return [
        fk["name"]
        for fk in _inspector().get_foreign_keys(PAYMENTS)
        if fk["name"] and fk["constrained_columns"] == ["handled_by"]
    ]


def _set_states(old: tuple[str, ...], new: tuple[str, ...]) -> None:
    op.alter_column(
        PAYMENTS,
        "state",
        existing_type=sa.Enum(*old, native_enum=True),
        type_=sa.Enum(*new, native_enum=True),
        existing_nullable=False,
        existing_server_default="unlinked",
    )


def upgrade() -> None:
    if not _has_table():
        return
    columns = _columns()
    if "handled" not in columns["state"]["type"].enums:
        _set_states(_OLD_STATES, _NEW_STATES)
    for name, type_ in _COLUMNS:
        if name not in columns:
            op.add_column(PAYMENTS, sa.Column(name, type_, nullable=True))
    if not _handler_fks():
        op.create_foreign_key(
            HANDLER_FK, PAYMENTS, "users", ["handled_by"], ["id"], ondelete="SET NULL"
        )


def downgrade() -> None:
    if not _has_table():
        return
    # A database built from the models has a name MySQL chose for this key.
    for name in _handler_fks():
        op.drop_constraint(name, PAYMENTS, type_="foreignkey")
    columns = _columns()
    if "handled" in columns["state"]["type"].enums:
        op.execute(
            sa.text(
                f"UPDATE {PAYMENTS} SET state = 'needs_review' "
                "WHERE state = 'handled'"
            )
        )
        _set_states(_NEW_STATES, _OLD_STATES)
    for name, _ in _COLUMNS:
        if name in columns:
            op.drop_column(PAYMENTS, name)
