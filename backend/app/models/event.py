"""
Event Models

Database models for event management, including events and RSVPs.
"""

from datetime import datetime
from enum import Enum
from typing import TYPE_CHECKING, Any, Optional

from sqlalchemy import JSON, Boolean, CheckConstraint, DateTime
from sqlalchemy import Enum as SQLEnum
from sqlalchemy import ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.encrypted_types import EncryptedText, keep_email_fingerprint
from app.core.utils import generate_uuid
from app.utils.link_tokens import link_token_hash

if TYPE_CHECKING:
    from app.models.location import Location
    from app.models.user import User


class EventType(str, Enum):
    """Event type enumeration"""

    BUSINESS_MEETING = "business_meeting"
    PUBLIC_EDUCATION = "public_education"
    TRAINING = "training"
    SOCIAL = "social"
    FUNDRAISER = "fundraiser"
    CEREMONY = "ceremony"
    OTHER = "other"
    # Appended after OTHER rather than grouped with the outward-facing types.
    # MySQL stores an ENUM as the member's ordinal, so inserting mid-list would
    # reassign the type of every event row already stored.
    RECRUITMENT = "recruitment"


#: Whether photos were taken at an outreach event, and with the host's consent.
OUTREACH_PHOTO_CHOICES = ("none", "consented", "not_consented")


class RSVPStatus(str, Enum):
    """RSVP status enumeration"""

    GOING = "going"
    NOT_GOING = "not_going"
    MAYBE = "maybe"
    WAITLISTED = "waitlisted"


class AttendeeVisibility(str, Enum):
    """Who may see an event's attendee list.

    ``MANAGERS`` is the historical behavior: the roster was reachable only
    through ``GET /events/{id}/rsvps``, which requires ``events.manage``.
    ``MEMBERS`` additionally exposes a deliberately narrower going-only list
    (names and status, no contact details or accommodation notes) to anyone
    holding ``events.view``.
    """

    MANAGERS = "managers"
    MEMBERS = "members"


class MinutesPublishTarget(str, Enum):
    """Where a restricted meeting's final minutes may be read beyond its
    audience once they are published (owner decision, 2026-12-19: the
    department chooses). Stored as a string, as ``AttendanceMode`` is.

    ``none`` keeps the published copy with the audience; ``library`` lets every
    member read the copy filed in Documents; ``public`` lets the public minutes
    page serve it; ``both`` does both. Only the published copy is opened up:
    the working minutes, drafts, revisions and closed sessions stay with the
    audience whatever this says. An event that is not restricted ignores it.
    """

    NONE = "none"
    LIBRARY = "library"
    PUBLIC = "public"
    BOTH = "both"


class AttendanceMode(str, Enum):
    """How members attend an event: in a room, by a meeting link, or both.

    Stored as a string, not a MySQL ENUM, so a new mode is not a column
    rewrite (the same reasoning as ``attendee_visibility``).
    """

    IN_PERSON = "in_person"
    VIRTUAL = "virtual"
    HYBRID = "hybrid"


class AudienceEntryKind(str, Enum):
    """What one ``event_audience_entries`` row grants or withdraws.

    ``position``: every current holder of the position sees the event, read
    live, so a newly elected officer gains the meetings and the outgoing one
    loses them. ``member_added``: one named member sees this one date (a
    member giving a program update). ``member_removed``: one named member is
    kept out of this one date even though a position would admit them (a
    recusal). See ``app/core/event_audience.py`` for the order these apply in.
    """

    POSITION = "position"
    MEMBER_ADDED = "member_added"
    MEMBER_REMOVED = "member_removed"


class CheckInWindowType(str, Enum):
    """Check-in window type enumeration"""

    FLEXIBLE = "flexible"  # Anytime before event ends
    STRICT = "strict"  # Only between actual_start_time and actual_end_time
    WINDOW = "window"  # Configurable window (X minutes before/after)


