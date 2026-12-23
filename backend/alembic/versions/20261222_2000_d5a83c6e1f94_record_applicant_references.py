"""Record the references checked for an applicant

A Reference Check stage counted references that nothing could record, so it
could not be completed (owner decision MP2-18). This adds the table they are
recorded in: who, when contacted, and the outcome.

``membership_pipeline_steps`` and ``users`` exist whenever
``prospective_members`` does. On a database where ``create_all`` has yet to
build them the step is skipped, and ``create_all`` builds this table too.

The downgrade drops the table and the references in it.

Revision ID: d5a83c6e1f94
Revises: c91b7e3a5d20
Create Date: 2026-12-22 20:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "d5a83c6e1f94"
down_revision: Union[str, None] = "c91b7e3a5d20"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "prospect_references"
_PARENTS = ("prospective_members", "membership_pipeline_steps", "users")


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table(TABLE) or not all(
        inspector.has_table(parent) for parent in _PARENTS
    ):
        return
    op.create_table(
        TABLE,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "prospect_id",
            sa.String(36),
            sa.ForeignKey("prospective_members.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "step_id",
            sa.String(36),
            sa.ForeignKey("membership_pipeline_steps.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("reference_type", sa.String(100), nullable=True),
        sa.Column("contact_info", sa.Text(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("contacted_on", sa.Date(), nullable=True),
        sa.Column(
            "outcome",
            sa.Enum(
                "favorable",
                "reservations",
                "unfavorable",
                "not_reached",
                name="referenceoutcome",
            ),
            nullable=True,
        ),
        sa.Column(
            "recorded_by",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()
        ),
    )
    op.create_index(
        "idx_prospect_reference_prospect_step", TABLE, ["prospect_id", "step_id"]
    )
    op.create_index("idx_prospect_reference_step", TABLE, ["step_id"])
    op.create_index("idx_prospect_reference_recorder", TABLE, ["recorded_by"])


def downgrade() -> None:
    op.execute(sa.text(f"DROP TABLE IF EXISTS {TABLE}"))
