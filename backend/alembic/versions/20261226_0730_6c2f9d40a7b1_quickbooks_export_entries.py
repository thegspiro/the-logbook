"""Remember every file each QuickBooks entry went out in.

Revision ID: 6c2f9d40a7b1
Revises: 4d1f8a6b93ce
Create Date: 2026-12-26 07:30:00.000000

``finance_export_entries`` holds one row per payment, or reversal of one, per
complete export. A payment's own ``qb_export_log_id`` names only the newest
file, so sending a period again hid that an earlier file, imported into
QuickBooks, already held it.

**Existing rows.** Each payment gets a row for the file its own column names,
which is all that was recorded: earlier files cannot be recovered. An expense
report stamped by the export that carried its reimbursement check gets none,
because the file held the check's entry and not the report's.

**Why each step is guarded.** The finance tables are built by ``create_all()``
only on CI's empty database (pitfall #26), and the backfill skips rows already
there, so a re-run after an interruption finishes the job.

**Downgrade** drops the table. The payments keep the newest file each.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "6c2f9d40a7b1"
down_revision: Union[str, None] = "4d1f8a6b93ce"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "finance_export_entries"
LOGS = "finance_export_logs"

# (entry type, table, the column naming its newest file)
SOURCES = (
    ("purchase_request", "purchase_requests", "qb_export_log_id"),
    ("expense_report", "expense_reports", "qb_export_log_id"),
    ("check_request", "check_requests", "qb_export_log_id"),
    ("check_void", "check_requests", "qb_void_export_log_id"),
    ("dues_payment", "dues_payments", "qb_export_log_id"),
    ("dues_reversal", "dues_payments", "qb_reversal_export_log_id"),
    ("advance_return", "advance_returns", "qb_export_log_id"),
)

_PAID_BY_CHECK = (
    "AND NOT EXISTS (SELECT 1 FROM check_requests c "
    "WHERE c.expense_report_id = p.id "
    "AND c.qb_export_log_id = p.qb_export_log_id)"
)


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _columns(table: str) -> set[str]:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def _create_table() -> None:
    op.create_table(
        TABLE,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "export_log_id",
            sa.String(36),
            sa.ForeignKey(
                f"{LOGS}.id",
                ondelete="CASCADE",
                name=f"fk_{TABLE}_export_log_id_{LOGS}",
            ),
            nullable=False,
        ),
        sa.Column(
            "entry_type",
            sa.Enum(*(source[0] for source in SOURCES), name="exportentrytype"),
            nullable=False,
        ),
        sa.Column("entry_id", sa.String(36), nullable=False),
        sa.Column(
            "organization_id",
            sa.String(36),
            sa.ForeignKey(
                "organizations.id",
                ondelete="CASCADE",
                name=f"fk_{TABLE}_organization_id_organizations",
            ),
            nullable=False,
        ),
        sa.Column(
            "deleted_in_quickbooks",
            sa.Boolean(),
            nullable=False,
            server_default="0",
        ),
        sa.UniqueConstraint(
            "export_log_id",
            "entry_type",
            "entry_id",
            name="uq_finance_export_entries_entry",
        ),
        sa.Index(
            "ix_finance_export_entries_entry",
            "organization_id",
            "entry_type",
            "entry_id",
        ),
    )


def _backfill(entry_type: str, table: str, column: str) -> None:
    extra = _PAID_BY_CHECK if entry_type == "expense_report" else ""
    op.execute(
        sa.text(
            f"INSERT INTO {TABLE} "
            "(id, export_log_id, entry_type, entry_id, organization_id) "
            f"SELECT UUID(), p.{column}, '{entry_type}', p.id, p.organization_id "
            f"FROM {table} p LEFT JOIN {TABLE} e ON e.export_log_id = p.{column} "
            f"AND e.entry_type = '{entry_type}' AND e.entry_id = p.id "
            f"WHERE p.{column} IS NOT NULL AND e.entry_id IS NULL {extra}"
        )
    )


def upgrade() -> None:
    tables = _tables()
    if not {LOGS, "organizations"} <= tables:
        return
    if TABLE not in tables:
        _create_table()
    for entry_type, table, column in SOURCES:
        if table in tables and column in _columns(table):
            _backfill(entry_type, table, column)


def downgrade() -> None:
    op.execute(sa.text(f"DROP TABLE IF EXISTS {TABLE}"))