class AttendancePetitionStatus(str, Enum):
    """Where a member's request to be marked present stands."""

    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    # Taken back by the member while pending. The row is kept, so asking again
    # reuses it and its withdrawal_count survives the round trip.
    WITHDRAWN = "withdrawn"


class RecurrencePattern(str, Enum):
    """Recurrence pattern for recurring events"""

    DAILY = "daily"
    WEEKLY = "weekly"
    BIWEEKLY = "biweekly"
    MONTHLY = "monthly"
    MONTHLY_WEEKDAY = "monthly_weekday"  # e.g., 2nd Monday of every month
    ANNUALLY = "annually"  # Same date every year
    ANNUALLY_WEEKDAY = "annually_weekday"  # e.g., 4th Monday of July every year
    CUSTOM = "custom"  # Uses recurrence_custom_days


# custom_fields mixes organizer configuration with lifecycle markers written
# by the finalize flow and the scheduled jobs. Anything that COPIES an event
# (duplication, recurring-series generation) keeps the configuration but must
# strip these, or the copy inherits "already handled" state and never gets its
# own reminders or post-event validation prompt. Keep this list as the single
# source of truth — it was previously duplicated at each copy site, and the
# attendance_finalized marker was added to neither.
EVENT_LIFECYCLE_CUSTOM_FIELD_KEYS = (
    "reminders_sent",
    "validation_notification_sent",
    "series_end_reminder_sent",
    "attendance_finalized",
    "guest_headcount_reminder_sent",
    "outreach_unfilled_roles_reminder_sent",
)

# The markers above that count down to the event's start, so a moved start
# clears them and the reminder goes out again for the new time
# (``EventService._forget_sent_reminders_if_moved``).
TIMED_REMINDER_MARKERS = (
    "reminders_sent",
    "outreach_unfilled_roles_reminder_sent",
)


def default_reminder_target(is_mandatory: bool) -> str:
    """Reminder audience for an event whose creator did not choose one.

    Mandatory events remind every active member; everything else reminds the
    members who RSVP'd. The EventCreate-family schemas apply this default in a
    validator, but any path constructing Event(...) directly bypasses Pydantic
    and inherits the column default "going" — which silently shrinks a
    mandatory event's reminder audience. Those paths must pass
    reminder_target=default_reminder_target(is_mandatory) instead.
    """
    return "all" if is_mandatory else "going"


