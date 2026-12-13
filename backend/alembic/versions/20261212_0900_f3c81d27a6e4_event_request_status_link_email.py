"""Event requests: an organizer can email the requester their status link

Owner decision, 2026-12-12. Two additive steps:

* ``email_templates.template_type`` and ``scheduled_emails.template_type``
  gain ``event_request_status_link``, the department-editable email an
  organizer sends with the requester's private status link. No template row is
  created; ``ensure_default_templates`` makes it.
* ``event_requests.status_link_sent_at`` (DATETIME, nullable) records when an
  organizer last sent it.

Existing rows: the enum only gains a value and the column is added nullable,
left NULL — no request has had its link emailed — so no existing row is
touched (CLAUDE.md pitfall #35). Each table is skipped when it does not exist
yet (pitfall #26), and each step when it is already done, so it is safe to run
twice.

Downgrade deletes template rows of the new type, a department's edits
included, narrows the enum back and drops the column. The previous release
sends no such email and reads neither, so it boots against the downgraded
database.

Revision ID: f3c81d27a6e4
Revises: 3e5a91c7d2b4
Create Date: 2026-12-12 09:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f3c81d27a6e4"
down_revision: Union[str, None] = "3e5a91c7d2b4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_NEW_TEMPLATE_TYPES = ("event_request_status_link",)

# EmailTemplateType as this revision finds it (bb4e71b335a0's ALL_TYPES).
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
    "screening_scheduled",
    "application_recruitment_paused",
    "application_recruitment_reopened",
    "screening_appointment_reminder",
    "screening_expiry_reminder",
    "screening_appointment_day_of",
    "custom",
)

# "custom" stays last. Named ALL_TYPES by convention: test_database_schema
# reads it from the newest enum-widening migration and checks it against
# EmailTemplateType.
ALL_TYPES = _EXISTING_TEMPLATE_TYPES[:-1] + _NEW_TEMPLATE_TYPES + ("custom",)

REQUESTS = "event_requests"
SENT_COLUMN = "status_link_sent_at"


def _template_columns():
    # Read at call time so a test can point the step at scratch tables.
    return (("email_templates", "template_type"), ("scheduled_emails", "template_type"))


def _tables() -> set:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _columns(table: str) -> set:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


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


def upgrade() -> None:
    existing = _tables()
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
    if REQUESTS in existing and SENT_COLUMN not in _columns(REQUESTS):
        op.add_column(
            REQUESTS,
            sa.Column(SENT_COLUMN, sa.DateTime(timezone=True), nullable=True),
        )


def downgrade() -> None:
    existing = _tables()
    if REQUESTS in existing and SENT_COLUMN in _columns(REQUESTS):
        op.drop_column(REQUESTS, SENT_COLUMN)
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
