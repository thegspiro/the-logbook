"""Add a submission key to public form responses and outreach requests.

EV2-64 (owner decision, 2026-12-12): the public form page and the JSON
request endpoint send a random key with each submission, so a repeat of the
same submission — a double tap, or a browser retrying a request whose reply
was lost — is answered with the first result instead of being stored,
processed and emailed again.

Adds a nullable ``submission_key`` (String 64) to ``form_submissions`` and
``event_requests``, each with a unique constraint: per form on submissions,
per organization on requests. Every existing row gets NULL, and MySQL and
MariaDB allow any number of NULLs in a unique index, so the constraint holds
on a populated table without settling anything first. The column holds the
key's SHA-256 digest (64 hex characters), never the key itself.

``event_requests`` is one of the tables only ``create_all`` builds on a fresh
install, and ``form_submissions`` is checked the same way, so each step is
guarded on the table and on the column or constraint already being there.

The downgrade drops the constraints and columns; the keys are only useful for
the few minutes a retry can arrive in, so nothing of lasting value is lost.

Revision ID: 5c467f71e7e0
Revises: 82352ca576a9
Create Date: 2026-12-12 21:22:00.000000
"""

import sqlalchemy as sa
from alembic import op

revision = "5c467f71e7e0"
down_revision = "82352ca576a9"
branch_labels = None
depends_on = None

# (table, unique constraint name, columns of the constraint)
_TARGETS = (
    (
        "form_submissions",
        "uq_form_submissions_submission_key",
        ["form_id", "submission_key"],
    ),
    (
        "event_requests",
        "uq_event_requests_submission_key",
        ["organization_id", "submission_key"],
    ),
)


def _has_table(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def _has_column(table: str, column: str) -> bool:
    return column in {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def _has_unique(table: str, name: str) -> bool:
    inspector = sa.inspect(op.get_bind())
    names = {u["name"] for u in inspector.get_unique_constraints(table)}
    # MySQL reports a unique constraint as a unique index too, and some
    # versions list it only there.
    names |= {i["name"] for i in inspector.get_indexes(table) if i.get("unique")}
    return name in names


def upgrade() -> None:
    for table, constraint, columns in _TARGETS:
        if not _has_table(table):
            continue
        if not _has_column(table, "submission_key"):
            op.add_column(
                table, sa.Column("submission_key", sa.String(64), nullable=True)
            )
        if not _has_unique(table, constraint):
            op.create_unique_constraint(constraint, table, columns)


def downgrade() -> None:
    for table, constraint, _columns in _TARGETS:
        if not _has_table(table):
            continue
        if _has_unique(table, constraint):
            op.drop_constraint(constraint, table, type_="unique")
        if _has_column(table, "submission_key"):
            op.drop_column(table, "submission_key")