class Event(Base):
    """
    Event model for managing department events

    Supports various event types including meetings, training,
    public education, and social events.
    """

    __tablename__ = "events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )

    # Event details
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    event_type: Mapped[EventType] = mapped_column(
        SQLEnum(EventType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=EventType.OTHER,
        server_default="other",
    )
    custom_category: Mapped[Optional[str]] = mapped_column(
        String(100), nullable=True
    )  # Organization-defined custom category (from custom_event_categories settings)

    # Location (new system with location_id FK, or legacy free-text location for "Other")
    location_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("locations.id", ondelete="RESTRICT"), nullable=True
    )  # FK to Location table
    location: Mapped[Optional[str]] = mapped_column(
        String(300), nullable=True
    )  # Free-text location for "Other Location" or legacy events
    location_details: Mapped[Optional[str]] = mapped_column(
        Text, nullable=True
    )  # Additional directions, room numbers, etc.

    # Timing
    start_datetime: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    end_datetime: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    actual_start_time: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )  # Recorded by secretary when event actually starts
    actual_end_time: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )  # Recorded by secretary when event actually ends
    # Guests a coordinator counted at an outreach event nobody signed in at —
    # an assembly, a block party. Outreach Impact reads it as the event's
    # actual audience in place of guest sign-ins; NULL means nobody counted.
    guest_headcount: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # A volunteer signup sheet opened on this event directly (owner decision,
    # 2026-11-20), for an outreach event with no public request behind it. An
    # event a request was scheduled onto keeps its sheet on the request
    # (event_requests.staffing_shift_id) and never sets these. The shift is a
    # plain `volunteer` seat per person; staffing_roles says which seat is which
    # job, in app/utils/outreach_roles' canonical shape (pitfall #20).
    staffing_shift_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("shifts.id", ondelete="SET NULL"), nullable=True
    )
    staffing_roles: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )
    # How long before the start volunteers are asked to arrive and set up
    # (owner decision, 2026-12-17). The public is told ``start_datetime``;
    # the signup sheet starts this many minutes earlier
    # (app/utils/volunteer_setup.py). NULL or 0 is no setup time.
    volunteer_setup_minutes: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    # When the organizer last emailed the membership asking for help with this
    # event's own sheet, as a request records for its sheet — so a second
    # organizer can see the call already went out.
    volunteer_call_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # What happened at an outreach event, recorded when it closes (owner
    # decision, 2026-11-20). Written only by CommunityEngagementService.
    # set_outreach_closeout, which settles each to one shape (pitfall #20):
    # apparatus ids checked in-org, materials as [{"item": str, "quantity":
    # int}] with one entry per item, photos one of OUTREACH_PHOTO_CHOICES.
    outreach_outcome_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    outreach_apparatus_ids: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )
    outreach_materials: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )
    outreach_photos: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)

    # RSVP settings
    requires_rsvp: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    rsvp_deadline: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    max_attendees: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )  # Null means unlimited
    allowed_rsvp_statuses: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # List of allowed RSVP statuses, defaults to ["going", "not_going"]

    # Who may see the attendee list. NULL means "inherit the organization's
    # events.defaults.attendee_visibility setting" — a real third state, not a
    # missing value, so an organizer can hand the decision back to the org
    # default after overriding it. Stored as a String rather than a SQL ENUM:
    # MySQL stores an ENUM as the member's ordinal, so adding a visibility
    # level later would rewrite the type of every event row already stored.
    attendee_visibility: Mapped[Optional[str]] = mapped_column(
        String(20), nullable=True
    )

    # Restricted audience (owner decisions, 2026-12-19). When true, only the
    # audience in event_audience_entries, the organizers and event managers
    # see the event; app/core/event_audience.py applies that to every read,
    # and the event never reaches a public page, display, feed or external
    # calendar. False on every row written before the column existed.
    is_restricted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # AttendanceMode. A virtual event books no room; its link is part of the
    # event, so only those who see the event see it.
    attendance_mode: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=AttendanceMode.IN_PERSON.value,
        server_default=AttendanceMode.IN_PERSON.value,
    )
    virtual_meeting_url: Mapped[Optional[str]] = mapped_column(
        String(500), nullable=True
    )
    # MinutesPublishTarget: who besides the audience reads the published
    # minutes of a restricted meeting. Read when the copy is read, so changing
    # it takes a copy down or puts it up at once.
    minutes_publish_target: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=MinutesPublishTarget.NONE.value,
        server_default=MinutesPublishTarget.NONE.value,
    )

    # Attendance settings
    is_mandatory: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    mandatory_membership_types: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )

    # Additional settings
    allow_guests: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Whether the RSVP form asks about dietary restrictions (owner decision
    # 2026-12-02): not every event serves food, so it is off unless the
    # organizer turns it on.
    ask_dietary_restrictions: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    send_reminders: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    reminder_schedule: Mapped[list[int]] = mapped_column(
        JSON, nullable=False, default=lambda: [24]
    )  # List of hours before event to send reminders
    reminder_target: Mapped[str] = mapped_column(
        String(20), nullable=False, default="going", server_default="going"
    )  # going (RSVPs), all active members, or none

    # Check-in window settings
    check_in_window_type: Mapped[CheckInWindowType] = mapped_column(
        SQLEnum(CheckInWindowType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=CheckInWindowType.FLEXIBLE,
        server_default="flexible",
    )
    check_in_minutes_before: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True, default=60
    )  # Minutes before start to allow check-in
    check_in_minutes_after: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True, default=15
    )  # For WINDOW type: minutes after start
    require_checkout: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )  # Require manual check-out

    # Guest (non-member) check-in settings.
    #
    # Off by default and deliberately opt-in per event: enabling it exposes an
    # unauthenticated write path (see app/api/public/display.py) that anyone
    # standing in front of the room tablet can reach. It belongs on outreach
    # events — volunteer interest nights, open houses — and must stay off for
    # business meetings and training sessions, whose attendance drives records
    # that only apply to members.
    allow_guest_check_in: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # When guest check-in is on, also open a prospective-member record for each
    # guest who supplies an email, so a recruitment lead is not lost between the
    # sign-in sheet and the membership pipeline.
    guest_check_in_creates_prospect: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Bearer credential for the event's own guest QR code, for an event held
    # somewhere with no room kiosk (an outside venue, a parking lot open house).
    # Issued on demand by a manager and rotated to revoke a printed code; it
    # opens nothing unless allow_guest_check_in is also on. Never serialized in
    # the event detail any member can read — only the events.manage endpoint
    # returns it (see GuestCheckInService.issue_link_token).
    # Encrypted, and looked up only by its hash; the validator keeps the two in
    # step.
    guest_check_in_token: Mapped[Optional[str]] = mapped_column(
        EncryptedText, nullable=True
    )
    guest_check_in_token_hash: Mapped[Optional[str]] = mapped_column(
        String(64), nullable=True, unique=True, index=True
    )

    # Recurrence
    is_recurring: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    recurrence_pattern: Mapped[Optional[RecurrencePattern]] = mapped_column(
        SQLEnum(RecurrencePattern, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )
    recurrence_end_date: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )  # When the recurring series ends
    recurrence_custom_days: Mapped[Optional[list[int]]] = mapped_column(
        JSON, nullable=True
    )  # For CUSTOM: list of weekday numbers (0=Mon, 6=Sun)
    recurrence_weekday: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )  # For monthly/annual weekday: target weekday (0=Mon, 6=Sun)
    recurrence_week_ordinal: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )  # For monthly/annual weekday: which occurrence (1-5, -1=last)
    recurrence_month: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )  # For annually_weekday: target month (1-12)
    recurrence_exceptions: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # List of ISO date strings to skip in a recurring series
    rolling_recurrence: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )  # Auto-extend series on a rolling 12-month window
    recurrence_parent_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("events.id", ondelete="RESTRICT"), nullable=True
    )  # Links instances to their parent
    template_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("event_templates.id", ondelete="RESTRICT"), nullable=True
    )  # Created from a template

    # Custom fields
    custom_fields: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )  # Flexible storage for event-specific data
    attachments: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )  # List of attachment URLs/metadata

    # Attendance finalization.
    #
    # Finalizing is a state transition, not just a recalculation: once
    # attendance is closed, the numbers behind it feed admin hours, training
    # records and compliance, so the attendance-affecting writes are refused
    # (see ATTENDANCE_LOCKED_PREFIX in app/services/event_service.py) until a
    # department leader reopens the event with events.reopen_attendance. The
    # legacy custom_fields["attendance_finalized"] marker is still written
    # alongside these columns because the post-event validation reminder task
    # keys off it; these columns are the authority for the lock.
    attendance_finalized_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    attendance_finalized_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Status
    is_draft: Mapped[Optional[bool]] = mapped_column(
        Boolean, default=False, server_default="0"
    )
    is_cancelled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    cancellation_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    cancelled_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Set by EventService.postpone_event. postponed_from_start keeps the start
    # the event had before its *first* postponement, so a drill moved twice
    # still says where it was originally scheduled.
    postponed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    postponed_from_start: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    postponement_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Metadata
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )

    # Who runs the event, as distinct from who typed it in. Attendance requests
    # and the series-end reminder go to these two rather than to every holder of
    # events.manage, and the pair moves with a transfer when somebody else takes
    # over a recurring event. created_by stays the historical record.
    #
    # The organizer defaults to the creator on every insert path — the event
    # form, a recurring series, duplicate, CSV import, a training session's
    # event — so a path that never heard of the column still gets the
    # behaviour attendance requests had before it existed. An explicit value
    # (including the one a rolling series copies from its parent) wins.
    organizer_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        default=lambda ctx: ctx.get_current_parameters().get("created_by"),
    )
    alternate_organizer_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    # Relationships
    rsvps: Mapped[list["EventRSVP"]] = relationship(
        "EventRSVP", back_populates="event", cascade="all, delete-orphan"
    )
    location_obj: Mapped[Optional["Location"]] = relationship(
        "Location", foreign_keys=[location_id], back_populates="events"
    )
    recurrence_children: Mapped[list["Event"]] = relationship(
        "Event", foreign_keys=[recurrence_parent_id], back_populates="recurrence_parent"
    )
    recurrence_parent: Mapped[Optional["Event"]] = relationship(
        "Event",
        foreign_keys=[recurrence_parent_id],
        remote_side=[id],
        back_populates="recurrence_children",
    )
    template: Mapped[Optional["EventTemplate"]] = relationship(
        "EventTemplate", foreign_keys=[template_id]
    )
    audience_entries: Mapped[list["EventAudienceEntry"]] = relationship(
        "EventAudienceEntry",
        back_populates="event",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    @validates("guest_check_in_token")
    def _sync_guest_check_in_token_hash(
        self, _key: str, token: str | None
    ) -> str | None:
        self.guest_check_in_token_hash = link_token_hash(token) if token else None
        return token

    __table_args__ = (
        Index("ix_events_organization_id", "organization_id"),
        Index("ix_events_start_datetime", "start_datetime"),
        Index("ix_events_event_type", "event_type"),
        Index("ix_events_custom_category", "custom_category"),
        Index("ix_events_location_id", "location_id"),
        Index("ix_events_recurrence_parent_id", "recurrence_parent_id"),
        Index("ix_events_organizer_id", "organizer_id"),
        Index("ix_events_alternate_organizer_id", "alternate_organizer_id"),
    )


class EventAudienceEntry(Base):
    """One position, added member or removed member on a restricted event.

    Every stored occurrence of a series carries its own rows, so a date's
    named additions and removals belong to that date alone.
    """

    __tablename__ = "event_audience_entries"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    event_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    position_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("positions.id", ondelete="CASCADE"), nullable=True
    )
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=True
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    event: Mapped["Event"] = relationship("Event", back_populates="audience_entries")

    __table_args__ = (
        # A position row names a position and no member; a member row names a
        # member and no position.
        CheckConstraint(
            "(kind = 'position' AND position_id IS NOT NULL AND user_id IS NULL)"
            " OR (kind IN ('member_added', 'member_removed')"
            " AND user_id IS NOT NULL AND position_id IS NULL)",
            name="ck_event_audience_entries_kind",
        ),
        # Two keys, not one over all four columns: MySQL never treats NULLs as
        # equal, so a single key would let duplicate rows through.
        UniqueConstraint(
            "event_id", "kind", "position_id", name="uq_event_audience_position"
        ),
        UniqueConstraint("event_id", "kind", "user_id", name="uq_event_audience_user"),
        Index("ix_event_audience_entries_organization_id", "organization_id"),
        Index("ix_event_audience_entries_position_id", "position_id"),
        Index("ix_event_audience_entries_user_id", "user_id"),
    )


