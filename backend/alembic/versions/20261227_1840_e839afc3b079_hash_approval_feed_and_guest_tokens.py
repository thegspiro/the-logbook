"""Hash and encrypt the finance approval, calendar feed and guest sign-in tokens

Three links work for whoever holds them, with no sign-in, and their tokens were
stored as plain text and matched with ``=``:

- ``approval_step_records.approval_token``: approves or denies a purchase,
  expense or check request as an outside approver.
- ``users.calendar_feed_token``: the member's personal calendar feed.
- ``events.guest_check_in_token``: the guest sign-in page behind an event's
  printed QR code.

Anyone with a copy of the database or a backup therefore held every live link
(security review ADV-03, 2026-12-27). They now get the protection the applicant
and event-request status tokens have (``f7c09cfec5b0``, ``e429ae62992e``):
``<column>_hash`` holds the hex SHA-256, unique and indexed, and is the only
column a lookup matches; the token itself becomes ``TEXT`` holding AES-256-GCM
ciphertext, because the app still has to email or show the link.

**Links already handed out keep working.** The token a person holds does not
change; only the lookup moves to its hash. Run the upgrade with the application
stopped: in between, a lookup by hash finds nothing.

Two members or events cannot share a token (each is random), but
``users.calendar_feed_token`` was never declared unique. If two rows do share
one, every row after the first loses its token rather than stopping the
upgrade: that member is given a new feed address the next time they open it.

Running it twice is safe: a value that already decrypts is not encrypted again.
If an earlier run stopped partway, a token that already has its hash was
encrypted by it, so one that no longer decrypts means the key has changed since:
the upgrade stops rather than hash the ciphertext, which would break the link.
With any token stored ``ENCRYPTION_KEY`` must be set, and the upgrade checks
that before it changes anything.

The downgrade decrypts the tokens, restores the narrow column and its index and
drops the hash. With the wrong key it stops before changing anything.

Revision ID: e839afc3b079
Revises: 82a1258150fe
Create Date: 2026-12-27 18:40:00.000000

"""

import hashlib
from typing import NamedTuple, Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "e839afc3b079"
down_revision: Union[str, None] = "82a1258150fe"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


class _Token(NamedTuple):
    table: str
    column: str
    length: int
    index: str
    unique: bool


# Module-level so the migration test can point it at scratch tables. The index
# is the one the previous release's model declares, for the downgrade.
_TOKENS = (
    _Token(
        "approval_step_records",
        "approval_token",
        255,
        "uq_approval_step_records_approval_token",
        True,
    ),
    _Token("users", "calendar_feed_token", 64, "ix_users_calendar_feed_token", False),
    _Token(
        "events", "guest_check_in_token", 64, "ix_events_guest_check_in_token", True
    ),
)

# Frozen on purpose, as is the hash below: a migration must keep transforming
# rows the way it did the day it ran, so neither is imported from the app.
_CIPHERTEXT_PREFIXES = ("$gcm1$", "$gcm2$")


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _decrypted(value: str) -> Union[str, None]:
    """The token if *value* is ciphertext a configured key opens, else None."""
    if not value.startswith(_CIPHERTEXT_PREFIXES):
        return None
    from app.core.security import decrypt_data

    try:
        return decrypt_data(value)
    except Exception:
        return None


def _columns(table: str) -> set[str]:
    """The table's column names; empty when the table does not exist."""
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return set()
    return {c["name"] for c in inspector.get_columns(table)}


def _drop_indexes_on(table: str, column: str) -> None:
    """Drop every index whose sole column is *column*, whatever its name."""
    for index in sa.inspect(op.get_bind()).get_indexes(table):
        if index.get("column_names") == [column]:
            op.drop_index(index["name"], table_name=table)


def _stored(token: _Token) -> list:
    return list(
        op.get_bind().execute(
            sa.text(
                f"SELECT id, {token.column} FROM {token.table} "
                f"WHERE {token.column} IS NOT NULL AND {token.column} <> '' "
                "ORDER BY id"
            )
        )
    )


