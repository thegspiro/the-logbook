"""Medical clearance digest: a daily list for medical screening viewers

Three additive steps behind one feature: each morning, everyone who holds
``medical_screening.view`` is emailed the members seated in medical-gated
seats over the next 14 days who will not be cleared on the day of their
shift (owner decision, 2026-12-14).

* ``medical_clearance_digest_sends`` records each digest sent. Its unique
  key ``(organization_id, recipient_id, digest_date)`` is what makes a
  second run on the same day send nothing. A new table: there are no rows to
  settle.
* ``notification_rules.trigger`` accepts ``medical_clearance_digest``, so
  a department can switch the digest off under Notification Rules. No rule
  rows are created: absence means on.
* ``email_templates.template_type`` and ``scheduled_emails.template_type``
  accept ``medical_clearance_digest``. No template row is created;
  ``ensure_default_templates`` makes it.

The enums only gain a value, so no existing row is touched (CLAUDE.md pitfall
#35). Each step is skipped when its table does not exist yet (pitfall #26) and
when the value or table is already there, so it is safe to run twice.

Effect on an upgraded installation: nothing until a department sets the seat
gate to warn or block and marks a seat; from then, a digest each morning that
has members to list.

The downgrade deletes rule and template rows of the new value, a department's
edits included, before narrowing each enum, since such a row would violate the
narrowed column, and drops the table; the record of which digests went out
goes with it. The previous release sends no digest and reads none of these
rows, so it boots against the downgraded database.

Revision ID: ff74d198ae14
Revises: df95a3406a8d
Create Date: 2026-12-15 11:41:16.463657

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "ff74d198ae14"
down_revision: Union[str, None] = "df95a3406a8d"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TABLE = "medical_clearance_digest_sends"
_NEW_VALUE = "medical_clearance_digest"

# NotificationTrigger as cf93f3b65274 left it. Written out rather than
# imported so a later edit to the enum cannot rewrite what this migration did.
_EXISTING_TRIGGERS = (
    "event_reminder",
    "training_expiry",
    "schedule_change",
    "new_member",
    "member_dropped",
    "maintenance_due",
    "election_started",
    "form_submitted",
    "action_item_assigned",
    "meeting_scheduled",
    "document_uploaded",
    "suggestion_submitted",
    "equipment_request_update",
    "medical_screening_expiry",
)
ALL_TRIGGERS = _EXISTING_TRIGGERS + (_NEW_VALUE,)

# EmailTemplateType as this revision finds it (a7d3e95c1f42's ALL_TYPES).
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
    "event_request_status_link",
    "outreach_unfilled_roles",
    "custom",
)

# "custom" stays last. Named ALL_TYPES by convention: test_database_schema
# reads it from the newest enum-widening migration and checks it against
# EmailTemplateType.
ALL_TYPES = _EXISTING_TEMPLATE_TYPES[:-1] + (_NEW_VALUE, "custom")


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


def _widen(table: str, column: str, existing, widened) -> None:
    if f"'{_NEW_VALUE}'" in _enum_values(table, column):
        return
    op.alter_column(
        table,
        column,
        existing_type=sa.Enum(*existing, native_enum=True),
        type_=sa.Enum(*widened, native_enum=True),
        existing_nullable=False,
    )


def _narrow(table: str, column: str, widened, existing) -> None:
    op.execute(
        sa.text(f"DELETE FROM {table} WHERE `{column}` = :value").bindparams(
            value=_NEW_VALUE
        )
    )
    op.alter_column(
        table,
        column,
        existing_type=sa.Enum(*widened, native_enum=True),
        type_=sa.Enum(*existing, native_enum=True),
        existing_nullable=False,
    )


def upgrade() -> None:
    tables = _tables()
    if _TABLE not in tables:
        op.create_table(
            _TABLE,
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey("organizations.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "recipient_id",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "digest_date",
                sa.Date(),
                nullable=False,
                comment="The department's date the digest was sent for.",
            ),
            sa.Column(
                "sent_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=True,
            ),
            sa.UniqueConstraint(
                "organization_id",
                "recipient_id",
                "digest_date",
                name="uq_medical_clearance_digest_send",
            ),
        )

    if "notification_rules" in tables:
        _widen("notification_rules", "trigger", _EXISTING_TRIGGERS, ALL_TRIGGERS)
    for table, column in _template_columns():
        if table in tables:
            _widen(table, column, _EXISTING_TEMPLATE_TYPES, ALL_TYPES)


def downgrade() -> None:
    tables = _tables()
    for table, column in _template_columns():
        if table in tables:
            _narrow(table, column, ALL_TYPES, _EXISTING_TEMPLATE_TYPES)
    if "notification_rules" in tables:
        _narrow("notification_rules", "trigger", ALL_TRIGGERS, _EXISTING_TRIGGERS)
    op.execute(sa.text(f"DROP TABLE IF EXISTS {_TABLE}"))