class EventRSVP(Base):
    """
    Event RSVP model for tracking attendance

    Tracks member responses to event invitations.
    """

    __tablename__ = "event_rsvps"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    event_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )

    # RSVP details
    status: Mapped[RSVPStatus] = mapped_column(
        SQLEnum(RSVPStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=RSVPStatus.GOING,
        server_default="going",
    )
    guest_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )  # Number of additional guests
    # Crew, not audience (owner decision, 2026-11-21): set while the member
    # holds a role on the signup sheet that staffs this outreach event, or a
    # seat on the apparatus night's crew (AP2-22). The
    # member takes no attendee seat — the sheet's role counts cap the crew —
    # though any guests they bring still do. See ``rsvp_seats``.
    is_volunteer: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # A check-in makes the member Going (EV2-83, owner decision 2026-12-16).
    # The RSVPStatus value it replaced, so a postponement can put it back;
    # NULL when they were Going already or had not answered.
    # ``guests_before_check_in`` is the party that answer carried.
    answer_before_check_in: Mapped[Optional[str]] = mapped_column(
        String(20), nullable=True
    )
    guests_before_check_in: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    # Checked in when the event had no room for them: Going and credited, but
    # taking no seat against ``max_attendees``. See ``rsvp_seats``.
    present_without_seat: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    notes: Mapped[Optional[str]] = mapped_column(
        Text, nullable=True
    )  # Special requests, dietary restrictions, etc.
    # Encrypted at rest, like the profile copies they are filled from (EV-32,
    # owner decision 2026-12-14): an accessibility need can be medical. The
    # database cannot read the text, so nothing may compare or TRIM these in
    # SQL; ``IS NULL`` still works. The 500-character limit is the schemas'.
    dietary_restrictions: Mapped[Optional[str]] = mapped_column(
        EncryptedText, nullable=True
    )
    accessibility_needs: Mapped[Optional[str]] = mapped_column(
        EncryptedText, nullable=True
    )

    # Tracking
    responded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    # Actual attendance (filled in after event)
    checked_in: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    checked_in_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    checked_out_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    attendance_duration_minutes: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )  # Calculated duration in minutes

    # How many minutes before the event's scheduled start a *self* check-in
    # landed, or NULL when it did not precede the start. Recorded so an event
    # manager can see who tapped in early and decide whether that time should
    # count; the credited start time is clamped independently (see
    # EventService._credited_check_in_time). Not set for manager-recorded
    # check-ins — an officer checking somebody in early is doing it on purpose
    # and does not need warning about their own action.
    early_check_in_minutes: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )

    # Attendance overrides (for managers/training officers)
    override_check_in_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )  # Manual override of check-in time
    override_check_out_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )  # Manual override of check-out time
    override_duration_minutes: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )  # Manual override of duration
    overridden_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )  # Who made the override
    overridden_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )  # When the override was made

    # Relationships
    event: Mapped["Event"] = relationship("Event", back_populates="rsvps")
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])

    if TYPE_CHECKING:
        # Not a column. EventService flags an RSVP that overwrote an earlier one so the
        # endpoint can audit it. Declared only for the type checker: an annotation
        # SQLAlchemy sees would have to be mapped.
        was_update: bool
        # Nor is this: override_rsvp_attendance added the member with the times.
        was_added: bool

    __table_args__ = (
        Index("ix_event_rsvps_user_id", "user_id"),
        Index("ix_event_rsvps_organization_id", "organization_id"),
        # Unique constraint: one RSVP per user per event
        Index("ix_event_rsvps_event_user", "event_id", "user_id", unique=True),
    )


