"""Restricted meeting minutes publish target.

Adds ``minutes_publish_target`` to ``events`` and ``event_templates``: where a
restricted meeting's published minutes may be read beyond its audience
(owner decision, 2026-12-19: the department chooses between the members'
library, the public page, both, or neither).

Every existing row gets ``none`` from the server default. On a restricted
meeting that is what publishing already did (it refused), and an unrestricted
event ignores the column, so no backfill is needed and nothing changes for
any existing event or template.

Downgrading drops the column from both tables: restricted minutes then stay
with their audience again, and the choice made on each meeting is lost.

Revision ID: 3b4d7b908908
Revises: 7b1f4c9e2a60
Create Date: 2026-12-24 04:42:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "3b4d7b908908"
down_revision: Union[str, None] = "7b1f4c9e2a60"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_COLUMN = "minutes_publish_target"
_TABLES = ("events", "event_templates")


def _has_table(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def _has_column(table: str, column: str) -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(table)
    return any(c["name"] == column for c in columns)


def upgrade() -> None:
    for table in _TABLES:
        # Either table may be built later by create_all from the models,
        # which already declare the column.
        if not _has_table(table) or _has_column(table, _COLUMN):
            continue
        op.add_column(
            table,
            sa.Column(_COLUMN, sa.String(20), nullable=False, server_default="none"),
        )


def downgrade() -> None:
    for table in _TABLES:
        if _has_table(table) and _has_column(table, _COLUMN):
            op.drop_column(table, _COLUMN)
