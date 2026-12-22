"""prospects: store when an applicant reached each pipeline stage

A progress row is written for every stage the day an applicant is added, so
reading its ``created_at`` as the day the stage was reached gave the
application date for all of them. ``entered_at`` holds the real day.

Existing rows are filled from what was recorded at the time. A stage is
entered by completing the one before it (that stage's ``completed_at``), and
the activity log names the stage for an Advance, a move back, a placement and
a move made when another stage was deleted. The log is what still holds after
the stages have been reordered; a skip or automatic advance has no entry. The
latest of those that is not after the stage's own completion is used. A stage
with neither is the one the applicant started on, which its ``created_at``
does date correctly. A ``pending`` stage has not been reached and stays NULL.

An applicant can also be sitting on a stage with no progress row, because
advancing onto a stage added after they applied did not create one. That row
is written here, dated the same way, for closed applications too since those
can be reopened. A converted applicant cannot be, and gains none.

The downgrade drops the column. It leaves the added rows, which the previous
release reads correctly and which may since hold a coordinator's work.
Idempotent: only rows with no ``entered_at`` are filled.

Revision ID: b6bde0c97449
Revises: 58196fa56cd7
Create Date: 2026-12-22 05:12:00

"""

import json
import logging
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b6bde0c97449"
down_revision: Union[str, None] = "58196fa56cd7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

logger = logging.getLogger("alembic.runtime.migration")

TABLE = "prospect_step_progress"
_SOURCES = (
    "prospective_members",
    "membership_pipeline_steps",
    "prospect_activity_log",
)
# Activity entries that put an applicant on a stage, and the details key naming
# that stage.
_DESTINATION_KEYS = {
    "prospect_advanced": "to_step_id",
    "prospect_regressed": "to_step_id",
    "stage_assigned": "step_id",
    "step_deleted_auto_moved": "moved_to_step_id",
}

_progress = sa.table(
    TABLE,
    sa.column("id", sa.String),
    sa.column("prospect_id", sa.String),
    sa.column("step_id", sa.String),
    sa.column("status", sa.String),
    sa.column("entered_at", sa.DateTime),
    sa.column("completed_at", sa.DateTime),
    sa.column("created_at", sa.DateTime),
    sa.column("updated_at", sa.DateTime),
)
_prospects = sa.table(
    "prospective_members",
    sa.column("id", sa.String),
    sa.column("current_step_id", sa.String),
    sa.column("status", sa.String),
    sa.column("created_at", sa.DateTime),
)
_steps = sa.table(
    "membership_pipeline_steps",
    sa.column("id", sa.String),
    sa.column("sort_order", sa.Integer),
)
_log = sa.table(
    "prospect_activity_log",
    sa.column("prospect_id", sa.String),
    sa.column("action", sa.String),
    sa.column("details", sa.Text),
    sa.column("created_at", sa.DateTime),
)


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _columns() -> set[str]:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(TABLE)}


def _logged_arrivals(bind) -> dict[tuple[str, str], list[datetime]]:
    """When the activity log says each applicant arrived on a stage."""
    moves: dict[tuple[str, str], list[datetime]] = defaultdict(list)
    for row in bind.execute(
        sa.select(_log).where(_log.c.action.in_(list(_DESTINATION_KEYS)))
    ).all():
        details: Any = row.details
        if isinstance(details, (str, bytes)):
            try:
                details = json.loads(details)
            except ValueError:
                continue
        if not isinstance(details, dict) or row.created_at is None:
            continue
        step_id = details.get(_DESTINATION_KEYS[row.action])
        if step_id:
            moves[(row.prospect_id, str(step_id))].append(row.created_at)
    return moves


def _backfill(bind) -> None:
    order = {row.id: row.sort_order for row in bind.execute(sa.select(_steps)).all()}
    moves = _logged_arrivals(bind)
    rows_by_prospect = defaultdict(list)
    for row in bind.execute(sa.select(_progress)).all():
        rows_by_prospect[row.prospect_id].append(row)

    def entered(prospect_id, step_id, completed_at, started):
        own_order = order.get(step_id)
        arrivals = list(moves.get((prospect_id, step_id), ()))
        if own_order is not None:
            arrivals += [
                other.completed_at
                for other in rows_by_prospect[prospect_id]
                if other.completed_at is not None
                and other.step_id in order
                and order[other.step_id] < own_order
            ]
        if completed_at is not None:
            arrivals = [a for a in arrivals if a <= completed_at]
        return max(arrivals, default=started)

    filled = 0
    for prospect_id, rows in rows_by_prospect.items():
        for row in rows:
            if row.status == "pending" or row.entered_at is not None:
                continue
            bind.execute(
                sa.update(_progress)
                .where(_progress.c.id == row.id)
                .values(
                    entered_at=entered(
                        prospect_id, row.step_id, row.completed_at, row.created_at
                    ),
                    # MySQL would otherwise stamp every row as changed today.
                    updated_at=_progress.c.updated_at,
                )
            )
            filled += 1

    now = datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0)
    added = 0
    for prospect in bind.execute(
        sa.select(_prospects).where(
            _prospects.c.current_step_id.is_not(None),
            _prospects.c.status != "transferred",
        )
    ).all():
        step_id = prospect.current_step_id
        if any(r.step_id == step_id for r in rows_by_prospect[prospect.id]):
            continue
        bind.execute(
            sa.insert(_progress).values(
                id=str(uuid.uuid4()),
                prospect_id=prospect.id,
                step_id=step_id,
                status="in_progress",
                entered_at=entered(prospect.id, step_id, None, prospect.created_at),
                created_at=now,
                updated_at=now,
            )
        )
        added += 1

    if filled or added:
        logger.info(
            "Prospects: dated %d stage(s) already reached and added %d missing "
            "current-stage row(s)",
            filled,
            added,
        )


def upgrade() -> None:
    tables = _tables()
    # create_all builds these on some installations (pitfall #26); it then
    # builds the column too.
    if TABLE not in tables:
        return
    if "entered_at" not in _columns():
        op.add_column(
            TABLE, sa.Column("entered_at", sa.DateTime(timezone=True), nullable=True)
        )
    if all(name in tables for name in _SOURCES):
        _backfill(op.get_bind())


def downgrade() -> None:
    if TABLE in _tables() and "entered_at" in _columns():
        op.drop_column(TABLE, "entered_at")