def upgrade() -> None:
    from app.core.config import settings
    from app.core.security import encrypt_data

    present = [t for t in _TOKENS if t.column in _columns(t.table)]
    # Before any column changes, so a missing key leaves everything as it was.
    if not settings.ENCRYPTION_KEY and any(_stored(t) for t in present):
        raise RuntimeError(
            "ENCRYPTION_KEY must be set to encrypt the link tokens; refusing to "
            "write ciphertext that cannot be read back. Nothing was changed."
        )

    conn = op.get_bind()
    unreadable = 0
    for token in present:
        if f"{token.column}_hash" not in _columns(token.table):
            continue
        hashed = set(
            conn.execute(
                sa.text(
                    f"SELECT id FROM {token.table} "
                    f"WHERE {token.column}_hash IS NOT NULL"
                )
            ).scalars()
        )
        unreadable += sum(
            1
            for row_id, value in _stored(token)
            if row_id in hashed and _decrypted(value) is None
        )
    if unreadable:
        raise RuntimeError(
            f"{unreadable} link tokens an earlier run encrypted cannot be decrypted "
            "with the configured ENCRYPTION_KEY (and ENCRYPTION_KEYS_LEGACY). Run "
            "the upgrade again with the key that run used. Nothing was changed."
        )

    for token in present:
        hash_column = f"{token.column}_hash"
        if hash_column not in _columns(token.table):
            op.add_column(
                token.table, sa.Column(hash_column, sa.String(64), nullable=True)
            )
        # MySQL cannot index a whole TEXT column, so the index goes first.
        _drop_indexes_on(token.table, token.column)
        op.alter_column(
            token.table,
            token.column,
            existing_type=sa.String(token.length),
            type_=sa.Text(),
            existing_nullable=True,
        )
        seen: set[str] = set()
        for row_id, value in _stored(token):
            plain = _decrypted(value)
            encrypted = value if plain is not None else encrypt_data(value)
            digest = _token_hash(plain if plain is not None else value)
            duplicate = digest in seen
            seen.add(digest)
            conn.execute(
                sa.text(
                    f"UPDATE {token.table} SET {token.column} = :enc, "
                    f"{hash_column} = :hash WHERE id = :id"
                ),
                {
                    "enc": None if duplicate else encrypted,
                    "hash": None if duplicate else digest,
                    "id": row_id,
                },
            )
        _drop_indexes_on(token.table, hash_column)
        op.create_index(
            f"ix_{token.table}_{hash_column}", token.table, [hash_column], unique=True
        )


def downgrade() -> None:
    upgraded = [t for t in _TOKENS if f"{t.column}_hash" in _columns(t.table)]
    unreadable = sum(
        1
        for token in upgraded
        for _id, value in _stored(token)
        if value.startswith(_CIPHERTEXT_PREFIXES) and _decrypted(value) is None
    )
    if unreadable:
        raise RuntimeError(
            f"{unreadable} link tokens cannot be decrypted with the configured "
            "ENCRYPTION_KEY (and ENCRYPTION_KEYS_LEGACY); refusing to downgrade. "
            "Nothing was changed."
        )

    conn = op.get_bind()
    for token in reversed(upgraded):
        for row_id, value in _stored(token):
            plain = _decrypted(value)
            if plain is not None:
                conn.execute(
                    sa.text(
                        f"UPDATE {token.table} SET {token.column} = :tok WHERE id = :id"
                    ),
                    {"tok": plain, "id": row_id},
                )
        op.alter_column(
            token.table,
            token.column,
            existing_type=sa.Text(),
            type_=sa.String(token.length),
            existing_nullable=True,
        )
        _drop_indexes_on(token.table, token.column)
        op.create_index(token.index, token.table, [token.column], unique=token.unique)
        _drop_indexes_on(token.table, f"{token.column}_hash")
        op.drop_column(token.table, f"{token.column}_hash")
