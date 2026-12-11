"""What each training record certified when it was recorded

Three new columns on ``training_records``: ``granted_qualification``, the
qualification this completion conferred, written when the record first counts
toward one; ``granted_by_course_id``, the course the record was on at the
time; and ``granted_expiration_months``, that course's renewal cycle. The
second is what keeps the first honest: a record later moved to another course
no longer matches, so it cannot carry the old course's qualification over to
the new one. The third is what a card's expiry is worked out from when the
record carries none, so a course later given another qualification's cycle
does not lapse a card earned under the old one.

Until now "which records support this qualification" was answered through the
course as it reads today. So when a course stopped certifying a qualification
(or was pointed at another), the completions that earned it stopped counting
as its support. Voiding one of them then found nothing to recompute, and the
grant it had earned stayed on the member.

Existing rows are settled here: a completed record that was not failed takes
what its course certifies now, which is what it has been counted toward. A
record that already carries a value is left alone, so a rerun changes nothing.
``updated_at`` is held where it was: the undo of a course link and of an
import read a later ``updated_at`` as an officer's edit and leave the record
alone, and this is nobody's edit.
Rows whose course certifies nothing stay NULL.

Each column is added only where it is absent, and the step is skipped where
the table itself is absent: a database ``create_all`` builds later gets the
columns from the model (pitfall #26).

Downgrade drops the three columns. Nothing else is derived from it, so no other row
changes; the older code goes back to reading support through the course.

Revision ID: bd1d36c26e86
Revises: d82278ce6a85
Create Date: 2026-12-11 16:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "bd1d36c26e86"
down_revision: Union[str, None] = "d82278ce6a85"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Names as module constants, so the migration test can run it on prefixed
# scratch tables in the real database.
RECORDS = "training_records"
COURSES = "training_courses"
COLUMN = "granted_qualification"
COURSE_COLUMN = "granted_by_course_id"
MONTHS_COLUMN = "granted_expiration_months"


def _columns() -> set:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(RECORDS):
        return set()
    return {column["name"] for column in inspector.get_columns(RECORDS)}


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(RECORDS):
        return
    present = _columns()
    if COLUMN not in present:
        op.add_column(RECORDS, sa.Column(COLUMN, sa.String(50), nullable=True))
    if COURSE_COLUMN not in present:
        op.add_column(RECORDS, sa.Column(COURSE_COLUMN, sa.String(36), nullable=True))
    if MONTHS_COLUMN not in present:
        op.add_column(RECORDS, sa.Column(MONTHS_COLUMN, sa.Integer(), nullable=True))
    if not inspector.has_table(COURSES):
        return
    op.execute(sa.text(f"""
            UPDATE {RECORDS} AS r
            JOIN {COURSES} AS c
              ON c.id = r.course_id
             AND c.organization_id = r.organization_id
            SET r.{COLUMN} = c.grants_qualification,
                r.{COURSE_COLUMN} = r.course_id,
                r.{MONTHS_COLUMN} = c.expiration_months,
                r.updated_at = r.updated_at
            WHERE r.{COLUMN} IS NULL
              AND c.grants_qualification IS NOT NULL
              AND r.status = 'completed'
              AND (r.passed IS NULL OR r.passed = 1)
            """))


def downgrade() -> None:
    present = _columns()
    if MONTHS_COLUMN in present:
        op.drop_column(RECORDS, MONTHS_COLUMN)
    if COURSE_COLUMN in present:
        op.drop_column(RECORDS, COURSE_COLUMN)
    if COLUMN in present:
        op.drop_column(RECORDS, COLUMN)
