"""Link apparatus maintenance to equipment check

A repair opened from a failed equipment check names the check it came from,
so a second tap on "Open a repair" finds the record the first one made.

* ``apparatus_maintenance.equipment_check_id`` -- nullable, indexed, set to
  NULL when the check is deleted: the repair outlives the check that found it.

An addition only: the column is nullable, so every maintenance record
already stored keeps its values and simply names no check (pitfall #35). Each
step checks first, so the revision is safe to run twice and on a database
``create_all`` built, or one where either table does not exist (pitfall #26).

Downgrade drops the key, the index and the column, and with them which check
each repair came from. The previous release reads none of it.

Revision ID: 5449776f37e4
Revises: c5e1a7d3b9f4
Create Date: 2026-12-30 01:29:08.810161
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "5449776f37e4"
down_revision: Union[str, None] = "c5e1a7d3b9f4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

MAINTENANCE = "apparatus_maintenance"
CHECKS = "shift_equipment_checks"
COLUMN = "equipment_check_id"
FK_NAME = "fk_apparatus_maintenance_equipment_check"
IX_NAME = "idx_apparatus_maint_equipment_check"


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    existing = set(inspector.get_table_names())
    if not {MAINTENANCE, CHECKS} <= existing:
        return
    columns = {c["name"] for c in inspector.get_columns(MAINTENANCE)}
    if COLUMN not in columns:
        op.add_column(MAINTENANCE, sa.Column(COLUMN, sa.String(36), nullable=True))
    indexed = {
        c for ix in inspector.get_indexes(MAINTENANCE) for c in ix["column_names"]
    }
    if COLUMN not in indexed:
        op.create_index(IX_NAME, MAINTENANCE, [COLUMN])
    keyed = {
        c
        for fk in inspector.get_foreign_keys(MAINTENANCE)
        for c in fk["constrained_columns"]
    }
    if COLUMN not in keyed:
        op.create_foreign_key(
            FK_NAME,
            MAINTENANCE,
            CHECKS,
            [COLUMN],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if MAINTENANCE not in set(inspector.get_table_names()):
        return
    columns = {c["name"] for c in inspector.get_columns(MAINTENANCE)}
    if COLUMN not in columns:
        return
    # By column rather than by name: a table create_all built names its key
    # and index itself.
    for fk in inspector.get_foreign_keys(MAINTENANCE):
        if fk["constrained_columns"] == [COLUMN] and fk["name"]:
            op.drop_constraint(fk["name"], MAINTENANCE, type_="foreignkey")
    for ix in inspector.get_indexes(MAINTENANCE):
        if ix["column_names"] == [COLUMN] and ix["name"]:
            op.drop_index(ix["name"], table_name=MAINTENANCE)
    op.drop_column(MAINTENANCE, COLUMN)
