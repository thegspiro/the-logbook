"""Mark the applicant documents the applicant uploaded themselves

``prospect_documents`` gains ``uploaded_by_applicant``, NOT NULL with a server
default of 0. Every existing row takes that default, which is right for all of
them: before this, only the department could upload one (pitfall #35).

Guarded on existence, so a database ``create_all`` built first upgrades cleanly
and one without the table skips the step (pitfall #26).

Downgrade drops the column, and with it the record of which documents came from
the applicant. The files and their rows stay.

Revision ID: 7e2c94d1a5b8
Revises: 58196fa56cd7
Create Date: 2026-12-22 14:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "7e2c94d1a5b8"
down_revision: Union[str, None] = "58196fa56cd7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "prospect_documents"
COLUMN = "uploaded_by_applicant"


def _present() -> tuple[bool, bool]:
    """Whether the table, and the column on it, exist."""
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(TABLE):
        return False, False
    return True, COLUMN in {c["name"] for c in inspector.get_columns(TABLE)}


def upgrade() -> None:
    table, column = _present()
    if table and not column:
        op.add_column(
            TABLE,
            sa.Column(COLUMN, sa.Boolean(), nullable=False, server_default="0"),
        )


def downgrade() -> None:
    _, column = _present()
    if column:
        op.drop_column(TABLE, COLUMN)
