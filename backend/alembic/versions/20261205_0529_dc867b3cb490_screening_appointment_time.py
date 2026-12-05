"""A time of day for a scheduled medical screening

Two steps:

- ``screening_records.scheduled_time``, ``TIME NULL``: the appointment's
  wall-clock time in the department's timezone, when known. Nullable and
  empty for every existing record, which keeps meaning "a date, no time"
  (CLAUDE.md pitfall #35).
- ``screening_schedule_notices`` gains ``scheduled_time_key``,
  ``VARCHAR(5) NOT NULL DEFAULT ''``, and its unique key widens from
  ``(screening_record_id, scheduled_date)`` to include it, so a confirmation
  goes out again when only the time moves. Every existing row is settled to
  ``''`` by the default; rows unique on the old key are unique on the new
  one, so the new index cannot meet a duplicate. It is created before the old
  one is dropped: MySQL needs an index leading with ``screening_record_id``
  for that column's foreign key at every moment.

Each step is guarded on the table and column or index (pitfall #26), so it is
safe to run twice.

Downgrade restores the old key. Two confirmations for one day at different
times would collide on it, so all but the newest of each such pair is deleted
first — the record of an earlier confirmation for the same day, which the
previous release has no way to tell apart. Then the column, and the record's
time, are dropped; any times entered are lost.

Revision ID: dc867b3cb490
Revises: b6e2f8a4d1c7
Create Date: 2026-12-05 05:45:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "dc867b3cb490"
down_revision: Union[str, None] = "b6e2f8a4d1c7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

RECORDS = "screening_records"
NOTICES = "screening_schedule_notices"
TIME = "scheduled_time"
TIME_KEY = "scheduled_time_key"
OLD_KEY = "uq_screening_schedule_notice"
NEW_KEY = "uq_screening_schedule_notice_at"


def _inspector():
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return table in _inspector().get_table_names()


def _has_column(table: str, column: str) -> bool:
    return column in {c["name"] for c in _inspector().get_columns(table)}


def _has_unique(table: str, name: str) -> bool:
    inspector = _inspector()
    names = {u["name"] for u in inspector.get_unique_constraints(table)}
    names |= {i["name"] for i in inspector.get_indexes(table) if i.get("unique")}
    return name in names


def upgrade() -> None:
    if _has_table(RECORDS) and not _has_column(RECORDS, TIME):
        op.add_column(RECORDS, sa.Column(TIME, sa.Time(), nullable=True))
    if not _has_table(NOTICES):
        return
    if not _has_column(NOTICES, TIME_KEY):
        op.add_column(
            NOTICES,
            sa.Column(TIME_KEY, sa.String(5), nullable=False, server_default=""),
        )
    if not _has_unique(NOTICES, NEW_KEY):
        op.create_unique_constraint(
            NEW_KEY, NOTICES, ["screening_record_id", "scheduled_date", TIME_KEY]
        )
    if _has_unique(NOTICES, OLD_KEY):
        op.drop_constraint(OLD_KEY, NOTICES, type_="unique")


def downgrade() -> None:
    if _has_table(NOTICES) and _has_column(NOTICES, TIME_KEY):
        # Keep the newest confirmation of each (record, day); the others would
        # collide on the restored key.
        op.execute(
            sa.text(
                f"DELETE n FROM {NOTICES} n "
                f"JOIN {NOTICES} newer "
                "ON newer.screening_record_id = n.screening_record_id "
                "AND newer.scheduled_date = n.scheduled_date "
                "AND (newer.sent_at > n.sent_at "
                "OR (newer.sent_at = n.sent_at AND newer.id > n.id))"
            )
        )
        if not _has_unique(NOTICES, OLD_KEY):
            op.create_unique_constraint(
                OLD_KEY, NOTICES, ["screening_record_id", "scheduled_date"]
            )
        if _has_unique(NOTICES, NEW_KEY):
            op.drop_constraint(NEW_KEY, NOTICES, type_="unique")
        op.drop_column(NOTICES, TIME_KEY)
    if _has_table(RECORDS) and _has_column(RECORDS, TIME):
        op.drop_column(RECORDS, TIME)
