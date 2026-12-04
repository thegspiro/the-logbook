"""Recruitment pause for membership pipelines

Three additive steps:

- ``membership_pipelines`` gains the pause columns: ``recruitment_paused``,
  ``recruitment_pause_mode``, ``recruitment_pause_freezes_applicants``,
  ``recruitment_pause_message``, ``recruitment_paused_at``,
  ``recruitment_paused_by`` and ``recruitment_reopens_at``.
- ``prospective_members`` gains ``recruitment_hold``, which marks an
  application a pause is holding.
- ``email_templates.template_type`` and ``scheduled_emails.template_type``
  gain ``application_recruitment_paused`` and
  ``application_recruitment_reopened``. No template row is created;
  ``ensure_default_templates`` makes them.

Existing rows (CLAUDE.md pitfall #35). The three NOT NULL columns carry a
server default, so every existing pipeline reads as not paused, mode ``hold``,
not freezing: recruitment stays open, as it was. The other columns are
nullable and start NULL, so no existing application is held. The enum only
gains values. Each step checks first, so the revision is safe to run twice and
safe on a database ``create_all`` built (pitfall #26).

Downgrade drops the eight columns, deletes rows of the two template types (a
department's edits to them included) and narrows the enum back. A pause in
force is lost with the columns: its pipeline reads as open again, and an
application it was holding stays ``on_hold`` with nothing marking it as the
pause's, so a coordinator has to reactivate it by hand. The previous release
reads none of these columns, so it boots against the downgraded database.

Revision ID: 2ab993dafede
Revises: f4a8c2e6b9d1
Create Date: 2026-12-04 14:10:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "2ab993dafede"
down_revision: Union[str, None] = "f4a8c2e6b9d1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Module-level so the migration test can point the steps at scratch copies.
PIPELINES = "membership_pipelines"
PROSPECTS = "prospective_members"
USERS = "users"
FK_PAUSED_BY = "fk_pipeline_recruitment_paused_by"

_NEW_TEMPLATE_TYPES = (
    "application_recruitment_paused",
    "application_recruitment_reopened",
)

# EmailTemplateType as this revision finds it (dc1577ba3a1d's ALL_TYPES).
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
    "custom",
)

# "custom" stays last. Named ALL_TYPES by convention: test_database_schema
# reads it from the newest enum-widening migration and checks it against
# EmailTemplateType.
ALL_TYPES = _EXISTING_TEMPLATE_TYPES[:-1] + _NEW_TEMPLATE_TYPES + ("custom",)


def _pipeline_columns():
    # Built at call time: a Column object binds to the first table it is
    # added to, so a module-level list could be used once.
    return [
        sa.Column(
            "recruitment_paused",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column(
            "recruitment_pause_mode",
            sa.String(20),
            nullable=False,
            server_default="hold",
        ),
        sa.Column(
            "recruitment_pause_freezes_applicants",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column("recruitment_pause_message", sa.Text(), nullable=True),
        sa.Column("recruitment_paused_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("recruitment_paused_by", sa.String(36), nullable=True),
        sa.Column("recruitment_reopens_at", sa.DateTime(timezone=True), nullable=True),
    ]


def _template_columns():
    # Read at call time so a test can point the step at scratch tables.
    return (("email_templates", "template_type"), ("scheduled_emails", "template_type"))


def _tables() -> set:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _columns(table: str) -> set:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def _foreign_keys(table: str) -> set:
    return {fk["name"] for fk in sa.inspect(op.get_bind()).get_foreign_keys(table)}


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


def _add_pipeline_columns(existing: set) -> None:
    # Absent on a hand-built schema; whatever builds the table later builds
    # it from the models, which declare the columns.
    if PIPELINES not in existing:
        return
    present = _columns(PIPELINES)
    for column in _pipeline_columns():
        if column.name not in present:
            op.add_column(PIPELINES, column)
    if USERS in existing and FK_PAUSED_BY not in _foreign_keys(PIPELINES):
        op.create_foreign_key(
            FK_PAUSED_BY,
            PIPELINES,
            USERS,
            ["recruitment_paused_by"],
            ["id"],
            ondelete="SET NULL",
        )


def _add_prospect_column(existing: set) -> None:
    if PROSPECTS not in existing or "recruitment_hold" in _columns(PROSPECTS):
        return
    op.add_column(
        PROSPECTS, sa.Column("recruitment_hold", sa.String(20), nullable=True)
    )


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


def upgrade() -> None:
    existing = _tables()
    _add_pipeline_columns(existing)
    _add_prospect_column(existing)
    _widen_template_enum(existing)


def downgrade() -> None:
    existing = _tables()
    if PROSPECTS in existing and "recruitment_hold" in _columns(PROSPECTS):
        op.drop_column(PROSPECTS, "recruitment_hold")
    if PIPELINES in existing:
        if FK_PAUSED_BY in _foreign_keys(PIPELINES):
            op.drop_constraint(FK_PAUSED_BY, PIPELINES, type_="foreignkey")
        present = _columns(PIPELINES)
        for column in _pipeline_columns():
            if column.name in present:
                op.drop_column(PIPELINES, column.name)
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
