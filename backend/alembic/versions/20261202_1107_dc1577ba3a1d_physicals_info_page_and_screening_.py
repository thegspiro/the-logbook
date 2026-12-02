"""Physicals info page and the screening-scheduled confirmation

Three additive steps:

- ``email_templates.template_type`` and ``scheduled_emails.template_type``
  gain ``screening_scheduled``: the email telling a member an officer has
  scheduled their medical screening. No template row is created;
  ``ensure_default_templates`` makes it.
- ``screening_info_pages``: the department's physicals information page, one
  row per organization (unique on ``organization_id``).
- ``screening_schedule_notices``: one row per confirmation sent, unique on
  ``(screening_record_id, scheduled_date)`` so a retried save sends once
  (CLAUDE.md pitfall #36).

Both tables are new and empty, and the enum only gains a value, so no existing
row is touched (pitfall #35). Each step checks first, so it is safe to run
twice and safe on a database ``create_all`` built (pitfall #26).

Downgrade drops both tables, deletes rows of the new template type (a
department's edits to it included), then narrows the enum back. The previous
release reads none of these, so it boots against the downgraded database. The
page's content is lost, and a re-upgrade forgets which confirmations went out,
so rescheduling a record afterwards could confirm the same date again.

Revision ID: dc1577ba3a1d
Revises: d2f6a8c4e1b7
Create Date: 2026-12-02 11:07:10.770331
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "dc1577ba3a1d"
down_revision: Union[str, None] = "d2f6a8c4e1b7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_NEW_TEMPLATE_TYPES = ("screening_scheduled",)

# EmailTemplateType as this revision finds it (7c3e9a51b2d4's ALL_TYPES).
# Written out rather than imported so a later edit to the enum cannot rewrite
# this step.
_EXISTING_TEMPLATE_TYPES = (
    "welcome",
    "password_reset",
    "event_cancellation",
    "event_reminder",
    "training_approval",
    "ballot_notification",
    "member_dropped",
    "inventory_change",
    "cert_expiration",
    "post_event_validation",
    "post_shift_validation",
    "property_return_reminder",
    "inactivity_warning",
    "election_report",
    "ballot_eligibility_summary",
    "election_rollback",
    "election_deleted",
    "member_archived",
    "event_request_status",
    "it_password_notification",
    "duplicate_application",
    "series_end_reminder",
    "shift_decline",
    "shift_assignment",
    "shift_reminder",
    "storefront_order_confirmation",
    "storefront_new_order_admin",
    "storefront_order_update",
    "storefront_order_cancelled",
    "storefront_payment_reminder",
    "storefront_payment_received",
    "storefront_window_open",
    "storefront_window_closing",
    "storefront_window_closed",
    "storefront_vendor_order_placed",
    "application_withdrawn",
    "suggestion_submitted",
    "equipment_request_update",
    "external_course_match",
    "training_record_voided",
    "training_record_changed",
    "event_waitlist_promotion",
    "application_step_completed",
    "application_status_link",
    "application_going_inactive",
    "application_follow_up_form",
    "application_contact_changed",
    "application_follow_up_reminder",
    "application_follow_up_submitted",
    "application_assigned",
    "application_needs_attention",
    "evaluation_step_waiting",
    "evaluation_deadline_reminder",
    "evaluation_overdue",
    "evaluation_finalized",
    "evaluation_deleted",
    "evaluation_amended",
    "evaluation_response",
    "application_interview_requested",
    "session_waiver_requested",
    "session_waiver_decided",
    "session_waiver_withdrawn",
    "meeting_waiver_requested",
    "meeting_waiver_decided",
    "meeting_waiver_withdrawn",
    "shift_evaluation_preceptor_link",
    "election_nominations_open",
    "election_nominated",
    "election_nomination_accepted_for_you",
    "election_proxy_authorized",
    "pre_meeting_package",
    "minutes_circulated",
    "minutes_action_items",
    "minutes_action_item_reminder",
    "minutes_open_items_digest",
    "meeting_action_item_reminder",
    "leave_of_absence_notice",
    "leave_ending_reminder",
    "leave_ending_officer_notice",
    "open_ended_leave_digest",
    "leave_request_submitted",
    "leave_request_denied",
    "guest_headcount_reminder",
    "leave_request_for_member",
    "leave_request_update",
    "leave_request_reminder",
    "leave_request_escalation",
    "leave_ended_early",
    "leave_cover_named",
    "leave_cover_cleared",
    "leave_cover_ended",
    "program_requirement_reopened",
    "outreach_feedback_received",
    "training_approval_reminder",
    "outreach_feedback_reminder",
    "custom",
)

# "custom" stays last. Named ALL_TYPES by convention: test_database_schema
# reads it from the newest enum-widening migration and checks it against
# EmailTemplateType.
ALL_TYPES = _EXISTING_TEMPLATE_TYPES[:-1] + _NEW_TEMPLATE_TYPES + ("custom",)

INFO_PAGES = "screening_info_pages"
NOTICES = "screening_schedule_notices"
# The tables the new ones point at, named so a test can point the migration at
# scratch copies.
ORGANIZATIONS = "organizations"
USERS = "users"
RECORDS = "screening_records"
UQ_NOTICE = "uq_screening_schedule_notice"
IX_NOTICE_ORG = "idx_screening_schedule_notice_org"


def _template_columns():
    # Read at call time so a test can point the step at scratch tables.
    return (("email_templates", "template_type"), ("scheduled_emails", "template_type"))


def _tables() -> set:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _enum_values(table: str, column: str) -> str:
    row = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT COLUMN_TYPE FROM information_schema.COLUMNS "
                "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :table "
                "AND COLUMN_NAME = :column"
            ),
            {"table": table, "column": column},
        )
        .first()
    )
    return str(row[0]) if row else ""


def _widen_template_enum(existing: set) -> None:
    for table, column in _template_columns():
        if table not in existing:
            continue
        if all(f"'{v}'" in _enum_values(table, column) for v in _NEW_TEMPLATE_TYPES):
            continue
        op.alter_column(
            table,
            column,
            existing_type=sa.Enum(*_EXISTING_TEMPLATE_TYPES, native_enum=True),
            type_=sa.Enum(*ALL_TYPES, native_enum=True),
            existing_nullable=False,
        )


def _create_info_pages(existing: set) -> None:
    if INFO_PAGES in existing or not {ORGANIZATIONS, USERS} <= existing:
        return
    op.create_table(
        INFO_PAGES,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "organization_id",
            sa.String(36),
            sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column("office_name", sa.String(255), nullable=True),
        sa.Column("address_line1", sa.String(255), nullable=True),
        sa.Column("address_line2", sa.String(255), nullable=True),
        sa.Column("city", sa.String(100), nullable=True),
        sa.Column("state", sa.String(50), nullable=True),
        sa.Column("zip_code", sa.String(20), nullable=True),
        sa.Column("phone", sa.String(50), nullable=True),
        sa.Column("email", sa.String(255), nullable=True),
        sa.Column("hours", sa.Text(), nullable=True),
        sa.Column("scheduling_instructions", sa.Text(), nullable=True),
        sa.Column("preparation_instructions", sa.Text(), nullable=True),
        sa.Column("general_information", sa.Text(), nullable=True),
        sa.Column("faq_entries", sa.JSON(), nullable=True),
        sa.Column(
            "updated_by",
            sa.String(36),
            sa.ForeignKey(f"{USERS}.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=True,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=True,
            server_default=sa.func.now(),
        ),
    )


def _create_notices(existing: set) -> None:
    if NOTICES in existing or not {ORGANIZATIONS, RECORDS} <= existing:
        return
    op.create_table(
        NOTICES,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "organization_id",
            sa.String(36),
            sa.ForeignKey(f"{ORGANIZATIONS}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "screening_record_id",
            sa.String(36),
            sa.ForeignKey(f"{RECORDS}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("scheduled_date", sa.Date(), nullable=False),
        sa.Column(
            "sent_at",
            sa.DateTime(timezone=True),
            nullable=True,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("screening_record_id", "scheduled_date", name=UQ_NOTICE),
    )
    op.create_index(IX_NOTICE_ORG, NOTICES, ["organization_id"])


def upgrade() -> None:
    existing = _tables()
    _widen_template_enum(existing)
    _create_info_pages(existing)
    _create_notices(existing)


def downgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {NOTICES}")
    op.execute(f"DROP TABLE IF EXISTS {INFO_PAGES}")
    existing = _tables()
    for table, column in _template_columns():
        if table not in existing:
            continue
        op.execute(
            sa.text(f"DELETE FROM {table} WHERE {column} IN :values").bindparams(
                sa.bindparam("values", value=list(_NEW_TEMPLATE_TYPES), expanding=True)
            )
        )
        op.alter_column(
            table,
            column,
            existing_type=sa.Enum(*ALL_TYPES, native_enum=True),
            type_=sa.Enum(*_EXISTING_TEMPLATE_TYPES, native_enum=True),
            existing_nullable=False,
        )
