"""Monthly training emails: escalation limits, lapse dates and the send record

* ``training_requirements.escalate_after_days`` — nullable integer, the days a
  member may be out of compliance on the requirement before the chief's
  monthly email names them. NULL never escalates.
* ``compliance_configs.monthly_emails`` — nullable JSON holding which of the
  three monthly emails are on. NULL means all off.
* ``training_unmet_since`` — the first month-end a requirement was seen unmet
  where nothing else dates the lapse.
* ``monthly_training_email_sends`` — one row per email, recipient and period;
  its unique key makes a rerun send nothing.

Existing rows need no settling: both new columns are nullable with no default,
so every requirement reads "never escalates" and every department has the
emails off, and the two tables are new (pitfall #35). Each step is skipped
when its table is absent or its column or table already exists, so a database
``create_all`` built first upgrades cleanly (pitfall #26).

Downgrade drops both columns and both tables, losing every escalation limit,
the monthly email settings, the stored lapse dates and the send history.

Revision ID: e4a7c2b9d1f3
Revises: af6e88cf0190
Create Date: 2026-12-09 09:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "e4a7c2b9d1f3"
down_revision: Union[str, None] = "af6e88cf0190"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Names as module constants, so the migration test can run it on prefixed
# scratch tables in the real database.
ORGANIZATIONS = "organizations"
USERS = "users"
REQUIREMENTS = "training_requirements"
CONFIGS = "compliance_configs"
UNMET_SINCE = "training_unmet_since"
SENDS = "monthly_training_email_sends"


def _has_table(table: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(table)


def _has_column(table: str, column: str) -> bool:
    return column in {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    if _has_table(REQUIREMENTS) and not _has_column(
        REQUIREMENTS, "escalate_after_days"
    ):
        op.add_column(
            REQUIREMENTS,
            sa.Column("escalate_after_days", sa.Integer(), nullable=True),
        )
    if _has_table(CONFIGS) and not _has_column(CONFIGS, "monthly_emails"):
        op.add_column(CONFIGS, sa.Column("monthly_emails", sa.JSON(), nullable=True))

    if not _has_table(UNMET_SINCE):
        op.create_table(
            UNMET_SINCE,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column(
                "user_id",
                sa.String(36),
                sa.ForeignKey(f"{USERS}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "requirement_id",
                sa.String(36),
                sa.ForeignKey(f"{REQUIREMENTS}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("unmet_since", sa.Date(), nullable=False),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=True,
            ),
            sa.UniqueConstraint(
                "user_id", "requirement_id", name="uq_training_unmet_since"
            ),
        )

    if not _has_table(SENDS):
        op.create_table(
            SENDS,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("kind", sa.String(40), nullable=False),
            sa.Column("period", sa.String(7), nullable=False),
            # Not a foreign key; see MonthlyTrainingEmailSend.recipient_key.
            sa.Column("recipient_key", sa.String(36), nullable=False),
            sa.Column(
                "status", sa.String(10), nullable=False, server_default="claimed"
            ),
            sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("summary", sa.JSON(), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=True,
            ),
            sa.UniqueConstraint(
                "organization_id",
                "kind",
                "period",
                "recipient_key",
                name="uq_monthly_training_email_send",
            ),
        )


def downgrade() -> None:
    if _has_table(SENDS):
        op.drop_table(SENDS)
    if _has_table(UNMET_SINCE):
        op.drop_table(UNMET_SINCE)
    if _has_table(CONFIGS) and _has_column(CONFIGS, "monthly_emails"):
        op.drop_column(CONFIGS, "monthly_emails")
    if _has_table(REQUIREMENTS) and _has_column(REQUIREMENTS, "escalate_after_days"):
        op.drop_column(REQUIREMENTS, "escalate_after_days")
