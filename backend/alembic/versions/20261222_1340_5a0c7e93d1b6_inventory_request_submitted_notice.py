"""Tell the quartermaster about new inventory requests

A gear request or a return notice now emails whoever runs the department's
stock and leaves a bell entry (owner request, 2026-12-22).

* ``notification_rules.trigger`` accepts ``inventory_request_submitted``, so a
  department can switch the notice off under Notification Rules. No rule rows
  are created: absence means on.
* ``email_templates.template_type`` and ``scheduled_emails.template_type``
  accept ``inventory_request_submitted``. No template row is created;
  ``ensure_default_templates`` makes it.

The enums only gain a value, so no existing row is touched (CLAUDE.md pitfall
#35). Each step is skipped when its table does not exist yet (pitfall #26) and
when the value is already there, so it is safe to run twice.

The downgrade deletes rule and template rows of the new value, a department's
edits included, before narrowing each enum, since such a row would violate the
narrowed column.

Revision ID: 5a0c7e93d1b6
Revises: 58196fa56cd7
Create Date: 2026-12-22 13:40:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "5a0c7e93d1b6"
down_revision: Union[str, None] = "58196fa56cd7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_NEW_VALUE = "inventory_request_submitted"

# NotificationTrigger as ff74d198ae14 left it. Written out rather than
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
    "medical_clearance_digest",
)
ALL_TRIGGERS = _EXISTING_TRIGGERS + (_NEW_VALUE,)

# EmailTemplateType as this revision finds it (ff74d198ae14's ALL_TYPES).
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
    "medical_clearance_digest",
    "custom",
)

# "custom" stays last. Named ALL_TYPES by convention: test_database_schema
# reads it from the newest enum-widening migration and checks it against
# EmailTemplateType.
ALL_TYPES = _EXISTING_TEMPLATE_TYPES[:-1] + (_NEW_VALUE, "custom")

RULES_TABLE = "notification_rules"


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
    if RULES_TABLE in tables:
        _widen(RULES_TABLE, "trigger", _EXISTING_TRIGGERS, ALL_TRIGGERS)
    for table, column in _template_columns():
        if table in tables:
            _widen(table, column, _EXISTING_TEMPLATE_TYPES, ALL_TYPES)


def downgrade() -> None:
    tables = _tables()
    for table, column in _template_columns():
        if table in tables:
            _narrow(table, column, ALL_TYPES, _EXISTING_TEMPLATE_TYPES)
    if RULES_TABLE in tables:
        _narrow(RULES_TABLE, "trigger", ALL_TRIGGERS, _EXISTING_TRIGGERS)
