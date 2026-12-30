"""Record how a session signed in

``sessions.sign_in_provider`` names the outside provider (google, microsoft,
authentik) a session signed in through, NULL for a password. The forced
password change and the password expiry apply only to a password session.

Additive and nullable. A session already open when this runs reads as a
password one until its owner signs in again, because nothing recorded how it
began. The downgrade drops the column, and every session is then held to the
password rules as before.

Revision ID: 7be2c94d1f60
Revises: b7d2c49e61a8
Create Date: 2026-12-30 00:45:12.508213

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7be2c94d1f60"
down_revision: Union[str, None] = "b7d2c49e61a8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TABLE = "sessions"
_COLUMN = "sign_in_provider"


def _columns() -> set:
    inspector = sa.inspect(op.get_bind())
    if _TABLE not in inspector.get_table_names():
        return set()
    return {c["name"] for c in inspector.get_columns(_TABLE)}


def upgrade() -> None:
    # A table only create_all builds is built from the model, which already
    # declares the column, so an absent table is skipped rather than an error.
    cols = _columns()
    if cols and _COLUMN not in cols:
        op.add_column(_TABLE, sa.Column(_COLUMN, sa.String(50), nullable=True))


def downgrade() -> None:
    if _COLUMN in _columns():
        op.drop_column(_TABLE, _COLUMN)
