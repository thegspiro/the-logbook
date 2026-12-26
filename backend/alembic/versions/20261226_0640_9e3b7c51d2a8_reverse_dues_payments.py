"""Dues payments: a returned or refunded payment can be reversed

Owner decision 2026-12-26. A dues payment could not be taken back once
recorded, so a returned check went on counting toward what the member had paid.

``dues_payments`` gains:

* ``reversed_at``, ``reversed_by`` (``SET NULL`` to ``users``) and
  ``reversal_reason`` -- a reversed payment stays in the ledger and counts in
  no total.
* ``qb_deposit_account`` and ``qb_income_account`` -- the accounts an export
  posted the payment to, so its reversal cancels exactly that entry. Empty on a
  payment exported before this migration; its reversal uses the schedule's
  accounts as they are then.
* ``qb_reversal_exported_at`` and ``qb_reversal_export_log_id`` (``SET NULL``
  to ``finance_export_logs``) -- when the reversing entry was exported.

Every column is nullable and existing payments are left as they are: none has
been reversed. The table may be built by ``create_all`` rather than by a
migration, so the step is skipped when it is absent.

The downgrade deletes the payments that were reversed, then drops the columns.
The earlier release adds up every row it finds, so a reversed payment left
behind would count as money received again; the members' totals already leave
it out. Who reversed it, when and why are lost with it. It stops first, changing
nothing, while QuickBooks still holds a payment whose reversal has not been
exported: these rows are the only record that the entry is owed.

Revision ID: 9e3b7c51d2a8
Revises: d7b3f05c9e18
Create Date: 2026-12-26 06:40:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "9e3b7c51d2a8"
down_revision: Union[str, None] = "d7b3f05c9e18"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "dues_payments"

# (column, referenced table, constraint name). The names are the ones the
# models' naming convention gives these keys, so the downgrade finds them
# however the table was built.
FOREIGN_KEYS = (
    ("reversed_by", "users", "fk_dues_payments_reversed_by_users"),
    (
        "qb_reversal_export_log_id",
        "finance_export_logs",
        "fk_dues_payments_qb_reversal_export_log_id_finance_export_logs",
    ),
)


def _new_columns() -> list[sa.Column]:
    return [
        sa.Column("qb_deposit_account", sa.String(200), nullable=True),
        sa.Column("qb_income_account", sa.String(200), nullable=True),
        sa.Column("reversed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reversed_by", sa.String(36), nullable=True),
        sa.Column("reversal_reason", sa.Text(), nullable=True),
        sa.Column("qb_reversal_exported_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("qb_reversal_export_log_id", sa.String(36), nullable=True),
    ]


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _columns() -> set[str]:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(TABLE)}


def _foreign_keys() -> set[str]:
    keys = sa.inspect(op.get_bind()).get_foreign_keys(TABLE)
    return {fk["name"] for fk in keys if fk.get("name")}


def upgrade() -> None:
    tables = _tables()
    if TABLE not in tables:
        return
    existing = _columns()
    for column in _new_columns():
        if column.name not in existing:
            op.add_column(TABLE, column)
    keys = _foreign_keys()
    for column, target, name in FOREIGN_KEYS:
        if name not in keys and target in tables:
            op.create_foreign_key(
                name, TABLE, target, [column], ["id"], ondelete="SET NULL"
            )


def _refuse_unsent_reversals() -> None:
    unsent = op.get_bind().scalar(
        sa.text(
            f"SELECT COUNT(*) FROM {TABLE} WHERE reversed_at IS NOT NULL "
            "AND qb_exported_at IS NOT NULL AND qb_reversal_exported_at IS NULL"
        )
    )
    if unsent:
        raise RuntimeError(
            f"{unsent} reversed dues payment(s) are still in QuickBooks. Export "
            "the days they were reversed and import that file, then downgrade; "
            "or restore the database backup taken before this upgrade."
        )


def downgrade() -> None:
    if TABLE not in _tables():
        return
    # Without the export stamp this is a downgrade that stopped part way: the
    # check and the delete below come before any column is dropped, so both have
    # already been done.
    if {"reversed_at", "qb_reversal_exported_at"} <= _columns():
        _refuse_unsent_reversals()
        op.execute(sa.text(f"DELETE FROM {TABLE} WHERE reversed_at IS NOT NULL"))
    keys = _foreign_keys()
    for _column, _target, name in FOREIGN_KEYS:
        if name in keys:
            op.drop_constraint(name, TABLE, type_="foreignkey")
    # MySQL keeps the index it made for a key after the key is dropped; it goes
    # with its only column.
    existing = _columns()
    for column in reversed(_new_columns()):
        if column.name in existing:
            op.drop_column(TABLE, column.name)