class EventTemplate(Base):
    """
    Event Template model for reusable event configurations

    Allows departments to create templates for events they run regularly
    (e.g., weekly meetings, annual holiday events, recurring trainings).
    Templates store the event structure without specific dates.
    """

    __tablename__ = "event_templates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )

    # Template identification
    name: Mapped[str] = mapped_column(
        String(200), nullable=False
    )  # Template name (e.g., "Weekly Business Meeting")
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Event defaults (copied when creating an event from this template)
    event_type: Mapped[EventType] = mapped_column(
        SQLEnum(EventType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=EventType.OTHER,
        server_default="other",
    )
    default_title: Mapped[Optional[str]] = mapped_column(
        String(200), nullable=True
    )  # Default title for events created from template
    default_description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    default_location_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("locations.id", ondelete="RESTRICT"), nullable=True
    )
    default_location: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    default_location_details: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    default_duration_minutes: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )  # Default event duration
    # The volunteer setup time an event made from the template starts with
    # (events.volunteer_setup_minutes). Outreach templates only.
    default_volunteer_setup_minutes: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )

    # RSVP defaults
    requires_rsvp: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    max_attendees: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    is_mandatory: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    allow_guests: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Carried onto events made from the template (Event.ask_dietary_restrictions).
    ask_dietary_restrictions: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # NULL means "inherit the org default" — see Event.attendee_visibility.
    attendee_visibility: Mapped[Optional[str]] = mapped_column(
        String(20), nullable=True
    )

    # Check-in defaults
    check_in_window_type: Mapped[Optional[CheckInWindowType]] = mapped_column(
        SQLEnum(CheckInWindowType, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )
    check_in_minutes_before: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True, default=60
    )
    check_in_minutes_after: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True, default=15
    )
    require_checkout: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    # Notification defaults
    send_reminders: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    reminder_schedule: Mapped[list[int]] = mapped_column(
        JSON, nullable=False, default=lambda: [24]
    )
    reminder_target: Mapped[str] = mapped_column(
        String(20), nullable=False, default="going", server_default="going"
    )

    # Custom fields template (structure for custom data fields)
    custom_fields_template: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )

    # The training details a Training template fills in when it is picked
    # (owner decision 2026-11-20). Training templates only, and one canonical
    # shape settled at the write by EventTemplateTrainingDetails (pitfall #20);
    # NULL means none were saved, and the form opens on its defaults. The
    # course and instructor ids inside carry no foreign key, so either can
    # disappear; applying the template falls back to no course or no
    # instructor, with a note.
    training_details: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )

    # The volunteer signup sheet an outreach template opens on each event made
    # from it (owner request, 2026-12-11), in app/utils/outreach_roles'
    # canonical shape (pitfall #20). Outreach templates only; NULL means the
    # template plans no sheet. A role the department has since removed from its
    # settings stays stored and is dropped when the template is applied.
    staffing_roles: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )

    # A restricted template (owner decision, 2026-12-19: templates carry the
    # restriction) makes restricted events, limited to these positions. Only
    # positions: members added or left out belong to one date, never to a
    # template. The ids are a list of strings, checked against the
    # department's positions at the write; applying the template drops one
    # removed since. NULL or an empty list names none.
    is_restricted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    audience_position_ids: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )
    attendance_mode: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=AttendanceMode.IN_PERSON.value,
        server_default=AttendanceMode.IN_PERSON.value,
    )
    # A standing meeting's link. Templates are read by events managers only.
    virtual_meeting_url: Mapped[Optional[str]] = mapped_column(
        String(500), nullable=True
    )
    minutes_publish_target: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=MinutesPublishTarget.NONE.value,
        server_default=MinutesPublishTarget.NONE.value,
    )

    # The rest of what an event made from the template opens with, each in the
    # shape Event keeps it. Member types only while the template is mandatory,
    # where NULL is every member; NULL answers are the default pair; the
    # pipeline follow-up only while guests can sign in
    # (EventService._settle_template_event_settings).
    custom_category: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    mandatory_membership_types: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )
    allowed_rsvp_statuses: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )
    allow_guest_check_in: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    guest_check_in_creates_prospect: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    # Metadata
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (Index("ix_event_templates_organization_id", "organization_id"),)


