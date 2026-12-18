"""Reimbursement requests: completion questions and the completion claim.

Revision ID: 243018e18e8f
Revises: 0a59b9714001
Create Date: 2026-12-18 22:42:00.000000

After a request is approved the member does the course, then claims it is
done: they answer the questions their request type asks (passed, certified,
attendance) with any proof it wants, and the finance office verifies the
claim or sends it back (owner decisions, 2026-12-16).

* ``reimbursement_request_types.completion_questions`` -- the questions, as
  JSON; ``NOT NULL``. Added nullable, every existing row set to ``[]``, then
  tightened, so no row is left holding the implicit default MySQL would give
  a JSON column (CLAUDE.md pitfall #35).
* ``reimbursement_requests`` gains ``completion_state`` (null, ``claimed`` or
  ``verified``), ``completion_answers`` (JSON), ``completion_claimed_at``,
  ``completion_verified_at``, ``completion_verified_by`` (a user, ``SET
  NULL``) and ``completion_return_reason``, all nullable: an existing request
  has no claim.
* ``reimbursement_request_documents.for_completion`` -- whether a file is
  proof for the claim; ``NOT NULL`` with ``server_default`` 0, which is right
  for every existing file (all were added at filing).

**Why each step is guarded.** All three tables are skipped by
``5999bec5c672`` when the finance tables they reference are absent, and
those are built by ``create_all()`` only (pitfall #26), so on CI's empty
database a table may not exist yet; ``create_all`` then builds it from the
models, which already declare these columns. Each step is also guarded on
its result, so a re-run changes nothing. Names match the models'.

**Downgrade** drops the key and the columns. That loses any claims and
their answers, and which files were proof; the files themselves stay, as
ordinary attachments.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "243018e18e8f"
down_revision: Union[str, None] = "0a59b9714001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TYPES = "reimbursement_request_types"
REQUESTS = "reimbursement_requests"
DOCUMENTS = "reimbursement_request_documents"
VERIFIER_FK = "fk_reimbursement_requests_completion_verifier"

STATE = sa.Enum("claimed", "verified", name="completionstate")

REQUEST_COLUMNS = (
    ("completion_state", STATE),
    ("completion_answers", sa.JSON()),
    ("completion_claimed_at", sa.DateTime(timezone=True)),
    ("completion_verified_at", sa.DateTime(timezone=True)),
    ("completion_verified_by", sa.String(36)),
    ("completion_return_reason", sa.Text()),
)


def _inspector():
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return table in _inspector().get_table_names()


def _columns(table: str) -> dict[str, dict]:
    return {column["name"]: column for column in _inspector().get_columns(table)}


def _foreign_keys(table: str) -> set[str]:
    return {fk["name"] for fk in _inspector().get_foreign_keys(table) if fk["name"]}


def _upgrade_types() -> None:
    if not _has_table(TYPES):
        return
    columns = _columns(TYPES)
    if "completion_questions" not in columns:
        op.add_column(
            TYPES, sa.Column("completion_questions", sa.JSON(), nullable=True)
        )
    op.get_bind().execute(
        sa.text(
            f"UPDATE {TYPES} SET completion_questions = JSON_ARRAY() "
            "WHERE completion_questions IS NULL"
        )
    )
    if _columns(TYPES)["completion_questions"]["nullable"]:
        op.alter_column(
            TYPES,
            "completion_questions",
            existing_type=sa.JSON(),
            nullable=False,
        )


def _upgrade_requests() -> None:
    if not _has_table(REQUESTS):
        return
    columns = _columns(REQUESTS)
    for name, column_type in REQUEST_COLUMNS:
        if name not in columns:
            op.add_column(REQUESTS, sa.Column(name, column_type, nullable=True))
    if VERIFIER_FK not in _foreign_keys(REQUESTS):
        op.create_foreign_key(
            VERIFIER_FK,
            REQUESTS,
            "users",
            ["completion_verified_by"],
            ["id"],
            ondelete="SET NULL",
        )


def _upgrade_documents() -> None:
    if not _has_table(DOCUMENTS):
        return
    if "for_completion" not in _columns(DOCUMENTS):
        op.add_column(
            DOCUMENTS,
            sa.Column(
                "for_completion",
                sa.Boolean(),
                nullable=False,
                server_default=sa.text("0"),
            ),
        )


def upgrade() -> None:
    _upgrade_types()
    _upgrade_requests()
    _upgrade_documents()


def downgrade() -> None:
    if _has_table(DOCUMENTS) and "for_completion" in _columns(DOCUMENTS):
        op.drop_column(DOCUMENTS, "for_completion")
    if _has_table(REQUESTS):
        if VERIFIER_FK in _foreign_keys(REQUESTS):
            op.drop_constraint(VERIFIER_FK, REQUESTS, type_="foreignkey")
        columns = _columns(REQUESTS)
        for name, _column_type in reversed(REQUEST_COLUMNS):
            if name in columns:
                op.drop_column(REQUESTS, name)
    if _has_table(TYPES) and "completion_questions" in _columns(TYPES):
        op.drop_column(TYPES, "completion_questions")
