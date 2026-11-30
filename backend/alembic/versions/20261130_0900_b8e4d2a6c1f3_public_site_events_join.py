"""The public website: events, joining, and its public address

Adds to ``public_site_settings``: a switch for the Events page and one for the
Join page (both off), the Join page's text, the two public forms the website
links to, and the address the public reaches the website at.

Every new column is nullable or has a server default, so the rows already
there need no settling: an existing website gains two pages that are switched
off and nothing else about it changes.

Each column is added only when it is absent, and the whole step is skipped
when the table is: a database ``create_all`` builds later gets the columns
from the model (pitfall #26). The foreign keys are added only where ``forms``
exists, for the same reason.

Downgrade drops the columns: the two pages stop answering and the Join text
and public address are lost.

Revision ID: b8e4d2a6c1f3
Revises: 7e4b1c9d2a63
Create Date: 2026-11-30 09:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "b8e4d2a6c1f3"
down_revision: Union[str, None] = "7e4b1c9d2a63"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Names as module constants, so the migration test can run it on prefixed
# scratch tables in the real database.
SETTINGS = "public_site_settings"
FORMS = "forms"

#: The on/off columns this revision adds, both off.
SWITCHES = ("show_events", "show_join")

#: The columns that point at a public form.
FORM_LINKS = ("join_form_id", "program_request_form_id")


def _columns() -> list[sa.Column]:
    return [
        *(
            sa.Column(name, sa.Boolean(), nullable=False, server_default="0")
            for name in SWITCHES
        ),
        sa.Column("join_text", sa.Text(), nullable=True),
        *(sa.Column(name, sa.String(36), nullable=True) for name in FORM_LINKS),
        sa.Column("public_url", sa.String(255), nullable=True),
    ]


def _fk_name(column: str) -> str:
    return f"fk_{SETTINGS}_{column}"[:64]


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _existing_columns() -> set[str]:
    return {column["name"] for column in _inspector().get_columns(SETTINGS)}


def _foreign_keys_by_column() -> dict[str, str]:
    """Each form-link column's foreign key name, whoever named it: a table
    ``create_all`` built carries the same constraint under a generated name."""
    return {
        fk["constrained_columns"][0]: fk["name"]
        for fk in _inspector().get_foreign_keys(SETTINGS)
        if len(fk["constrained_columns"]) == 1
    }


def upgrade() -> None:
    if not _inspector().has_table(SETTINGS):
        return
    present = _existing_columns()
    for column in _columns():
        if column.name not in present:
            op.add_column(SETTINGS, column)
    if not _inspector().has_table(FORMS):
        return
    constrained = _foreign_keys_by_column()
    for name in FORM_LINKS:
        if name not in constrained:
            op.create_foreign_key(
                _fk_name(name), SETTINGS, FORMS, [name], ["id"], ondelete="SET NULL"
            )


def downgrade() -> None:
    if not _inspector().has_table(SETTINGS):
        return
    constrained = _foreign_keys_by_column()
    for name in FORM_LINKS:
        if name in constrained:
            op.drop_constraint(constrained[name], SETTINGS, type_="foreignkey")
    present = _existing_columns()
    for column in reversed(_columns()):
        if column.name in present:
            op.drop_column(SETTINGS, column.name)
