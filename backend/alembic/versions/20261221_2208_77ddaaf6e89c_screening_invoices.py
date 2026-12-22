"""Screening invoices: a clinic's bill and the visits it covers.

Owner decision of 2026-12-18: the treasurer or the physicals coordinator
records a clinic's invoice and marks which screening visits it covers.

* ``screening_invoices`` -- one row per clinic invoice: clinic, number, date,
  billed amount, open or paid, and what its visits came to when it was paid
  (kept so purging a visit's record does not rewrite a settled bill). Unique on (organization, clinic, number), so
  the same bill entered twice is refused rather than paid twice (pitfall #36).
* ``screening_charges.invoice_id`` -- the invoice a visit is billed on,
  nullable, set to NULL when the invoice is deleted. One column rather than a
  link table, so a visit is on one invoice at most.

Both are additions: the new table is empty and the new column is nullable,
so the rows already in ``screening_charges`` keep their values and simply
start on no invoice (pitfall #35). Each step checks first, so the revision
is safe to run twice and on a database ``create_all`` built (pitfall #26).

Downgrade drops the column and the table, and with them every invoice and
every visit's match to one. The previous release reads neither.

Revision ID: 77ddaaf6e89c
Revises: 4e54a410f5a1
Create Date: 2026-12-21 22:08:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "77ddaaf6e89c"
down_revision: Union[str, None] = "4e54a410f5a1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

INVOICES = "screening_invoices"
CHARGES = "screening_charges"
# The tables the new ones point at, named so a test can point the migration
# at scratch copies.
ORGANIZATIONS = "organizations"
USERS = "users"
COLUMN = "invoice_id"
FK_CHARGE_INVOICE = "fk_screening_charge_invoice"
IX_CHARGE_INVOICE = "ix_screening_charges_invoice_id"
UQ_NUMBER = "uq_screening_invoice_number"
IX_ORG_DATE = "idx_screening_invoice_org_date"
STATUSES = ("open", "paid")


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    existing = set(inspector.get_table_names())
    if not {ORGANIZATIONS, USERS} <= existing:
        return
    if INVOICES not in existing:
        op.create_table(
            INVOICES,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("vendor_name", sa.Text(), nullable=False),
            sa.Column("vendor_name_hash", sa.String(64), nullable=False),
            sa.Column("invoice_number", sa.String(100), nullable=True),
            sa.Column("invoice_date", sa.Date(), nullable=False),
            sa.Column("amount", sa.Numeric(10, 2), nullable=False),
            sa.Column(
                "status",
                sa.Enum(*STATUSES, name="screening_invoice_status_enum"),
                nullable=False,
                server_default="open",
            ),
            sa.Column("paid_on", sa.Date(), nullable=True),
            sa.Column("settled_visit_count", sa.Integer(), nullable=True),
            sa.Column("settled_total", sa.Numeric(10, 2), nullable=True),
            sa.Column("settled_unpriced", sa.Integer(), nullable=True),
            sa.Column("notes", sa.Text(), nullable=True),
            sa.Column(
                "created_by",
                sa.String(36),
                sa.ForeignKey(f"{USERS}.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=True,
                server_default=sa.func.now(),
            ),
            sa.Column(
                "updated_at",
                sa.DateTime(timezone=True),
                nullable=True,
                server_default=sa.func.now(),
            ),
            sa.UniqueConstraint(
                "organization_id", "vendor_name_hash", "invoice_number", name=UQ_NUMBER
            ),
        )
        op.create_index(IX_ORG_DATE, INVOICES, ["organization_id", "invoice_date"])
    if CHARGES not in existing:
        return
    columns = {c["name"] for c in inspector.get_columns(CHARGES)}
    if COLUMN in columns:
        return
    op.add_column(CHARGES, sa.Column(COLUMN, sa.String(36), nullable=True))
    op.create_index(IX_CHARGE_INVOICE, CHARGES, [COLUMN])
    op.create_foreign_key(
        FK_CHARGE_INVOICE,
        CHARGES,
        INVOICES,
        [COLUMN],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    existing = set(inspector.get_table_names())
    if CHARGES in existing:
        columns = {c["name"] for c in inspector.get_columns(CHARGES)}
        if COLUMN in columns:
            # By column rather than by name: a table create_all built names
            # its key itself.
            for fk in inspector.get_foreign_keys(CHARGES):
                if fk["constrained_columns"] == [COLUMN] and fk["name"]:
                    op.drop_constraint(fk["name"], CHARGES, type_="foreignkey")
            indexes = {ix["name"] for ix in inspector.get_indexes(CHARGES)}
            if IX_CHARGE_INVOICE in indexes:
                op.drop_index(IX_CHARGE_INVOICE, table_name=CHARGES)
            op.drop_column(CHARGES, COLUMN)
    op.execute(f"DROP TABLE IF EXISTS {INVOICES}")
