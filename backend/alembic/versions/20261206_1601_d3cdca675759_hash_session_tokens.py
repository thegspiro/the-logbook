"""hash session tokens

Revision ID: d3cdca675759
Revises: c9f4b7e2a6d3
Create Date: 2026-12-06 16:01:32.304686

"""

from hashlib import sha256
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d3cdca675759"
down_revision: Union[str, None] = "c9f4b7e2a6d3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_SESSIONS = sa.table(
    "sessions",
    sa.column("id", sa.String),
    sa.column("token", sa.String),
    sa.column("refresh_token", sa.String),
    sa.column("last_activity", sa.DateTime),
)
_BATCH_SIZE = 1000


def upgrade() -> None:
    connection = op.get_bind()
    batch = (
        sa.select(_SESSIONS.c.id, _SESSIONS.c.token, _SESSIONS.c.refresh_token)
        .order_by(_SESSIONS.c.id)
        .limit(_BATCH_SIZE)
    )
    update = (
        _SESSIONS.update()
        .where(_SESSIONS.c.id == sa.bindparam("session_id"))
        .values(
            token=sa.bindparam("access_digest"),
            refresh_token=sa.bindparam("refresh_digest"),
            # Suppress the column's ON UPDATE CURRENT_TIMESTAMP on existing installs.
            last_activity=_SESSIONS.c.last_activity,
        )
    )
    last_id = None
    while True:
        query = batch if last_id is None else batch.where(_SESSIONS.c.id > last_id)
        rows = connection.execute(query).all()
        if not rows:
            break
        connection.execute(
            update,
            [
                {
                    "session_id": row.id,
                    "access_digest": sha256(row.token.encode()).hexdigest(),
                    "refresh_digest": (
                        sha256(row.refresh_token.encode()).hexdigest()
                        if row.refresh_token is not None
                        else None
                    ),
                }
                for row in rows
            ],
        )
        last_id = rows[-1].id


def downgrade() -> None:
    # Digests cannot be turned back into the credentials older app versions expect.
    op.execute(_SESSIONS.delete())
