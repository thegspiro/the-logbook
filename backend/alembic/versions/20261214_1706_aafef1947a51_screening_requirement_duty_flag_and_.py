"""Screening requirements: required-for-duty flag and standard provenance.

Owner decisions of 2026-12-14:

* ``required_for_duty`` marks the requirements that decide whether a member is
  cleared for duty. Added ``NOT NULL`` with ``server_default '0'``, so every
  existing requirement reads as *not* required for duty and nothing a
  department already has starts gating anything on upgrade (pitfall #35: the
  server default, not the type's implicit one, settles the existing rows).
* ``standard_reference`` names where a requirement comes from ("NFPA 1582", a
  state code section). Nullable; existing rows have none.
* ``standard_component_key`` records the library component a requirement was
  adopted from, unique per organization so adopting a standard twice cannot
  create a component twice. Existing rows are all NULL, and MySQL/MariaDB let
  any number of NULLs share a unique key, so the constraint holds on a
  populated table.

``screening_requirements`` is created by ``20260313_0101``, so it always exists
when this runs; each step is still guarded so a re-run is a no-op.

Revision ID: aafef1947a51
Revises: af7ce2cdcae0
Create Date: 2026-12-14 17:06:23.084715
"""

import sqlalchemy as sa
from alembic import op

revision = "aafef1947a51"
down_revision = "af7ce2cdcae0"
branch_labels = None
depends_on = None

TABLE = "screening_requirements"
UNIQUE = "uq_screening_req_org_component"


def _has_column(inspector, table: str, column: str) -> bool:
    return any(c["name"] == column for c in inspector.get_columns(table))


def _has_unique(inspector, table: str, name: str) -> bool:
    if any(u["name"] == name for u in inspector.get_unique_constraints(table)):
        return True
    # MySQL reports a unique constraint as a unique index as well.
    return any(ix["name"] == name for ix in inspector.get_indexes(table))


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())

    if not _has_column(inspector, TABLE, "required_for_duty"):
        op.add_column(
            TABLE,
            sa.Column(
                "required_for_duty",
                sa.Boolean(),
                nullable=False,
                server_default="0",
            ),
        )
    if not _has_column(inspector, TABLE, "standard_reference"):
        op.add_column(
            TABLE, sa.Column("standard_reference", sa.String(120), nullable=True)
        )
    if not _has_column(inspector, TABLE, "standard_component_key"):
        op.add_column(
            TABLE, sa.Column("standard_component_key", sa.String(64), nullable=True)
        )

    inspector = sa.inspect(op.get_bind())
    if not _has_unique(inspector, TABLE, UNIQUE):
        op.create_unique_constraint(
            UNIQUE, TABLE, ["organization_id", "standard_component_key"]
        )


def downgrade() -> None:
    inspector = sa.inspect(op.get_bind())

    if _has_unique(inspector, TABLE, UNIQUE):
        op.drop_constraint(UNIQUE, TABLE, type_="unique")
    for column in ("standard_component_key", "standard_reference", "required_for_duty"):
        if _has_column(inspector, TABLE, column):
            op.drop_column(TABLE, column)
