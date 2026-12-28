"""Hold a past meeting's attendance until a secretary confirms it

The historical import makes past business meetings from another system's export
and they counted toward voting at once. They now wait for a secretary to compare
them with the department's minutes (owner decision, 2026-12-28). ``meetings``
gains ``attendance_review`` (NULL for every ordinary meeting, else ``pending``,
``confirmed`` or ``dismissed``) and who confirmed it and when.

**Existing rows.** A meeting an import made is put to ``pending``, so it stops
counting until it is confirmed; one that has since been approved is already the
department's settled record and becomes ``confirmed`` under its approval stamp.
Import meetings are found through ``imported_source_records``. Every other
meeting keeps NULL and counts as before. Only rows still NULL are touched, so a
second run never undoes a confirmation.

The downgrade drops the columns, after which every meeting counts again,
including those not yet confirmed and those marked as not a meeting.

Revision ID: b6d41f0e7c25
Revises: 87d438b7c5da
Create Date: 2026-12-28 03:30:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "b6d41f0e7c25"
down_revision: Union[str, None] = "87d438b7c5da"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Module-level so the migration test can point them at scratch tables.
MEETINGS = "meetings"
LEDGER = "imported_source_records"
USERS = "users"
INDEX = "idx_meetings_org_review"
FOREIGN_KEY = "fk_meetings_attendance_confirmed_by"


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _columns() -> set[str]:
    return {c["name"] for c in _inspector().get_columns(MEETINGS)}


def upgrade() -> None:
    if not _inspector().has_table(MEETINGS):
        return
    present = _columns()
    if "attendance_review" not in present:
        op.add_column(
            MEETINGS, sa.Column("attendance_review", sa.String(20), nullable=True)
        )
    if "attendance_confirmed_at" not in present:
        op.add_column(
            MEETINGS,
            sa.Column(
                "attendance_confirmed_at", sa.DateTime(timezone=True), nullable=True
            ),
        )
    if "attendance_confirmed_by" not in present:
        op.add_column(
            MEETINGS,
            sa.Column("attendance_confirmed_by", sa.String(36), nullable=True),
        )
    keys = _inspector().get_foreign_keys(MEETINGS)
    if _inspector().has_table(USERS) and not any(
        k["constrained_columns"] == ["attendance_confirmed_by"] for k in keys
    ):
        op.create_foreign_key(
            FOREIGN_KEY,
            MEETINGS,
            USERS,
            ["attendance_confirmed_by"],
            ["id"],
            ondelete="SET NULL",
        )
    if INDEX not in {i["name"] for i in _inspector().get_indexes(MEETINGS)}:
        op.create_index(INDEX, MEETINGS, ["organization_id", "attendance_review"])

    if _inspector().has_table(LEDGER):
        # MySQL assigns left to right, and nothing here reads a column set
        # earlier in the same statement.
        op.execute(sa.text(f"""
                UPDATE {MEETINGS} m
                JOIN {LEDGER} l
                  ON l.record_id = m.id
                 AND l.record_kind = 'meeting'
                 AND l.organization_id = m.organization_id
                SET m.attendance_confirmed_by =
                        CASE WHEN m.status = 'approved' THEN m.approved_by END,
                    m.attendance_confirmed_at =
                        CASE WHEN m.status = 'approved' THEN m.approved_at END,
                    m.attendance_review =
                        CASE WHEN m.status = 'approved'
                             THEN 'confirmed' ELSE 'pending' END,
                    m.updated_at = m.updated_at
                WHERE m.attendance_review IS NULL
                """))


def downgrade() -> None:
    if not _inspector().has_table(MEETINGS):
        return
    for key in _inspector().get_foreign_keys(MEETINGS):
        if key["constrained_columns"] == ["attendance_confirmed_by"] and key["name"]:
            op.drop_constraint(key["name"], MEETINGS, type_="foreignkey")
    if INDEX in {i["name"] for i in _inspector().get_indexes(MEETINGS)}:
        op.drop_index(INDEX, table_name=MEETINGS)
    present = _columns()
    for column in (
        "attendance_confirmed_by",
        "attendance_confirmed_at",
        "attendance_review",
    ):
        if column in present:
            op.drop_column(MEETINGS, column)
