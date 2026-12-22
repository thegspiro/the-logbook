"""
Email Template Models

Database models for configurable email templates.
Templates are managed by admins and used by the email service.
"""

import enum
from datetime import datetime
from typing import TYPE_CHECKING, Any, Optional

from sqlalchemy import JSON, Boolean, Computed, DateTime
from sqlalchemy import Enum as SQLEnum
from sqlalchemy import ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.encrypted_types import EncryptedJSON, EncryptedText
from app.core.utils import generate_uuid

if TYPE_CHECKING:
    from app.models.user import Organization


class EmailTemplateType(str, enum.Enum):
    """Types of email templates"""

    WELCOME = "welcome"
    PASSWORD_RESET = "password_reset"
    EVENT_CANCELLATION = "event_cancellation"
    EVENT_REMINDER = "event_reminder"
    TRAINING_APPROVAL = "training_approval"
    BALLOT_NOTIFICATION = "ballot_notification"
    MEMBER_DROPPED = "member_dropped"
    INVENTORY_CHANGE = "inventory_change"
    CERT_EXPIRATION = "cert_expiration"
    POST_EVENT_VALIDATION = "post_event_validation"
    POST_SHIFT_VALIDATION = "post_shift_validation"
    PROPERTY_RETURN_REMINDER = "property_return_reminder"
    INACTIVITY_WARNING = "inactivity_warning"
    ELECTION_REPORT = "election_report"
    BALLOT_ELIGIBILITY_SUMMARY = "ballot_eligibility_summary"
    ELECTION_ROLLBACK = "election_rollback"
    ELECTION_DELETED = "election_deleted"
    MEMBER_ARCHIVED = "member_archived"
    EVENT_REQUEST_STATUS = "event_request_status"
    IT_PASSWORD_NOTIFICATION = "it_password_notification"
    DUPLICATE_APPLICATION = "duplicate_application"
    SERIES_END_REMINDER = "series_end_reminder"
    SHIFT_DECLINE = "shift_decline"
    SHIFT_ASSIGNMENT = "shift_assignment"
    SHIFT_REMINDER = "shift_reminder"
    # Department storefront. The values match the ``template_type`` strings the
    # storefront has always written to message_history, so a department's send
    # log stays continuous across the move into this system. The one exception
    # is the cancellation notice, which used to share the order-update type;
    # sharing it here would mean editing one and silently changing the other.
    STOREFRONT_ORDER_CONFIRMATION = "storefront_order_confirmation"
    STOREFRONT_NEW_ORDER_ADMIN = "storefront_new_order_admin"
    STOREFRONT_ORDER_UPDATE = "storefront_order_update"
    STOREFRONT_ORDER_CANCELLED = "storefront_order_cancelled"
    STOREFRONT_PAYMENT_REMINDER = "storefront_payment_reminder"
    STOREFRONT_PAYMENT_RECEIVED = "storefront_payment_received"
    STOREFRONT_WINDOW_OPEN = "storefront_window_open"
    STOREFRONT_WINDOW_CLOSING = "storefront_window_closing"
    STOREFRONT_WINDOW_CLOSED = "storefront_window_closed"
    STOREFRONT_VENDOR_ORDER_PLACED = "storefront_vendor_order_placed"
    APPLICATION_WITHDRAWN = "application_withdrawn"
    SUGGESTION_SUBMITTED = "suggestion_submitted"
    EQUIPMENT_REQUEST_UPDATE = "equipment_request_update"
    INVENTORY_REQUEST_SUBMITTED = "inventory_request_submitted"
    EXTERNAL_COURSE_MATCH = "external_course_match"
    TRAINING_RECORD_VOIDED = "training_record_voided"
    TRAINING_RECORD_CHANGED = "training_record_changed"
    EVENT_WAITLIST_PROMOTION = "event_waitlist_promotion"
    APPLICATION_STEP_COMPLETED = "application_step_completed"
    APPLICATION_STATUS_LINK = "application_status_link"
    APPLICATION_GOING_INACTIVE = "application_going_inactive"
    APPLICATION_FOLLOW_UP_FORM = "application_follow_up_form"
    APPLICATION_CONTACT_CHANGED = "application_contact_changed"
    APPLICATION_FOLLOW_UP_REMINDER = "application_follow_up_reminder"
    APPLICATION_FOLLOW_UP_SUBMITTED = "application_follow_up_submitted"
    APPLICATION_ASSIGNED = "application_assigned"
    APPLICATION_NEEDS_ATTENTION = "application_needs_attention"
    EVALUATION_STEP_WAITING = "evaluation_step_waiting"
    EVALUATION_DEADLINE_REMINDER = "evaluation_deadline_reminder"
    EVALUATION_OVERDUE = "evaluation_overdue"
    EVALUATION_FINALIZED = "evaluation_finalized"
    EVALUATION_DELETED = "evaluation_deleted"
    EVALUATION_AMENDED = "evaluation_amended"
    EVALUATION_RESPONSE = "evaluation_response"
    APPLICATION_INTERVIEW_REQUESTED = "application_interview_requested"
    # Attendance waiver requests (owner decisions 2026-11-10): asked of the
    # routed approvers, decided for the member, withdrawn by the member. One
    # set per workflow, so a department words the training and the meeting
    # notices separately.
    SESSION_WAIVER_REQUESTED = "session_waiver_requested"
    SESSION_WAIVER_DECIDED = "session_waiver_decided"
    SESSION_WAIVER_WITHDRAWN = "session_waiver_withdrawn"
    MEETING_WAIVER_REQUESTED = "meeting_waiver_requested"
    MEETING_WAIVER_DECIDED = "meeting_waiver_decided"
    MEETING_WAIVER_WITHDRAWN = "meeting_waiver_withdrawn"
    SHIFT_EVALUATION_PRECEPTOR_LINK = "shift_evaluation_preceptor_link"
    # Election and minutes notices that were built in code until 2026-11-14.
    # Where a sender already logged under a name of its own (the minutes
    # notices, the pre-meeting package), the value is that name, so the
    # department's send log stays continuous across the move. The three
    # election-manager delivery alarms stay in code: they report mail failing,
    # and must not depend on a template a department can switch off.
    ELECTION_NOMINATIONS_OPEN = "election_nominations_open"
    ELECTION_NOMINATED = "election_nominated"
    ELECTION_NOMINATION_ACCEPTED_FOR_YOU = "election_nomination_accepted_for_you"
    ELECTION_PROXY_AUTHORIZED = "election_proxy_authorized"
    PRE_MEETING_PACKAGE = "pre_meeting_package"
    MINUTES_CIRCULATED = "minutes_circulated"
    MINUTES_ACTION_ITEMS = "minutes_action_items"
    MINUTES_ACTION_ITEM_REMINDER = "minutes_action_item_reminder"
    MINUTES_OPEN_ITEMS_DIGEST = "minutes_open_items_digest"
    MEETING_ACTION_ITEM_REMINDER = "meeting_action_item_reminder"
    # To the member when an officer records, changes or removes their leave.
    LEAVE_OF_ABSENCE_NOTICE = "leave_of_absence_notice"
    # Leave reminders, the open-ended digest and member leave requests; see
    # email_templates_leave_workflow.py.
    LEAVE_ENDING_REMINDER = "leave_ending_reminder"
    LEAVE_ENDING_OFFICER_NOTICE = "leave_ending_officer_notice"
    OPEN_ENDED_LEAVE_DIGEST = "open_ended_leave_digest"
    LEAVE_REQUEST_SUBMITTED = "leave_request_submitted"
    LEAVE_REQUEST_DENIED = "leave_request_denied"
    # The request conversation and the undecided-request reminder.
    LEAVE_REQUEST_FOR_MEMBER = "leave_request_for_member"
    LEAVE_REQUEST_UPDATE = "leave_request_update"
    LEAVE_REQUEST_REMINDER = "leave_request_reminder"
    # A request still waiting past the department's limit, and a member
    # ending their own leave early.
    LEAVE_REQUEST_ESCALATION = "leave_request_escalation"
    LEAVE_ENDED_EARLY = "leave_ended_early"
    # An officer named to decide leave requests in an approver's place: when
    # named, when the cover is cleared, and the day after it ends.
    LEAVE_COVER_NAMED = "leave_cover_named"
    LEAVE_COVER_CLEARED = "leave_cover_cleared"
    LEAVE_COVER_ENDED = "leave_cover_ended"
    # The morning after an outreach event ends with no guest headcount; see
    # email_templates_outreach.py.
    GUEST_HEADCOUNT_REMINDER = "guest_headcount_reminder"
    # A requester sent feedback on a completed outreach request; see
    # email_templates_outreach.py.
    OUTREACH_FEEDBACK_RECEIVED = "outreach_feedback_received"
    # The one reminder to a requester who has not answered the feedback form;
    # see email_templates_outreach.py.
    OUTREACH_FEEDBACK_REMINDER = "outreach_feedback_reminder"
    # A correction took a member below a program requirement they had
    # completed; see email_templates_program_progress.py.
    PROGRAM_REQUIREMENT_REOPENED = "program_requirement_reopened"
    # A training session's sign-off still waiting 7, then 14, days after
    # finalize; see email_templates_training_approval.py.
    TRAINING_APPROVAL_REMINDER = "training_approval_reminder"
    # To the member when an officer schedules their medical screening; see
    # email_templates_medical_screening.py.
    SCREENING_SCHEDULED = "screening_scheduled"
    # To an applicant whose application arrived while recruitment was paused,
    # and to held applicants when it re-opens; see
    # email_templates_recruitment_pause.py.
    APPLICATION_RECRUITMENT_PAUSED = "application_recruitment_paused"
    APPLICATION_RECRUITMENT_REOPENED = "application_recruitment_reopened"
    # The day before a member's scheduled medical screening; see
    # email_templates_medical_screening.py.
    SCREENING_APPOINTMENT_REMINDER = "screening_appointment_reminder"
    # The 90/60/30/7-day reminder before a medical screening falls due; built
    # in code until 2026-12-05. See email_templates_medical_screening.py.
    SCREENING_EXPIRY_REMINDER = "screening_expiry_reminder"
    # The morning of a medical screening that missed its day-before reminder
    # (booked after that day's run); see email_templates_medical_screening.py.
    SCREENING_APPOINTMENT_DAY_OF = "screening_appointment_day_of"
    # The daily list, to medical screening viewers, of members seated in
    # medical-gated seats over the next 14 days who will not be cleared on the
    # day; see email_templates_medical_screening.py.
    MEDICAL_CLEARANCE_DIGEST = "medical_clearance_digest"
    EVENT_REQUEST_STATUS_LINK = "event_request_status_link"
    OUTREACH_UNFILLED_ROLES = "outreach_unfilled_roles"
    CUSTOM = "custom"


