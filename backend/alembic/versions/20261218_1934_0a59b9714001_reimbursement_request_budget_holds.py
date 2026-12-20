"""Reimbursement requests: the budget line an approved request holds.

Revision ID: 0a59b9714001
Revises: c4e19a7d3b58
Create Date: 2026-12-18 19:34:00.000000

An approved reimbursement request holds its total on a budget line, the way
an approved purchase request does (owner decisions, 2026-12-16 and
2026-12-18). Two nullable columns on ``reimbursement_requests``:

* ``budget_id`` -- the line the request comes out of: chosen on the form, or
  the one line of its type's category in its year. ``SET NULL``, so deleting
  a line leaves the request, as it does a purchase request.
* ``budget_held_at`` -- when the hold was placed. Null on an approved request
  means its year is still a draft: the request is a planned cost shown on the
  draft year's budget, and it is held when the year starts.

**Why each step is guarded.** ``reimbursement_requests`` is skipped by
``5999bec5c672`` when ``budget_categories`` or ``fiscal_years`` is absent,
and those are built by ``create_all()`` only (CLAUDE.md pitfall #26), so on
CI's empty database the table may not exist yet; ``create_all`` then builds it
from the model, which already declares both columns. ``budgets`` is checked
the same way before the key is added. Each step is also guarded on its
result, so a re-run changes nothing. Names match the model's.

**Downgrade** first gives back every hold an approved request placed:
each line's ``amount_encumbered`` drops by the total of the approved,
held requests on it, floored at zero as ``_mutate_budget`` floors a
release. The previous release has no other record of those holds, so
leaving them would strand the money on the line for good. Then it drops
the key, the index and both columns, which loses which line each request
came out of; an upgrade adds the columns back empty, and a request approved
before the downgrade is not held again.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0a59b9714001"
down_revision: Union[str, None] = "c4e19a7d3b58"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "reimbursement_requests"
FK_NAME = "fk_reimbursement_requests_budget"
INDEX_NAME = "ix_reimbursement_requests_budget_id"


def _inspector():
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return table in _inspector().get_table_names()


def _columns() -> set[str]:
    return {column["name"] for column in _inspector().get_columns(TABLE)}


def _foreign_keys() -> set[str]:
    return {fk["name"] for fk in _inspector().get_foreign_keys(TABLE) if fk["name"]}


def _indexes() -> set[str]:
    return {index["name"] for index in _inspector().get_indexes(TABLE)}


def upgrade() -> None:
    if not _has_table(TABLE):
        return
    columns = _columns()
    if "budget_id" not in columns:
        op.add_column(TABLE, sa.Column("budget_id", sa.String(36), nullable=True))
    if "budget_held_at" not in columns:
        op.add_column(
            TABLE,
            sa.Column("budget_held_at", sa.DateTime(timezone=True), nullable=True),
        )
    if INDEX_NAME not in _indexes():
        op.create_index(INDEX_NAME, TABLE, ["budget_id"])
    if _has_table("budgets") and FK_NAME not in _foreign_keys():
        op.create_foreign_key(
            FK_NAME, TABLE, "budgets", ["budget_id"], ["id"], ondelete="SET NULL"
        )


def _release_holds() -> None:
    bind = op.get_bind()
    held = bind.execute(
        sa.text(
            "SELECT budget_id, SUM(total_amount) AS held FROM reimbursement_requests "
            "WHERE budget_held_at IS NOT NULL AND budget_id IS NOT NULL "
            "AND status = 'approved' GROUP BY budget_id"
        )
    ).all()
    for budget_id, amount in held:
        bind.execute(
            sa.text(
                "UPDATE budgets SET amount_encumbered = "
                "GREATEST(amount_encumbered - :amount, 0) WHERE id = :budget_id"
            ),
            {"amount": amount, "budget_id": budget_id},
        )
    # MySQL commits this at the first DDL statement below. Clearing the
    # markers in the same transaction means a downgrade that stops before
    # the columns are gone, and is run again, releases nothing twice: the
    # line's encumbrance also carries purchase requests' holds.
    bind.execute(
        sa.text(
            "UPDATE reimbursement_requests SET budget_held_at = NULL "
            "WHERE budget_held_at IS NOT NULL AND budget_id IS NOT NULL "
            "AND status = 'approved'"
        )
    )


def downgrade() -> None:
    if not _has_table(TABLE):
        return
    columns = _columns()
    if {"budget_id", "budget_held_at"} <= columns and _has_table("budgets"):
        _release_holds()
    if FK_NAME in _foreign_keys():
        op.drop_constraint(FK_NAME, TABLE, type_="foreignkey")
    if INDEX_NAME in _indexes():
        op.drop_index(INDEX_NAME, table_name=TABLE)
    columns = _columns()
    if "budget_held_at" in columns:
        op.drop_column(TABLE, "budget_held_at")
    if "budget_id" in columns:
        op.drop_column(TABLE, "budget_id")
