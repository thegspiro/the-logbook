"""
Meeting Minutes Database Models

SQLAlchemy models for meeting minutes including meetings,
attendees, and action items.
"""

import enum
from datetime import date, datetime, time
from typing import TYPE_CHECKING, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    ColumnElement,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Time,
    or_,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.encrypted_types import MEDIUMTEXT_LENGTH, EncryptedText
from app.core.utils import generate_uuid

if TYPE_CHECKING:
    from app.models.event import Event
    from app.models.location import Location
    from app.models.user import User


class MeetingType(str, enum.Enum):
    """Type of meeting"""

    BUSINESS = "business"
    SPECIAL = "special"
    COMMITTEE = "committee"
    BOARD = "board"
    TRUSTEE = "trustee"
    EXECUTIVE = "executive"
    ANNUAL = "annual"
    OTHER = "other"


class MeetingStatus(str, enum.Enum):
    """Status of meeting minutes"""

    DRAFT = "draft"
    PENDING_APPROVAL = "pending_approval"
    APPROVED = "approved"


class ActionItemStatus(str, enum.Enum):
    """Status of an action item"""

    OPEN = "open"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class Meeting(Base):
    """
    Meeting model

    Represents a meeting with its minutes, attendees, and action items.
    """

    __tablename__ = "meetings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Meeting Information
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    meeting_type: Mapped[MeetingType] = mapped_column(
        Enum(MeetingType, values_callable=lambda x: [e.value for e in x]),
        default=MeetingType.BUSINESS,
        nullable=False,
        server_default="business",
    )
    meeting_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    start_time: Mapped[Optional[time]] = mapped_column(Time)
    end_time: Mapped[Optional[time]] = mapped_column(Time)
    location: Mapped[Optional[str]] = mapped_column(String(255))

    # Cross-module links
    event_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("events.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # RESTRICT, so deleting the location deactivates it instead (owner
    # decision 2026-11-01; LocationService._RESTRICTING_LOCATION_REFERENCES).
    location_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("locations.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )

    # Meeting Details
    called_by: Mapped[Optional[str]] = mapped_column(String(255))
    status: Mapped[MeetingStatus] = mapped_column(
        Enum(MeetingStatus, values_callable=lambda x: [e.value for e in x]),
        default=MeetingStatus.DRAFT,
        nullable=False,
        server_default="draft",
    )

    # Minutes Content
    agenda: Mapped[Optional[str]] = mapped_column(Text)
    # The agenda as structured items (app/utils/agenda_items.py). The free-text
    # ``agenda`` above is kept untouched for departments that never adopt them.
    agenda_items: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text)
    motions: Mapped[Optional[str]] = mapped_column(Text)

    # Approval
    approved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # A past meeting's attendance waits here until a secretary has compared it
    # with the department's own minutes: one of AttendanceReview, or NULL for
    # every meeting recorded as it happened. ``attendance_counts()`` is the one
    # reading of it. The confirmation stamp outlives a reopen, because it is
    # what refuses deleting a meeting whose attendance has already counted.
    attendance_review: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    attendance_confirmed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    attendance_confirmed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Relationships
    attendees: Mapped[list["MeetingAttendee"]] = relationship(
        "MeetingAttendee", back_populates="meeting", cascade="all, delete-orphan"
    )
    action_items: Mapped[list["MeetingActionItem"]] = relationship(
        "MeetingActionItem", back_populates="meeting", cascade="all, delete-orphan"
    )
    creator: Mapped[Optional["User"]] = relationship("User", foreign_keys=[created_by])
    approver: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[approved_by]
    )
    event: Mapped[Optional["Event"]] = relationship("Event", foreign_keys=[event_id])
    location_obj: Mapped[Optional["Location"]] = relationship(
        "Location", foreign_keys=[location_id]
    )

    if TYPE_CHECKING:
        # Not columns. MeetingsService stamps the creator's name and the attendee and
        # action-item counts on loaded meetings for the list response. Declared only
        # for the type checker: an annotation SQLAlchemy sees would have to be mapped.
        creator_name: Optional[str]
        attendee_count: int
        action_item_count: int

    __table_args__ = (
        Index("idx_meetings_org_date", "organization_id", "meeting_date"),
        Index("idx_meetings_org_type", "organization_id", "meeting_type"),
        Index("idx_meetings_org_status", "organization_id", "status"),
        Index("idx_meetings_org_review", "organization_id", "attendance_review"),
    )

    def __repr__(self):
        return f"<Meeting(title={self.title}, date={self.meeting_date})>"


class AttendanceReview:
    """Where a past meeting's attendance stands (``attendance_review``)."""

    PENDING = "pending"  # imported or entered from old records, not yet checked
    CONFIRMED = "confirmed"  # checked by a secretary: counts, and is locked
    DISMISSED = "dismissed"  # the secretary said it was not a meeting


def attendance_counts() -> ColumnElement[bool]:
    """The meetings whose attendance counts toward voting and every figure
    shown beside it.

    An imported meeting counts only once a secretary has confirmed it (owner
    decision, 2026-12-28): an incomplete export would otherwise mark a member
    absent from a meeting the minutes say they attended, and cost them a vote.
    Approving the meeting or adopting its minutes does not confirm it: minutes
    carry their own roll, and it may not be the one the import wrote.
    """
    return or_(
        Meeting.attendance_review.is_(None),
        Meeting.attendance_review == AttendanceReview.CONFIRMED,
    )


