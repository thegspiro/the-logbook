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

Before the unique key on ``form_submissions`` is added, ``form_id`` is given
its own index when it has none: otherwise the unique key, which leads with
``form_id``, replaces the foreign key's implicit index and MySQL drops it.
The downgrade keeps that index, which the model declares.

The downgrade drops the constraints and columns; the keys are only useful for
the few minutes a retry can arrive in, so nothing of lasting value is lost.

Revision ID: 5c467f71e7e0
Revises: d2161cb618c1
Create Date: 2026-12-12 21:22:00.000000
"""

import sqlalchemy as sa
from alembic import op

revision = "5c467f71e7e0"
down_revision = "d2161cb618c1"
branch_labels = None
depends_on = None

# (table, unique constraint name, columns of the constraint, the index the
# constraint's leading column must keep on its own, or None)
_TARGETS = (
    (
        "form_submissions",
        "uq_form_submissions_submission_key",
        ["form_id", "submission_key"],
        "ix_form_submissions_form_id",
    ),
    (
        "event_requests",
        "uq_event_requests_submission_key",
        ["organization_id", "submission_key"],
        None,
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


def _has_index(table: str, name: str) -> bool:
    return name in {i["name"] for i in sa.inspect(op.get_bind()).get_indexes(table)}


def upgrade() -> None:
    for table, constraint, columns, keep in _TARGETS:
        if not _has_table(table):
            continue
        if not _has_column(table, "submission_key"):
            op.add_column(
                table, sa.Column("submission_key", sa.String(64), nullable=True)
            )
        # form_submissions.form_id has a foreign key and, on a migrated
        # database, only the implicit index MySQL made for it. A unique key
        # that leads with form_id lets MySQL and MariaDB drop that index
        # silently, leaving the unique key as the foreign key's only index:
        # the model's form_id index is then missing, and the downgrade
        # cannot drop the unique key (error 1553). An explicit index made
        # first is never dropped, so the unique key replaces nothing. The
        # check is by name: the implicit index also covers form_id alone,
        # and is exactly the one that would go.
        if keep and not _has_index(table, keep):
            op.create_index(keep, table, [columns[0]])
        if not _has_unique(table, constraint):
            op.create_unique_constraint(constraint, table, columns)


def downgrade() -> None:
    for table, constraint, _columns, _keep in _TARGETS:
        if not _has_table(table):
            continue
        if _has_unique(table, constraint):
            op.drop_constraint(constraint, table, type_="unique")
        if _has_column(table, "submission_key"):
            op.drop_column(table, "submission_key")
