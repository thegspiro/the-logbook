"""The public website: a History switch

Adds ``show_history`` to ``public_site_settings``, off. It opens the website's
History pages; what those pages show is decided by History's own public
settings, which this revision does not touch.

The column has a server default, so the rows already there need no settling:
an existing website gains a History page that is switched off.

The column is added only where it is absent, and the step is skipped where
the table does not exist: a database ``create_all`` builds later gets the
column from the model (pitfall #26).

Downgrade drops the column: the History pages stop answering. Nothing in
History itself is changed either way.

Revision ID: f4a8c2e6b9d1
Revises: e7b3c9d1a5f2
Create Date: 2026-12-02 15:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "f4a8c2e6b9d1"
down_revision: Union[str, None] = "e7b3c9d1a5f2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# A module constant, so the migration test can run it on a prefixed scratch
# table in the real database.
SETTINGS = "public_site_settings"

SWITCH = "show_history"


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _has_switch() -> bool:
    return SWITCH in {column["name"] for column in _inspector().get_columns(SETTINGS)}


def upgrade() -> None:
    if not _inspector().has_table(SETTINGS):
        return
    if not _has_switch():
        op.add_column(
            SETTINGS,
            sa.Column(SWITCH, sa.Boolean(), nullable=False, server_default="0"),
        )


def downgrade() -> None:
    if not _inspector().has_table(SETTINGS):
        return
    if _has_switch():
        op.drop_column(SETTINGS, SWITCH)
