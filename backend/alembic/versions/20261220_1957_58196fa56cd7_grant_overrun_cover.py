"""Grant overrun cover: a second account and the split fixed at approval

* ``purchase_requests`` and ``check_requests`` gain ``cover_budget_id`` (a
  department budget line, RESTRICT), ``grant_portion`` and ``cover_portion``.
  All three are nullable and stay NULL on every existing row: no document had a
  cover account, and a split is written only at final approval (pitfall #35).
* ``check_requests`` also gains ``qb_export_parts`` (nullable JSON): the
  account pairs a covered check was exported with, so its void reverses them.
* ``grant_cover_approvals`` — the cover line owner's decision, one row per
  document. It is a table of its own rather than a nullable step on
  ``approval_step_records``, whose ``step_id`` and ``chain_id`` the approval
  code assumes are present.

Every step is guarded on existence, so a database ``create_all`` built first
(which already has the model's columns and table) upgrades cleanly, and a
database missing one of the two request tables skips it (pitfall #26).

Downgrade drops the columns and the table. That discards every stored split and
every cover decision; a document approved with a split would afterwards read
as charged wholly to its grant line.

Revision ID: 58196fa56cd7
Revises: b44fd2e5aeb9
Create Date: 2026-12-20 19:57:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "58196fa56cd7"
down_revision: Union[str, None] = "b44fd2e5aeb9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

REQUEST_TABLES = ("purchase_requests", "check_requests")
APPROVALS = "grant_cover_approvals"
ENTITY_TYPES = (
    "purchase_request",
    "expense_report",
    "check_request",
    "reimbursement_request",
)
STATUSES = ("pending", "approved", "denied", "cancelled")


def _has_table(table: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(table)


def _columns(table: str) -> set:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def _fk_name(table: str) -> str:
    return f"fk_{table}_cover_budget_id"


def _ix_name(table: str) -> str:
    return f"ix_{table}_cover_budget_id"


def upgrade() -> None:
    for table in REQUEST_TABLES:
        if not _has_table(table):
            continue
        existing = _columns(table)
        if "cover_budget_id" not in existing:
            op.add_column(
                table, sa.Column("cover_budget_id", sa.String(36), nullable=True)
            )
            op.create_foreign_key(
                _fk_name(table),
                table,
                "budgets",
                ["cover_budget_id"],
                ["id"],
                ondelete="RESTRICT",
            )
            op.create_index(_ix_name(table), table, ["cover_budget_id"])
        for column in ("grant_portion", "cover_portion"):
            if column not in existing:
                op.add_column(
                    table, sa.Column(column, sa.Numeric(12, 2), nullable=True)
                )

    if _has_table("check_requests") and "qb_export_parts" not in _columns(
        "check_requests"
    ):
        op.add_column(
            "check_requests", sa.Column("qb_export_parts", sa.JSON(), nullable=True)
        )

    if not _has_table(APPROVALS):
        op.create_table(
            APPROVALS,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey("organizations.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column("entity_type", sa.Enum(*ENTITY_TYPES), nullable=False),
            sa.Column("entity_id", sa.String(36), nullable=False),
            sa.Column(
                "cover_budget_id",
                sa.String(36),
                sa.ForeignKey("budgets.id", ondelete="RESTRICT"),
                nullable=False,
            ),
            sa.Column(
                "status", sa.Enum(*STATUSES), nullable=False, server_default="pending"
            ),
            sa.Column(
                "acted_by",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("acted_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("reason", sa.Text(), nullable=True),
            sa.Column("overridden", sa.Boolean(), nullable=False, server_default="0"),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.UniqueConstraint(
                "entity_type", "entity_id", name="uq_grant_cover_approvals_entity"
            ),
        )


def downgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {APPROVALS}")

    if _has_table("check_requests") and "qb_export_parts" in _columns("check_requests"):
        op.drop_column("check_requests", "qb_export_parts")

    for table in REQUEST_TABLES:
        if not _has_table(table):
            continue
        existing = _columns(table)
        for column in ("cover_portion", "grant_portion"):
            if column in existing:
                op.drop_column(table, column)
        if "cover_budget_id" in existing:
            # Found by column, not by name: create_all names its own.
            inspector = sa.inspect(op.get_bind())
            for fk in inspector.get_foreign_keys(table):
                if fk["constrained_columns"] == ["cover_budget_id"] and fk["name"]:
                    op.drop_constraint(fk["name"], table, type_="foreignkey")
            for ix in inspector.get_indexes(table):
                if ix["column_names"] == ["cover_budget_id"] and ix["name"]:
                    op.drop_index(ix["name"], table_name=table)
            op.drop_column(table, "cover_budget_id")
