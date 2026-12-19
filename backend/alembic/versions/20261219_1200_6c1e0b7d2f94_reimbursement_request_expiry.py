"""Reimbursement requests: a deadline for the completion claim.

Revision ID: 6c1e0b7d2f94
Revises: 4482466aa0d2
Create Date: 2026-12-19 12:00:00.000000

An approval lapses when the member has not sent the completion claim within
a set number of days after the course end date (owner decision,
2026-12-16). A finance manager may extend the deadline with a reason, and
the member is emailed 14 days before it.

* ``reimbursement_request_types.completion_window_days`` -- the window,
  nullable: every existing type gets none, so no request already approved
  starts to lapse on upgrade.
* ``reimbursement_requests.completion_due_on`` -- the deadline, set at
  approval, nullable: requests approved before this have none.
* ``completion_due_extended_at`` / ``_by`` / ``completion_due_extension_reason``
  -- the latest extension; ``_by`` is ``SET NULL`` and nullable.
* ``completion_reminder_sent_for`` -- the deadline last reminded of.
* ``expired_at`` -- when the request lapsed.
* ``status`` gains ``expired``.

Every new column is nullable with no backfill, so existing rows are
unchanged (CLAUDE.md pitfall #35). Each step is guarded on the table
existing, as these tables are built by ``create_all()`` on CI's empty
database (pitfall #26), and on its result, so a re-run changes nothing.

**Downgrade** refuses once any request has lapsed: the old schema has no
status for it, and calling it approved again would offer payment on money
whose hold was already released. Otherwise it narrows the status and drops
the columns.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "6c1e0b7d2f94"
down_revision: Union[str, None] = "4482466aa0d2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TYPES = "reimbursement_request_types"
REQUESTS = "reimbursement_requests"
EXTENDER_FK = "fk_reimbursement_requests_due_extender"

_STATUSES = ("draft", "pending_approval", "approved", "denied", "cancelled", "paid")
_WIDENED = (*_STATUSES, "expired")

_REQUEST_COLUMNS = (
    ("completion_due_on", sa.Date()),
    ("completion_due_extended_at", sa.DateTime(timezone=True)),
    ("completion_due_extended_by", sa.String(36)),
    ("completion_due_extension_reason", sa.Text()),
    ("completion_reminder_sent_for", sa.Date()),
    ("expired_at", sa.DateTime(timezone=True)),
)


def _inspector():
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return table in _inspector().get_table_names()


def _columns(table: str) -> dict[str, dict]:
    return {column["name"]: column for column in _inspector().get_columns(table)}


def _foreign_keys(table: str) -> set[str]:
    return {fk["name"] for fk in _inspector().get_foreign_keys(table) if fk["name"]}


def _status_values() -> tuple[str, ...]:
    status_type = _columns(REQUESTS)["status"]["type"]
    return tuple(getattr(status_type, "enums", ()) or ())


def upgrade() -> None:
    if _has_table(TYPES) and "completion_window_days" not in _columns(TYPES):
        op.add_column(
            TYPES, sa.Column("completion_window_days", sa.Integer(), nullable=True)
        )
    if not _has_table(REQUESTS):
        return
    present = _columns(REQUESTS)
    for name, column_type in _REQUEST_COLUMNS:
        if name not in present:
            op.add_column(REQUESTS, sa.Column(name, column_type, nullable=True))
    if EXTENDER_FK not in _foreign_keys(REQUESTS):
        op.create_foreign_key(
            EXTENDER_FK,
            REQUESTS,
            "users",
            ["completion_due_extended_by"],
            ["id"],
            ondelete="SET NULL",
        )
    if "expired" not in _status_values():
        op.alter_column(
            REQUESTS,
            "status",
            existing_type=sa.Enum(*_STATUSES, name="reimbursementrequeststatus"),
            type_=sa.Enum(*_WIDENED, name="reimbursementrequeststatus"),
            existing_nullable=False,
        )


def _refuse_expired() -> None:
    """Stop before changing anything once a request has lapsed. Its hold is
    released, and the old schema could only call it approved, which would
    offer the member payment on money no longer set aside for it. An
    installation with lapsed requests restores the backup taken before the
    upgrade instead (docs/UPGRADING.md)."""
    expired = op.get_bind().scalar(
        sa.text(f"SELECT COUNT(*) FROM {REQUESTS} WHERE status = 'expired'")
    )
    if expired:
        raise RuntimeError(
            f"{expired} reimbursement request(s) have lapsed; the previous "
            "schema cannot represent them. Restore the database backup taken "
            "before this upgrade instead."
        )


def downgrade() -> None:
    if _has_table(REQUESTS):
        if "expired" in _status_values():
            _refuse_expired()
            op.alter_column(
                REQUESTS,
                "status",
                existing_type=sa.Enum(*_WIDENED, name="reimbursementrequeststatus"),
                type_=sa.Enum(*_STATUSES, name="reimbursementrequeststatus"),
                existing_nullable=False,
            )
        if EXTENDER_FK in _foreign_keys(REQUESTS):
            op.drop_constraint(EXTENDER_FK, REQUESTS, type_="foreignkey")
        present = _columns(REQUESTS)
        for name, _column_type in reversed(_REQUEST_COLUMNS):
            if name in present:
                op.drop_column(REQUESTS, name)
    if _has_table(TYPES) and "completion_window_days" in _columns(TYPES):
        op.drop_column(TYPES, "completion_window_days")
