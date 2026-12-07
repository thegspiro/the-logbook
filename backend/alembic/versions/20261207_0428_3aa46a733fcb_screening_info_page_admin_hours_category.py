"""The physicals page names the admin-hours category a physical is credited to

One additive step: ``screening_info_pages.admin_hours_category_id``, a
nullable ``VARCHAR(36)`` referencing ``admin_hours_categories.id`` with
``ON DELETE SET NULL`` (pitfall #2: nullable, so deleting the category clears
the setting rather than failing). When it is set, a member who marks their
own physical done may claim the time spent as admin hours in that category
(owner, 2026-12-07); when it is empty, no hours are offered.

Every existing page gets NULL, which is the behaviour before this change —
no hours are claimed — so no row changes meaning (pitfall #35). Skipped when
the table does not exist yet (pitfall #26) — ``create_all`` then builds it
from the model, which declares the column — and when the column is already
there, so it is safe to run twice.

Downgrade drops the foreign key and the column. The setting is lost; the
previous release reads no such column and boots against the downgraded
database. Hours already claimed stay in admin hours.

Revision ID: 3aa46a733fcb
Revises: c9f4b7e2a6d3
Create Date: 2026-12-07 04:28:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "3aa46a733fcb"
down_revision: Union[str, None] = "c9f4b7e2a6d3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "screening_info_pages"
COLUMN = "admin_hours_category_id"
FK_NAME = "fk_screening_info_pages_admin_hours_category"


def _inspector() -> sa.engine.reflection.Inspector:
    return sa.inspect(op.get_bind())


def _has_table() -> bool:
    return TABLE in _inspector().get_table_names()


def _has_column() -> bool:
    if not _has_table():
        return False
    return COLUMN in {c["name"] for c in _inspector().get_columns(TABLE)}


def _has_fk() -> bool:
    if not _has_table():
        return False
    return FK_NAME in {fk.get("name") for fk in _inspector().get_foreign_keys(TABLE)}


def upgrade() -> None:
    if not _has_table():
        return
    if not _has_column():
        op.add_column(TABLE, sa.Column(COLUMN, sa.String(36), nullable=True))
    if not _has_fk():
        op.create_foreign_key(
            FK_NAME,
            TABLE,
            "admin_hours_categories",
            [COLUMN],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade() -> None:
    if _has_fk():
        op.drop_constraint(FK_NAME, TABLE, type_="foreignkey")
    if _has_column():
        op.drop_column(TABLE, COLUMN)
