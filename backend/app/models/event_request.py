"""
Event Request Pipeline Models

Database models for the public outreach event request pipeline.
Community members can request events (fire safety demos, station tours, etc.)
via a public form. Requests flow through a review pipeline before becoming
scheduled events.

The pipeline is intentionally fluid — departments can configure their own
checklist tasks and work them in any order. Date selection is flexible:
requesters express preferences rather than committing to exact dates.
"""

import enum
import hashlib
import secrets
from datetime import date, datetime
from typing import TYPE_CHECKING, Any, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.encrypted_types import EncryptedText
from app.core.utils import generate_uuid

if TYPE_CHECKING:
    from app.models.event import Event
    from app.models.user import User


def generate_status_token() -> str:
    """Generate a secure token for public status checking."""
    return secrets.token_urlsafe(32)


class EventRequestStatus(str, enum.Enum):
    """
    Broad status of an event request.

    Kept intentionally simple — the real workflow detail lives in
    configurable pipeline tasks (task_completions JSON).
    """

    SUBMITTED = "submitted"
    IN_PROGRESS = "in_progress"
    SCHEDULED = "scheduled"
    POSTPONED = "postponed"
    COMPLETED = "completed"
    DECLINED = "declined"
    CANCELLED = "cancelled"


class EventRequestSource(str, enum.Enum):
    """How a request reached the department.

    ``web`` is the public form, through either intake path. The rest are
    entered by a coordinator for a requester who phoned, wrote or came by,
    and a coordinator cannot choose ``web`` for one: it would claim the
    requester filled in the form themselves.
    """

    WEB = "web"
    PHONE = "phone"
    EMAIL = "email"
    IN_PERSON = "in_person"
    OTHER = "other"


STAFF_ENTERED_SOURCES = tuple(
    source for source in EventRequestSource if source != EventRequestSource.WEB
)


