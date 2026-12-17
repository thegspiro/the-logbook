"""Let Finance charge grant budget lines

Grant spending now goes through Finance: a purchase request, check request or
expense line can be charged to a grant budget line, approval reserves the
amount on that line, and the treasurer's payment records a linked expenditure.
This revision adds the columns that carries:

* ``grant_budget_items.amount_committed`` (approved, not yet paid),
  ``qb_account_name``, ``qb_offset_account_name`` and ``functional_class``
  (how the line posts in the accounting export and the functional report).
* ``grant_expenditures.source`` (``manual`` | ``finance``),
  ``finance_entity_type`` / ``finance_entity_id`` and a unique constraint on
  the pair, so a retried payment writes one expenditure. ``vendor`` is
  widened from 255 to 300, the width of Finance's vendor and payee name.
* ``grant_budget_item_id`` on ``purchase_requests``, ``check_requests`` and
  ``expense_line_items``: a foreign key to ``grant_budget_items`` with
  ``ON DELETE RESTRICT`` (a charged line cannot be deleted), nullable, indexed.

Existing rows keep their meaning: ``amount_committed`` starts at 0 and
``amount_remaining`` is untouched (nothing is committed yet, so it is already
budgeted - spent); every existing expenditure is ``manual``. The finance
tables are built by ``create_all`` rather than a migration, so each step on
them is skipped when the table is absent, and ``create_all`` then builds it
from the model. Every step is skipped when already applied.

The downgrade drops the foreign keys, indexes and columns, and the unique
constraint before its columns, and with them every charge link, commitment
and finance-sourced expenditure's provenance (the expenditure rows stay as
ordinary rows). It narrows ``vendor`` back to 255 only after truncating any
longer value, which loses the tail of those vendor names.

Revision ID: 91eceb9010d2
Revises: 952e0f6eb47e
Create Date: 2026-12-16 22:24:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "91eceb9010d2"
down_revision: Union[str, None] = "952e0f6eb47e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

FINANCE_TABLES = ("purchase_requests", "check_requests", "expense_line_items")
UNIQUE_NAME = "uq_grant_expenditures_finance_entity"
FUNCTIONAL_VALUES = ("program", "management_general", "fundraising")


def _inspector():
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return table in _inspector().get_table_names()


def _columns(table: str) -> set[str]:
    return {c["name"] for c in _inspector().get_columns(table)}


def _indexes(table: str) -> set[str]:
    return {i["name"] for i in _inspector().get_indexes(table)}


def _uniques(table: str) -> set[str]:
    return {u["name"] for u in _inspector().get_unique_constraints(table)}


def _fk_names(table: str, column: str) -> list[str]:
    """Foreign keys on ``column``, whatever name create_all or alembic gave."""
    return [
        fk["name"]
        for fk in _inspector().get_foreign_keys(table)
        if fk["constrained_columns"] == [column] and fk["name"]
    ]


def _add(table: str, column: sa.Column) -> None:
    if _has_table(table) and column.name not in _columns(table):
        op.add_column(table, column)


def upgrade() -> None:
    _add(
        "grant_budget_items",
        sa.Column(
            "amount_committed",
            sa.Numeric(12, 2),
            nullable=False,
            server_default="0",
        ),
    )
    _add("grant_budget_items", sa.Column("qb_account_name", sa.String(200)))
    _add("grant_budget_items", sa.Column("qb_offset_account_name", sa.String(200)))
    _add(
        "grant_budget_items",
        sa.Column(
            "functional_class",
            sa.Enum(*FUNCTIONAL_VALUES, name="functionalclass"),
            nullable=True,
        ),
    )

    if _has_table("grant_expenditures"):
        op.alter_column(
            "grant_expenditures",
            "vendor",
            existing_type=sa.String(255),
            type_=sa.String(300),
            existing_nullable=True,
        )
    _add(
        "grant_expenditures",
        sa.Column(
            "source",
            sa.Enum("manual", "finance", name="grantexpendituresource"),
            nullable=False,
            server_default="manual",
        ),
    )
    _add(
        "grant_expenditures",
        sa.Column(
            "finance_entity_type",
            sa.Enum(
                "purchase_request",
                "check_request",
                "expense_line",
                name="financeentitytype",
            ),
            nullable=True,
        ),
    )
    _add(
        "grant_expenditures",
        sa.Column("finance_entity_id", sa.String(36), nullable=True),
    )
    if _has_table("grant_expenditures") and UNIQUE_NAME not in _uniques(
        "grant_expenditures"
    ):
        op.create_unique_constraint(
            UNIQUE_NAME,
            "grant_expenditures",
            ["finance_entity_type", "finance_entity_id"],
        )

    if not _has_table("grant_budget_items"):
        return
    for table in FINANCE_TABLES:
        if not _has_table(table):
            continue
        index = f"ix_{table}_grant_budget_item_id"
        _add(table, sa.Column("grant_budget_item_id", sa.String(36), nullable=True))
        if not _fk_names(table, "grant_budget_item_id"):
            op.create_foreign_key(
                f"fk_{table}_grant_budget_item_id",
                table,
                "grant_budget_items",
                ["grant_budget_item_id"],
                ["id"],
                ondelete="RESTRICT",
            )
        if index not in _indexes(table):
            op.create_index(index, table, ["grant_budget_item_id"])


def downgrade() -> None:
    for table in FINANCE_TABLES:
        if not _has_table(table) or "grant_budget_item_id" not in _columns(table):
            continue
        for name in _fk_names(table, "grant_budget_item_id"):
            op.drop_constraint(name, table, type_="foreignkey")
        index = f"ix_{table}_grant_budget_item_id"
        if index in _indexes(table):
            op.drop_index(index, table_name=table)
        op.drop_column(table, "grant_budget_item_id")

    if _has_table("grant_expenditures"):
        if UNIQUE_NAME in _uniques("grant_expenditures"):
            op.drop_constraint(UNIQUE_NAME, "grant_expenditures", type_="unique")
        for column in ("finance_entity_id", "finance_entity_type", "source"):
            if column in _columns("grant_expenditures"):
                op.drop_column("grant_expenditures", column)
        op.execute(
            "UPDATE grant_expenditures SET vendor = LEFT(vendor, 255) "
            "WHERE CHAR_LENGTH(vendor) > 255"
        )
        op.alter_column(
            "grant_expenditures",
            "vendor",
            existing_type=sa.String(300),
            type_=sa.String(255),
            existing_nullable=True,
        )

    if _has_table("grant_budget_items"):
        if "amount_committed" in _columns("grant_budget_items"):
            # The stored remaining has the reservations taken out; the older
            # schema has no reservations, so give them back before the column
            # that records them goes.
            op.execute(
                "UPDATE grant_budget_items "
                "SET amount_remaining = amount_budgeted - amount_spent "
                "WHERE amount_committed <> 0"
            )
        for column in (
            "functional_class",
            "qb_offset_account_name",
            "qb_account_name",
            "amount_committed",
        ):
            if column in _columns("grant_budget_items"):
                op.drop_column("grant_budget_items", column)