def attendance_is_confirmed(meeting: Meeting) -> bool:
    """``attendance_counts`` for one loaded meeting."""
    return meeting.attendance_review in (None, AttendanceReview.CONFIRMED)


def unlock_review_on_reopen(meeting: Meeting) -> None:
    """Reopening an approved past meeting reopens its attendance too, or the
    confirmation would keep locked what the reopen is for."""
    if meeting.attendance_review == AttendanceReview.CONFIRMED:
        meeting.attendance_review = AttendanceReview.PENDING


class AttendanceRecordedVia:
    """How a meeting attendance record was written (``recorded_via``)."""

    MANUAL = "manual"  # a secretary added the member to the meeting
    EVENT_CHECK_IN = "event_check_in"  # imported from the member's event check-in
    EVENT_RSVP = "event_rsvp"  # imported from an event RSVP with no check-in
    WAIVER = "waiver"  # a secretary granted a waiver for a missed meeting
    WAIVER_REQUEST = "waiver_request"  # an approved member waiver request
    HISTORICAL_IMPORT = "historical_import"  # the Historical Data Import

    ALL = (
        MANUAL,
        EVENT_CHECK_IN,
        EVENT_RSVP,
        WAIVER,
        WAIVER_REQUEST,
        HISTORICAL_IMPORT,
    )


class MeetingAttendee(Base):
    """
    Meeting Attendee model

    Tracks who attended a meeting.
    """

    __tablename__ = "meeting_attendees"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    meeting_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("meetings.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Attendance
    present: Mapped[Optional[bool]] = mapped_column(Boolean, default=True)
    excused: Mapped[Optional[bool]] = mapped_column(Boolean, default=False)

    # Waiver — excuses the member from attendance % penalty (can't vote in this meeting)
    # Encrypted because it can be medical. Only its presence may be tested in SQL.
    waiver_reason: Mapped[Optional[str]] = mapped_column(
        EncryptedText(MEDIUMTEXT_LENGTH)
    )
    waiver_granted_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )
    waiver_granted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )
    # The approved member request this waiver came from, when it came from
    # one; NULL for a waiver the Secretary granted by hand. SET NULL: the
    # waiver stands if the request row is ever removed.
    waiver_request_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("attendance_waiver_requests.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Where the record came from, for the secretary reading a member's
    # meetings back. ``checked_in_at`` is the moment the member checked in,
    # set only from a real check-in (an event's), never from a secretary's
    # entry, which carries no such moment. ``recorded_via`` is one of
    # RECORDED_VIA. All three are NULL on rows written before they existed.
    checked_in_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    recorded_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    recorded_via: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    # Relationships
    meeting: Mapped["Meeting"] = relationship("Meeting", back_populates="attendees")
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])
    waiver_grantor: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[waiver_granted_by]
    )

    __table_args__ = (
        Index("idx_meeting_attendees_user", "user_id"),
        Index("idx_meeting_attendees_organization", "organization_id"),
        # One row per member per meeting: a second row let a member be both
        # present and waived, or counted twice (owner decision, 2026-11-10).
        Index(
            "uq_meeting_attendees_meeting_user",
            "meeting_id",
            "user_id",
            unique=True,
        ),
        Index("idx_meeting_attendees_waiver_request", "waiver_request_id"),
    )

    def __repr__(self):
        return (
            f"<MeetingAttendee(meeting_id={self.meeting_id}, user_id={self.user_id})>"
        )


class MeetingActionItem(Base):
    """
    Meeting Action Item model

    Tracks action items assigned during meetings.
    """

    __tablename__ = "meeting_action_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    meeting_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("meetings.id", ondelete="CASCADE"),
        nullable=False,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Action Item Details
    description: Mapped[str] = mapped_column(Text, nullable=False)
    assigned_to: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )
    due_date: Mapped[Optional[date]] = mapped_column(Date)
    status: Mapped[ActionItemStatus] = mapped_column(
        Enum(ActionItemStatus, values_callable=lambda x: [e.value for e in x]),
        default=ActionItemStatus.OPEN,
        nullable=False,
        server_default="open",
    )
    priority: Mapped[Optional[int]] = mapped_column(
        Integer, default=0
    )  # 0=normal, 1=high, 2=urgent

    # Completion
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    completion_notes: Mapped[Optional[str]] = mapped_column(Text)

    # The department-local day a due-date reminder was last emailed for this
    # item. It is what makes a second run of the reminder task on the same day
    # send nothing (CLAUDE.md pitfall #36). The bell entry has its own stamp,
    # because an email that failed is retried and its bell must not repeat.
    reminder_emailed_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    reminder_bell_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # Provenance. ``created_by`` is who the item is attributed to and
    # ``source`` names an automated path that created it ("mcp" for the
    # Claude connection); both are NULL for an item a person entered in the
    # app, so existing rows need no backfill.
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    source: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    meeting: Mapped["Meeting"] = relationship("Meeting", back_populates="action_items")
    assignee: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[assigned_to]
    )
    creator: Mapped[Optional["User"]] = relationship("User", foreign_keys=[created_by])

    __table_args__ = (
        Index("idx_action_items_meeting", "meeting_id"),
        Index("idx_action_items_org_status", "organization_id", "status"),
        Index("idx_action_items_assigned", "assigned_to", "status"),
    )

    def __repr__(self):
        return f"<MeetingActionItem(description={self.description[:50]}, status={self.status})>"
