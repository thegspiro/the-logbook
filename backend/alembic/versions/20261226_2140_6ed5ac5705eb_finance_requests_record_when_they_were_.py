"""Purchase and check requests record when they were submitted

Adds a nullable ``submitted_at`` to ``purchase_requests`` and
``check_requests``. An approver's read access (``reviews_entity``) opens only
to a request that was submitted, and the routes asked "is it still a draft?",
so a draft cancelled before it was ever submitted read as submitted: any
``finance.approve`` holder who knew its id could open it and its receipts.
Expense reports and reimbursement requests already carry the column, and the
routes now read it for all four.

Rows already there are settled from what they show:

* a purchase or check request past draft and not cancelled was submitted;
* a cancelled one was submitted if anything only a submit leads to is
  there: approval step records, a grant cover decision asked for (a submit
  naming a cover line asks the line's owner before any step exists), or an
  approval time (a request no chain applies to is approved by hand, with no
  step records);
* an expense report or reimbursement request past draft and not cancelled,
  whose ``submitted_at`` predates the column being kept, was submitted.

Those get ``created_at``, the only time stored for them: it is when the request
was made, not when it was sent, which only the order it reads in depends on.
A cancelled one with none of these stays NULL. It may have been submitted with
no chain and cancelled before anyone approved it by hand; leaving it NULL
closes it to approvers who never acted on it, which is the safe side.

Each table is skipped where it does not exist: a database ``create_all``
builds later takes the column from the model (pitfall #26). Downgrade drops
the two new columns, and the times they held are lost; the backfilled
expense-report and reimbursement-request times stay, since nothing tells them
from times recorded at a submit.

Revision ID: 6ed5ac5705eb
Revises: b6d2f8a4c1e9
Create Date: 2026-12-26 21:40:12.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "6ed5ac5705eb"
down_revision: Union[str, None] = "b6d2f8a4c1e9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

PURCHASE_REQUESTS = "purchase_requests"
CHECK_REQUESTS = "check_requests"
EXPENSE_REPORTS = "expense_reports"
REIMBURSEMENT_REQUESTS = "reimbursement_requests"
STEP_RECORDS = "approval_step_records"
COVER_APPROVALS = "grant_cover_approvals"
APPROVAL_TIMES = ("approved_at", "first_approved_at")

# The new column's table, and the entity_type its step records carry.
NEW_COLUMN = (
    (PURCHASE_REQUESTS, "purchase_request"),
    (CHECK_REQUESTS, "check_request"),
)
# Tables that already had the column, backfilled for rows from before it.
EXISTING_COLUMN = (EXPENSE_REPORTS, REIMBURSEMENT_REQUESTS)


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _has_column(table: str, column: str) -> bool:
    return column in {c["name"] for c in _inspector().get_columns(table)}


def _submitted_evidence(table: str) -> list[str]:
    """SQL conditions, each showing that a cancelled row was submitted."""
    conditions = [
        f"EXISTS (SELECT 1 FROM {evidence} e WHERE e.entity_type = :entity_type "
        f"AND e.entity_id = {table}.id)"
        for evidence in (STEP_RECORDS, COVER_APPROVALS)
        if _inspector().has_table(evidence)
    ]
    conditions += [
        f"{column} IS NOT NULL"
        for column in APPROVAL_TIMES
        if _has_column(table, column)
    ]
    return conditions


def upgrade() -> None:
    bind = op.get_bind()
    for table, entity_type in NEW_COLUMN:
        if not _inspector().has_table(table):
            continue
        if not _has_column(table, "submitted_at"):
            op.add_column(
                table,
                sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True),
            )
        bind.execute(
            sa.text(
                f"UPDATE {table} SET submitted_at = created_at "
                "WHERE submitted_at IS NULL "
                "AND status NOT IN ('draft', 'cancelled')"
            )
        )
        evidence = _submitted_evidence(table)
        if evidence:
            bind.execute(
                sa.text(
                    f"UPDATE {table} SET submitted_at = created_at "
                    "WHERE submitted_at IS NULL AND status = 'cancelled' "
                    f"AND ({' OR '.join(evidence)})"
                ),
                {"entity_type": entity_type},
            )
    for table in EXISTING_COLUMN:
        if _inspector().has_table(table) and _has_column(table, "submitted_at"):
            bind.execute(
                sa.text(
                    f"UPDATE {table} SET submitted_at = created_at "
                    "WHERE submitted_at IS NULL "
                    "AND status NOT IN ('draft', 'cancelled')"
                )
            )


def downgrade() -> None:
    for table, _ in NEW_COLUMN:
        if _inspector().has_table(table) and _has_column(table, "submitted_at"):
            op.drop_column(table, "submitted_at")
