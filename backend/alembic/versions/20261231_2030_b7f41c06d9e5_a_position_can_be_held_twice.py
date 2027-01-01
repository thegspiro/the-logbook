"""Let a past member hold one position more than once in a period of service

``historical_member_period_titles`` was keyed on the period and the title, so
a captain who stepped down and was elected again some years later could be
recorded only once. The table gets an id of its own as its primary key.

Existing rows keep their period, title and dates, and are each given an id.

The downgrade puts the old key back, which has room for one entry per title in
a period. Where there are several it keeps the latest and deletes the earlier
ones, and that is not reversible: take a database backup
(``scripts/backup.sh``) before downgrading past this revision.

Revision ID: b7f41c06d9e5
Revises: e1c94b70a5d3
Create Date: 2026-12-31 20:30:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b7f41c06d9e5"
down_revision: Union[str, None] = "e1c94b70a5d3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "historical_member_period_titles"
PERIOD_INDEX = "ix_hist_period_titles_period"
TITLE_INDEX = "ix_hist_period_titles_title"


def _inspector() -> sa.engine.reflection.Inspector:
    return sa.inspect(op.get_bind())


def _columns() -> set[str]:
    return {c["name"] for c in _inspector().get_columns(TABLE)}


def _indexes() -> set[str]:
    return {str(i["name"]) for i in _inspector().get_indexes(TABLE)}


def _key() -> list[str]:
    return list(_inspector().get_pk_constraint(TABLE)["constrained_columns"])


def upgrade() -> None:
    if not _inspector().has_table(TABLE):
        return
    if "id" not in _columns():
        op.add_column(TABLE, sa.Column("id", sa.String(36), nullable=True))
    # Before the key goes: each foreign key needs an index to stand on.
    present = _indexes()
    if PERIOD_INDEX not in present:
        op.create_index(PERIOD_INDEX, TABLE, ["period_id"])
    if TITLE_INDEX not in present:
        op.create_index(TITLE_INDEX, TABLE, ["title_id"])
    if _key() != ["id"]:
        op.execute(sa.text(f"UPDATE {TABLE} SET id = UUID() WHERE id IS NULL"))
        op.execute(
            sa.text(
                f"ALTER TABLE {TABLE} DROP PRIMARY KEY, "
                "MODIFY COLUMN id VARCHAR(36) NOT NULL FIRST, ADD PRIMARY KEY (id)"
            )
        )


def _delete_earlier_terms() -> None:
    bind = op.get_bind()
    rows = bind.execute(
        sa.text(
            f"SELECT id, period_id, title_id FROM {TABLE} "
            "ORDER BY period_id, title_id, "
            "COALESCE(held_from_date, held_to_date) DESC, held_to_date DESC, id"
        )
    ).all()
    seen: set[tuple[str, str]] = set()
    for row in rows:
        pair = (row.period_id, row.title_id)
        if pair in seen:
            bind.execute(sa.text(f"DELETE FROM {TABLE} WHERE id = :id"), {"id": row.id})
        seen.add(pair)


def downgrade() -> None:
    if not _inspector().has_table(TABLE):
        return
    if _key() == ["id"]:
        _delete_earlier_terms()
        op.execute(
            sa.text(
                f"ALTER TABLE {TABLE} DROP PRIMARY KEY, "
                "ADD PRIMARY KEY (period_id, title_id)"
            )
        )
    if "id" in _columns():
        op.drop_column(TABLE, "id")
    # The title's index stays: its foreign key needs one, and the old key
    # begins with the period.
    if PERIOD_INDEX in _indexes():
        op.drop_index(PERIOD_INDEX, table_name=TABLE)
