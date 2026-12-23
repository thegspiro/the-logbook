"""Reimbursement requests: an optional service commitment per type.

Revision ID: dc096694675f
Revises: 1c4857b759ad
Create Date: 2026-12-23 10:14:04.419559

A request type may ask the member to stay a number of months after the
request is settled, and to agree to that in writing when they submit (owner
decision, 2026-12-16; repayment on leaving early follows separately).

* ``reimbursement_request_types.service_commitment`` -- the type's terms as
  JSON, nullable: every existing type asks for none.
* ``reimbursement_requests.commitment`` -- the terms the member accepted,
  copied at submission, nullable: requests submitted before this accepted
  none.
* ``commitment_accepted_at`` / ``commitment_accepted_by`` -- when and by
  whom; ``_by`` is ``SET NULL`` and nullable.

Every new column is nullable with no backfill, so existing rows are
unchanged (CLAUDE.md pitfall #35). Each step is guarded on the table
existing (pitfall #26) and on its result, so a re-run changes nothing.

**Downgrade** refuses once any member has accepted a commitment: the
columns are the department's only record of what that member agreed to.
Otherwise it drops the columns.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "dc096694675f"
down_revision: Union[str, None] = "1c4857b759ad"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TYPES = "reimbursement_request_types"
REQUESTS = "reimbursement_requests"
ACCEPTER_FK = "fk_reimbursement_requests_commitment_accepter"

_REQUEST_COLUMNS = (
    ("commitment", sa.JSON()),
    ("commitment_accepted_at", sa.DateTime(timezone=True)),
    ("commitment_accepted_by", sa.String(36)),
)


def _inspector():
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return table in _inspector().get_table_names()


def _columns(table: str) -> set[str]:
    return {column["name"] for column in _inspector().get_columns(table)}


def _foreign_keys(table: str) -> set[str]:
    return {fk["name"] for fk in _inspector().get_foreign_keys(table) if fk["name"]}


def upgrade() -> None:
    if _has_table(TYPES) and "service_commitment" not in _columns(TYPES):
        op.add_column(TYPES, sa.Column("service_commitment", sa.JSON(), nullable=True))
    if not _has_table(REQUESTS):
        return
    present = _columns(REQUESTS)
    for name, column_type in _REQUEST_COLUMNS:
        if name not in present:
            op.add_column(REQUESTS, sa.Column(name, column_type, nullable=True))
    if ACCEPTER_FK not in _foreign_keys(REQUESTS):
        op.create_foreign_key(
            ACCEPTER_FK,
            REQUESTS,
            "users",
            ["commitment_accepted_by"],
            ["id"],
            ondelete="SET NULL",
        )


def _refuse_accepted() -> None:
    """Stop before changing anything once a member has accepted a
    commitment: dropping the column would destroy the record of it. An
    installation with accepted commitments restores the backup taken before
    the upgrade instead (docs/UPGRADING.md)."""
    accepted = op.get_bind().scalar(
        sa.text(
            f"SELECT COUNT(*) FROM {REQUESTS} WHERE commitment_accepted_at IS NOT NULL"
        )
    )
    if accepted:
        raise RuntimeError(
            f"{accepted} reimbursement request(s) carry an accepted service "
            "commitment; the previous schema cannot keep it. Restore the "
            "database backup taken before this upgrade instead."
        )


def downgrade() -> None:
    if _has_table(REQUESTS):
        present = _columns(REQUESTS)
        if "commitment_accepted_at" in present:
            _refuse_accepted()
        if ACCEPTER_FK in _foreign_keys(REQUESTS):
            op.drop_constraint(ACCEPTER_FK, REQUESTS, type_="foreignkey")
        for name, _column_type in reversed(_REQUEST_COLUMNS):
            if name in present:
                op.drop_column(REQUESTS, name)
    if _has_table(TYPES) and "service_commitment" in _columns(TYPES):
        op.drop_column(TYPES, "service_commitment")