class EventRequest(Base):
    """
    Public outreach event request.

    Created when a community member submits a request for the department
    to host or participate in a public event. Flows through a review
    pipeline before optionally being converted into an actual Event.
    """

    __tablename__ = "event_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Requester contact info
    contact_name: Mapped[str] = mapped_column(String(255), nullable=False)
    # NULL for a request a coordinator entered for a caller who gave only a
    # phone number; every email to the requester is skipped for such a request.
    # The public form still requires an address.
    contact_email: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    contact_phone: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    organization_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    # Event details (outreach_type is a plain string — types are configurable per department)
    outreach_type: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
        default="other",
    )
    description: Mapped[str] = mapped_column(Text, nullable=False)

    # Flexible date preferences — requesters express preferences, not commitments.
    # date_flexibility: "specific_dates" (they have exact dates), "general_timeframe"
    # (e.g., "a Saturday in March"), or "flexible" (department picks).
    date_flexibility: Mapped[str] = mapped_column(
        String(30), nullable=False, default="flexible"
    )
    # Calendar dates on the department's calendar, not instants (owner decision,
    # 2026-11-20). They were DATETIME, and a day stored as midnight was read
    # back as UTC midnight and shown as the evening before anywhere west of
    # UTC — the 15th a requester picked reached the coordinator as the 14th.
    preferred_date_start: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    preferred_date_end: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # Free-text for fuzzy preferences like "Saturday morning next month"
    preferred_timeframe: Mapped[Optional[str]] = mapped_column(
        String(500), nullable=True
    )
    # General time-of-day preference
    preferred_time_of_day: Mapped[Optional[str]] = mapped_column(
        String(20), nullable=True, default="flexible"
    )  # "morning", "afternoon", "evening", "flexible"

    audience_size: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    age_group: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    venue_preference: Mapped[str] = mapped_column(
        String(20), nullable=False, default="their_location"
    )  # "their_location", "our_station", "either"
    venue_address: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    special_requests: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Pipeline tracking — broad status plus flexible per-task completions
    status: Mapped[EventRequestStatus] = mapped_column(
        Enum(EventRequestStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=EventRequestStatus.SUBMITTED,
        index=True,
    )
    assigned_to: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewer_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    decline_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # When the one feedback reminder went to the requester; NULL until then.
    # See outreach_feedback_reminder_service.
    feedback_reminder_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Confirmed event date (set by coordinator when scheduling)
    event_date: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    event_end_date: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # How long before the confirmed start volunteers are asked to arrive and
    # set up (owner decision, 2026-12-17). The requester is told
    # ``event_date``; the signup sheet starts this many minutes earlier. Kept
    # equal to the calendar entry's own value once the request has one.
    volunteer_setup_minutes: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    # RESTRICT, so deleting the location deactivates it instead (owner
    # decision 2026-11-01; LocationService._RESTRICTING_LOCATION_REFERENCES).
    event_location_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("locations.id", ondelete="RESTRICT"), nullable=True
    )

    # Configurable pipeline task completions (JSON)
    # Schema: { "task_id": { "completed": true, "completed_by": "user-uuid",
    #           "completed_at": "iso-datetime", "notes": "..." } }
    task_completions: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True, default=dict
    )

    # Link to created Event (when SCHEDULED)
    event_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("events.id", ondelete="SET NULL"), nullable=True
    )

    # Volunteer staffing. Once a date is agreed the coordinator opens a shift
    # on the schedule that members sign up for through the ordinary open-shift
    # flow, so "who is covering this demo" lives with every other seat the
    # department fills rather than in a side list only the pipeline knows
    # about. NULL means no signup sheet has been opened yet.
    staffing_shift_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("shifts.id", ondelete="SET NULL"), nullable=True
    )
    # What the department needs on the day, by role rather than by crew seat:
    # [{"role": "tour_guide", "count": 2}, {"role": "educator", "count": 1}].
    # Canonical shape, settled on every write by
    # app/utils/outreach_roles.normalize_staffing_roles (pitfall #20).
    # The linked shift still carries one plain `volunteer` seat per person, so
    # coverage, capacity and eligibility read it as the ordinary open shift it
    # is — this column is what says which of those seats is which job.
    staffing_roles: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )
    # When the department last emailed the membership asking for help. Recorded
    # so a second coordinator can see the call already went out rather than
    # sending the roster a duplicate.
    volunteer_call_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # When an organizer last emailed the requester their status link (owner
    # decision, 2026-12-12). Never set automatically: the requester hears from
    # the department when an organizer chooses.
    status_link_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Public status token, protected as the applicant status token is (PP-6).
    # It is a bearer credential — whoever holds it can read the request and
    # cancel it — so neither column yields it from a database or backup read:
    #   - status_token_hash is the SHA-256 of the token and is the ONLY column
    #     a lookup may match on. A hash, not a password KDF, because the token
    #     is 256 bits of randomness — there is nothing to brute-force.
    #   - status_token is the token itself, AES-256-GCM encrypted, kept only
    #     because the coordinator's Copy status link control has to show it.
    #     It is never queried.
    # Writers assign status_token only: the validator below keeps the hash in
    # step. The token is issued in __init__ rather than by a column default,
    # because a default fires at INSERT and never reaches the validator.
    status_token: Mapped[Optional[str]] = mapped_column(EncryptedText)
    status_token_hash: Mapped[Optional[str]] = mapped_column(
        String(64), unique=True, index=True, nullable=True
    )

    # How the request arrived (EventRequestSource). A plain string rather than
    # a database enum, so a new intake channel is not a column migration.
    source: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=EventRequestSource.WEB.value,
        server_default=EventRequestSource.WEB.value,
    )

    # Source tracking (from form submission)
    form_submission_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("form_submissions.id", ondelete="SET NULL"),
        nullable=True,
    )

    # The random key a public submitter sends with a request (EV2-64). The
    # unique constraint below is what makes a repeat of the same submission —
    # a double tap, or a retry after a lost reply — a no-op rather than a
    # second request: the lookup before the insert answers the common case,
    # and the constraint catches two copies racing past it. NULL for requests
    # made in the app, and for API callers that send no key. Holds the key's
    # SHA-256 digest, never the key: presenting the key returns the request's
    # status token (app/utils/submission_keys.py).
    submission_key: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    # Metadata
    ip_address: Mapped[Optional[str]] = mapped_column(String(45), nullable=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    event: Mapped[Optional["Event"]] = relationship("Event", foreign_keys=[event_id])
    assignee: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[assigned_to]
    )
    activity_log: Mapped[list["EventRequestActivity"]] = relationship(
        "EventRequestActivity",
        back_populates="request",
        cascade="all, delete-orphan",
        order_by="EventRequestActivity.created_at.desc()",
    )

    __table_args__ = (
        Index("idx_event_request_org_status", "organization_id", "status"),
        Index("idx_event_request_org_type", "organization_id", "outreach_type"),
        UniqueConstraint(
            "organization_id",
            "submission_key",
            name="uq_event_requests_submission_key",
        ),
        # A form submission files at most one request. The integrations of
        # one submission can run twice at once (a keyed retry finishing them
        # while the first attempt is still running), and this is what makes
        # the second insert fail rather than file a duplicate (pitfall #36).
        UniqueConstraint(
            "form_submission_id",
            name="uq_event_requests_form_submission_id",
        ),
    )

    def __init__(self, **kwargs: Any) -> None:
        if "status_token" not in kwargs:
            kwargs["status_token"] = generate_status_token()
        super().__init__(**kwargs)

    @staticmethod
    def hash_status_token(token: str) -> str:
        """The lookup key for a public status token: hex SHA-256."""
        return hashlib.sha256(token.encode()).hexdigest()

    @validates("status_token")
    def _sync_status_token_hash(self, _key: str, token: str | None) -> str | None:
        self.status_token_hash = self.hash_status_token(token) if token else None
        return token

    def __repr__(self):
        return f"<EventRequest(contact={self.contact_name}, type={self.outreach_type}, status={self.status})>"


