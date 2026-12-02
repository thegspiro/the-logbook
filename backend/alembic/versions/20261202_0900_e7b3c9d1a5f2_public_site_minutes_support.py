"""The public website: minutes and a support page

Adds to ``public_site_settings``: a switch for the Minutes page and one for
the Support page (both off), the Support page's text, and the address of the
department's own donation page at each of PayPal, Venmo and Zeffy.

Every new column is nullable or has a server default, so the rows already
there need no settling: an existing website gains two pages that are switched
off.

Each column is added only where it is absent, and the step is skipped where
the table does not exist: a database ``create_all`` builds later gets the
columns from the model (pitfall #26).

Downgrade drops the columns: the two pages stop answering, and the Support
text and donation addresses are lost.

Revision ID: e7b3c9d1a5f2
Revises: d2f6a8c4e1b7
Create Date: 2026-12-02 09:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "e7b3c9d1a5f2"
down_revision: Union[str, None] = "d2f6a8c4e1b7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# A module constant, so the migration test can run it on a prefixed scratch
# table in the real database.
SETTINGS = "public_site_settings"

#: The on/off columns this revision adds, both off.
SWITCHES = ("show_minutes", "show_support")

#: The columns that hold a donation page's address.
DONATION_LINKS = ("paypal_url", "venmo_url", "zeffy_url")


def _columns() -> list[sa.Column]:
    return [
        *(
            sa.Column(name, sa.Boolean(), nullable=False, server_default="0")
            for name in SWITCHES
        ),
        sa.Column("support_text", sa.Text(), nullable=True),
        *(sa.Column(name, sa.String(255), nullable=True) for name in DONATION_LINKS),
    ]


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _existing_columns() -> set[str]:
    return {column["name"] for column in _inspector().get_columns(SETTINGS)}


def upgrade() -> None:
    if not _inspector().has_table(SETTINGS):
        return
    present = _existing_columns()
    for column in _columns():
        if column.name not in present:
            op.add_column(SETTINGS, column)


def downgrade() -> None:
    if not _inspector().has_table(SETTINGS):
        return
    present = _existing_columns()
    for column in reversed(_columns()):
        if column.name in present:
            op.drop_column(SETTINGS, column.name)
