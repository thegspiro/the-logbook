"""Screening requirements: prices and billing cadence.

Owner decisions of 2026-12-16 and 2026-12-17: a screening requirement carries
what one visit costs the department, with different prices for members who
hold particular positions, and how often the clinic bills for it.

* ``standard_cost`` -- nullable; existing requirements are unpriced.
* ``position_costs`` -- nullable JSON, ``[{"position": str, "cost": "125.00"}]``;
  existing requirements have none.
* ``billing_cadence`` -- ``NOT NULL`` with ``server_default 'per_visit'``, so
  every existing requirement is billed per visit until a department says
  otherwise (pitfall #35: the server default settles the existing rows).

``screening_requirements`` is created by ``20260313_0101``, so it always exists
when this runs; each step is still guarded so a re-run is a no-op.

Revision ID: 7ae174f4c2a9
Revises: 7523f55d879b
Create Date: 2026-12-17 18:00:00.000000
"""

import sqlalchemy as sa
from alembic import op

revision = "7ae174f4c2a9"
down_revision = "7523f55d879b"
branch_labels = None
depends_on = None

TABLE = "screening_requirements"
CADENCES = ("per_visit", "monthly", "quarterly")


def _has_column(inspector, table: str, column: str) -> bool:
    return any(c["name"] == column for c in inspector.get_columns(table))


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())

    if not _has_column(inspector, TABLE, "standard_cost"):
        op.add_column(
            TABLE, sa.Column("standard_cost", sa.Numeric(10, 2), nullable=True)
        )
    if not _has_column(inspector, TABLE, "position_costs"):
        op.add_column(TABLE, sa.Column("position_costs", sa.JSON(), nullable=True))
    if not _has_column(inspector, TABLE, "billing_cadence"):
        op.add_column(
            TABLE,
            sa.Column(
                "billing_cadence",
                sa.Enum(*CADENCES, name="screening_billing_cadence_enum"),
                nullable=False,
                server_default="per_visit",
            ),
        )


def downgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    for column in ("billing_cadence", "position_costs", "standard_cost"):
        if _has_column(inspector, TABLE, column):
            op.drop_column(TABLE, column)