class EmailTemplate(Base):
    """
    Configurable email template stored in the database.

    Admins can edit subject, body (HTML), and CSS styles.
    Templates support variable interpolation using {{variable_name}} syntax.
    """

    __tablename__ = "email_templates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Template identification
    template_type: Mapped[EmailTemplateType] = mapped_column(
        SQLEnum(EmailTemplateType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    # What the unique key below is on: the type, or NULL for ``custom``, the one
    # type a department may have several templates of. MySQL has no partial
    # unique index, and it treats NULLs as distinct.
    single_type: Mapped[Optional[str]] = mapped_column(
        String(64),
        Computed(
            "CASE WHEN template_type = 'custom' THEN NULL ELSE template_type END",
            persisted=True,
        ),
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)

    # Content
    subject: Mapped[str] = mapped_column(String(500), nullable=False)
    html_body: Mapped[str] = mapped_column(Text, nullable=False)
    text_body: Mapped[Optional[str]] = mapped_column(Text)
    css_styles: Mapped[Optional[str]] = mapped_column(Text)

    # Which named footer this template closes with. NULL means "whichever
    # footer the department marked default", so a new footer becomes the
    # house style without touching every row. An unrecognised key (a footer
    # that was deleted) also falls back to the default rather than leaving
    # the message with no footer at all — see app/services/email_footers.py.
    footer_key: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)

    # The notice's colourway and shape, as data rather than hexes baked into
    # the body. ``build_shell`` leaves {{header_accent}} / {{chip_tint}} /
    # {{status_chip}} in the markup and the renderer fills them from here,
    # which is what lets an officer change a colourway from the screen
    # instead of it taking a deploy.
    #
    # NULL means "this body carries its own colours" — which is every row
    # written before these columns existed, and stays valid: a body with
    # literal hexes has no tokens to fill, so it renders exactly as it did.
    # Absence must mean current behaviour, never "off".
    header_accent: Mapped[Optional[str]] = mapped_column(String(7), nullable=True)
    status_chip: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    layout: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)

    # Configuration
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1"
    )
    allow_attachments: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )

    # Default recipients (JSON list of email addresses)
    default_cc: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # Optional List[str]
    default_bcc: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # Optional List[str]
    # Positions whose current holders are copied, so a department can CC "the
    # Secretary" and have it follow whoever holds the post. Resolved at send
    # time by ``EmailTemplateService.template_copy_recipients``; NULL or empty
    # copies nobody, which is every row written before the column existed.
    default_cc_position_ids: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )

    # Available template variables (JSON list of {name, description} objects)
    # e.g. [{"name": "first_name", "description": "Recipient's first name"}]
    available_variables: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, default=list
    )

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships
    organization: Mapped["Organization"] = relationship(
        "Organization", backref="email_templates"
    )
    # Declared here rather than as a `backref` on EmailAttachment so the
    # attribute exists where a type checker can see it. Same default loading and
    # cascade behaviour the backref had.
    attachments: Mapped[list["EmailAttachment"]] = relationship(
        "EmailAttachment", back_populates="template"
    )

    __table_args__ = (
        Index("idx_email_template_org_type", "organization_id", "template_type"),
        UniqueConstraint(
            "organization_id",
            "single_type",
            name="uq_email_templates_org_single_type",
        ),
    )

    def __repr__(self):
        return f"<EmailTemplate {self.template_type.value}: {self.name}>"


