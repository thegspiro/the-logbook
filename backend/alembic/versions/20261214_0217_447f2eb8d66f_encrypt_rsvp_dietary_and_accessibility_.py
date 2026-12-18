"""Encrypt RSVP dietary and accessibility answers at rest

``event_rsvps.dietary_restrictions`` and ``event_rsvps.accessibility_needs``
hold what a member told an event's hosts they need. An accessibility need can
be medical. The copies on the member's profile
(``users.event_dietary_restrictions`` / ``.event_accessibility_needs``) have
been ciphertext since ``35e2ddbe31ae``; these two were plain ``VARCHAR(500)``
(security review EV-32, owner decision 2026-12-14). They are now stored as
AES-256-GCM ciphertext through the ``EncryptedText`` column type.

Ciphertext is longer than the text it holds, so both columns become ``TEXT``
first. The 500-character limit stays where it was enforced, in the request
schemas. Then every existing answer is encrypted in place. Running it twice is
safe: a column that is already ``TEXT`` is not altered again and a value that
is already ciphertext is not encrypted again. A value that is NULL, empty or
only whitespace is left exactly as it is, so ``IS NULL`` keeps meaning "no
answer".

"Already ciphertext" means the value decrypts, not that it starts with the
ciphertext prefix. These were free-text columns, so a member could have typed
an answer that begins ``$gcm2$``; taken for ciphertext it would be left as it
was and then fail to read. Such a value is encrypted like any other. So is
ciphertext that no configured key opens: it is wrapped, not lost, and reads
back as it was stored.

With any answer stored ``ENCRYPTION_KEY`` must be set, as it must be for the
backend to start; the migration refuses to run without it rather than write
ciphertext nobody can read back. An empty database needs no key.

Nothing in the application compares, sorts or searches either column in SQL
any more: the attendance-export record, which trimmed them there, counts in
Python as of this revision's release.

The downgrade decrypts every value and restores ``VARCHAR(500)``. It first
checks that every value in an upgraded column that carries the ciphertext
prefix decrypts, and stops before changing anything if one does not: with the
wrong key it would otherwise leave ciphertext in the narrow column and the
previous release would show it as the member's answer. Every value
the application writes is 500 characters or fewer, so the narrower column
holds them; a longer value put there by hand stops the downgrade at that
step under a strict ``sql_mode``, after the values are decrypted.

Revision ID: 447f2eb8d66f
Revises: c4e19a7d3b58
Create Date: 2026-12-14 02:17:25.173448

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "447f2eb8d66f"
down_revision: Union[str, None] = "c4e19a7d3b58"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TABLE = "event_rsvps"
_COLUMNS = ("dietary_restrictions", "accessibility_needs")

# Frozen on purpose: a migration must keep transforming rows the way it did the
# day it ran, so it does not import the application's prefix constant.
_CIPHERTEXT_PREFIXES = ("$gcm1$", "$gcm2$")


def _decrypted(value: str):
    """The plaintext of *value* if it is ciphertext a configured key opens,
    else ``None``.

    The prefix alone proves nothing about a free-text column, so the value has
    to authenticate. Every failure means "not our ciphertext": a bad encoding
    raises ``ValueError``, a wrong key or altered value ``InvalidTag``.
    """
    if not value.startswith(_CIPHERTEXT_PREFIXES):
        return None
    from app.core.security import decrypt_data

    try:
        return decrypt_data(value)
    except Exception:
        return None


def _column_types() -> dict:
    """The table's columns by name; empty when the table does not exist."""
    inspector = sa.inspect(op.get_bind())
    if _TABLE not in inspector.get_table_names():
        return {}
    return {c["name"]: c["type"] for c in inspector.get_columns(_TABLE)}


def _require_key() -> None:
    from app.core.config import settings

    if not settings.ENCRYPTION_KEY:
        raise RuntimeError(
            "ENCRYPTION_KEY must be set to encrypt RSVP dietary and "
            "accessibility answers; refusing to write ciphertext that cannot "
            "be read back."
        )


def _rewrite(column: str, convert) -> int:
    """Apply ``convert`` to every non-blank value; return how many changed."""
    conn = op.get_bind()
    rows = conn.execute(
        sa.text(f"SELECT id, {column} FROM {_TABLE} WHERE {column} IS NOT NULL")
    ).fetchall()
    changed = 0
    for row_id, value in rows:
        if value is None or str(value).strip() == "":
            continue
        new_value = convert(str(value))
        if new_value is None or new_value == value:
            continue
        conn.execute(
            sa.text(f"UPDATE {_TABLE} SET {column} = :value WHERE id = :id"),
            {"value": new_value, "id": row_id},
        )
        changed += 1
    return changed


def upgrade() -> None:
    from app.core.security import encrypt_data

    def encrypt_plain(value: str):
        if _decrypted(value) is not None:
            return None
        return encrypt_data(value)

    types = _column_types()
    present = [column for column in _COLUMNS if column in types]

    # Checked before any column changes, so a missing key leaves the table as
    # it was rather than widened and still plaintext.
    conn = op.get_bind()
    for column in present:
        values = conn.execute(
            sa.text(f"SELECT {column} FROM {_TABLE} WHERE {column} IS NOT NULL")
        ).scalars()
        if any(str(v).strip() for v in values):
            _require_key()
            break

    for column in present:
        if not isinstance(types[column], sa.Text):
            op.alter_column(
                _TABLE,
                column,
                existing_type=sa.String(500),
                type_=sa.Text(),
                existing_nullable=True,
            )
        _rewrite(column, encrypt_plain)


def downgrade() -> None:
    def decrypt_value(value: str):
        return _decrypted(value)

    types = _column_types()
    upgraded = [
        column
        for column in _COLUMNS
        if column in types and isinstance(types[column], sa.Text)
    ]

    # Checked across both columns before either changes. After the upgrade
    # every prefixed value in a TEXT column is ciphertext this migration or
    # the application wrote, so one that does not open means the wrong key.
    conn = op.get_bind()
    unreadable = 0
    for column in upgraded:
        values = conn.execute(
            sa.text(f"SELECT {column} FROM {_TABLE} WHERE {column} IS NOT NULL")
        ).scalars()
        unreadable += sum(
            1
            for v in values
            if str(v).startswith(_CIPHERTEXT_PREFIXES) and _decrypted(str(v)) is None
        )
    if unreadable:
        raise RuntimeError(
            f"{unreadable} RSVP dietary or accessibility answers cannot be "
            "decrypted with the configured ENCRYPTION_KEY (and "
            "ENCRYPTION_KEYS_LEGACY); refusing to downgrade and leave "
            "ciphertext where the previous release expects plain text. "
            "Nothing was changed."
        )

    for column in reversed(upgraded):
        _rewrite(column, decrypt_value)
        op.alter_column(
            _TABLE,
            column,
            existing_type=sa.Text(),
            type_=sa.String(500),
            existing_nullable=True,
        )
