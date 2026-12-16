"""Reimbursement requests: request types, requests and their files.

Revision ID: 5999bec5c672
Revises: 952e0f6eb47e
Create Date: 2026-12-16 22:16:00.000000

A member asks the department to approve paying them back before they spend,
such as before EMT school (owner decisions, 2026-12-16). Three new tables:

* ``reimbursement_request_types`` -- a department's kinds of request and
  their rules (budget category, approval chain, cost lines, preferred
  vendors, documents, eligibility gates).
* ``reimbursement_requests`` -- one row per request, decided through the
  shared approval engine.
* ``reimbursement_request_documents`` -- the files attached to a request.

``approval_chains.applies_to`` and ``approval_step_records.entity_type`` gain
``reimbursement_request``, so a chain can be set up for these requests and
the engine can record their steps. Appending a value leaves every stored row
as it was.

**Why each step is guarded.** ``approval_chains``, ``approval_step_records``,
``budget_categories`` and ``fiscal_years`` are built by ``create_all()`` and by
no migration (CLAUDE.md pitfall #26), and CI runs ``alembic upgrade head``
against an empty database first. An enum step is skipped when its table is
absent, and a new table is skipped when a table it keys to is absent:
``create_all`` builds them all from the models, which already declare the
value and the tables. Each step is also guarded on its result, so a re-run
changes nothing. Key and index names match the models', so a table built by
either path looks the same.

**Downgrade** drops the three tables, which loses every request and type,
then deletes the approval chains set up for reimbursement requests (their
steps and step records go with them by cascade) and any step record left
for one, and narrows both enums. Nothing else refers to these rows.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "5999bec5c672"
down_revision: Union[str, None] = "952e0f6eb47e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TYPES = "reimbursement_request_types"
REQUESTS = "reimbursement_requests"
DOCUMENTS = "reimbursement_request_documents"
CHAINS = "approval_chains"
RECORDS = "approval_step_records"

_OLD_ENTITIES = ("purchase_request", "expense_report", "check_request")
_NEW_ENTITIES = _OLD_ENTITIES + ("reimbursement_request",)
_STATUSES = ("draft", "pending_approval", "approved", "denied", "cancelled")


def _inspector():
    return sa.inspect(op.get_bind())


def _has_table(table: str) -> bool:
    return table in _inspector().get_table_names()


def _entity_type(values: tuple[str, ...]) -> sa.Enum:
    return sa.Enum(*values, name="approvalentitytype")


def _created_at() -> sa.Column:
    return sa.Column(
        "created_at",
        sa.DateTime(timezone=True),
        nullable=False,
        server_default=sa.func.now(),
    )


def _updated_at() -> sa.Column:
    return sa.Column(
        "updated_at",
        sa.DateTime(timezone=True),
        nullable=False,
        server_default=sa.func.now(),
    )


def _widen_entity_enums() -> None:
    for table, column in ((CHAINS, "applies_to"), (RECORDS, "entity_type")):
        if _has_table(table):
            op.alter_column(
                table,
                column,
                type_=_entity_type(_NEW_ENTITIES),
                existing_type=_entity_type(_OLD_ENTITIES),
                existing_nullable=False,
            )


def _create_types() -> None:
    referenced = ("organizations", "budget_categories", CHAINS, "users")
    if _has_table(TYPES) or not all(_has_table(t) for t in referenced):
        return
    op.create_table(
        TYPES,
        sa.Column("id", sa.String(36), nullable=False),
        sa.Column("organization_id", sa.String(36), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default="1"),
        sa.Column("budget_category_id", sa.String(36), nullable=True),
        sa.Column("approval_chain_id", sa.String(36), nullable=True),
        sa.Column("cost_lines", sa.JSON(), nullable=False),
        sa.Column("preferred_vendors", sa.JSON(), nullable=False),
        sa.Column("documents", sa.JSON(), nullable=False),
        sa.Column("gates", sa.JSON(), nullable=False),
        sa.Column("created_by", sa.String(36), nullable=True),
        _created_at(),
        _updated_at(),
        sa.PrimaryKeyConstraint("id", name="pk_reimbursement_request_types"),
        sa.UniqueConstraint(
            "organization_id", "name", name="uq_reimbursement_request_types_org_name"
        ),
        sa.ForeignKeyConstraint(
            ["organization_id"],
            ["organizations.id"],
            name="fk_reimbursement_request_types_organization_id_organizations",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["budget_category_id"],
            ["budget_categories.id"],
            name="fk_reimbursement_types_budget_category",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["approval_chain_id"],
            [f"{CHAINS}.id"],
            name="fk_reimbursement_request_types_approval_chain_id_approval_chains",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name="fk_reimbursement_request_types_created_by_users",
            ondelete="SET NULL",
        ),
    )
    op.create_index(
        "ix_reimbursement_request_types_organization_id", TYPES, ["organization_id"]
    )


def _create_requests() -> None:
    referenced = ("organizations", TYPES, "fiscal_years", "users")
    if _has_table(REQUESTS) or not all(_has_table(t) for t in referenced):
        return
    op.create_table(
        REQUESTS,
        sa.Column("id", sa.String(36), nullable=False),
        sa.Column("organization_id", sa.String(36), nullable=False),
        sa.Column("request_number", sa.String(20), nullable=False),
        sa.Column("request_type_id", sa.String(36), nullable=False),
        sa.Column("fiscal_year_id", sa.String(36), nullable=False),
        sa.Column("requested_by", sa.String(36), nullable=False),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("vendor", sa.String(300), nullable=True),
        sa.Column(
            "vendor_is_preferred", sa.Boolean(), nullable=False, server_default="0"
        ),
        sa.Column("start_date", sa.Date(), nullable=True),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("cost_lines", sa.JSON(), nullable=False),
        sa.Column("total_amount", sa.Numeric(12, 2), nullable=False),
        sa.Column(
            "status",
            sa.Enum(*_STATUSES, name="reimbursementrequeststatus"),
            nullable=False,
        ),
        sa.Column("gate_warnings", sa.JSON(), nullable=False),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("approved_by", sa.String(36), nullable=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("first_approved_by", sa.String(36), nullable=True),
        sa.Column("first_approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "second_approval_requested_at", sa.DateTime(timezone=True), nullable=True
        ),
        sa.Column("denial_reason", sa.Text(), nullable=True),
        _created_at(),
        _updated_at(),
        sa.PrimaryKeyConstraint("id", name="pk_reimbursement_requests"),
        sa.UniqueConstraint(
            "organization_id",
            "request_number",
            name="uq_reimbursement_requests_org_number",
        ),
        sa.ForeignKeyConstraint(
            ["organization_id"],
            ["organizations.id"],
            name="fk_reimbursement_requests_organization_id_organizations",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["request_type_id"],
            [f"{TYPES}.id"],
            name="fk_reimbursement_requests_request_type",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["fiscal_year_id"],
            ["fiscal_years.id"],
            name="fk_reimbursement_requests_fiscal_year_id_fiscal_years",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["requested_by"],
            ["users.id"],
            name="fk_reimbursement_requests_requested_by_users",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["approved_by"],
            ["users.id"],
            name="fk_reimbursement_requests_approved_by_users",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["first_approved_by"],
            ["users.id"],
            name="fk_reimbursement_requests_first_approved_by_users",
            ondelete="SET NULL",
        ),
    )
    op.create_index(
        "ix_reimbursement_requests_request_type_id", REQUESTS, ["request_type_id"]
    )
    op.create_index(
        "ix_reimbursement_requests_org_requester_fy",
        REQUESTS,
        ["organization_id", "requested_by", "fiscal_year_id"],
    )
    op.create_index(
        "ix_reimbursement_requests_org_status", REQUESTS, ["organization_id", "status"]
    )


def _create_documents() -> None:
    referenced = (REQUESTS, "documents", "users")
    if _has_table(DOCUMENTS) or not all(_has_table(t) for t in referenced):
        return
    op.create_table(
        DOCUMENTS,
        sa.Column("id", sa.String(36), nullable=False),
        sa.Column("request_id", sa.String(36), nullable=False),
        sa.Column("label", sa.String(200), nullable=True),
        sa.Column("document_id", sa.String(36), nullable=False),
        sa.Column("uploaded_by", sa.String(36), nullable=True),
        _created_at(),
        sa.PrimaryKeyConstraint("id", name="pk_reimbursement_request_documents"),
        sa.ForeignKeyConstraint(
            ["request_id"],
            [f"{REQUESTS}.id"],
            name="fk_reimbursement_documents_request",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["document_id"],
            ["documents.id"],
            name="fk_reimbursement_request_documents_document_id_documents",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["uploaded_by"],
            ["users.id"],
            name="fk_reimbursement_request_documents_uploaded_by_users",
            ondelete="SET NULL",
        ),
    )
    op.create_index(
        "ix_reimbursement_request_documents_request_id", DOCUMENTS, ["request_id"]
    )
    op.create_index(
        "ix_reimbursement_request_documents_document_id", DOCUMENTS, ["document_id"]
    )


def upgrade() -> None:
    _widen_entity_enums()
    _create_types()
    _create_requests()
    _create_documents()


def downgrade() -> None:
    op.execute(sa.text(f"DROP TABLE IF EXISTS {DOCUMENTS}"))
    op.execute(sa.text(f"DROP TABLE IF EXISTS {REQUESTS}"))
    op.execute(sa.text(f"DROP TABLE IF EXISTS {TYPES}"))
    # Narrowing an enum with a reimbursement value still stored would fail,
    # so the chains and step records for these requests go first.
    if _has_table(RECORDS):
        op.execute(
            sa.text(
                f"DELETE FROM {RECORDS} WHERE entity_type = 'reimbursement_request'"
            )
        )
    if _has_table(CHAINS):
        op.execute(
            sa.text(f"DELETE FROM {CHAINS} WHERE applies_to = 'reimbursement_request'")
        )
    for table, column in ((RECORDS, "entity_type"), (CHAINS, "applies_to")):
        if _has_table(table):
            op.alter_column(
                table,
                column,
                type_=_entity_type(_OLD_ENTITIES),
                existing_type=_entity_type(_NEW_ENTITIES),
                existing_nullable=False,
            )
