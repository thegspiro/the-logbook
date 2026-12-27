"""Encrypt evaluations, and the notes and reasons kept about people

What an officer writes about a member or an applicant was plain text to anyone
with a copy of the database or a backup, although the same people's phone
numbers, addresses and leave reasons were already ciphertext (security review
ADV-03, 2026-12-27). These are now stored as AES-256-GCM ciphertext:

- evaluations: the figures (``evaluations.data_snapshot``), every evaluator's
  answers (``evaluation_parts.content``), signature comments, and the reasons
  for an amendment or a deletion
- members: the reason for the last status change, notes on a period of service,
  and why they joined
- applicants: notes, why they applied, withdrew or were made inactive, interview
  notes and recommendations, and the notes on their election package
- a trainee's comments on a shift report

Every column becomes ``MEDIUMTEXT``: ``JSON`` cannot hold ciphertext, and
ciphertext is a third longer than its text, so a note near ``TEXT``'s 64 KB
would no longer fit. A value that is NULL, empty or only whitespace is left as it is, and a JSON
``null`` becomes NULL.

"Already ciphertext" means the value decrypts, not that it starts with the
prefix, so free text that happens to begin ``$gcm2$`` is encrypted like any
other and running this twice changes nothing. A column that is ``MEDIUMTEXT``
before the upgrade was reached by an earlier run that stopped partway; there a
prefixed value that does not decrypt means the key has changed since, and the
upgrade stops rather than encrypt ciphertext a second time. With any value stored
``ENCRYPTION_KEY`` must be set, and the upgrade checks that before it changes
anything. An empty database needs no key.

The downgrade decrypts every value and restores the ``JSON`` and ``TEXT``
columns. With the wrong key, or a note too long for ``TEXT``, it stops before
changing anything.

Revision ID: 87d438b7c5da
Revises: e839afc3b079
Create Date: 2026-12-27 18:41:00.000000

"""

from typing import Iterator, NamedTuple, Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import mysql

revision: str = "87d438b7c5da"
down_revision: Union[str, None] = "e839afc3b079"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


class _Column(NamedTuple):
    table: str
    name: str
    json: bool = False
    nullable: bool = True


# Module-level so the migration test can point it at scratch tables.
_COLUMNS = (
    _Column("evaluations", "data_snapshot", json=True),
    _Column("evaluation_parts", "content", json=True, nullable=False),
    _Column("evaluation_signatures", "comment"),
    _Column("evaluation_amendments", "reason", nullable=False),
    _Column("evaluation_deletion_records", "reason", nullable=False),
    _Column("users", "status_change_reason"),
    _Column("users", "interest_reason"),
    _Column("member_service_periods", "notes"),
    _Column("prospects", "notes"),
    _Column("prospective_members", "notes"),
    _Column("prospective_members", "interest_reason"),
    _Column("prospective_members", "deactivated_reason"),
    _Column("prospective_members", "withdrawal_reason"),
    _Column("prospect_interviews", "notes"),
    _Column("prospect_interviews", "recommendation_notes"),
    _Column("prospect_election_packages", "coordinator_notes"),
    _Column("shift_completion_reports", "trainee_comments"),
)

# Frozen on purpose: a migration must keep transforming rows the way it did the
# day it ran, so it does not import the application's prefix constant.
_CIPHERTEXT_PREFIXES = ("$gcm1$", "$gcm2$")

_BATCH = 500
_TEXT_BYTES = 65_535


def _decrypted(value: str) -> Union[str, None]:
    """The plaintext if *value* is ciphertext a configured key opens, else None."""
    if not value.startswith(_CIPHERTEXT_PREFIXES):
        return None
    from app.core.security import decrypt_data

    try:
        return decrypt_data(value)
    except Exception:
        return None


def _unreadable(columns: list[_Column]) -> int:
    """How many values look like ciphertext and open with no configured key."""
    return sum(
        1
        for column in columns
        for _id, value in _values(column)
        if value.startswith(_CIPHERTEXT_PREFIXES) and _decrypted(value) is None
    )


