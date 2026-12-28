"""Encrypt the reasons members were excused from meetings

``meeting_attendees.waiver_reason`` can say why a member was ill or at a
hospital, and was plain text to anyone with a copy of the database or a backup,
although the reason on the member's own excusal request was already ciphertext
(owner decision, 2026-12-28). It is now stored as AES-256-GCM ciphertext.

The column becomes ``MEDIUMTEXT``: ciphertext is a third longer than its text,
so a reason near ``TEXT``'s 64 KB would no longer fit. A value that is NULL,
empty or only whitespace is left as it is, so who was excused does not change.

"Already ciphertext" means the value decrypts, not that it starts with the
prefix, so a reason that happens to begin ``$gcm2$`` is encrypted like any other
and running this twice changes nothing. A column that is ``MEDIUMTEXT`` before
the upgrade was reached by an earlier run that stopped partway; there a value
with the full shape of ciphertext that does not decrypt means the key has changed
since, and the upgrade stops rather than encrypt ciphertext a second time. A
reason somebody typed that only starts with the prefix does not stop it. With
any reason stored ``ENCRYPTION_KEY`` must be set, and the upgrade checks that
before it changes anything. An empty database needs no key.

The downgrade decrypts every value and restores ``TEXT``. With the wrong key, or
a reason too long for ``TEXT``, it stops before changing anything.

Revision ID: f3a90c5e7b14
Revises: b6d41f0e7c25
Create Date: 2026-12-28 04:40:00.000000

"""

import re
from typing import Iterator, Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import mysql

revision: str = "f3a90c5e7b14"
down_revision: Union[str, None] = "b6d41f0e7c25"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Module-level so the migration test can point it at a scratch table.
ATTENDEES = "meeting_attendees"
COLUMN = "waiver_reason"

# Frozen on purpose: a migration must keep transforming rows the way it did the
# day it ran, so it does not import the application's prefix constant.
_CIPHERTEXT_PREFIXES = ("$gcm1$", "$gcm2$")
# The prefix, then base64 of at least a nonce, a tag and one byte.
_CIPHERTEXT = re.compile(r"\$gcm[12]\$[\w-]{39,}={0,2}", re.ASCII)

_BATCH = 500
_TEXT_BYTES = 65_535


def _type() -> Union[sa.types.TypeEngine, None]:
    """The column's type, or None where the table or column is not there."""
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(ATTENDEES):
        return None
    return next(
        (c["type"] for c in inspector.get_columns(ATTENDEES) if c["name"] == COLUMN),
        None,
    )


def _decrypted(value: str) -> Union[str, None]:
    """The plaintext if *value* is ciphertext a configured key opens, else None."""
    if not value.startswith(_CIPHERTEXT_PREFIXES):
        return None
    from app.core.security import decrypt_data

    try:
        return decrypt_data(value)
    except Exception:
        return None


def _values() -> Iterator[tuple[str, str]]:
    """Every non-blank reason with its row id, a batch at a time."""
    last = ""
    while True:
        rows = (
            op.get_bind()
            .execute(
                sa.text(
                    f"SELECT id, {COLUMN} FROM {ATTENDEES} "
                    f"WHERE {COLUMN} IS NOT NULL AND id > :last "
                    f"ORDER BY id LIMIT {_BATCH}"
                ),
                {"last": last},
            )
            .fetchall()
        )
        for row_id, value in rows:
            if str(value).strip():
                yield row_id, str(value)
        if len(rows) < _BATCH:
            return
        last = rows[-1][0]


def _unreadable() -> int:
    """How many values look like ciphertext and open with no configured key."""
    return sum(
        1
        for _id, value in _values()
        if _CIPHERTEXT.fullmatch(value) and _decrypted(value) is None
    )


def _write(row_id: str, value: str) -> None:
    op.get_bind().execute(
        sa.text(f"UPDATE {ATTENDEES} SET {COLUMN} = :value WHERE id = :id"),
        {"value": value, "id": row_id},
    )


def _retype(before: sa.types.TypeEngine, after: sa.types.TypeEngine) -> None:
    op.alter_column(
        ATTENDEES, COLUMN, existing_type=before, type_=after, existing_nullable=True
    )


def upgrade() -> None:
    from app.core.config import settings
    from app.core.security import encrypt_data

    current = _type()
    if current is None:
        return
    # Before the column changes, so a missing key leaves everything as it was.
    if not settings.ENCRYPTION_KEY and next(_values(), None) is not None:
        raise RuntimeError(
            "ENCRYPTION_KEY must be set to encrypt meeting excusal reasons; "
            "refusing to write ciphertext that cannot be read back. Nothing was "
            "changed."
        )
    if isinstance(current, mysql.MEDIUMTEXT) and (unreadable := _unreadable()):
        raise RuntimeError(
            f"{unreadable} reasons an earlier run encrypted cannot be decrypted "
            "with the configured ENCRYPTION_KEY (and ENCRYPTION_KEYS_LEGACY). Run "
            "the upgrade again with the key that run used. Nothing was changed."
        )

    _retype(sa.Text(), mysql.MEDIUMTEXT())
    for row_id, value in _values():
        if _decrypted(value) is None:
            _write(row_id, encrypt_data(value))


def downgrade() -> None:
    if _type() is None:
        return
    if unreadable := _unreadable():
        raise RuntimeError(
            f"{unreadable} meeting excusal reasons cannot be decrypted with the "
            "configured ENCRYPTION_KEY (and ENCRYPTION_KEYS_LEGACY); refusing to "
            "downgrade. Nothing was changed."
        )
    too_long = sum(
        1
        for _id, value in _values()
        if len((_decrypted(value) or value).encode()) > _TEXT_BYTES
    )
    if too_long:
        raise RuntimeError(
            f"{too_long} meeting excusal reasons are longer than the 64 KB the "
            "previous release can store; shorten them before downgrading. Nothing "
            "was changed."
        )

    for row_id, value in _values():
        plain = _decrypted(value)
        if plain is not None:
            _write(row_id, plain)
    _retype(mysql.MEDIUMTEXT(), sa.Text())