class EmailTemplateBackup(Base):
    """A template as it stood before a release reset it to the shipped default.

    Written by migration ``15c5bc7700aa``, which moved every stored template
    onto the solid-tab design, including ones a department had edited. What a
    department wrote is not thrown away: each reset row's previous content is
    copied here first, so it can be read back or restored by hand, and the
    migration's downgrade restores from it.

    ``template_id`` is SET NULL rather than CASCADE so a backup outlives the
    template it came from: deleting a template is exactly when somebody may
    want to see what it said. ``organization_id`` cascades, because a backup
    has no meaning once its department is gone.
    """

    __tablename__ = "email_template_backups"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    template_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("email_templates.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    template_type: Mapped[str] = mapped_column(String(64), nullable=False)
    name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    # The columns the reset overwrote, as they were.
    subject: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    html_body: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    text_body: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    css_styles: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    footer_key: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    header_accent: Mapped[Optional[str]] = mapped_column(String(7), nullable=True)
    status_chip: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    layout: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)

    # Which change took the backup: the revision id that reset the row.
    reason: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    def __repr__(self):
        return f"<EmailTemplateBackup {self.template_type} ({self.reason})>"


class EmailAttachment(Base):
    """
    Stored attachment that can be included with email templates.
    Files are stored in the configured file storage (MinIO/S3).
    """

    __tablename__ = "email_attachments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    template_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("email_templates.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # File metadata
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    file_size: Mapped[Optional[str]] = mapped_column(String(20))  # Human-readable size
    storage_path: Mapped[str] = mapped_column(
        String(500), nullable=False
    )  # Path in MinIO/S3

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    uploaded_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships
    template: Mapped["EmailTemplate"] = relationship(
        "EmailTemplate", back_populates="attachments"
    )

    def __repr__(self):
        return f"<EmailAttachment {self.filename}>"


