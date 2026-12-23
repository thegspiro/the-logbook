"""Restricted event templates.

Adds four columns to ``event_templates`` so a template carries what makes a
restricted meeting (owner decision, 2026-12-19: templates carry the
restriction): ``is_restricted``, ``audience_position_ids`` (a JSON list of
position ids), ``attendance_mode`` and ``virtual_meeting_url``.

Every existing template is unrestricted and in person, which is what the
server defaults give the rows already there, so no backfill is needed and an
event made from an existing template is unchanged.

Downgrading drops the four columns: a restricted template then makes open
events again, and its positions and link are lost.

Revision ID: 4e54a410f5a1
Revises: 58196fa56cd7
Create Date: 2026-12-22 03:46:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "4e54a410f5a1"
down_revision: Union[str, None] = "58196fa56cd7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TABLE = "event_templates"
_COLUMNS = (
    "virtual_meeting_url",
    "attendance_mode",
    "audience_position_ids",
    "is_restricted",
)


def _has_table(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def _has_column(table: str, column: str) -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(table)
    return any(c["name"] == column for c in columns)


def upgrade() -> None:
    # ``event_templates`` may be built later by create_all from the models,
    # which already declare these columns.
    if not _has_table(_TABLE):
        return
    if not _has_column(_TABLE, "is_restricted"):
        op.add_column(
            _TABLE,
            sa.Column(
                "is_restricted",
                sa.Boolean(),
                nullable=False,
                server_default=sa.text("0"),
            ),
        )
    if not _has_column(_TABLE, "audience_position_ids"):
        op.add_column(
            _TABLE, sa.Column("audience_position_ids", sa.JSON(), nullable=True)
        )
    if not _has_column(_TABLE, "attendance_mode"):
        op.add_column(
            _TABLE,
            sa.Column(
                "attendance_mode",
                sa.String(20),
                nullable=False,
                server_default="in_person",
            ),
        )
    if not _has_column(_TABLE, "virtual_meeting_url"):
        op.add_column(
            _TABLE, sa.Column("virtual_meeting_url", sa.String(500), nullable=True)
        )


def downgrade() -> None:
    if not _has_table(_TABLE):
        return
    for column in _COLUMNS:
        if _has_column(_TABLE, column):
            op.drop_column(_TABLE, column)
