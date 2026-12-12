"""The trainer card each seat asks for

New column ``scheduling_module_configs.trainer_qualifications``: seat ->
the qualification a member must hold to be that seat's trainer, chosen by the
department (owner decision, 2026-12-11). Until now only the driver's and the
officer's seats had a trainer, fixed in code.

Nullable, and left NULL on every existing row: NULL reads as the two rules
there have always been (driver -> ``driver_trainer``, officer ->
``officer_trainer``), so nothing changes for a department until it saves the
setting. No backfill, and nothing to convert.

The column is added only where it is absent, and the step is skipped where
the table itself is absent: a database ``create_all`` builds later gets the
column from the model (pitfall #26).

Downgrade drops the column. A department's choices go with it, and the older
code goes back to the two fixed rules.

Revision ID: 7c0e8d245cf9
Revises: f247602319bb
Create Date: 2026-12-11 17:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "7c0e8d245cf9"
down_revision: Union[str, None] = "f247602319bb"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Names as module constants, so the migration test can run it on a prefixed
# scratch table in the real database.
CONFIGS = "scheduling_module_configs"
COLUMN = "trainer_qualifications"


def _has_column() -> bool:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(CONFIGS):
        return False
    return COLUMN in {column["name"] for column in inspector.get_columns(CONFIGS)}


def _has_table() -> bool:
    return bool(sa.inspect(op.get_bind()).has_table(CONFIGS))


def upgrade() -> None:
    if _has_table() and not _has_column():
        op.add_column(CONFIGS, sa.Column(COLUMN, sa.JSON(), nullable=True))


def downgrade() -> None:
    if _has_column():
        op.drop_column(CONFIGS, COLUMN)
