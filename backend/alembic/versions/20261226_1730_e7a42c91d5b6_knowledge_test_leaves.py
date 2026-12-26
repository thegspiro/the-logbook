"""Record when a member leaves an open knowledge test.

Revision ID: e7a42c91d5b6
Revises: 6c2f9d40a7b1
Create Date: 2026-12-26 17:30:00.000000

``knowledge_tests.leave_limit`` is how many times a member may leave a sitting
before the server submits it, and ``knowledge_test_attempts`` gains the limit
the attempt started under, the list of leaves and whether leaving ended it.

**Existing rows.** Every test already there gets the limit a new one starts
with, 3, which an officer can change or clear. Attempts keep a null limit:
an open one was started before the rule was shown, so leaving it is recorded
and never submits it.

**Why each step is guarded.** A column is added only where its table exists
and lacks it, so the upgrade can run again after an interruption (pitfall #26).

**Downgrade** drops the columns, losing the recorded leaves.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e7a42c91d5b6"
down_revision: Union[str, None] = "6c2f9d40a7b1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TESTS = "knowledge_tests"
ATTEMPTS = "knowledge_test_attempts"


def _missing(table: str, column: str) -> bool:
    inspector = sa.inspect(op.get_bind())
    return table in inspector.get_table_names() and column not in {
        c["name"] for c in inspector.get_columns(table)
    }


def _has_default(table: str, column: str) -> bool:
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return False
    # MariaDB reports a nullable column without a default as the text NULL.
    return any(
        c["name"] == column and c["default"] not in (None, "NULL")
        for c in inspector.get_columns(table)
    )


def upgrade() -> None:
    if _missing(TESTS, "leave_limit"):
        # The default fills the existing rows in the same statement. MySQL
        # commits DDL at once, so a separate UPDATE would be skipped for good
        # by a run that stopped between the two.
        op.add_column(
            TESTS,
            sa.Column("leave_limit", sa.Integer(), nullable=True, server_default="3"),
        )
    if _has_default(TESTS, "leave_limit"):
        # Not kept: NULL means "never submit", and must be storable on insert.
        # DEFAULT NULL, not DROP DEFAULT: MySQL 8 then refuses an insert that
        # leaves the column out.
        op.alter_column(
            TESTS,
            "leave_limit",
            existing_type=sa.Integer(),
            existing_nullable=True,
            server_default=sa.text("NULL"),
        )
    if _missing(ATTEMPTS, "leave_limit"):
        op.add_column(ATTEMPTS, sa.Column("leave_limit", sa.Integer(), nullable=True))
    if _missing(ATTEMPTS, "leaves"):
        op.add_column(ATTEMPTS, sa.Column("leaves", sa.JSON(), nullable=True))
    if _missing(ATTEMPTS, "ended_by_leaving"):
        op.add_column(
            ATTEMPTS,
            sa.Column(
                "ended_by_leaving", sa.Boolean(), nullable=False, server_default="0"
            ),
        )


def _drop(table: str, column: str) -> None:
    inspector = sa.inspect(op.get_bind())
    if table in inspector.get_table_names() and column in {
        c["name"] for c in inspector.get_columns(table)
    }:
        op.drop_column(table, column)


def downgrade() -> None:
    for column in ("ended_by_leaving", "leaves", "leave_limit"):
        _drop(ATTEMPTS, column)
    _drop(TESTS, "leave_limit")