class EventRequestActivity(Base):
    """
    Audit trail for event request pipeline actions.

    Records every status change, task completion, note, and action taken on a request.
    """

    __tablename__ = "event_request_activity"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    request_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("event_requests.id", ondelete="CASCADE"),
        nullable=False,
    )

    action: Mapped[str] = mapped_column(String(100), nullable=False)
    old_status: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    new_status: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    details: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)

    performed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    # Relationships
    request: Mapped["EventRequest"] = relationship(
        "EventRequest", back_populates="activity_log"
    )
    performer: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[performed_by]
    )

    __table_args__ = (Index("idx_event_req_activity_request", "request_id"),)

    def __repr__(self):
        return (
            f"<EventRequestActivity(request={self.request_id}, action={self.action})>"
        )


class EventRequestEmailTemplate(Base):
    """
    Reusable email templates for the event request pipeline.

    Departments can store common messages (e.g., directions to the station,
    volunteer signup instructions) and attach them to email triggers or
    send them manually.
    """

    __tablename__ = "event_request_email_templates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    name: Mapped[str] = mapped_column(String(200), nullable=False)
    subject: Mapped[str] = mapped_column(String(500), nullable=False)
    body_html: Mapped[str] = mapped_column(Text, nullable=False)
    body_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # When to auto-send: trigger key (e.g., "on_scheduled", "days_before_event")
    # NULL means manual-only
    trigger: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    # For "days_before_event" trigger: how many days before
    trigger_days_before: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (Index("idx_email_tpl_org", "organization_id"),)


class EventRequestFeedback(Base):
    """A requester's answers to the department's feedback form, one per request.

    Sent once a request is Completed, through the requester's status link.
    The answers themselves are a ``FormSubmission`` of the department's
    feedback form, so the Forms module's own screens can read them; this row
    ties that submission to the request. ``request_id`` is unique: the response
    is final once sent, and the constraint is what makes a second send (a
    double tap, a retried POST) a refusal rather than a second response
    (pitfall #36).

    ``rating`` is the answer to the question the department named as the
    rating, copied here when the response arrived, so the report's average
    does not move when the form is later edited or a question removed.

    A low rating can be marked as followed up by an events manager
    (``followed_up_at``, ``followed_up_by``, ``follow_up_note``), and the mark
    cleared again if it was made in error.
    """

    __tablename__ = "event_request_feedback"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    request_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("event_requests.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    form_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("forms.id", ondelete="SET NULL"), nullable=True
    )
    form_submission_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("form_submissions.id", ondelete="SET NULL"),
        nullable=True,
    )
    rating: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    submitted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    # An events manager's record that a low rating was followed up. NULL
    # ``followed_up_at`` means still open; only a low rating can be marked.
    followed_up_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    followed_up_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "users.id",
            ondelete="SET NULL",
            name="fk_event_req_feedback_followed_up_by",
        ),
        nullable=True,
    )
    follow_up_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    __table_args__ = (
        Index(
            "idx_event_req_feedback_org_submitted", "organization_id", "submitted_at"
        ),
    )

    def __repr__(self):
        return (
            f"<EventRequestFeedback(request={self.request_id}, rating={self.rating})>"
        )