class EventExternalAttendee(Base):
    """
    External (non-member) attendee at an event.

    Used primarily for public outreach events (public education, fundraisers,
    ceremonies) where community members attend but are not system users.
    Can be auto-created from public form submissions via Forms → Events integration.
    """

    __tablename__ = "event_external_attendees"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    event_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False
    )

    # Attendee info
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    email_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    phone: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    organization_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    # Check-in tracking
    checked_in: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    checked_in_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Source tracking (e.g., "form_submission" with form submission ID)
    source: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    source_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Prospective member opened from this attendance, when the event has
    # guest_check_in_creates_prospect enabled. SET NULL so purging a prospect
    # (retention, withdrawal) never destroys the attendance record itself —
    # who was in the room is the event's history, not the prospect's.
    prospect_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("prospective_members.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Metadata
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True, onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships
    event: Mapped["Event"] = relationship("Event", foreign_keys=[event_id])

    __table_args__ = (
        Index("ix_ext_attendees_event_id", "event_id"),
        Index("ix_ext_attendees_org_id", "organization_id"),
        Index("ix_ext_attendees_email_hash", "email_hash"),
        Index("ix_ext_attendees_prospect_id", "prospect_id"),
    )


class RSVPHistory(Base):
    """
    RSVP History model for tracking RSVP status changes.

    Records each status change for audit and activity tracking purposes.
    """

    __tablename__ = "rsvp_history"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    rsvp_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("event_rsvps.id", ondelete="CASCADE"), nullable=False
    )
    event_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    old_status: Mapped[Optional[str]] = mapped_column(
        String(20), nullable=True
    )  # Null for initial RSVP
    new_status: Mapped[str] = mapped_column(String(20), nullable=False)
    changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    changed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )  # Null means self-change, unless is_automatic
    # Written by the system, not a person — an automatic waitlist promotion
    # (W19-3). changed_by is null on these rows too, so readers must check this
    # first or credit the member with a change they did not make.
    is_automatic: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    # Relationships
    rsvp: Mapped["EventRSVP"] = relationship("EventRSVP", foreign_keys=[rsvp_id])
    event: Mapped["Event"] = relationship("Event", foreign_keys=[event_id])
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])
    changer: Mapped[Optional["User"]] = relationship("User", foreign_keys=[changed_by])

    __table_args__ = (
        Index("ix_rsvp_history_event_id", "event_id"),
        Index("ix_rsvp_history_rsvp_id", "rsvp_id"),
        Index("ix_rsvp_history_user_id", "user_id"),
        Index("ix_rsvp_history_changed_at", "changed_at"),
    )


