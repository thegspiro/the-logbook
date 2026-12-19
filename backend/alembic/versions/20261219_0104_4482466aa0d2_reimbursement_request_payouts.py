"""Reimbursement requests: payout plans and payouts.

Revision ID: 4482466aa0d2
Revises: 243018e18e8f
Create Date: 2026-12-19 01:04:00.000000

An approved request is paid in stages its type sets out: a share of the
total each, payable once the request is approved or once its completion
claim is verified, to the member or the vendor (owner decisions,
2026-12-16). Each stage is paid by an expense report or a check request
that names it.

* ``reimbursement_request_types.payout_stages`` -- the plan, as JSON;
  ``NOT NULL``. Added nullable, every existing row set to ``[]`` (one
  payment of the whole after completion), then tightened (CLAUDE.md pitfall
  #35).
* ``reimbursement_requests.status`` gains ``paid``, for a request whose
  every stage is paid.
* ``reimbursement_request_payouts`` -- one row per stage of an approved
  request. Existing approved requests have none; theirs are set out from
  their type's plan the first time a stage is asked for.
* ``expense_reports.reimbursement_payout_id`` and
  ``check_requests.reimbursement_payout_id`` -- the stage the record pays,
  nullable, ``SET NULL``: every existing report and check pays none.

**Why each step is guarded.** The reimbursement tables and the finance
tables they reference are built by ``create_all()`` only on CI's empty
database (pitfall #26); ``create_all`` then builds them from the models,
which already declare all of this. Each step is also guarded on its result,
so a re-run changes nothing.

**Downgrade** refuses once any stage is paid (``_refuse_paid_stages``): the
old schema cannot represent a hold that a payment has partly released.
Before then it drops the links, the table and the column, and sets any
``paid`` request back to ``approved`` before narrowing the status enum.

**Downgrade** drops the links, the payouts table and the plan column, and
narrows the status back. A ``paid`` request becomes ``approved`` first, so
no row holds a value the narrower column refuses; which of its stages were
paid is lost, though the reports and checks that paid them remain.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "4482466aa0d2"
down_revision: Union[str, None] = "243018e18e8f"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TYPES = "reimbursement_request_types"
REQUESTS = "reimbursement_requests"
PAYOUTS = "reimbursement_request_payouts"
LINKS = (
    ("expense_reports", "fk_expense_reports_reimbursement_payout"),
    ("check_requests", "fk_check_requests_reimbursement_payout"),
)
LINK_COLUMN = "reimbursement_payout_id"

_STATUSES = ("draft", "pending_approval", "approved", "denied", "cancelled")
_WIDENED = (*_STATUSES, "paid")


def _inspector():
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return table in _inspector().get_table_names()


def _columns(table: str) -> dict[str, dict]:
    return {column["name"]: column for column in _inspector().get_columns(table)}


def _foreign_keys(table: str) -> set[str]:
    return {fk["name"] for fk in _inspector().get_foreign_keys(table) if fk["name"]}


def _indexes(table: str) -> set[str]:
    return {ix["name"] for ix in _inspector().get_indexes(table) if ix["name"]}


def _upgrade_types() -> None:
    if not _has_table(TYPES):
        return
    if "payout_stages" not in _columns(TYPES):
        op.add_column(TYPES, sa.Column("payout_stages", sa.JSON(), nullable=True))
    op.get_bind().execute(
        sa.text(
            f"UPDATE {TYPES} SET payout_stages = JSON_ARRAY() "
            "WHERE payout_stages IS NULL"
        )
    )
    if _columns(TYPES)["payout_stages"]["nullable"]:
        op.alter_column(TYPES, "payout_stages", existing_type=sa.JSON(), nullable=False)


def _status_values() -> tuple[str, ...]:
    status_type = _columns(REQUESTS)["status"]["type"]
    return tuple(getattr(status_type, "enums", ()) or ())


def _upgrade_requests() -> None:
    if not _has_table(REQUESTS):
        return
    if "paid" not in _status_values():
        op.alter_column(
            REQUESTS,
            "status",
            existing_type=sa.Enum(*_STATUSES, name="reimbursementrequeststatus"),
            type_=sa.Enum(*_WIDENED, name="reimbursementrequeststatus"),
            existing_nullable=False,
        )
    if not _has_table(PAYOUTS):
        op.create_table(
            PAYOUTS,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey("organizations.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "request_id",
                sa.String(36),
                sa.ForeignKey(
                    f"{REQUESTS}.id",
                    ondelete="CASCADE",
                    name="fk_reimbursement_payouts_request",
                ),
                nullable=False,
            ),
            sa.Column("position", sa.Integer(), nullable=False),
            sa.Column("label", sa.String(200), nullable=False),
            sa.Column("amount", sa.Numeric(12, 2), nullable=False),
            sa.Column(
                "after",
                sa.Enum("approval", "completion", name="payoutafter"),
                nullable=False,
            ),
            sa.Column(
                "payee",
                sa.Enum("member", "vendor", "either", name="payoutpayee"),
                nullable=False,
            ),
            sa.Column("paid_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.UniqueConstraint(
                "request_id", "position", name="uq_reimbursement_payouts_position"
            ),
        )
        op.create_index(
            "ix_reimbursement_request_payouts_organization_id",
            PAYOUTS,
            ["organization_id"],
        )


def _upgrade_links() -> None:
    if not _has_table(PAYOUTS):
        return
    for table, fk_name in LINKS:
        if not _has_table(table):
            continue
        if LINK_COLUMN not in _columns(table):
            op.add_column(table, sa.Column(LINK_COLUMN, sa.String(36), nullable=True))
        index = f"ix_{table}_{LINK_COLUMN}"
        if index not in _indexes(table):
            op.create_index(index, table, [LINK_COLUMN])
        if fk_name not in _foreign_keys(table):
            op.create_foreign_key(
                fk_name, table, PAYOUTS, [LINK_COLUMN], ["id"], ondelete="SET NULL"
            )


def upgrade() -> None:
    _upgrade_types()
    _upgrade_requests()
    _upgrade_links()


def _refuse_paid_stages() -> None:
    """Stop before changing anything once a stage has been paid.

    A paid stage has already moved money on its budget line: the payment
    spent its amount and released the stage from the request's hold. The
    previous schema has no record of that release, and computes a request's
    hold from its whole total, so cancelling it afterwards would release the
    paid part a second time and take it from other commitments on the line.
    There is no shape in the old schema that keeps those figures right, so
    an installation that has paid a stage restores the backup taken before
    the upgrade instead (docs/UPGRADING.md).
    """
    if not _has_table(PAYOUTS):
        return
    paid = op.get_bind().scalar(
        sa.text(f"SELECT COUNT(*) FROM {PAYOUTS} WHERE paid_at IS NOT NULL")
    )
    if paid:
        raise RuntimeError(
            f"{paid} reimbursement payout stage(s) are paid; downgrading would "
            "leave their budget lines wrong. Restore the database backup taken "
            "before this upgrade instead."
        )


def downgrade() -> None:
    _refuse_paid_stages()
    for table, fk_name in LINKS:
        if not _has_table(table) or LINK_COLUMN not in _columns(table):
            continue
        if fk_name in _foreign_keys(table):
            op.drop_constraint(fk_name, table, type_="foreignkey")
        index = f"ix_{table}_{LINK_COLUMN}"
        if index in _indexes(table):
            op.drop_index(index, table_name=table)
        op.drop_column(table, LINK_COLUMN)
    op.execute(f"DROP TABLE IF EXISTS {PAYOUTS}")
    if _has_table(REQUESTS) and "paid" in _status_values():
        op.get_bind().execute(
            sa.text(f"UPDATE {REQUESTS} SET status = 'approved' WHERE status = 'paid'")
        )
        op.alter_column(
            REQUESTS,
            "status",
            existing_type=sa.Enum(*_WIDENED, name="reimbursementrequeststatus"),
            type_=sa.Enum(*_STATUSES, name="reimbursementrequeststatus"),
            existing_nullable=False,
        )
    if _has_table(TYPES) and "payout_stages" in _columns(TYPES):
        op.drop_column(TYPES, "payout_stages")
