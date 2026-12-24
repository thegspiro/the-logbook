"""Settle what older upgrades left behind: text "null" reasons, spare indexes

Three leftovers that only a database built by the migration chain carries. A
fresh install has none of them, so each step finds nothing to do there.

* ``77d4aa7798dd`` filled ``prospective_members.withdrawal_reason`` and
  ``deactivated_reason`` with ``JSON_UNQUOTE(JSON_EXTRACT(...))``. Where the
  change had been logged with no reason that expression gives the text
  ``null``, not SQL NULL, and the applicant's page showed "null" as the reason.
  A value is cleared only where the applicant's activity log holds a change to
  that status with no reason, so a reason somebody typed is not touched.
* Five indexes repeat another index on the same columns, two of them on tables
  written on every sign-in or permission change, and one index was left when
  ``20260808_0003`` dropped the foreign key it was made for. Each is dropped
  only while the index it repeats is there.
* ``onboarding_status.timezone`` had a database default with quote marks inside
  the value (``'America/New_York'``). The application always supplies the
  value, so no row was given it. The model has no database default, and now
  neither has the column.

The downgrade restores the indexes and the default. It does not write "null"
back into the reasons: the previous release reads NULL as no reason given.

Revision ID: 4d9b2e7c61f8
Revises: 97f368b567cb
Create Date: 2026-12-23 16:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "4d9b2e7c61f8"
down_revision: Union[str, None] = "97f368b567cb"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

PROSPECTS = "prospective_members"
LOG = "prospect_activity_log"
ONBOARDING = "onboarding_status"

# (reason column, the status whose change it records)
REASONS = (("withdrawal_reason", "withdrawn"), ("deactivated_reason", "inactive"))

# (table, spare index, unique, columns)
SPARE_INDEXES = (
    ("country_block_rules", "ix_country_block_rules_is_blocked", False, ["is_blocked"]),
    ("onboarding_sessions", "idx_onboarding_session_id", True, ["session_id"]),
    (
        "public_portal_api_keys",
        "uq_public_portal_api_keys_key_hash",
        True,
        ["key_hash"],
    ),
    ("sessions", "idx_session_token", True, ["token"]),
    ("user_positions", "idx_user_role", True, ["user_id", "position_id"]),
)
UNUSED_INDEX = (
    "shift_equipment_checks",
    "fk_shift_equipment_checks_apparatus_id_apparatus",
    ["apparatus_id"],
)

_OLD_TIMEZONE_DEFAULT = "'America/New_York'"


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _columns(table: str) -> set[str]:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def _indexes(table: str) -> dict[str, tuple[bool, list[str]]]:
    """Every index by name, the primary key included: (is unique, columns)."""
    rows = op.get_bind().execute(
        sa.text(
            "SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME "
            "FROM information_schema.STATISTICS "
            "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t "
            "ORDER BY INDEX_NAME, SEQ_IN_INDEX"
        ),
        {"t": table},
    )
    found: dict[str, tuple[bool, list[str]]] = {}
    for name, non_unique, column in rows:
        found.setdefault(name, (not int(non_unique), []))[1].append(column)
    return found


def _clear_null_text(table: str, log: str) -> None:
    present = _columns(table)
    for column, status in REASONS:
        if column not in present:
            continue
        op.execute(
            sa.text(
                f"UPDATE {table} p SET p.{column} = NULL "
                f"WHERE p.{column} = 'null' AND EXISTS ("
                f"SELECT 1 FROM {log} l WHERE l.prospect_id = p.id "
                "AND l.action = 'prospect_status_changed' "
                "AND JSON_UNQUOTE(JSON_EXTRACT(l.details, '$.to')) = :status "
                "AND JSON_TYPE(JSON_EXTRACT(l.details, '$.reason')) = 'NULL')"
            ).bindparams(status=status)
        )


def _drop_spare(table: str, name: str, unique: bool, columns: list[str]) -> None:
    indexes = _indexes(table)
    if indexes.get(name) != (unique, columns):
        return
    kept = [n for n, shape in indexes.items() if n != name and shape[1] == columns]
    if any(indexes[n][0] or not unique for n in kept):
        op.drop_index(name, table_name=table)


def upgrade() -> None:
    tables = _tables()
    if {PROSPECTS, LOG} <= tables:
        _clear_null_text(PROSPECTS, LOG)

    for table, name, unique, columns in SPARE_INDEXES:
        if table in tables:
            _drop_spare(table, name, unique, columns)

    table, name, columns = UNUSED_INDEX
    if table in tables and name in _indexes(table):
        keys = sa.inspect(op.get_bind()).get_foreign_keys(table)
        if not any(key["constrained_columns"] == columns for key in keys):
            op.drop_index(name, table_name=table)

    if ONBOARDING in tables and "timezone" in _columns(ONBOARDING):
        # NULL, not None: None emits DROP DEFAULT, after which MySQL refuses an
        # insert that names no value even though the column allows NULL.
        op.alter_column(
            ONBOARDING,
            "timezone",
            existing_type=sa.String(50),
            existing_nullable=True,
            server_default=sa.text("NULL"),
        )


def downgrade() -> None:
    tables = _tables()
    if ONBOARDING in tables and "timezone" in _columns(ONBOARDING):
        op.alter_column(
            ONBOARDING,
            "timezone",
            existing_type=sa.String(50),
            existing_nullable=True,
            server_default=_OLD_TIMEZONE_DEFAULT,
        )

    table, name, columns = UNUSED_INDEX
    if table in tables and name not in _indexes(table):
        op.create_index(name, table, columns)

    for table, name, unique, columns in reversed(SPARE_INDEXES):
        if table in tables and name not in _indexes(table):
            op.create_index(name, table, columns, unique=unique)
