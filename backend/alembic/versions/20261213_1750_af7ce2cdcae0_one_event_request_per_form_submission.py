"""Allow one event request per form submission.

A form submission files at most one event request. Before this, the only
guard was a lookup made while reprocessing, so two runs of the same
submission's integrations could each file one: a keyed retry that finished
the integrations while the first attempt was still running them, after a
membership-interest integration's own commit had released the submission's
row lock (pitfall #36). The unique key is what makes the second insert fail,
and the service answers that failure with the request already filed.

Existing rows: where several requests point at one submission, the earliest
(by ``created_at``, then ``id``) keeps the link and the others have
``form_submission_id`` set to NULL. No request is deleted, and the unlinked
ones stay on the board as ordinary requests. Unlinking is not reversed by the
downgrade: which later request pointed at which submission is not recorded
anywhere else, and a repeat of the same submission carries nothing the kept
request lacks.

``form_submission_id`` has a foreign key and, on a migrated database, only
the implicit index MySQL made for it. The unique key replaces that index and
MySQL drops it, so the downgrade creates a plain index under the implicit
one's name before dropping the unique key; without it the drop fails with
error 1553, because the foreign key needs an index.

``event_requests`` is one of the tables only ``create_all`` builds on a fresh
install, so each step is guarded on the table and on the constraint.

Revision ID: af7ce2cdcae0
Revises: 5c467f71e7e0
Create Date: 2026-12-13 17:50:00.000000
"""

import sqlalchemy as sa
from alembic import op

revision = "af7ce2cdcae0"
down_revision = "5c467f71e7e0"
branch_labels = None
depends_on = None

TABLE = "event_requests"
CONSTRAINT = "uq_event_requests_form_submission_id"
# The name MySQL gave the foreign key's implicit index, restored on downgrade.
FK_INDEX = "fk_event_requests_form_submission_id_form_submissions"


def _has_table() -> bool:
    return TABLE in sa.inspect(op.get_bind()).get_table_names()


def _has_unique() -> bool:
    inspector = sa.inspect(op.get_bind())
    names = {u["name"] for u in inspector.get_unique_constraints(TABLE)}
    # MySQL reports a unique constraint as a unique index too, and some
    # versions list it only there.
    names |= {i["name"] for i in inspector.get_indexes(TABLE) if i.get("unique")}
    return CONSTRAINT in names


def _has_plain_index_on_column() -> bool:
    return any(
        i["column_names"] == ["form_submission_id"] and not i.get("unique")
        for i in sa.inspect(op.get_bind()).get_indexes(TABLE)
    )


def upgrade() -> None:
    if not _has_table() or _has_unique():
        return
    # Keep the earliest request per submission linked; unlink the rest. The
    # derived table is materialized, which is what lets MySQL read the table
    # it is updating (error 1093 otherwise).
    op.execute(sa.text(f"""
            UPDATE {TABLE} AS later
            JOIN (
                SELECT id FROM (
                    SELECT r.id
                    FROM {TABLE} AS r
                    JOIN {TABLE} AS earlier
                      ON earlier.form_submission_id = r.form_submission_id
                     AND (
                        earlier.created_at < r.created_at
                        OR (earlier.created_at = r.created_at AND earlier.id < r.id)
                        OR (earlier.created_at IS NULL AND r.created_at IS NOT NULL)
                        OR (
                            earlier.created_at IS NULL
                            AND r.created_at IS NULL
                            AND earlier.id < r.id
                        )
                     )
                    WHERE r.form_submission_id IS NOT NULL
                ) AS dupes
            ) AS unlink ON unlink.id = later.id
            SET later.form_submission_id = NULL
            """))
    op.create_unique_constraint(CONSTRAINT, TABLE, ["form_submission_id"])


def downgrade() -> None:
    if not _has_table() or not _has_unique():
        return
    if not _has_plain_index_on_column():
        op.create_index(FK_INDEX, TABLE, ["form_submission_id"])
    op.drop_constraint(CONSTRAINT, TABLE, type_="unique")
