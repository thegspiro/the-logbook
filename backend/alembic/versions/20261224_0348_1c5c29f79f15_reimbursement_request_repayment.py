"""Reimbursement requests: repayment when a member leaves a commitment early.

Revision ID: 1c5c29f79f15
Revises: 3b4d7b908908
Create Date: 2026-12-24 03:48:00.000000

A member who leaves the department (dropped, retired or archived) before a
service commitment ends owes part or all of what was paid back, by the
type's rule; one who leaves before the commitment starts owes everything
paid so far (owner decisions 2026-12-16 and 2026-12-24). The finance office
records what is repaid, or waives the rest with a reason.

* ``reimbursement_requests.member_left_on`` / ``repayment_due`` /
  ``repayment_settled_at`` -- nullable, no backfill: nobody has left yet.
* ``status`` gains ``member_left``: the member left before every stage was
  paid, and the unpaid ones were dropped.
* ``reimbursement_request_repayments`` -- one row per amount repaid or
  waived.

Every new column is nullable (CLAUDE.md pitfall #35); each step is guarded
on the table existing (pitfall #26) and on its result, so a re-run changes
nothing.

**Downgrade** refuses once any member has been found to have left, or any
repayment is recorded: the old schema can say neither, and calling such a
request approved again would offer payment on stages dropped for good.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "1c5c29f79f15"
down_revision: Union[str, None] = "3b4d7b908908"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

REQUESTS = "reimbursement_requests"
REPAYMENTS = "reimbursement_request_repayments"

_STATUSES = (
    "draft",
    "pending_approval",
    "approved",
    "denied",
    "cancelled",
    "paid",
    "expired",
)
_WIDENED = (*_STATUSES, "member_left")

_REQUEST_COLUMNS = (
    ("member_left_on", sa.Date()),
    ("repayment_due", sa.Numeric(12, 2)),
    ("repayment_settled_at", sa.DateTime(timezone=True)),
)


def _inspector():
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return table in _inspector().get_table_names()


def _columns(table: str) -> dict[str, dict]:
    return {column["name"]: column for column in _inspector().get_columns(table)}


def _status_values() -> tuple[str, ...]:
    status_type = _columns(REQUESTS)["status"]["type"]
    return tuple(getattr(status_type, "enums", ()) or ())


def upgrade() -> None:
    if not _has_table(REQUESTS):
        return
    present = _columns(REQUESTS)
    for name, column_type in _REQUEST_COLUMNS:
        if name not in present:
            op.add_column(REQUESTS, sa.Column(name, column_type, nullable=True))
    if "member_left" not in _status_values():
        op.alter_column(
            REQUESTS,
            "status",
            existing_type=sa.Enum(*_STATUSES, name="reimbursementrequeststatus"),
            type_=sa.Enum(*_WIDENED, name="reimbursementrequeststatus"),
            existing_nullable=False,
        )
    if not _has_table(REPAYMENTS):
        op.create_table(
            REPAYMENTS,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey("organizations.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column(
                "request_id",
                sa.String(36),
                sa.ForeignKey(
                    f"{REQUESTS}.id",
                    ondelete="CASCADE",
                    name="fk_reimbursement_repayments_request",
                ),
                nullable=False,
                index=True,
            ),
            sa.Column(
                "kind",
                sa.Enum("repaid", "waived", name="repaymentkind"),
                nullable=False,
            ),
            sa.Column("amount", sa.Numeric(12, 2), nullable=False),
            sa.Column("received_on", sa.Date(), nullable=True),
            sa.Column("method", sa.String(50), nullable=True),
            sa.Column("reference", sa.String(200), nullable=True),
            sa.Column("note", sa.Text(), nullable=True),
            sa.Column(
                "recorded_by",
                sa.String(36),
                sa.ForeignKey(
                    "users.id",
                    ondelete="SET NULL",
                    name="fk_reimbursement_repayments_recorder",
                ),
                nullable=True,
            ),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
        )


def _refuse_departures() -> None:
    """Stop before changing anything once a departure or repayment is on
    record. An installation with one restores the backup taken before the
    upgrade instead (docs/UPGRADING.md)."""
    bind = op.get_bind()
    left = bind.scalar(
        sa.text(f"SELECT COUNT(*) FROM {REQUESTS} WHERE member_left_on IS NOT NULL")
    )
    repaid = (
        bind.scalar(sa.text(f"SELECT COUNT(*) FROM {REPAYMENTS}"))
        if _has_table(REPAYMENTS)
        else 0
    )
    if left or repaid:
        raise RuntimeError(
            "Members have left reimbursement requests' service commitments, "
            "or repayments are recorded; the previous schema cannot keep "
            "them. Restore the database backup taken before this upgrade "
            "instead."
        )


def downgrade() -> None:
    if not _has_table(REQUESTS):
        return
    present = _columns(REQUESTS)
    if "member_left_on" in present:
        _refuse_departures()
    op.execute(f"DROP TABLE IF EXISTS {REPAYMENTS}")
    if "member_left" in _status_values():
        op.alter_column(
            REQUESTS,
            "status",
            existing_type=sa.Enum(*_WIDENED, name="reimbursementrequeststatus"),
            type_=sa.Enum(*_STATUSES, name="reimbursementrequeststatus"),
            existing_nullable=False,
        )
    for name, _column_type in reversed(_REQUEST_COLUMNS):
        if name in present:
            op.drop_column(REQUESTS, name)