class ScheduledEmailStatus(str, enum.Enum):
    """Status of a scheduled email"""

    PENDING = "pending"
    # Handed to the mail server. Committed before the send, so an interrupted
    # one is never sent twice (MSG2-24).
    SENDING = "sending"
    SENT = "sent"
    FAILED = "failed"
    CANCELLED = "cancelled"


class ScheduledEmail(Base):
    """
    An email scheduled to be sent at a future date/time.

    Processed by the ``process_scheduled_emails`` scheduled task which
    runs every 5 minutes.
    """

    __tablename__ = "scheduled_emails"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Which template to use (nullable — caller may supply raw context)
    template_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("email_templates.id", ondelete="SET NULL"),
        nullable=True,
    )
    template_type: Mapped[EmailTemplateType] = mapped_column(
        SQLEnum(EmailTemplateType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )

    # Recipients
    to_emails: Mapped[list[str]] = mapped_column(EncryptedJSON, nullable=False)
    cc_emails: Mapped[Optional[list[str]]] = mapped_column(EncryptedJSON, nullable=True)
    bcc_emails: Mapped[Optional[list[str]]] = mapped_column(
        EncryptedJSON, nullable=True
    )

    # Template variables to render with
    context: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)

    # When to send (timezone-aware, UTC)
    scheduled_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )

    # Delivery tracking
    status: Mapped[ScheduledEmailStatus] = mapped_column(
        SQLEnum(
            ScheduledEmailStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=ScheduledEmailStatus.PENDING,
        server_default="pending",
    )
    sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Audit
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    # Relationships
    organization: Mapped["Organization"] = relationship("Organization")
    template: Mapped[Optional["EmailTemplate"]] = relationship("EmailTemplate")

    __table_args__ = (
        Index("idx_scheduled_email_status", "status", "scheduled_at"),
        Index("idx_scheduled_email_org", "organization_id", "status"),
    )

    def __repr__(self):
        return f"<ScheduledEmail {self.id} status={self.status.value}>"


class MessageHistoryStatus(str, enum.Enum):
    """Delivery status of a sent message"""

    SENT = "sent"
    FAILED = "failed"


class MessageHistory(Base):
    """
    Log of every email sent by the application.

    Each row represents a single send attempt (one per recipient).
    Populated automatically by ``EmailService.send_email()``.
    """

    __tablename__ = "message_history"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=True,
    )

    # Recipient info
    to_email: Mapped[str] = mapped_column(EncryptedText, nullable=False)
    # One fingerprint per To address, so the history search can find a
    # message by a full address. to_email is only a summary of a batch.
    recipient_fingerprints: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )
    cc_emails: Mapped[Optional[list[str]]] = mapped_column(EncryptedJSON, nullable=True)
    bcc_emails: Mapped[Optional[list[str]]] = mapped_column(
        EncryptedJSON, nullable=True
    )
    # Ids of the members this message went to, settled when it was sent. A
    # member's Send Log reads these and never matches on their address: a
    # member can change their own email, and a match at read time would show
    # them what had been sent to whoever held the new address before.
    recipient_user_ids: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)
    # The subset of recipient_user_ids it did not reach. Not readable from
    # ``status``, which is the To addresses' outcome: a server can take a
    # ballot for the voter and refuse the proxy copied on it, or the reverse.
    failed_user_ids: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)

    # Content snapshot
    subject: Mapped[str] = mapped_column(String(500), nullable=False)
    template_type: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)

    # Delivery tracking
    status: Mapped[MessageHistoryStatus] = mapped_column(
        SQLEnum(
            MessageHistoryStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=MessageHistoryStatus.SENT,
        server_default="sent",
    )
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    recipient_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    # Audit
    sent_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    sent_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships
    organization: Mapped[Optional["Organization"]] = relationship("Organization")

    __table_args__ = (
        Index("idx_message_history_org", "organization_id", "sent_at"),
        Index("idx_message_history_status", "status", "sent_at"),
    )

    def __repr__(self):
        return (
            f"<MessageHistory {self.id} to={self.to_email} status={self.status.value}>"
        )
