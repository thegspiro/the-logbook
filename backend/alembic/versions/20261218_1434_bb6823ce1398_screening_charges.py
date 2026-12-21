"""Screening charges: what each screening visit cost.

Owner decisions of 2026-12-16 to 2026-12-18: once a screening visit has taken
place, finance records that it happened, on what day, and what it cost, with
the screening officer able to set this one visit's cost and say whether the
department or the member paid the clinic. No type, status, result or
requirement is stored: the record keeps those, encrypted (MS-18).

* ``screening_charges`` -- one row per visit, with the price and billing
  terms it was recorded under, unique on
  ``screening_record_id`` so a second save of the same visit updates the row
  rather than charging twice (pitfall #36).

The table is new and empty, so no existing row is touched (pitfall #35).
Visits recorded before this revision have no charge until their record is
next saved; the forecast prices them from the requirement as it did before.
The step checks first, so it is safe to run twice and on a database
``create_all`` built (pitfall #26).

Downgrade drops the table, and with it every officer's cost override and
payer. The previous release reads neither, so it boots against the
downgraded database.

Revision ID: bb6823ce1398
Revises: 3c12c630ac5a
Create Date: 2026-12-18 14:34:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "bb6823ce1398"
down_revision: Union[str, None] = "3c12c630ac5a"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CHARGES = "screening_charges"
# The tables the new one points at, named so a test can point the migration at
# scratch copies.
ORGANIZATIONS = "organizations"
RECORDS = "screening_records"
USERS = "users"
UQ_RECORD = "uq_screening_charge_record"
IX_ORG_VISIT = "idx_screening_charge_org_visit"
PAYERS = ("department", "member")
CADENCES = ("per_visit", "monthly", "quarterly")


def upgrade() -> None:
    existing = set(sa.inspect(op.get_bind()).get_table_names())
    if CHARGES in existing or not {ORGANIZATIONS, RECORDS, USERS} <= existing:
        return
    op.create_table(
        CHARGES,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "organization_id",
            sa.String(36),
            sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "screening_record_id",
            sa.String(36),
            sa.ForeignKey(f"{RECORDS}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("visit_date", sa.Date(), nullable=False),
        sa.Column("standard_cost", sa.Numeric(10, 2), nullable=True),
        sa.Column("cost_override", sa.Numeric(10, 2), nullable=True),
        sa.Column(
            "billing_cadence",
            sa.Enum(*CADENCES, name="screening_charge_billing_cadence_enum"),
            nullable=False,
            server_default="per_visit",
        ),
        sa.Column(
            "paid_by",
            sa.Enum(*PAYERS, name="screening_charge_payer_enum"),
            nullable=False,
            server_default="department",
        ),
        sa.Column(
            "override_set_by",
            sa.String(36),
            sa.ForeignKey(f"{USERS}.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("override_set_at", sa.DateTime(timezone=True), nullable=True),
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
        sa.UniqueConstraint("screening_record_id", name=UQ_RECORD),
    )
    op.create_index(IX_ORG_VISIT, CHARGES, ["organization_id", "visit_date"])


def downgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {CHARGES}")
