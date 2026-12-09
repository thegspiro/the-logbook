"""Encrypt a youth firesetter case's child age at rest

``youth_firesetter_cases.child_age`` held the child's age as a plain
``INTEGER`` beside the encrypted first name, guardian contact and notes. An
age with a referral date narrows down who a child is, so the owner decided on
2026-12-09 that it is encrypted too. It is now stored as AES-256-GCM
ciphertext through the ``EncryptedInteger`` column type; the API still takes
and returns a whole number.

Ciphertext is not a number, so:

1. the 0-to-17 check on the column is dropped, because the database can no
   longer read the value; the request schema and the service already refuse
   an age outside 0 to 17. The metadata's naming convention stored it as
   ``ck_youth_firesetter_cases_ck_youth_firesetter_cases_child_age``, so it is
   found by the column it reads rather than by the name it was declared with;
2. the column becomes ``TEXT``;
3. every existing age, which reads back from the altered column as its digits,
   is zero-padded to the type's width and encrypted in place, matching what
   ``EncryptedInteger`` writes, so every stored age has the same length. Each
   row is rewritten only if it still holds the value that was read,
   so an age changed meanwhile is not overwritten.

Stop the backend before running it. An old backend still serving after the
backfill has read the table can save a plaintext age it does not encrypt; the
new backend reads such an age correctly and encrypts it on the case's next
save, but until then it is readable in the database.

The backfill is part of the upgrade rather than left to encrypt-on-next-write:
without it the existing ages stay readable in the database until each case is
edited. Every step is safe to run twice: the check is dropped only if present,
altering a column that is already ``TEXT`` changes nothing, and a value that
already carries the ciphertext prefix is not encrypted again. A table that does
not exist yet is skipped (pitfall #26).

When there are rows to encrypt, ``ENCRYPTION_KEY`` must be set, as it must be
for the backend to start; the migration refuses to run without it rather than
writing ciphertext nobody can read back. An empty table needs no key.

The downgrade decrypts every value, restores ``INTEGER`` and the check. A
decrypted value that is not a whole number from 0 to 17 stops it rather than
being replaced.

Revision ID: 585c20727398
Revises: bb4e71b335a0
Create Date: 2026-12-09 12:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "585c20727398"
down_revision: Union[str, None] = "bb4e71b335a0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TABLE = "youth_firesetter_cases"
_COLUMN = "child_age"
# The name as stored: the metadata's ``ck_%(table_name)s_%(constraint_name)s``
# convention was applied to the declared ``ck_youth_firesetter_cases_child_age``.
_CHECK = "ck_youth_firesetter_cases_ck_youth_firesetter_cases_child_age"
_CHECK_SQL = "child_age IS NULL OR (child_age >= 0 AND child_age <= 17)"

# Frozen on purpose: a migration must keep transforming rows the way it did the
# day it ran, so it imports neither the application's prefix constant nor
# EncryptedInteger's padding width.
_CIPHERTEXT_PREFIXES = ("$gcm1$", "$gcm2$")
_WIDTH = 20


def _is_ciphertext(value: str) -> bool:
    return value.startswith(_CIPHERTEXT_PREFIXES)


def _has_column() -> bool:
    inspector = sa.inspect(op.get_bind())
    if _TABLE not in inspector.get_table_names():
        return False
    return _COLUMN in {c["name"] for c in inspector.get_columns(_TABLE)}


def _checks_on_column() -> list[str]:
    """The names of the check constraints that read the age column."""
    inspector = sa.inspect(op.get_bind())
    return [
        c["name"]
        for c in inspector.get_check_constraints(_TABLE)
        if c.get("name") and _COLUMN in (c.get("sqltext") or "")
    ]


def _require_key() -> None:
    from app.core.config import settings

    if not settings.ENCRYPTION_KEY:
        raise RuntimeError(
            "ENCRYPTION_KEY must be set to encrypt youth firesetter case ages; "
            "refusing to write ciphertext that cannot be read back."
        )


def _rewrite(convert) -> None:
    """Apply ``convert`` to every non-empty age."""
    conn = op.get_bind()
    rows = conn.execute(
        sa.text(f"SELECT id, {_COLUMN} FROM {_TABLE} WHERE {_COLUMN} IS NOT NULL")
    ).fetchall()
    for row_id, value in rows:
        if value is None or str(value).strip() == "":
            continue
        new_value = convert(str(value))
        if new_value is None or new_value == str(value):
            continue
        # Conditional on the value read, so an age saved since is kept.
        conn.execute(
            sa.text(
                f"UPDATE {_TABLE} SET {_COLUMN} = :value "
                f"WHERE id = :id AND {_COLUMN} = :old"
            ),
            {"value": new_value, "id": row_id, "old": str(value)},
        )


def upgrade() -> None:
    from app.core.security import encrypt_data

    if not _has_column():
        return

    def encrypt_plain(value: str):
        if _is_ciphertext(value):
            return None
        _require_key()
        return encrypt_data(f"{int(value.strip()):0{_WIDTH}d}")

    # The check reads the value as a number, so it has to go before the column
    # can hold ciphertext.
    # op.f: the reflected name is already final, so the naming convention must
    # not be applied to it a second time.
    for name in _checks_on_column():
        op.drop_constraint(op.f(name), _TABLE, type_="check")
    op.alter_column(
        _TABLE,
        _COLUMN,
        existing_type=sa.Integer(),
        type_=sa.Text(),
        existing_nullable=True,
    )
    _rewrite(encrypt_plain)


def downgrade() -> None:
    from app.core.security import decrypt_data

    if not _has_column():
        return

    def decrypt_value(value: str):
        plain = decrypt_data(value) if _is_ciphertext(value) else value
        plain = plain.strip()
        if not plain.isdigit() or not 0 <= int(plain) <= 17:
            raise RuntimeError(
                f"{_TABLE} row holds an age that is not a whole number from 0 "
                "to 17; refusing to downgrade over it."
            )
        return str(int(plain))

    _rewrite(decrypt_value)
    op.alter_column(
        _TABLE,
        _COLUMN,
        existing_type=sa.Text(),
        type_=sa.Integer(),
        existing_nullable=True,
    )
    if not _checks_on_column():
        op.create_check_constraint(op.f(_CHECK), _TABLE, _CHECK_SQL)