class EventAttendancePetition(Base):
    """A member's request to be recorded as present at an event that is over.

    The member missed the check-in window (no signal, a dead phone, forgot to
    scan) and asks the organizer to vouch for them. Nothing is credited by the
    request itself: approval writes a manager override onto the member's RSVP,
    and the event's normal finalize is what turns that into training records or
    admin hours. That keeps one path for credit, and is why approval is refused
    while attendance is finalized — reopening is the deliberate step that lets
    credited records change.

    One per member per event, so a rejection is the answer rather than the
    start of a resubmission loop.
    """

    __tablename__ = "event_attendance_petitions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    event_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[AttendancePetitionStatus] = mapped_column(
        SQLEnum(
            AttendancePetitionStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=AttendancePetitionStatus.PENDING,
        server_default="pending",
    )
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    # How many times the member has withdrawn and asked again. Capped (see
    # MAX_PETITION_WITHDRAWALS) so a request cannot be cycled to re-notify the
    # organizer indefinitely; at the cap the pending request is final.
    withdrawal_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # What the member says, for the reviewer to confirm or correct. Not
    # credited as-is: approval records the times the reviewer settles on.
    requested_check_in_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    requested_check_out_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    review_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        Index(
            "ix_event_attendance_petitions_event_user",
            "event_id",
            "user_id",
            unique=True,
        ),
        Index("ix_event_attendance_petitions_organization_id", "organization_id"),
        Index("ix_event_attendance_petitions_user_id", "user_id"),
    )


keep_email_fingerprint(EventExternalAttendee.email, "email_hash")
