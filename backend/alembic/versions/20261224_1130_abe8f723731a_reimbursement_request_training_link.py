"""Reimbursement requests: start a scheduled training record on approval.

Revision ID: abe8f723731a
Revises: 1c5c29f79f15
Create Date: 2026-12-24 11:30:00.000000

A request type may name a training course. When a request of that type is
approved, the member gets a scheduled training record for the course, so it
shows on their training page; the training officer completes it as for any
other record. A request never completes training (owner decision
2026-12-16).

* ``reimbursement_request_types.training_course_id`` -- nullable, SET NULL:
  a deleted course stops the type starting anything.
* ``reimbursement_requests.training_record_id`` -- nullable, SET NULL: the
  record the approval started or adopted.

Both are nullable with no backfill: no type names a course yet (CLAUDE.md
pitfall #35). Each step is guarded on its table, its column and its foreign
key, so a re-run changes nothing, and on the referenced table, which an
install built by ``create_all`` may not have yet (pitfall #26).

**Downgrade** refuses once any request has started a training record: the
old schema cannot say which record came from which request. The records
themselves stay either way.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "abe8f723731a"
down_revision: Union[str, None] = "1c5c29f79f15"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TYPES = "reimbursement_request_types"
REQUESTS = "reimbursement_requests"
COURSE_FK = "fk_reimbursement_types_training_course"
RECORD_FK = "fk_reimbursement_requests_training_record"

# (table, column, foreign key name, referenced table)
_LINKS = (
    (TYPES, "training_course_id", COURSE_FK, "training_courses"),
    (REQUESTS, "training_record_id", RECORD_FK, "training_records"),
)


def _inspector():
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return table in _inspector().get_table_names()


def _columns(table: str) -> set[str]:
    return {column["name"] for column in _inspector().get_columns(table)}


def _foreign_keys(table: str) -> set[str]:
    return {fk["name"] for fk in _inspector().get_foreign_keys(table) if fk["name"]}


def upgrade() -> None:
    for table, column, fk_name, target in _LINKS:
        if not _has_table(table):
            continue
        if column not in _columns(table):
            op.add_column(table, sa.Column(column, sa.String(36), nullable=True))
        if _has_table(target) and fk_name not in _foreign_keys(table):
            op.create_foreign_key(
                fk_name, table, target, [column], ["id"], ondelete="SET NULL"
            )


def _refuse_linked() -> None:
    """Stop before changing anything once a request has started a training
    record: dropping the column would lose which request it came from. An
    installation with such links restores the database backup taken before
    the upgrade instead (docs/UPGRADING.md)."""
    linked = op.get_bind().scalar(
        sa.text(f"SELECT COUNT(*) FROM {REQUESTS} WHERE training_record_id IS NOT NULL")
    )
    if linked:
        raise RuntimeError(
            f"{linked} reimbursement request(s) started a training record; "
            "the previous schema cannot say which. Restore the database "
            "backup taken before this upgrade instead."
        )


def downgrade() -> None:
    if _has_table(REQUESTS) and "training_record_id" in _columns(REQUESTS):
        _refuse_linked()
    for table, column, fk_name, _target in reversed(_LINKS):
        if not _has_table(table):
            continue
        if fk_name in _foreign_keys(table):
            op.drop_constraint(fk_name, table, type_="foreignkey")
        if column in _columns(table):
            op.drop_column(table, column)