def _is_converted(column: _Column) -> bool:
    """Whether an upgrade has already reached *column*: none was MEDIUMTEXT before."""
    return any(
        c["name"] == column.name and isinstance(c["type"], mysql.MEDIUMTEXT)
        for c in sa.inspect(op.get_bind()).get_columns(column.table)
    )


def _present() -> list[_Column]:
    """The columns whose table exists; some are built only by create_all."""
    inspector = sa.inspect(op.get_bind())
    names = {
        table: {c["name"] for c in inspector.get_columns(table)}
        for table in {c.table for c in _COLUMNS} & set(inspector.get_table_names())
    }
    return [c for c in _COLUMNS if c.name in names.get(c.table, set())]


def _values(column: _Column) -> Iterator[tuple[str, str]]:
    """Every non-blank value with its row id, a batch at a time: evaluation
    answers are large enough that a whole table should not be held at once."""
    conn = op.get_bind()
    last = ""
    while True:
        rows = conn.execute(
            sa.text(
                f"SELECT id, {column.name} FROM {column.table} "
                f"WHERE {column.name} IS NOT NULL AND id > :last "
                f"ORDER BY id LIMIT {_BATCH}"
            ),
            {"last": last},
        ).fetchall()
        for row_id, value in rows:
            if str(value).strip():
                yield row_id, str(value)
        if len(rows) < _BATCH:
            return
        last = rows[-1][0]


def _write(column: _Column, row_id: str, value: Union[str, None]) -> None:
    op.get_bind().execute(
        sa.text(f"UPDATE {column.table} SET {column.name} = :value WHERE id = :id"),
        {"value": value, "id": row_id},
    )


def _before(column: _Column) -> sa.types.TypeEngine:
    return sa.JSON() if column.json else sa.Text()


def _retype(column: _Column, before: sa.types.TypeEngine, after) -> None:
    op.alter_column(
        column.table,
        column.name,
        existing_type=before,
        type_=after,
        existing_nullable=column.nullable,
    )


def upgrade() -> None:
    from app.core.config import settings
    from app.core.security import encrypt_data

    present = _present()
    # Before any column changes, so a missing key leaves everything as it was.
    if not settings.ENCRYPTION_KEY and any(
        next(_values(column), None) is not None for column in present
    ):
        raise RuntimeError(
            "ENCRYPTION_KEY must be set to encrypt evaluations and notes; "
            "refusing to write ciphertext that cannot be read back. Nothing was "
            "changed."
        )

    unreadable = _unreadable([c for c in present if _is_converted(c)])
    if unreadable:
        raise RuntimeError(
            f"{unreadable} values an earlier run encrypted cannot be decrypted "
            "with the configured ENCRYPTION_KEY (and ENCRYPTION_KEYS_LEGACY). Run "
            "the upgrade again with the key that run used. Nothing was changed."
        )

    for column in present:
        _retype(column, _before(column), mysql.MEDIUMTEXT())
        for row_id, value in _values(column):
            if column.json and column.nullable and value.strip() == "null":
                _write(column, row_id, None)
            elif _decrypted(value) is None:
                _write(column, row_id, encrypt_data(value))


def downgrade() -> None:
    present = _present()
    unreadable = _unreadable(present)
    if unreadable:
        raise RuntimeError(
            f"{unreadable} evaluation answers, notes or reasons cannot be "
            "decrypted with the configured ENCRYPTION_KEY (and "
            "ENCRYPTION_KEYS_LEGACY); refusing to downgrade. Nothing was changed."
        )

    too_long = sum(
        1
        for column in present
        if not column.json
        for _id, value in _values(column)
        if len((_decrypted(value) or value).encode()) > _TEXT_BYTES
    )
    if too_long:
        raise RuntimeError(
            f"{too_long} notes or reasons are longer than the 64 KB the previous "
            "release can store; shorten them before downgrading. Nothing was "
            "changed."
        )

    for column in reversed(present):
        for row_id, value in _values(column):
            plain = _decrypted(value)
            if plain is not None:
                _write(column, row_id, plain)
        _retype(column, mysql.MEDIUMTEXT(), _before(column))
