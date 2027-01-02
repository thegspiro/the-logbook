"""
Event Pydantic Schemas

Request and response schemas for event-related endpoints.
"""

from datetime import datetime
from enum import Enum
from typing import Annotated, Any, Dict, List, Literal, Optional
from urllib.parse import urlparse
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from app.models.event import (
    AttendanceMode,
    AttendeeVisibility,
    CheckInWindowType,
    EventType,
    MinutesPublishTarget,
    RecurrencePattern,
    RSVPStatus,
)
from app.schemas.base import (
    MAX_EVENT_DURATION_MINUTES,
    UTCDateTime,
    UTCResponseBase,
    as_utc,
    check_event_length,
)
from app.schemas.column_bounds import INT32_MAX
from app.schemas.event_request import StaffingRoleNeed
from app.schemas.recurrence_fields import SkippedDate, WeekOrdinal
from app.schemas.reminder_limits import ReminderLeadDays, ReminderLeadHours
from app.schemas.training_session import (
    CertificationNumberPrefix,
    CourseCode,
    CourseName,
    CreditHours,
    ExpirationMonths,
    InstructorName,
    IssuingAgency,
    TrainingSessionAttach,
    TrainingSessionDetailsUpdate,
    TrainingTypeName,
)
from app.utils.outreach_reminders import DAYS_MAX as REMINDER_DAYS_MAX
from app.utils.outreach_reminders import DAYS_MIN as REMINDER_DAYS_MIN
from app.utils.volunteer_setup import MAX_VOLUNTEER_SETUP_MINUTES

_response_config = ConfigDict(from_attributes=True)

# event_type / check_in_window_type / recurrence_pattern / RSVP status map to strict
# MySQL ENUM columns, but were typed as free str and inserted raw (create_event's
# Event(**dict), the update setattr loops, RSVP/template creates) — an out-of-set
# value passed Pydantic, reached MySQL, and 500'd (EV2-1, the B1 latent-500 class).
# Validate at the request schema so a bad value is a clean 422.
_EVENT_TYPES = {e.value for e in EventType}
_CHECKIN_WINDOW_TYPES = {e.value for e in CheckInWindowType}
_RECURRENCE_PATTERNS = {e.value for e in RecurrencePattern}
_RSVP_STATUSES = {e.value for e in RSVPStatus}
_ATTENDEE_VISIBILITIES = {e.value for e in AttendeeVisibility}
_ATTENDANCE_MODES = {e.value for e in AttendanceMode}
_MINUTES_PUBLISH_TARGETS = {e.value for e in MinutesPublishTarget}
# A restricted event names at most this many positions and members; a board
# with more seats than this is not a meeting but a department.
MAX_AUDIENCE_ENTRIES = 200

# How far ahead an unanswered mandatory event asks a member for a response.
# Without a window, one recurring mandatory series asked about every future
# occurrence at once. 60 days is what shipped before this became a setting.
MANDATORY_RSVP_WINDOW_DAYS_DEFAULT = 60
MANDATORY_RSVP_WINDOW_DAYS_MIN = 1
MANDATORY_RSVP_WINDOW_DAYS_MAX = 365


def _enum_check(valid: set, field: str):
    def _check(value):
        if value is None:
            return value
        normalized = value.lower() if isinstance(value, str) else value
        if normalized not in valid:
            raise ValueError(
                f"Invalid {field} '{value}'. Must be one of: "
                f"{', '.join(sorted(valid))}"
            )
        return normalized

    return _check


def _meeting_link(value: Optional[str]) -> Optional[str]:
    """A virtual meeting link: an https address, or nothing.

    Only https: the link is rendered as a clickable anchor for every member
    who can see the event, and anything else (``javascript:``, ``http:``, a
    bare host) is either a script vector or a link that leaks the meeting's
    join code in clear text.
    """
    if value is None:
        return None
    link = value.strip()
    if not link:
        return None
    parsed = urlparse(link)
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or any(c.isspace() for c in link)
    ):
        raise ValueError("The virtual meeting link must be an https:// address")
    return link


def _distinct_ids(value: Optional[List[UUID]]) -> Optional[List[UUID]]:
    if value is None:
        return None
    return list(dict.fromkeys(value))


AudienceIds = Optional[List[UUID]]


# ============================================================
# Event Module Settings
# ============================================================


class RequestPipelineTask(BaseModel):
    """A single task in the event request pipeline."""

    id: str = Field(..., min_length=1, max_length=100)
    label: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=500)


class EmailTriggerConfig(BaseModel):
    """Configuration for a single email trigger."""

    enabled: Optional[bool] = None
    notify_assignee: Optional[bool] = None
    notify_requester: Optional[bool] = None
    days: Optional[List[ReminderLeadDays]] = None


class RequestPipelineUpdate(BaseModel):
    """Settings for the event request pipeline.

    Every key in ``EVENT_SETTINGS_DEFAULTS["request_pipeline"]`` that an
    administrator can change must be declared here. Pydantic drops undeclared
    fields silently, and ``update_event_settings`` then deep-merges an empty
    dict — so an omission is not a validation error the caller sees, it is a
    ``200 OK`` over a write that never happened.

    That is what happened to ``accept_public_requests`` and
    ``public_daily_limit`` when EV-5 added them (2026-08-17): the defaults
    carried them, the public intake endpoint gated on them, the settings screen
    rendered a toggle for them — and the only path that could set them threw
    them away. Public intake could not be turned on at all, and the toggle's
    own success toast read the unchanged response back and announced that the
    form was "now closed".
    """

    min_lead_time_days: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    default_assignee_id: Optional[str] = None
    public_progress_visible: Optional[bool] = None
    accept_public_requests: Optional[bool] = None
    # ge=1, not ge=0: a zero ceiling would accept nothing while the intake
    # toggle still read as open, which is a confusing way to spell the thing
    # `accept_public_requests: false` already says plainly.
    public_daily_limit: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    # A null clears either one: no feedback form, or no rating question.
    feedback_form_id: Optional[str] = Field(None, max_length=36)
    feedback_rating_field_id: Optional[str] = Field(None, max_length=36)
    tasks: Optional[List[RequestPipelineTask]] = None
    email_triggers: Optional[Dict[str, EmailTriggerConfig]] = None


# A check-in window opens or stays open a day at most. One limit for an event,
# a series, a template and the department's defaults: a template saved with more
# made events that were refused.
MAX_CHECK_IN_MARGIN_MINUTES = 1440

# The most occurrences one recurring series may have; create_recurring_events
# refuses more. The waiver series submission takes this many, as the form
# asks about every future session of a series at once.
MAX_RECURRING_OCCURRENCES = 365


class EventDefaultsUpdate(BaseModel):
    """Default settings for new events."""

    _check_event_type = field_validator("event_type")(
        _enum_check(_EVENT_TYPES, "event_type")
    )
    _check_check_in_window_type = field_validator("check_in_window_type")(
        _enum_check(_CHECKIN_WINDOW_TYPES, "check_in_window_type")
    )
    _check_attendee_visibility = field_validator("attendee_visibility")(
        _enum_check(_ATTENDEE_VISIBILITIES, "attendee_visibility")
    )

    event_type: Optional[str] = Field(None, max_length=100)
    check_in_window_type: Optional[str] = Field(None, max_length=50)
    check_in_minutes_before: Optional[int] = Field(
        None, ge=0, le=MAX_CHECK_IN_MARGIN_MINUTES
    )
    check_in_minutes_after: Optional[int] = Field(
        None, ge=0, le=MAX_CHECK_IN_MARGIN_MINUTES
    )
    require_checkout: Optional[bool] = None
    requires_rsvp: Optional[bool] = None
    allowed_rsvp_statuses: Optional[List[str]] = None
    allow_guests: Optional[bool] = None
    # The org-wide fallback for events that set no override of their own. Unlike
    # the per-event column, this one has no "inherit" state — it is the bottom
    # of the chain, so None here means "leave the setting unchanged".
    attendee_visibility: Optional[str] = Field(None, max_length=20)
    is_mandatory: Optional[bool] = None
    send_reminders: Optional[bool] = None
    reminder_target: Optional[str] = Field(None, pattern="^(going|all|none)$")
    reminder_schedule: Optional[List[ReminderLeadHours]] = None
    default_reminder_time: Optional[str] = Field(None, max_length=10)
    default_duration_minutes: Optional[int] = Field(
        None, ge=1, le=MAX_EVENT_DURATION_MINUTES
    )


class OutreachRoleNeed(BaseModel):
    """How many people one outreach role needs."""

    role: str = Field(..., min_length=1, max_length=100)
    count: int = Field(..., ge=1, le=50)
    # Must be filled for the day to count as staffed. Omitted: essential.
    essential: bool = True
    # How many of an essential role's seats must be filled, when not all of
    # them. Omitted, or as many as ``count`` or more: all.
    required: Optional[int] = Field(None, ge=1, le=50)


class OutreachEventType(BaseModel):
    """An outreach event type option."""

    value: str = Field(..., min_length=1, max_length=100)
    label: str = Field(..., min_length=1, max_length=200)
    # The roles an event of this type usually needs (owner decision,
    # 2026-11-20). Prefills a signup sheet, which the organizer can change for
    # each event; omitted, the sheet starts from the first configured role.
    default_roles: Optional[List[OutreachRoleNeed]] = None


class OutreachRole(BaseModel):
    """A role a member can fill at a community outreach event."""

    value: str = Field(..., min_length=1, max_length=100)
    label: str = Field(..., min_length=1, max_length=200)


class EventCategoryConfig(BaseModel):
    """A custom event category with value, label, and color."""

    value: str = Field(..., min_length=1, max_length=100)
    label: str = Field(..., min_length=1, max_length=200)
    color: str = Field(..., max_length=200)


class OutreachReminderSettingsUpdate(BaseModel):
    """The outreach reminder emails' switches and timing (owner decision,
    2026-12-12); see ``app/utils/outreach_reminders``. Merged field by field,
    so any may be left out; none may be null."""

    unfilled_roles_enabled: Optional[bool] = None
    unfilled_roles_days_before: Optional[int] = Field(
        None, ge=REMINDER_DAYS_MIN, le=REMINDER_DAYS_MAX
    )
    closeout_enabled: Optional[bool] = None
    closeout_days_after: Optional[int] = Field(
        None, ge=REMINDER_DAYS_MIN, le=REMINDER_DAYS_MAX
    )

    @model_validator(mode="after")
    def _no_nulls(self):
        for name in self.model_fields_set:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


class EventSettingsUpdate(BaseModel):
    """
    Schema for updating event module settings.

    Only keys present in EVENT_SETTINGS_DEFAULTS are accepted.
    All fields are optional for partial updates.
    """

    enabled_event_types: Optional[List[str]] = None
    visible_event_types: Optional[List[str]] = None
    event_type_labels: Optional[Dict[str, str]] = None
    custom_event_categories: Optional[List[EventCategoryConfig]] = None
    visible_custom_categories: Optional[List[str]] = None
    outreach_event_types: Optional[List[OutreachEventType]] = None
    outreach_roles: Optional[List[OutreachRole]] = None
    request_pipeline: Optional[RequestPipelineUpdate] = None
    defaults: Optional[EventDefaultsUpdate] = None
    # Event type -> position id whose members take an attendance request
    # neither the organizer nor the alternate can. A null value clears that
    # type back to the default (the Secretary). Merged key by key, like the
    # other mappings here.
    attendance_request_fallback_positions: Optional[Dict[str, Optional[str]]] = None
    mandatory_rsvp_window_days: Optional[int] = Field(
        None,
        ge=MANDATORY_RSVP_WINDOW_DAYS_MIN,
        le=MANDATORY_RSVP_WINDOW_DAYS_MAX,
    )
    outreach_reminders: Optional[OutreachReminderSettingsUpdate] = None

    @model_validator(mode="after")
    def _no_setting_is_null(self):
        # Every key is optional so a partial update can leave it out, but an
        # explicit null is stored as the setting's value: served back to the
        # screen as "no window" or no list, and for a dict-valued key the
        # read's {**default, **stored} merge then raises on every request
        # until the row is repaired. A null *inside* a mapping (a fallback
        # position cleared back to the default) is still allowed.
        for name in self.model_fields_set:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self

    @field_validator("attendance_request_fallback_positions")
    @classmethod
    def _check_fallback_positions(cls, value):
        if value is None:
            return value
        for event_type, position_id in value.items():
            if event_type not in _EVENT_TYPES:
                raise ValueError(f"Unknown event type: {event_type}")
            if position_id is not None and not (0 < len(position_id) <= 36):
                raise ValueError("Invalid position id")
        return value


# Event Schemas


class EventBase(BaseModel):
    """Base event schema"""

    title: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = None
    event_type: str = Field(
        ...,
        description=(
            "Event type: business_meeting, public_education,"
            " training, social, fundraiser, ceremony, other,"
            " recruitment"
        ),
    )
    location_id: Optional[UUID] = Field(
        None, description="FK to Location table for predefined locations"
    )
    location: Optional[str] = Field(
        None,
        max_length=300,
        description="Free-text location for 'Other Location' option",
    )
    location_details: Optional[str] = None
    start_datetime: datetime
    end_datetime: datetime
    # Owner decision, 2026-12-17: the public is told ``start_datetime``; the
    # volunteers staffing the event are asked to arrive this much earlier.
    volunteer_setup_minutes: Optional[int] = Field(
        default=None,
        ge=0,
        le=MAX_VOLUNTEER_SETUP_MINUTES,
        description=(
            "Minutes before the start that volunteers are asked to arrive "
            "and set up. The volunteer signup sheet starts then."
        ),
    )
    requires_rsvp: bool = Field(default=False)
    rsvp_deadline: Optional[datetime] = None
    max_attendees: Optional[int] = Field(default=None, ge=1, le=INT32_MAX)
    allowed_rsvp_statuses: Optional[List[str]] = Field(
        default=None,
        description="Allowed RSVP statuses. Defaults to ['going', 'not_going']",
    )
    is_mandatory: bool = Field(default=False)
    mandatory_membership_types: Optional[List[str]] = Field(
        default=None,
        description="Membership tier IDs required to attend; null means all member types",
    )
    allow_guests: bool = Field(default=False)
    ask_dietary_restrictions: bool = Field(default=False)
    attendee_visibility: Optional[str] = Field(
        default=None,
        max_length=20,
        description=(
            "Who may see the attendee list: 'members' or 'managers'. "
            "Null inherits the organization's events default."
        ),
    )
    send_reminders: bool = Field(default=True)
    reminder_target: str = Field(default="going", pattern="^(going|all|none)$")
    reminder_schedule: List[int] = Field(
        default=[24],
        description=(
            "Hours before event to send reminders"
            " (e.g. [168, 24] for 1 week + 1 day)"
        ),
    )
    check_in_window_type: Optional[str] = Field(
        default="flexible", description="Check-in window type: flexible, strict, window"
    )
    check_in_minutes_before: Optional[int] = Field(
        default=60,
        ge=0,
        le=MAX_CHECK_IN_MARGIN_MINUTES,
        description="Minutes before event start to allow check-in",
    )
    check_in_minutes_after: Optional[int] = Field(
        default=15,
        ge=0,
        le=MAX_CHECK_IN_MARGIN_MINUTES,
        description="For 'window' type: minutes after event start",
    )
    require_checkout: bool = Field(
        default=False, description="Require manual check-out"
    )
    allow_guest_check_in: bool = Field(
        default=False,
        description=(
            "Show a guest QR code on room displays so non-members can record "
            "their attendance without an account"
        ),
    )
    guest_check_in_creates_prospect: bool = Field(
        default=False,
        description=(
            "Also open a prospective-member record for each guest who "
            "supplies an email address"
        ),
    )
    custom_category: Optional[str] = Field(
        None,
        max_length=100,
        description="Organization-defined custom event category",
    )
    custom_fields: Optional[Dict[str, Any]] = None
    # Dict[str, Any], not Dict[str, str]: the upload handler writes `file_size`
    # as an int and `description` as None, so the narrower type made every
    # EventResponse for an event with an attachment a 500 — the upload itself
    # returns 201 (its own response is Dict[str, Any]), and from then on the
    # detail page, the edit form, publish, duplicate and cancel all fail, with
    # deleting the attachment the only way back.
    attachments: Optional[List[Dict[str, Any]]] = None
    is_draft: bool = False
    # Restricted audience (owner decisions, 2026-12-19): seen only by the
    # audience below, the organizers and events.manage holders. See
    # app/core/event_audience.py.
    is_restricted: bool = False
    attendance_mode: str = Field(
        default=AttendanceMode.IN_PERSON.value,
        description="in_person, virtual (no room is booked) or hybrid",
    )
    virtual_meeting_url: Optional[str] = Field(None, max_length=500)
    minutes_publish_target: str = Field(
        default=MinutesPublishTarget.NONE.value,
        description=(
            "Who besides the audience reads a restricted meeting's published "
            "minutes: none, library, public or both"
        ),
    )

    @field_validator("start_datetime", "end_datetime", "rsvp_deadline")
    @classmethod
    def _normalize_utc(cls, v: Optional[datetime]) -> Optional[datetime]:
        # Stored in DATETIME columns, which keep no offset; see as_utc.
        return as_utc(v)


class _AudienceRequest(BaseModel):
    """Who a restricted event is for, as a create or edit sends it.

    Positions are live: whoever holds one when the event is read is in the
    audience. Added and removed members belong to the one date they are
    saved on. On an edit, an omitted list is left alone and a list, empty
    included, replaces what is stored.
    """

    audience_position_ids: AudienceIds = Field(None, max_length=MAX_AUDIENCE_ENTRIES)
    audience_added_member_ids: AudienceIds = Field(
        None, max_length=MAX_AUDIENCE_ENTRIES
    )
    audience_removed_member_ids: AudienceIds = Field(
        None, max_length=MAX_AUDIENCE_ENTRIES
    )

    _distinct = field_validator(
        "audience_position_ids",
        "audience_added_member_ids",
        "audience_removed_member_ids",
    )(_distinct_ids)

    @model_validator(mode="after")
    def _added_or_removed(self) -> "_AudienceRequest":
        added = set(self.audience_added_member_ids or [])
        removed = set(self.audience_removed_member_ids or [])
        if added & removed:
            raise ValueError(
                "A member cannot be both added to and removed from an event"
            )
        return self


class EventCreate(_AudienceRequest, EventBase):
    """Schema for creating a new event"""

    # Request-only: EventResponse inherits EventBase, and a stored schedule from
    # before the 30-day limit must still serialize.
    reminder_schedule: List[ReminderLeadHours] = Field(
        default=[24],
        description=(
            "Hours before event to send reminders"
            " (e.g. [168, 24] for 1 week + 1 day)"
        ),
    )

    _check_event_type = field_validator("event_type")(
        _enum_check(_EVENT_TYPES, "event_type")
    )
    _check_check_in_window_type = field_validator("check_in_window_type")(
        _enum_check(_CHECKIN_WINDOW_TYPES, "check_in_window_type")
    )
    _check_attendee_visibility = field_validator("attendee_visibility")(
        _enum_check(_ATTENDEE_VISIBILITIES, "attendee_visibility")
    )
    _check_attendance_mode = field_validator("attendance_mode")(
        _enum_check(_ATTENDANCE_MODES, "attendance_mode")
    )
    _check_meeting_link = field_validator("virtual_meeting_url")(_meeting_link)
    _check_minutes_publish_target = field_validator("minutes_publish_target")(
        _enum_check(_MINUTES_PUBLISH_TARGETS, "minutes_publish_target")
    )

    @model_validator(mode="before")
    @classmethod
    def default_mandatory_reminder_target(cls, data):
        if (
            isinstance(data, dict)
            and data.get("is_mandatory")
            and "reminder_target" not in data
        ):
            return {**data, "reminder_target": "all"}
        return data

    # Training details for a Training event: picking any attaches a training
    # session to the new event in the same transaction. Not a column of the
    # event, so the service strips it before building the row.
    training_details: Optional[TrainingSessionAttach] = None

    # Who runs the event. Omitted, the organizer is the member creating it;
    # the alternate is optional. Changing either afterwards is a transfer
    # (POST /events/{id}/transfer), not an edit, so the people involved are
    # told and a recurring series can move as a whole.
    organizer_id: Optional[UUID] = None
    alternate_organizer_id: Optional[UUID] = None

    # The volunteer signup sheet to open with the event (owner request,
    # 2026-12-11): the roles the day needs, as POST /events/{id}/staffing
    # takes them. Outreach events only. A published event opens its sheet at
    # once; a draft keeps the roles and opens the sheet when it is published.
    staffing_roles: Optional[List[StaffingRoleNeed]] = Field(None, max_length=50)

    @model_validator(mode="after")
    def validate_dates(self) -> "EventCreate":
        if self.end_datetime <= self.start_datetime:
            raise ValueError("end_datetime must be after start_datetime")
        check_event_length(self.start_datetime, self.end_datetime)
        if self.requires_rsvp and self.rsvp_deadline is None:
            raise ValueError("rsvp_deadline is required when requires_rsvp is True")
        return self


class EventUpdate(_AudienceRequest):
    """Schema for updating an event"""

    _check_attendance_mode = field_validator("attendance_mode")(
        _enum_check(_ATTENDANCE_MODES, "attendance_mode")
    )
    _check_meeting_link = field_validator("virtual_meeting_url")(_meeting_link)
    _check_minutes_publish_target = field_validator("minutes_publish_target")(
        _enum_check(_MINUTES_PUBLISH_TARGETS, "minutes_publish_target")
    )

    _check_event_type = field_validator("event_type")(
        _enum_check(_EVENT_TYPES, "event_type")
    )
    _check_check_in_window_type = field_validator("check_in_window_type")(
        _enum_check(_CHECKIN_WINDOW_TYPES, "check_in_window_type")
    )
    _check_attendee_visibility = field_validator("attendee_visibility")(
        _enum_check(_ATTENDEE_VISIBILITIES, "attendee_visibility")
    )

    title: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    event_type: Optional[str] = None
    location_id: Optional[UUID] = Field(
        None, description="FK to Location table for predefined locations"
    )
    location: Optional[str] = Field(
        None,
        max_length=300,
        description="Free-text location for 'Other Location' option",
    )
    location_details: Optional[str] = None
    start_datetime: Optional[datetime] = None
    end_datetime: Optional[datetime] = None
    requires_rsvp: Optional[bool] = None
    rsvp_deadline: Optional[datetime] = None
    max_attendees: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    allowed_rsvp_statuses: Optional[List[str]] = None
    is_mandatory: Optional[bool] = None
    mandatory_membership_types: Optional[List[str]] = None
    allow_guests: Optional[bool] = None
    ask_dietary_restrictions: Optional[bool] = None
    # An explicit null here means "go back to inheriting the org default" — a
    # real value the organizer can choose, not an omission. The frontend must
    # send it rather than dropping the key, and apply_updates writes it.
    attendee_visibility: Optional[str] = Field(None, max_length=20)
    send_reminders: Optional[bool] = None
    reminder_target: Optional[str] = Field(None, pattern="^(going|all|none)$")
    reminder_schedule: Optional[List[ReminderLeadHours]] = None
    check_in_window_type: Optional[str] = None
    check_in_minutes_before: Optional[int] = Field(
        None, ge=0, le=MAX_CHECK_IN_MARGIN_MINUTES
    )
    check_in_minutes_after: Optional[int] = Field(
        None, ge=0, le=MAX_CHECK_IN_MARGIN_MINUTES
    )
    # Omitted leaves it alone; null or 0 clears it. Changing it moves the
    # event's volunteer signup sheet, as changing the start does.
    volunteer_setup_minutes: Optional[int] = Field(
        None, ge=0, le=MAX_VOLUNTEER_SETUP_MINUTES
    )
    require_checkout: Optional[bool] = None
    allow_guest_check_in: Optional[bool] = None
    guest_check_in_creates_prospect: Optional[bool] = None
    custom_category: Optional[str] = Field(
        None,
        max_length=100,
        description="Organization-defined custom event category",
    )
    custom_fields: Optional[Dict[str, Any]] = None
    # See EventBase.attachments: an uploaded attachment carries an int
    # file_size and a null description, so a PATCH that echoes back what a
    # GET returned would 422 on the narrower type.
    attachments: Optional[List[Dict[str, Any]]] = None
    is_draft: Optional[bool] = None
    is_restricted: Optional[bool] = None
    attendance_mode: Optional[str] = None
    # Null or blank clears the link.
    virtual_meeting_url: Optional[str] = Field(None, max_length=500)
    minutes_publish_target: Optional[str] = None
    # The event's training session, edited with the event in one save. Left
    # out, the session is untouched; see TrainingSessionDetailsUpdate for what
    # each field's null means. A Training event with no session gets one only
    # when something here differs from what a session-less event credits.
    training_details: Optional[TrainingSessionDetailsUpdate] = None

    @field_validator("start_datetime", "end_datetime", "rsvp_deadline")
    @classmethod
    def _normalize_utc(cls, v: Optional[datetime]) -> Optional[datetime]:
        # Stored in DATETIME columns, which keep no offset; see as_utc.
        return as_utc(v)

    @model_validator(mode="after")
    def validate_dates(self) -> "EventUpdate":
        if self.start_datetime and self.end_datetime:
            if self.end_datetime <= self.start_datetime:
                raise ValueError("end_datetime must be after start_datetime")
            check_event_length(self.start_datetime, self.end_datetime)
        return self


# Stripped before it is measured: ten spaces are not a reason, and members are
# sent it word for word.
ChangeReason = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=10, max_length=500)
]


class EventCancel(BaseModel):
    """Schema for cancelling an event"""

    cancellation_reason: ChangeReason
    send_notifications: bool = Field(
        default=False, description="Send cancellation notifications to RSVPs"
    )


class EventPostpone(BaseModel):
    """Schema for postponing an event to a new time (workflow review W80-11).

    Unlike an edit of the schedule, a postponement clears the check-ins the
    event already holds: a tap at the original slot must never be credited as
    attendance at the new one.
    """

    new_start_datetime: datetime
    new_end_datetime: datetime
    reason: ChangeReason
    send_notifications: bool = Field(
        default=True,
        description="Tell members who RSVP'd Going or Maybe, in-app and by email",
    )

    @field_validator("new_start_datetime", "new_end_datetime")
    @classmethod
    def _normalize_utc(cls, v: datetime) -> datetime:
        # Stored in DATETIME columns and compared by the service; see as_utc.
        return as_utc(v)

    @model_validator(mode="after")
    def _ends_after_start(self) -> "EventPostpone":
        if self.new_end_datetime <= self.new_start_datetime:
            raise ValueError("The new end must be after the new start")
        check_event_length(self.new_start_datetime, self.new_end_datetime)
        return self


class EventTransferRequest(BaseModel):
    """Hand an event to a new organizer and alternate.

    ``scope`` "future" carries the handover to every upcoming occurrence of a
    recurring series (and its parent); past occurrences keep their organizer.
    On a one-off event the two scopes are the same.
    """

    organizer_id: UUID
    # Explicit null clears the alternate; omitted means the same.
    alternate_organizer_id: Optional[UUID] = None
    scope: str = Field("this", pattern="^(this|future)$")


class EventTransferResponse(BaseModel):
    updated_count: int
    organizer_id: UUID
    alternate_organizer_id: Optional[UUID] = None


class UserRSVPSummary(UTCResponseBase):
    """The calling member's own RSVP, echoed back on the event detail response.

    Exists so the RSVP modal can open prefilled. Before this, "Update RSVP"
    reset to defaults every time, which quietly discarded whatever the member
    had typed — and, once guests began consuming capacity, silently released
    the seats their guests were holding.

    Carries the caller's own record, but deliberately NOT their
    ``dietary_restrictions`` or ``accessibility_needs``. Those are
    accommodation data, and ``GET /events/{id}`` is a cacheable response — the
    frontend keeps GETs in an in-memory stale-while-revalidate cache, and
    nothing excludes ordinary event detail from it. Putting them here turned
    the app's most-visited endpoint into a PHI-bearing one.

    Their absence costs only that those two boxes start empty when the modal
    reopens, which is what happened before prefill existed. ``guest_count`` is
    the field prefill was actually for: without it a member editing a note
    silently released the seats their guests were holding.

    If these are ever needed on screen, they belong behind an endpoint listed
    in ``UNCACHEABLE_PREFIXES`` — not here.
    """

    status: str
    guest_count: int = 0
    notes: Optional[str] = None

    model_config = _response_config


class EventVolunteerRole(BaseModel):
    """One role on an outreach signup sheet and how full it is."""

    role: str
    label: str
    total: int
    filled: int
    remaining: int
    essential: bool = True
    # How many of ``total`` the day cannot run without; 0 for an optional role.
    required: Optional[int] = None


class EventVolunteerSignup(BaseModel):
    """An outreach event's signup sheet, as a member signing up sees it."""

    shift_id: str
    roles: List[EventVolunteerRole]
    # The caller's own role when they hold a seat on the sheet.
    signed_up: bool = False
    my_role_label: Optional[str] = None


class EventVolunteerSeat(BaseModel):
    """One seat on an outreach signup sheet, held or open."""

    role: str
    label: str
    # Who holds it; None for an open seat.
    member_name: Optional[str] = None
    is_me: bool = False
    essential: bool = True


class EventVolunteerWaiting(BaseModel):
    """One member waiting for a role on a full signup sheet."""

    role: str
    label: str
    member_name: str
    is_me: bool = False


class EventVolunteerWaitableRole(BaseModel):
    """A role a member can join the waiting list for right now."""

    role: str
    label: str


class EventVolunteerSeatBoard(BaseModel):
    """An outreach event's signup sheet seat by seat, as the shift crew board shows one."""

    shift_id: str
    seats: List[EventVolunteerSeat]
    signed_up: bool = False
    my_role_label: Optional[str] = None
    # The waiting list (2026-12-12), first in line first, and the roles a
    # member can join it for: full ones and ones already waited for, and none
    # once member signups have closed. Decided here, not on the screen
    # (pitfall #29).
    waitlist: List[EventVolunteerWaiting] = Field(default_factory=list)
    waitable_roles: List[EventVolunteerWaitableRole] = Field(default_factory=list)
    # Why a member can no longer take an open seat themselves, or None. The
    # signup itself is refused with the same words.
    signup_closed_reason: Optional[str] = None


class EventResponse(EventBase, UTCResponseBase):
    """Schema for event response"""

    id: UUID
    organization_id: UUID
    actual_start_time: Optional[datetime] = None
    actual_end_time: Optional[datetime] = None
    is_draft: bool = False
    is_cancelled: bool = False
    # As on EventListItem: a session-attendance requirement counts this event.
    counts_toward_attendance: bool = False
    cancellation_reason: Optional[str] = None
    cancelled_at: Optional[datetime] = None
    postponed_at: Optional[datetime] = None
    postponed_from_start: Optional[datetime] = None
    postponement_reason: Optional[str] = None
    # Attendance lock. The UI reads attendance_finalized_at to decide which
    # actions to offer at all; the name is resolved for display because rows
    # backfilled from the pre-column marker have no actor recorded.
    attendance_finalized_at: Optional[datetime] = None
    attendance_finalized_by: Optional[UUID] = None
    attendance_finalized_by_name: Optional[str] = None
    created_by: Optional[UUID] = None
    # Who organized the event, resolved for display. Closing an event and
    # correcting its check-ins are the same grant in code but different jobs in
    # a department, so whoever is about to finalize needs to know whose event it
    # is. Resolved on the detail endpoint only, and only for a caller holding
    # events.manage — None on every other response, for a creator outside the
    # caller's organization, and for rows predating the column.
    created_by_name: Optional[str] = None
    # Who runs the event and their stand-in. The names are resolved on the
    # detail endpoint for a caller who may hand the event over — its organizer,
    # its alternate or an events manager — and are None for everyone else.
    organizer_id: Optional[UUID] = None
    alternate_organizer_id: Optional[UUID] = None
    organizer_name: Optional[str] = None
    alternate_organizer_name: Optional[str] = None
    # Decided here, not in the client (CLAUDE.md #29): may this caller decide
    # the event's attendance requests and transfer it. Detail endpoint only.
    can_manage_organizers: bool = False
    # May this caller see and decide the event's attendance requests: the
    # above, plus a fallback position holder a request was sent to, who may
    # hold no events.manage. Detail endpoint only.
    can_review_attendance_requests: bool = False
    # How this caller may use the attendance tools, or None: "events_manager"
    # (any event), "training_manager" (a Training event) or "organizer" (the
    # organizer pair, who may not write their own row). Detail endpoint only.
    attendance_access: Optional[
        Literal["events_manager", "training_manager", "organizer"]
    ] = None
    # False for an organizer on a Training event: times and credited hours
    # there are a training manager's or an event manager's to correct.
    can_correct_attendance_times: bool = False
    # Edit the event and close its attendance (Finalize, End Event, Record
    # Times): events.manage, or training.manage on a Training event. Detail
    # endpoint only.
    can_edit_event: bool = False
    # Reopen finalized attendance: events.reopen_attendance, or training.manage
    # on a Training event. Detail endpoint only.
    can_reopen_attendance: bool = False
    # Guests a coordinator counted, for an outreach event nobody signed in at.
    guest_headcount: Optional[int] = None
    # May this caller record that count: events.manage, on an outreach event
    # (outreach_event_clause) that has started and is not cancelled — the
    # checks the save applies. Detail endpoint only.
    can_record_guest_headcount: bool = False
    # What happened at an outreach event, recorded when it closes.
    outreach_outcome_note: Optional[str] = None
    outreach_apparatus_ids: Optional[List[str]] = None
    outreach_materials: Optional[List[Dict[str, Any]]] = None
    outreach_photos: Optional[str] = None
    # May this caller see and open the event's volunteer signup sheet:
    # events.manage, on an outreach event that is not cancelled. Detail
    # endpoint only (owner decision, 2026-11-20).
    can_staff_event: bool = False
    # May this caller record CRR activities on it and see the event's list:
    # crr.record or events.manage, on an outreach event that is not cancelled
    # (owner decisions, 2026-11-22). Detail endpoint only.
    can_record_crr: bool = False
    # The event's live volunteer signup sheet as any member sees it, so they
    # can sign up from the event page. Detail endpoint only; None when there is
    # no sheet. Carries no other volunteer's name: that list stays behind
    # events.manage on GET /events/{id}/staffing.
    volunteer_signup: Optional[EventVolunteerSignup] = None
    updated_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime

    # Recurrence fields
    is_recurring: bool = False
    recurrence_pattern: Optional[str] = None
    recurrence_end_date: Optional[datetime] = None
    recurrence_custom_days: Optional[List[int]] = None
    recurrence_weekday: Optional[int] = None
    recurrence_week_ordinal: Optional[int] = None
    recurrence_month: Optional[int] = None
    recurrence_exceptions: Optional[List[str]] = None
    rolling_recurrence: bool = False
    recurrence_parent_id: Optional[UUID] = None
    template_id: Optional[UUID] = None

    # Additional computed fields
    rsvp_count: Optional[int] = None
    going_count: Optional[int] = None
    not_going_count: Optional[int] = None
    maybe_count: Optional[int] = None
    user_rsvp_status: Optional[str] = None  # Current user's RSVP status
    # The caller's seat on this apparatus night, as "Officer on E-1". Holding
    # one answers the RSVP (AP2-24), so the page shows it in place of asking.
    user_crew_seat: Optional[str] = None
    # The caller is on leave for this training session or business meeting
    # (event_leave): shown "On leave", not asked to RSVP. Derived, never
    # stored (owner decision 2026-12-01).
    user_on_leave: bool = False
    # The caller sees this private meeting without being in its audience
    # (an events manager), so they answer no RSVP on it.
    user_outside_audience: bool = False
    location_name: Optional[str] = None  # Name of the location if location_id is set
    # The picked location's street address, for directions: its name ("Station 1")
    # finds any station anywhere. None when no address is recorded.
    location_address: Optional[str] = None

    # Waitlist standing for the calling member. Both are per-request rather
    # than per-event, so they are supplied by the endpoint, not read off the
    # model. Position is 1-based over responded_at ascending — the same order
    # promote_from_waitlist actually promotes in.
    waitlist_count: Optional[int] = None
    user_waitlist_position: Optional[int] = None
    # True when the caller is waitlisted with a party larger than the event
    # holds, so promotion will never reach them. They get no position, and the
    # UI must say why rather than promising a spot that cannot open.
    user_waitlist_exceeds_capacity: bool = False
    # Waiting with guests on an event that no longer takes them: the member is
    # passed over until they change their response (EV2-80).
    user_waitlist_held_for_guests: bool = False
    # Seats taken (sum of 1 + guest_count over going RSVPs). See EventListItem.
    occupied_seats: Optional[int] = None

    # The caller's own RSVP in full, so "Update RSVP" can open prefilled
    # instead of blank. Their own record, so the accommodation fields are fine
    # here — this is not the roster other members see.
    user_rsvp: Optional["UserRSVPSummary"] = None

    # When self check-in stops being accepted, derived by
    # EventService._get_check_in_window exactly as on EventListItem. The detail
    # screen hides the check-in QR code past this point; it is not the
    # scheduled end, because a "window" event keeps accepting check-ins for
    # check_in_minutes_after beyond it.
    check_in_closes_at: Optional[datetime] = None
    # The rest of the list card's derived fields, so the detail screen answers
    # the same questions from the same rules instead of a second copy of them:
    # is check-in open, has this member checked in, and what will it credit.
    # The window is set wherever the builder runs; the rest are per-caller and
    # filled by the detail endpoint only.
    check_in_opens_at: Optional[datetime] = None
    user_attended: bool = False
    user_checked_out: bool = False
    credited_hours: Optional[float] = None
    hour_category_label: Optional[str] = None
    # Whether GET /{id}/attendees will answer this caller, decided by the same
    # rule that endpoint enforces. Without it the page asked and took a 403 on
    # every visit to an event whose roster is not shared with members.
    can_view_attendees: bool = False
    # Who a restricted event is for. Filled where the audience was loaded
    # (the detail, create and edit responses); every caller who receives the
    # event is in its audience, so none of this reaches an outsider.
    audience_position_ids: List[UUID] = Field(default_factory=list)
    audience_added_member_ids: List[UUID] = Field(default_factory=list)
    audience_removed_member_ids: List[UUID] = Field(default_factory=list)

    model_config = _response_config


class EventListItem(UTCResponseBase):
    """Schema for event list items"""

    id: UUID
    title: str
    description: Optional[str] = None
    event_type: str
    custom_category: Optional[str] = None
    start_datetime: datetime
    end_datetime: datetime
    location_id: Optional[UUID] = None
    location: Optional[str] = None
    location_name: Optional[str] = None  # Resolved location name if location_id is set
    requires_rsvp: bool
    is_mandatory: bool
    mandatory_membership_types: Optional[List[str]] = None
    is_draft: bool = False
    # So the calendar can mark a meeting only its audience sees.
    is_restricted: bool = False
    attendance_mode: str = AttendanceMode.IN_PERSON.value
    is_cancelled: bool
    # The start before the first postponement, for the list's "Postponed"
    # badge; None for an event never postponed.
    postponed_from_start: Optional[datetime] = None
    is_recurring: bool = False
    recurrence_parent_id: Optional[UUID] = None
    # The attendance lock, so a series edit can say which earlier occurrence
    # is finalized without fetching each one.
    attendance_finalized_at: Optional[datetime] = None
    rsvp_count: Optional[int] = None
    going_count: Optional[int] = None
    # How many are waiting, for the "N waiting" line on a waitlisted card.
    # Position is not here on purpose — ranking per row needs a window
    # function, and the card already knows *that* the member is waitlisted
    # from user_rsvp_status. Position lives on the detail response.
    waitlist_count: Optional[int] = None
    # Seats taken, not members going: a member with two guests fills three.
    # Capacity UI must use this against max_attendees; going_count remains the
    # people count.
    occupied_seats: Optional[int] = None
    # Which responses this event accepts. The list surfaces RSVP controls now,
    # and without this they were hardcoded to Going/Not Going — so an event
    # configured for "maybe" only rendered a button the API always rejected.
    allowed_rsvp_statuses: Optional[List[str]] = None
    user_rsvp_status: Optional[str] = None
    # The caller is on leave for this training session or business meeting
    # (event_leave): shown "On leave", not asked to RSVP. Derived, never
    # stored (owner decision 2026-12-01).
    user_on_leave: bool = False
    # The caller sees this private meeting without being in its audience
    # (an events manager), so they answer no RSVP on it.
    user_outside_audience: bool = False
    # The event's training session counts toward a session-attendance
    # requirement: members it grades are charged with attending it.
    counts_toward_attendance: bool = False
    # Seats still open on the event's live volunteer signup sheet, for the
    # list's "Volunteers needed" badge. None when the event has no live sheet,
    # the sheet is full, or the event is a draft, cancelled or over.
    volunteer_seats_open: Optional[int] = None
    # Where the event came from: "imported" (a historical import wrote it)
    # or "logbook", and the label to show (app/services/import_provenance.py).
    # None where a response does not work it out.
    source: Optional[str] = None
    source_label: Optional[str] = None

    # Fields the member-facing list needs to tell an urgent event from a
    # routine one without a per-card round trip. The check-in window is
    # derived (EventService._get_check_in_window), not stored, and
    # credited_hours is the *scheduled* duration credited by the org's active
    # event-hour mappings — the real credit is the attended duration, settled
    # at check-out.
    rsvp_deadline: Optional[datetime] = None
    max_attendees: Optional[int] = None
    check_in_opens_at: Optional[datetime] = None
    check_in_closes_at: Optional[datetime] = None
    user_attended: bool = False
    credited_hours: Optional[float] = None
    hour_category_label: Optional[str] = None

    model_config = _response_config


# RSVP Schemas


class RSVPBase(BaseModel):
    """Base RSVP schema"""

    status: str = Field(..., description="RSVP status: going, not_going, maybe")
    guest_count: int = Field(default=0, ge=0, le=10)
    notes: Optional[str] = Field(None, max_length=500)
    dietary_restrictions: Optional[str] = Field(None, max_length=500)
    accessibility_needs: Optional[str] = Field(None, max_length=500)


class RSVPCreate(RSVPBase):
    """Schema for creating/updating an RSVP"""

    _check_status = field_validator("status")(_enum_check(_RSVP_STATUSES, "status"))


class RSVPResponse(RSVPBase, UTCResponseBase):
    """Schema for RSVP response"""

    id: UUID
    event_id: UUID
    user_id: UUID
    responded_at: datetime
    updated_at: datetime
    checked_in: bool = False
    checked_in_at: Optional[datetime] = None
    checked_out_at: Optional[datetime] = None
    # Checked in after the event filled up: present and credited, and not
    # counted against max_attendees.
    present_without_seat: bool = False

    dietary_restrictions: Optional[str] = None
    accessibility_needs: Optional[str] = None

    # User details (populated by service)
    user_name: Optional[str] = None
    user_email: Optional[str] = None
    # Where the check-in came from, as on EventListItem. The roster listing
    # fills it; None elsewhere.
    source: Optional[str] = None
    source_label: Optional[str] = None
    # The member's latest request to be excused from this event: pending,
    # approved, denied or expired; None when they have not asked. Only the
    # roster listing fills it, and never with the reason, which is for the
    # member and the officers who decide requests (owner decision 2026-12-05).
    excuse_request_status: Optional[str] = None

    # Attendance duration (populated when event has actual times)
    attendance_duration_minutes: Optional[int] = None

    # Minutes this member's self check-in preceded the scheduled start, or None
    # when it did not. Their credited time starts at the scheduled start either
    # way; this is what an organizer looks at to decide whether it should.
    early_check_in_minutes: Optional[int] = None

    # When this member's attendance is credited from: the override if a
    # manager set one, otherwise the tap clamped forward to the scheduled
    # start. The Edit Times dialog pre-fills it, so saving that dialog
    # unchanged cannot turn an early tap into an unclamped override. Only the
    # roster listing reports it; None elsewhere.
    credited_check_in_at: Optional[datetime] = None
    # The other end: the override if one is set, otherwise the member's
    # check-out clamped back to the event's end, for the same dialog and the
    # same reason. Only the roster listing reports it; None elsewhere.
    credited_check_out_at: Optional[datetime] = None
    # Minutes the member has been corrected or measured to, as finalize will
    # credit them (``EventService.measured_minutes``); None while nothing is
    # measured yet. Only the roster listing reports it; None elsewhere.
    credited_duration_minutes: Optional[int] = None

    # Override fields (for manager adjustments)
    override_check_in_at: Optional[datetime] = None
    override_check_out_at: Optional[datetime] = None
    override_duration_minutes: Optional[int] = None
    overridden_by: Optional[UUID] = None
    overridden_at: Optional[datetime] = None

    model_config = _response_config


class EventAttendeeResponse(UTCResponseBase):
    """One row of the going-only roster an ordinary member may see.

    Deliberately NOT built on ``RSVPBase``/``RSVPResponse``. Those carry
    ``user_email``, ``notes``, ``dietary_restrictions``,
    ``accessibility_needs``, ``guest_count`` and the whole check-in and
    override block — contact details, medical/accommodation information and
    attendance performance that belong to the organizer view alone. Inheriting
    from them to save a few lines is exactly how those fields would reach every
    member in the department, so this schema is a flat, explicit allowlist and
    must stay one.
    """

    user_id: UUID
    user_name: Optional[str] = None
    status: str

    model_config = _response_config


class CheckInRequest(BaseModel):
    """Schema for checking in an attendee"""

    user_id: UUID


class SelfCheckInRequest(BaseModel):
    """Schema for self check-in/check-out via QR code"""

    is_checkout: bool = Field(default=False, description="Set to true for check-out")
    check_in_pass: Optional[str] = Field(
        default=None,
        max_length=64,
        description=(
            "Required to check in: the `check_in_pass` that "
            "`GET /events/{id}/qr-check-in-data` returned for a scanned code. "
            "Not needed to check out."
        ),
    )


class ManagerAddAttendee(BaseModel):
    """Schema for a manager adding someone to an event"""

    _check_status = field_validator("status")(_enum_check(_RSVP_STATUSES, "status"))

    user_id: UUID
    status: str = Field(
        default="going", description="RSVP status: going, not_going, maybe"
    )
    checked_in: bool = Field(
        default=False, description="Mark as checked in immediately"
    )
    notes: Optional[str] = Field(None, max_length=500)


class BulkAddAttendees(BaseModel):
    """Schema for bulk-adding multiple attendees to an event"""

    _check_status = field_validator("status")(_enum_check(_RSVP_STATUSES, "status"))

    user_ids: List[UUID] = Field(..., max_length=200)
    status: str = Field(
        default="going", description="RSVP status: going, not_going, maybe"
    )

    @field_validator("user_ids")
    @classmethod
    def _each_member_once(cls, user_ids: List[UUID]) -> List[UUID]:
        # A member listed twice was set twice. The second pass found them no
        # longer Going and reported no seat freed, so nothing was filled
        # from the waitlist, and the count of members added was one too many.
        return list(dict.fromkeys(user_ids))


class RSVPOverride(BaseModel):
    """Schema for manager overriding attendance details"""

    override_check_in_at: Optional[datetime] = Field(
        None, description="Override check-in time"
    )
    override_check_out_at: Optional[datetime] = Field(
        None, description="Override check-out time"
    )
    override_duration_minutes: Optional[int] = Field(
        None,
        ge=0,
        description="Override total attendance duration in minutes",
        le=INT32_MAX,
    )
    confirm_outside_event: bool = Field(
        False,
        description=(
            "The officer has confirmed times that are off the event's day or "
            "longer than the event"
        ),
    )
    add_member: bool = Field(
        False,
        description=(
            "Record a member who may not have answered: they are added and "
            "their times saved together, or neither is"
        ),
    )

    @model_validator(mode="after")
    def _an_added_member_was_there(self) -> "RSVPOverride":
        if self.add_member and self.override_check_in_at is None:
            raise ValueError("Enter when the member arrived")
        return self

    @field_validator("override_check_in_at", "override_check_out_at")
    @classmethod
    def _normalize_utc(cls, v: Optional[datetime]) -> Optional[datetime]:
        # Stored in DATETIME columns and compared by the service; see as_utc.
        return as_utc(v)


#: A ceiling no real outreach event reaches, so a mistyped extra digit is
#: refused rather than reported as reach.
MAX_GUEST_HEADCOUNT = 100_000


class GuestHeadcountUpdate(BaseModel):
    """Set, or clear with null, the guests counted at an outreach event."""

    guest_headcount: Optional[int] = Field(None, ge=0, le=MAX_GUEST_HEADCOUNT)


class OutreachMaterial(BaseModel):
    """Something handed out at an outreach event, and how many."""

    item: str = Field(..., min_length=1, max_length=100)
    quantity: int = Field(..., ge=1, le=100000)


class OutreachCloseoutUpdate(BaseModel):
    """What happened at an outreach event (owner decision, 2026-11-20).

    Replaces what was recorded: every field the close-out form owns is sent on
    every save, and an empty or null value clears it.
    """

    outcome_note: Optional[str] = Field(None, max_length=5000)
    apparatus_ids: List[str] = Field(default_factory=list, max_length=50)
    materials: List[OutreachMaterial] = Field(default_factory=list, max_length=50)
    photos: Optional[Literal["none", "consented", "not_consented"]] = None


class RecordActualTimes(BaseModel):
    """Schema for recording actual event start/end times"""

    actual_start_time: Optional[datetime] = Field(
        None, description="When the event actually started"
    )
    actual_end_time: Optional[datetime] = Field(
        None, description="When the event actually ended"
    )

    @field_validator("actual_start_time", "actual_end_time")
    @classmethod
    def _normalize_utc(cls, v: Optional[datetime]) -> Optional[datetime]:
        # Stored in DATETIME columns and compared by the service; see as_utc.
        return as_utc(v)


class QRCheckInData(BaseModel):
    """Schema for QR code check-in data"""

    event_id: str
    event_name: str
    event_type: Optional[str] = None
    event_description: Optional[str] = None  # Event description for display
    start_datetime: str
    end_datetime: str
    actual_end_time: Optional[str] = None
    check_in_start: str
    check_in_end: str
    is_valid: bool
    # `is_valid` is the strict on-time window (also used for the "Check-in
    # Not Available" time-range display); `can_check_in` is what a tap would
    # actually be allowed to do, including the Flexible/Window one-hour early
    # grace `_validate_check_in_window` admits with a notice. They diverge
    # only in that early-arrival window — without this field the UI had no
    # way to tell the two apart and hid the Check In button for exactly the
    # case the backend was built to admit.
    can_check_in: bool
    # Past the recorded or scheduled end: a check-out is refused (EV2-9).
    has_ended: bool = False
    location: Optional[str] = None
    location_id: Optional[str] = None
    location_name: Optional[str] = None
    require_checkout: bool = Field(
        default=False, description="Whether this event requires checkout"
    )
    timezone: Optional[str] = Field(
        default=None, description="Organization IANA timezone for display"
    )
    allow_guest_check_in: bool = Field(
        default=False,
        description="Whether non-members may self-record attendance",
    )
    records_training: bool = Field(
        default=False,
        description=(
            "Whether attendance at this event is credited to members' training "
            "records — every Training event, when its attendance is finalized"
        ),
    )
    training_requires_approval: bool = Field(
        default=False,
        description=(
            "Whether that credit waits for a training officer's approval after "
            "attendance is finalized"
        ),
    )

    # EV2-10. The first two are shown only to people running the event (and the
    # code on a room's public kiosk); the pass only for a code that was good.
    check_in_code: Optional[str] = Field(
        default=None,
        description="The code to put in the displayed QR code; changes every minute",
    )
    nfc_tag_key: Optional[str] = Field(
        default=None, description="The lasting code to write on this event's NFC tag"
    )
    check_in_pass: Optional[str] = Field(
        default=None,
        description="Lets this member check in for 15 minutes after a good scan",
    )

    # The scanning member's own record, so the page can offer check-out to
    # someone who is already checked in. Both are None for a member who has not
    # checked in, and the checkout time stays None until they leave.
    user_checked_in_at: Optional[str] = None
    user_checked_out_at: Optional[str] = None


# A name must contain at least one character that is neither whitespace nor a
# control code. Spelled as an explicit negated class rather than ``\S`` because
# the validator below rejects names that ``str.strip()`` empties, and Python
# treats more code points as whitespace than JSON Schema's ``\s`` does —
# U+001C-001F and U+0085 among them. While the schema was the looser of the two,
# it advertised a lone U+001D as a valid name and the endpoint answered 422,
# which is the contract breach the API suite reports as rejected-valid-data.
# Every code point matching this class survives ``strip()``, so schema-valid
# input can no longer reach the blank branch.
NAME_HAS_CONTENT = (
    r"[^\s\x00-\x20\x7f-\xa0"
    r"\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]"
)


class GuestCheckInRequest(BaseModel):
    """Schema for an unauthenticated guest recording their own attendance.

    Deliberately narrow: a walk-in at an interest night should be asked for the
    minimum needed to follow up, not a membership application. Anything richer
    belongs on the real application form the follow-up email links to.
    """

    # `pattern` carries what _strip_name enforces into the published schema —
    # min_length=1 alone declares "\n" valid. NAME_HAS_CONTENT is unanchored,
    # so " Mary Anne " still passes and is stripped; only names that strip()
    # would empty are refused, and (unlike ``\S``) it refuses them under both
    # Python's and JSON Schema's whitespace definitions.
    first_name: str = Field(..., min_length=1, max_length=100, pattern=NAME_HAS_CONTENT)
    last_name: str = Field(..., min_length=1, max_length=100, pattern=NAME_HAS_CONTENT)
    email: Optional[EmailStr] = None
    phone: Optional[str] = Field(default=None, max_length=50)
    organization_name: Optional[str] = Field(default=None, max_length=255)
    interest_reason: Optional[str] = Field(default=None, max_length=2000)
    # Honeypot: real browsers leave it empty because the field is hidden. Named
    # to look attractive to a form-filling bot, matching the public forms API.
    hp_website: Optional[str] = Field(default=None, max_length=255)

    @field_validator("first_name", "last_name")
    @classmethod
    def _strip_name(cls, v: str) -> str:
        stripped = v.strip()
        if not stripped:
            raise ValueError("Name cannot be blank")
        return stripped


class GuestLookupRequest(BaseModel):
    """Email a returning prospect types at the kiosk to be recognised."""

    email: EmailStr
    # Honeypot, as on GuestCheckInRequest.
    hp_website: Optional[str] = Field(default=None, max_length=255)


class GuestLookupResponse(BaseModel):
    """What the kiosk may say about an email typed into it.

    The page is public, so this carries as little as recognition needs: a
    prospect is named by first name and last initial only, and a member
    account answers 'not_found', exactly as an unknown address does.
    """

    status: str = Field(description="'prospect' or 'not_found'")
    display_name: Optional[str] = Field(
        default=None, description="First name and last initial, for 'prospect'"
    )
    confirm_token: Optional[str] = Field(
        default=None,
        description="Short-lived token the confirm call presents, for 'prospect'",
    )
    message: str


class GuestConfirmRequest(BaseModel):
    """A recognised prospect confirming "yes, that's me"."""

    confirm_token: str = Field(..., min_length=1, max_length=2048)


class GuestCheckInResponse(BaseModel):
    """Confirmation returned to a guest after a kiosk sign-in."""

    status: str = Field(description="'checked_in' or 'already_checked_in'")
    attendee_id: str
    event_name: str
    checked_in_at: str
    message: str


class GuestCheckInEventInfo(BaseModel):
    """Minimal public event detail for the guest sign-in page."""

    event_id: str
    event_name: str
    event_type: Optional[str] = None
    start_datetime: str
    end_datetime: str
    location_name: Optional[str] = None
    organization_name: Optional[str] = None
    is_open: bool = Field(description="Whether the check-in window is currently open")
    closed_reason: Optional[str] = None
    collects_prospect_details: bool = Field(
        default=False,
        description="Whether sign-in opens a membership-pipeline record",
    )
    timezone: Optional[str] = None


class GuestCheckInLinkResponse(BaseModel):
    """An event's own guest QR code, returned only to events.manage holders.

    ``guest_token`` is a bearer credential for the public sign-in path; it is
    deliberately absent from every response a member without that permission
    can read.
    """

    event_id: str
    allow_guest_check_in: bool
    guest_token: Optional[str] = None
    # Whether a scan would be accepted right now — the window and the
    # attendance lock, as the public endpoints judge it. The manager's card
    # withholds the code while this is false, as the member QR page does.
    is_open: bool = False
    closed_reason: Optional[str] = None
    check_in_opens_at: Optional[str] = None
    check_in_closes_at: Optional[str] = None


class EventStats(BaseModel):
    """Event statistics"""

    event_id: UUID
    total_rsvps: int
    going_count: int
    not_going_count: int
    maybe_count: int
    checked_in_count: int
    total_guests: int
    capacity_percentage: Optional[float] = None  # If max_attendees is set


class CheckInActivity(UTCResponseBase):
    """Recent check-in activity for monitoring"""

    user_id: UUID
    user_name: str
    user_email: str
    checked_in_at: datetime
    rsvp_status: str
    guest_count: int
    # How far ahead of the event's scheduled start this check-in landed, or
    # None when it did not precede the start.
    early_check_in_minutes: Optional[int] = None
    # True once a manager has set an explicit check-in time for this member,
    # which is them having already ruled on the early tap.
    check_in_overridden: bool = False


class CheckInMonitoringStats(UTCResponseBase):
    """Real-time check-in monitoring statistics"""

    event_id: UUID
    event_name: str
    event_type: str
    # The organizer, for the manager working this screen: it is a route of its
    # own, so there is no event payload here to read the name from. None for a
    # row predating the column or a creator outside the caller's organization.
    created_by_name: Optional[str] = None
    start_datetime: datetime
    end_datetime: datetime
    is_check_in_active: bool
    check_in_window_start: datetime
    check_in_window_end: datetime

    # Counts
    total_eligible_members: int
    total_rsvps: int
    total_checked_in: int
    check_in_rate: float  # Percentage of eligible members checked in

    # Recent activity
    recent_check_ins: List[CheckInActivity]

    # Members whose check-in landed materially before the event started and
    # that nobody has ruled on yet. Not a slice of `recent_check_ins` and not
    # capped: a manager who can only see the ten most recent taps cannot act on
    # the one from an hour ago that is still wrong.
    early_check_ins: List[CheckInActivity] = []
    early_check_in_count: int = 0
    # The cutoff `early_check_ins` was built with, so the screen can say how
    # early counts as early rather than hardcoding a second copy of it.
    early_check_in_threshold_minutes: int = 0

    # Time-based stats
    avg_check_in_time_minutes: Optional[float] = None  # Average time before event start
    last_check_in_at: Optional[datetime] = None


# ============================================================
# Event Templates
# ============================================================

TemplateCourseMode = Literal["none", "library", "oneoff"]
TemplateCreditHoursSource = Literal["duration", "course", "manual"]


class EventTemplateTrainingDetailsBase(BaseModel):
    """The training details a Training template stores, as it is read back.

    A tolerant read (pitfall #19): every field has a default and nothing is
    refused, so a stored object can always be answered. The write side, and
    the single authority on the stored shape, is EventTemplateTrainingDetails.
    """

    course_mode: str = "none"
    course_id: Optional[str] = None
    course_name: Optional[str] = None
    course_code: Optional[str] = None
    training_type: str = "continuing_education"
    credit_hours: Optional[float] = None
    credit_hours_source: str = "duration"
    instructor_id: Optional[str] = None
    instructor: Optional[str] = None
    issues_certification: bool = False
    certification_number_prefix: Optional[str] = None
    issuing_agency: Optional[str] = None
    expiration_months: Optional[int] = None
    # Kept since 2026-11-23; a template saved before then reads the defaults.
    category_id: Optional[str] = None
    program_id: Optional[str] = None
    phase_id: Optional[str] = None
    requirement_id: Optional[str] = None
    attendance_requirement_ids: List[str] = Field(default_factory=list)
    counts_toward_certification: bool = True
    auto_create_records: bool = True
    require_completion_confirmation: bool = False
    approval_deadline_days: int = 7


class EventTemplateTrainingDetails(BaseModel):
    """The training details a Training template saves: the course, training
    type, credit hours and their source, lead instructor and certification
    settings (owner decision 2026-11-20), and since 2026-11-23 also the
    category, program and phase, the requirement link, Counts toward
    attendance and the completion and sign-off settings.

    The one canonical stored shape of ``event_templates.training_details``
    (pitfall #20). The validator settles every combination into it, and the
    service re-validates whatever the endpoint dumped and stores
    ``model_dump(mode="json")``, so the column always holds a complete,
    JSON-native object. The frontend's ``toTemplateTrainingDetails``
    (trainingDetailsModel.ts) builds the same shape for the request; this
    class is the authority, and that one must not refuse anything this one
    accepts.

    Unknown keys are refused, so a field a template does not carry is a 422
    rather than silently dropped. The linked ids are checked to be the
    department's when saved (pitfall #14c), and against what is still active
    when the template is applied, where one no longer offered is dropped with
    a note.
    """

    model_config = ConfigDict(extra="forbid")

    course_mode: TemplateCourseMode = "none"
    course_id: Optional[UUID] = None
    course_name: Optional[CourseName] = None
    course_code: Optional[CourseCode] = None
    training_type: TrainingTypeName = "continuing_education"
    credit_hours: Optional[CreditHours] = None
    credit_hours_source: TemplateCreditHoursSource = "duration"
    instructor_id: Optional[UUID] = None
    instructor: Optional[InstructorName] = None
    issues_certification: bool = False
    certification_number_prefix: Optional[CertificationNumberPrefix] = None
    issuing_agency: Optional[IssuingAgency] = None
    expiration_months: Optional[ExpirationMonths] = None
    category_id: Optional[UUID] = None
    program_id: Optional[UUID] = None
    phase_id: Optional[UUID] = None
    requirement_id: Optional[UUID] = None
    # The same cap TrainingSessionAttach puts on a session's.
    attendance_requirement_ids: List[UUID] = Field(default_factory=list, max_length=50)
    counts_toward_certification: bool = True
    auto_create_records: bool = True
    require_completion_confirmation: bool = False
    approval_deadline_days: int = Field(default=7, ge=1, le=30)

    @field_validator(
        "course_name",
        "course_code",
        "instructor",
        "certification_number_prefix",
        "issuing_agency",
        mode="before",
    )
    @classmethod
    def _blank_is_none(cls, v: Any) -> Any:
        if isinstance(v, str):
            return v.strip() or None
        return v

    @model_validator(mode="after")
    def _settle(self) -> "EventTemplateTrainingDetails":
        if self.course_mode == "library":
            if self.course_id is None:
                raise ValueError("Pick a course from the Course Library")
            self.course_name = None
            self.course_code = None
        elif self.course_mode == "oneoff":
            if self.course_id is not None:
                raise ValueError(
                    "Pick a course from the library or name a one-off course, "
                    "not both"
                )
            if not self.course_name:
                raise ValueError("Name the one-off course")
        else:
            self.course_id = None
            self.course_name = None
            self.course_code = None

        # 'course' keeps the figure the course carried when the template was
        # saved, so the form can still save if the Course Library fails to
        # load when the template is applied; applying it refreshes the figure
        # to the course's current one when the course is listed.
        if self.credit_hours_source == "course" and (
            self.course_mode != "library" or self.credit_hours is None
        ):
            self.credit_hours_source = "duration"
        if self.credit_hours_source == "duration":
            self.credit_hours = None
        elif self.credit_hours_source == "manual" and self.credit_hours is None:
            raise ValueError(
                "Enter the credit hours, or let them follow the event's length"
            )

        if not self.issues_certification:
            self.certification_number_prefix = None
            self.issuing_agency = None
            self.expiration_months = None

        # Each requirement once, in the order picked.
        self.attendance_requirement_ids = list(
            dict.fromkeys(self.attendance_requirement_ids)
        )
        # The deadline only means something with sign-off, which is the only
        # time the form shows it; settled to the default otherwise.
        if not self.require_completion_confirmation:
            self.approval_deadline_days = 7
        return self


# An answer a member can give. Waitlisted is the server's own.
TemplateRsvpAnswer = Literal["going", "not_going", "maybe"]


class EventTemplateCreate(BaseModel):
    """Schema for creating an event template"""

    _check_event_type = field_validator("event_type")(
        _enum_check(_EVENT_TYPES, "event_type")
    )
    _check_check_in_window_type = field_validator("check_in_window_type")(
        _enum_check(_CHECKIN_WINDOW_TYPES, "check_in_window_type")
    )
    _check_attendee_visibility = field_validator("attendee_visibility")(
        _enum_check(_ATTENDEE_VISIBILITIES, "attendee_visibility")
    )

    @model_validator(mode="before")
    @classmethod
    def default_mandatory_reminder_target(cls, data):
        if (
            isinstance(data, dict)
            and data.get("is_mandatory")
            and "reminder_target" not in data
        ):
            return {**data, "reminder_target": "all"}
        return data

    name: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = None
    event_type: str = Field(default="other")
    default_title: Optional[str] = Field(None, max_length=200)
    default_description: Optional[str] = None
    default_location_id: Optional[UUID] = None
    default_location: Optional[str] = Field(None, max_length=300)
    default_location_details: Optional[str] = None
    default_duration_minutes: Optional[int] = Field(
        None, ge=1, le=MAX_EVENT_DURATION_MINUTES
    )
    # The volunteer setup time an event made from the template starts with.
    default_volunteer_setup_minutes: Optional[int] = Field(
        None, ge=0, le=MAX_VOLUNTEER_SETUP_MINUTES
    )
    requires_rsvp: bool = False
    max_attendees: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    is_mandatory: bool = False
    allow_guests: bool = False
    ask_dietary_restrictions: bool = False
    attendee_visibility: Optional[str] = Field(None, max_length=20)
    check_in_window_type: Optional[str] = None
    check_in_minutes_before: Optional[int] = Field(
        default=60, ge=0, le=MAX_CHECK_IN_MARGIN_MINUTES
    )
    check_in_minutes_after: Optional[int] = Field(
        default=15, ge=0, le=MAX_CHECK_IN_MARGIN_MINUTES
    )
    require_checkout: bool = False
    send_reminders: bool = True
    reminder_target: str = Field(default="going", pattern="^(going|all|none)$")
    reminder_schedule: List[ReminderLeadHours] = Field(default=[24])
    custom_fields_template: Optional[Dict[str, Any]] = None
    # Training templates only; the service refuses it on any other type.
    training_details: Optional[EventTemplateTrainingDetails] = None
    # The signup sheet each event made from the template opens. Outreach
    # templates only; the service refuses it on any other type.
    staffing_roles: Optional[List[StaffingRoleNeed]] = Field(None, max_length=50)
    # What a restricted meeting made from the template carries. Positions
    # only: added and left-out members belong to one date.
    is_restricted: bool = False
    audience_position_ids: AudienceIds = Field(None, max_length=MAX_AUDIENCE_ENTRIES)
    attendance_mode: str = Field(default=AttendanceMode.IN_PERSON.value)
    virtual_meeting_url: Optional[str] = Field(None, max_length=500)
    minutes_publish_target: str = Field(default=MinutesPublishTarget.NONE.value)
    custom_category: Optional[str] = Field(None, max_length=100)
    # Membership tier ids; none is every member. Kept only while mandatory.
    mandatory_membership_types: Optional[List[str]] = None
    # None is the default pair, going and not_going.
    allowed_rsvp_statuses: Optional[List[TemplateRsvpAnswer]] = None
    allow_guest_check_in: bool = False
    guest_check_in_creates_prospect: bool = False

    _check_attendance_mode = field_validator("attendance_mode")(
        _enum_check(_ATTENDANCE_MODES, "attendance_mode")
    )
    _check_meeting_link = field_validator("virtual_meeting_url")(_meeting_link)
    _check_minutes_publish_target = field_validator("minutes_publish_target")(
        _enum_check(_MINUTES_PUBLISH_TARGETS, "minutes_publish_target")
    )
    _distinct = field_validator("audience_position_ids")(_distinct_ids)


class EventTemplateUpdate(BaseModel):
    """Schema for updating an event template"""

    _check_event_type = field_validator("event_type")(
        _enum_check(_EVENT_TYPES, "event_type")
    )
    _check_check_in_window_type = field_validator("check_in_window_type")(
        _enum_check(_CHECKIN_WINDOW_TYPES, "check_in_window_type")
    )
    _check_attendee_visibility = field_validator("attendee_visibility")(
        _enum_check(_ATTENDEE_VISIBILITIES, "attendee_visibility")
    )

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    event_type: Optional[str] = None
    default_title: Optional[str] = Field(None, max_length=200)
    default_description: Optional[str] = None
    default_location_id: Optional[UUID] = None
    default_location: Optional[str] = Field(None, max_length=300)
    default_location_details: Optional[str] = None
    default_duration_minutes: Optional[int] = Field(
        None, ge=1, le=MAX_EVENT_DURATION_MINUTES
    )
    default_volunteer_setup_minutes: Optional[int] = Field(
        None, ge=0, le=MAX_VOLUNTEER_SETUP_MINUTES
    )
    requires_rsvp: Optional[bool] = None
    max_attendees: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    is_mandatory: Optional[bool] = None
    allow_guests: Optional[bool] = None
    ask_dietary_restrictions: Optional[bool] = None
    attendee_visibility: Optional[str] = Field(None, max_length=20)
    check_in_window_type: Optional[str] = None
    check_in_minutes_before: Optional[int] = Field(
        None, ge=0, le=MAX_CHECK_IN_MARGIN_MINUTES
    )
    check_in_minutes_after: Optional[int] = Field(
        None, ge=0, le=MAX_CHECK_IN_MARGIN_MINUTES
    )
    require_checkout: Optional[bool] = None
    send_reminders: Optional[bool] = None
    reminder_target: Optional[str] = Field(None, pattern="^(going|all|none)$")
    reminder_schedule: Optional[List[ReminderLeadHours]] = None
    custom_fields_template: Optional[Dict[str, Any]] = None
    # Replaces the whole object; null clears it. Training templates only.
    training_details: Optional[EventTemplateTrainingDetails] = None
    # Replaces the whole list; null or an empty list clears it. Outreach
    # templates only.
    staffing_roles: Optional[List[StaffingRoleNeed]] = Field(None, max_length=50)
    is_restricted: Optional[bool] = None
    # Replaces the whole list; null or an empty list clears it.
    audience_position_ids: AudienceIds = Field(None, max_length=MAX_AUDIENCE_ENTRIES)
    attendance_mode: Optional[str] = None
    virtual_meeting_url: Optional[str] = Field(None, max_length=500)
    minutes_publish_target: Optional[str] = None
    custom_category: Optional[str] = Field(None, max_length=100)
    # Membership tier ids; null is every member. Kept only while mandatory.
    mandatory_membership_types: Optional[List[str]] = None
    # Null is the default pair, going and not_going.
    allowed_rsvp_statuses: Optional[List[TemplateRsvpAnswer]] = None
    allow_guest_check_in: Optional[bool] = None
    guest_check_in_creates_prospect: Optional[bool] = None
    is_active: Optional[bool] = None

    _check_attendance_mode = field_validator("attendance_mode")(
        _enum_check(_ATTENDANCE_MODES, "attendance_mode")
    )
    _check_meeting_link = field_validator("virtual_meeting_url")(_meeting_link)
    _check_minutes_publish_target = field_validator("minutes_publish_target")(
        _enum_check(_MINUTES_PUBLISH_TARGETS, "minutes_publish_target")
    )
    _distinct = field_validator("audience_position_ids")(_distinct_ids)


class EventTemplateResponse(UTCResponseBase):
    """Schema for event template response"""

    model_config = _response_config

    id: UUID
    organization_id: UUID
    name: str
    description: Optional[str] = None
    event_type: str
    default_title: Optional[str] = None
    default_description: Optional[str] = None
    default_location_id: Optional[UUID] = None
    default_location: Optional[str] = None
    default_location_details: Optional[str] = None
    default_duration_minutes: Optional[int] = None
    default_volunteer_setup_minutes: Optional[int] = None
    requires_rsvp: bool
    max_attendees: Optional[int] = None
    is_mandatory: bool
    allow_guests: bool
    ask_dietary_restrictions: bool = False
    attendee_visibility: Optional[str] = None
    check_in_window_type: Optional[str] = None
    check_in_minutes_before: Optional[int] = None
    check_in_minutes_after: Optional[int] = None
    require_checkout: bool
    send_reminders: bool
    reminder_target: str = Field(default="going", pattern="^(going|all|none)$")
    reminder_schedule: List[int] = Field(default=[24])
    custom_fields_template: Optional[Dict[str, Any]] = None
    training_details: Optional[EventTemplateTrainingDetailsBase] = None
    staffing_roles: Optional[List[StaffingRoleNeed]] = None
    is_restricted: bool = False
    audience_position_ids: List[str] = Field(default_factory=list)
    attendance_mode: str = AttendanceMode.IN_PERSON.value
    virtual_meeting_url: Optional[str] = None
    minutes_publish_target: str = MinutesPublishTarget.NONE.value
    custom_category: Optional[str] = None
    mandatory_membership_types: Optional[List[str]] = None
    allowed_rsvp_statuses: Optional[List[str]] = None
    allow_guest_check_in: bool = False
    guest_check_in_creates_prospect: bool = False
    is_active: bool
    created_at: datetime
    updated_at: datetime

    @field_validator("audience_position_ids", mode="before")
    @classmethod
    def _stored_positions(cls, value: Any) -> List[str]:
        # NULL on a template saved without positions.
        return [str(v) for v in value or []]


class EventTemplateStarter(BaseModel):
    """A ready-made outreach template a department can add to its own."""

    key: str
    name: str
    description: str
    event_type: str
    default_duration_minutes: int
    default_volunteer_setup_minutes: Optional[int] = None
    staffing_roles: List[StaffingRoleNeed]
    # The same roles in the department's own labels, for display.
    roles_summary: str = ""
    # Roles the starter suggests that this department no longer has in its
    # outreach roles; adding the starter leaves them out.
    unavailable_roles: List[str] = []
    # An active template of the department's already carries this name.
    already_added: bool = False


# ============================================================
# Recurring Events
# ============================================================


class RSVPHistoryResponse(UTCResponseBase):
    """Schema for RSVP history response"""

    id: UUID
    rsvp_id: UUID
    event_id: UUID
    user_id: UUID
    old_status: Optional[str] = None
    new_status: str
    changed_at: datetime
    changed_by: Optional[UUID] = None
    # True when the system made the change (an automatic waitlist promotion);
    # changed_by is null then and does not mean the member did it.
    is_automatic: bool = False

    # Populated by service
    user_name: Optional[str] = None
    changer_name: Optional[str] = None

    model_config = _response_config


# ============================================================
# Event Notifications
# ============================================================


class EventNotificationType(str, Enum):
    """Types of event notifications."""

    ANNOUNCEMENT = "announcement"
    REMINDER = "reminder"
    FOLLOW_UP = "follow_up"
    MISSED_EVENT = "missed_event"
    CHECK_IN_CONFIRMATION = "check_in_confirmation"


class EventNotificationTarget(str, Enum):
    """Target audience for event notifications."""

    ALL = "all"
    GOING = "going"
    NOT_RESPONDED = "not_responded"
    CHECKED_IN = "checked_in"
    NOT_CHECKED_IN = "not_checked_in"


class EventNotificationRequest(BaseModel):
    """Schema for sending an event notification."""

    notification_type: EventNotificationType = Field(
        ..., description="Type of notification to send"
    )
    message: Optional[str] = Field(
        None,
        max_length=2000,
        description="Optional custom message to include in the notification",
    )
    target: EventNotificationTarget = Field(
        default=EventNotificationTarget.ALL,
        description="Target audience for the notification",
    )


class EventNotificationResponse(BaseModel):
    """Response after sending an event notification."""

    message: str
    recipients_count: int


class RecurringEventCreate(_AudienceRequest):
    """Schema for creating a recurring event series"""

    _check_event_type = field_validator("event_type")(
        _enum_check(_EVENT_TYPES, "event_type")
    )
    _check_check_in_window_type = field_validator("check_in_window_type")(
        _enum_check(_CHECKIN_WINDOW_TYPES, "check_in_window_type")
    )
    _check_recurrence_pattern = field_validator("recurrence_pattern")(
        _enum_check(_RECURRENCE_PATTERNS, "recurrence_pattern")
    )
    _check_attendee_visibility = field_validator("attendee_visibility")(
        _enum_check(_ATTENDEE_VISIBILITIES, "attendee_visibility")
    )

    @model_validator(mode="before")
    @classmethod
    def default_mandatory_reminder_target(cls, data):
        if (
            isinstance(data, dict)
            and data.get("is_mandatory")
            and "reminder_target" not in data
        ):
            return {**data, "reminder_target": "all"}
        return data

    # Base event data
    title: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = None
    event_type: str = Field(default="other")
    # See EventCreate: applied to every occurrence in the series.
    organizer_id: Optional[UUID] = None
    alternate_organizer_id: Optional[UUID] = None
    location_id: Optional[UUID] = None
    location: Optional[str] = Field(None, max_length=300)
    location_details: Optional[str] = None

    # Schedule
    start_datetime: datetime  # Start of first occurrence
    end_datetime: datetime  # End of first occurrence (defines duration)
    recurrence_pattern: str = Field(
        ...,
        description=(
            "daily, weekly, biweekly, monthly, monthly_weekday, "
            "annually, annually_weekday, custom"
        ),
    )
    recurrence_end_date: Optional[datetime] = (
        None  # When the series ends (auto-set for rolling)
    )
    rolling_recurrence: bool = Field(
        default=False,
        description="Auto-extend series on a rolling 12-month window",
    )
    recurrence_custom_days: Optional[List[Annotated[int, Field(ge=0, le=6)]]] = Field(
        None, description="For custom: weekday numbers (0=Mon, 6=Sun)"
    )
    recurrence_weekday: Optional[int] = Field(
        None,
        ge=0,
        le=6,
        description="For monthly_weekday/annually_weekday: weekday (0=Mon, 6=Sun)",
    )
    recurrence_week_ordinal: Optional[WeekOrdinal] = Field(
        None,
        description="Which occurrence: 1=first, 2=second, ..., 5=fifth, -1=last",
    )
    recurrence_month: Optional[int] = Field(
        None,
        ge=1,
        le=12,
        description="For annually_weekday: target month (1=Jan, 12=Dec)",
    )

    recurrence_exceptions: Optional[List[SkippedDate]] = None

    # Event settings (same as EventCreate)
    requires_rsvp: bool = False
    rsvp_deadline: Optional[datetime] = None
    max_attendees: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    is_mandatory: bool = False
    mandatory_membership_types: Optional[List[str]] = None
    allow_guests: bool = False
    ask_dietary_restrictions: bool = False
    # Was missing from this schema alone: EventCreate/EventUpdate/
    # EventTemplateCreate/EventTemplateUpdate all declare it, but Pydantic
    # silently drops unknown fields by default, so a series created with an
    # explicit visibility choice stored NULL on every occurrence (inheriting
    # the org default instead) instead of raising or erroring.
    attendee_visibility: Optional[str] = Field(None, max_length=20)
    send_reminders: bool = True
    reminder_target: str = Field(default="going", pattern="^(going|all|none)$")
    reminder_schedule: List[ReminderLeadHours] = Field(default=[24])
    check_in_window_type: Optional[str] = Field(default="flexible")
    check_in_minutes_before: Optional[int] = Field(
        default=60, ge=0, le=MAX_CHECK_IN_MARGIN_MINUTES
    )
    check_in_minutes_after: Optional[int] = Field(
        default=15, ge=0, le=MAX_CHECK_IN_MARGIN_MINUTES
    )
    require_checkout: bool = False
    allow_guest_check_in: bool = False
    guest_check_in_creates_prospect: bool = False
    custom_category: Optional[str] = Field(
        None,
        max_length=100,
        description="Organization-defined custom event category",
    )
    custom_fields: Optional[Dict[str, Any]] = None
    # Same shape as EventBase.attachments — a series built from an event that
    # already carries one must not be refused for it.
    attachments: Optional[List[Dict[str, Any]]] = None
    allowed_rsvp_statuses: Optional[List[str]] = Field(
        default=None,
        description="Allowed RSVP statuses. Defaults to ['going', 'not_going']",
    )
    template_id: Optional[UUID] = None  # Created from a template
    is_draft: bool = False
    # Training details attached to every occurrence; see EventCreate.
    training_details: Optional[TrainingSessionAttach] = None
    # See EventBase. The audience lists reach every occurrence created.
    is_restricted: bool = False
    attendance_mode: str = Field(default=AttendanceMode.IN_PERSON.value)
    virtual_meeting_url: Optional[str] = Field(None, max_length=500)
    minutes_publish_target: str = Field(default=MinutesPublishTarget.NONE.value)

    _check_attendance_mode = field_validator("attendance_mode")(
        _enum_check(_ATTENDANCE_MODES, "attendance_mode")
    )
    _check_meeting_link = field_validator("virtual_meeting_url")(_meeting_link)
    _check_minutes_publish_target = field_validator("minutes_publish_target")(
        _enum_check(_MINUTES_PUBLISH_TARGETS, "minutes_publish_target")
    )

    @field_validator(
        "start_datetime", "end_datetime", "recurrence_end_date", "rsvp_deadline"
    )
    @classmethod
    def _normalize_utc(cls, v: Optional[datetime]) -> Optional[datetime]:
        # Not an EventBase subclass, so it needs its own; see as_utc. The
        # service steps the series in the department's zone from these.
        return as_utc(v)

    @model_validator(mode="after")
    def validate_recurrence_fields(self):
        # The same check a single event has: every occurrence copies this
        # duration, so an end before the start was stored on the whole series.
        if self.end_datetime <= self.start_datetime:
            raise ValueError("end_datetime must be after start_datetime")
        check_event_length(self.start_datetime, self.end_datetime)
        if not self.rolling_recurrence and not self.recurrence_end_date:
            raise ValueError(
                "recurrence_end_date is required unless rolling_recurrence is true"
            )
        if self.recurrence_pattern == "custom" and not self.recurrence_custom_days:
            raise ValueError(
                "recurrence_custom_days is required when recurrence_pattern is 'custom'"
            )
        if self.recurrence_pattern in ("monthly_weekday", "annually_weekday"):
            if self.recurrence_weekday is None:
                raise ValueError(
                    "recurrence_weekday is required for monthly_weekday/annually_weekday"
                )
            if self.recurrence_week_ordinal is None:
                raise ValueError(
                    "recurrence_week_ordinal is required for monthly_weekday/annually_weekday"
                )
        if self.recurrence_pattern == "annually_weekday":
            if self.recurrence_month is None:
                raise ValueError("recurrence_month is required for annually_weekday")
        return self


# ============================================================
# Analytics Schemas (#44, #46, #47)
# ============================================================


class EventTypeDistribution(BaseModel):
    """Count of events per event type."""

    event_type: str
    count: int


class MonthlyEventCount(BaseModel):
    """Number of events per month (for trend chart)."""

    month: str  # "YYYY-MM"
    count: int


class TopEventByAttendance(UTCResponseBase):
    """An event ranked by check-in attendance."""

    event_id: str
    title: str
    event_type: str
    start_datetime: datetime
    going_count: int
    checked_in_count: int
    attendance_rate: float  # checked_in / going as 0-1


class AnalyticsSummary(BaseModel):
    """Aggregated analytics for the attendance trends dashboard."""

    total_events: int
    total_rsvps: int
    total_checked_in: int
    avg_attendance_rate: float  # 0-1
    check_in_rate: float  # 0-1
    avg_checkin_minutes_before: Optional[float] = None
    event_type_distribution: List[EventTypeDistribution]
    monthly_event_counts: List[MonthlyEventCount]
    top_events: List[TopEventByAttendance]


# ============================================================
# Typed response models for operations that previously
# returned untyped dicts
# ============================================================


class CancelSeriesResponse(BaseModel):
    """Response for cancelling a recurring event series."""

    message: str
    cancelled_count: int


class RSVPToSeriesResponse(BaseModel):
    """Response for batch RSVP to a recurring series."""

    message: str
    rsvp_count: int
    # Occurrences that refused the answer: full, past their deadline, closed.
    skipped_count: int = 0


class BulkAddAttendeesError(BaseModel):
    """A single error from a bulk-add operation."""

    user_id: str
    error: str


class BulkAddAttendeesResponse(BaseModel):
    """Response for bulk-adding attendees."""

    created_count: int
    # Members left alone because they had already answered.
    skipped_count: int = 0
    errors: List[BulkAddAttendeesError]


class TrainingCreditReport(BaseModel):
    """What finalizing a Training event credited to members' training records.

    All defaults, so an event that is not a Training event — and any client
    written before these fields existed — reads exactly what it read before.
    """

    training_credit: bool = Field(
        default=False,
        description="Whether this finalize wrote training credit (a Training event)",
    )
    training_records_completed: int = Field(
        default=0, description="Training records completed by this finalize"
    )
    training_approval_pending: bool = Field(
        default=False,
        description="Credit is waiting for a training officer's approval",
    )
    training_attendees_pending: int = Field(
        default=0, description="Attendees whose credit awaits that approval"
    )
    training_attendees_uncredited: int = Field(
        default=0,
        description="Checked-in attendees with no time to credit, so no record",
    )
    training_uncredited_names: List[str] = Field(
        default_factory=list, description="Their names, so their times can be set"
    )
    admin_hours_entries_removed: int = Field(
        default=0,
        description="Admin-hours entries this event had written, now removed",
    )


class FinalizeAttendanceResponse(TrainingCreditReport):
    """Response for finalizing event attendance."""

    updated_count: int


class ReopenAttendanceRequest(BaseModel):
    """Request body for reopening a finalized event's attendance."""

    reason: Optional[str] = Field(
        None,
        max_length=500,
        description=(
            "Why attendance is being reopened. Recorded on the audit entry — "
            "reopening unlocks numbers that already fed the hours ledger, so "
            "the trail should say what prompted it."
        ),
    )


class EndEventResponse(TrainingCreditReport):
    """Response for ending an in-progress event."""

    checked_out_count: int
    actual_end_time: Optional[str] = None


class VisibleEventTypesResponse(BaseModel):
    """Response for visible event types configuration."""

    visible_event_types: List[str]
    custom_event_categories: List[EventCategoryConfig]
    visible_custom_categories: List[str]
    membership_types: List[OutreachEventType]
    mandatory_rsvp_window_days: int


class AttachmentUploadResponse(BaseModel):
    """Response for uploading an event attachment."""

    message: str
    attachment: Dict[str, Any]
    total_attachments: int


class ExternalAttendeeCheckInResponse(BaseModel):
    """Response for checking in an external attendee."""

    status: str
    attendee_id: str
    prospect_id: Optional[str] = Field(
        default=None,
        description="The applicant this guest is linked to, when there is one",
    )


class SendRemindersResponse(BaseModel):
    """Response for sending event reminders."""

    message: str
    sent_count: int


class EligibleMemberResponse(BaseModel):
    """A single member eligible for event check-in."""

    id: str
    first_name: str
    last_name: str
    # The name the member goes by; the check-in list shows it in place of
    # first_name. None when they go by their first name.
    preferred_name: Optional[str] = None
    # Tells apart two members of the same name when no email is shown.
    membership_number: Optional[str] = None
    # Optional, not str: contact_visibility.email_for() returns None when the
    # org's contact_info_visibility ceiling is off or the member hid their
    # own email — a required str here made those cases a 500 for the whole
    # roster (Pydantic response validation fails the entry, not just omits
    # the field).
    email: Optional[str] = None


# Attendance petitions


def _strip_required_text(value: str) -> str:
    stripped = (value or "").strip()
    if not stripped:
        raise ValueError("must not be blank")
    return stripped


class AttendancePetitionCreate(BaseModel):
    """A member asking to be recorded as present at an event that is over."""

    reason: str = Field(..., min_length=1, max_length=1000)
    # Optional: a member who was there all along leaves them blank, and the
    # reviewer starts from the scheduled times.
    requested_check_in_at: Optional[datetime] = None
    requested_check_out_at: Optional[datetime] = None

    _strip_reason = field_validator("reason")(_strip_required_text)

    @field_validator("requested_check_in_at", "requested_check_out_at")
    @classmethod
    def _normalize_utc(cls, v: Optional[datetime]) -> Optional[datetime]:
        # Stored in DATETIME columns and compared below; see as_utc.
        return as_utc(v)

    @model_validator(mode="after")
    def _times_in_order(self) -> "AttendancePetitionCreate":
        if (
            self.requested_check_in_at
            and self.requested_check_out_at
            and self.requested_check_out_at <= self.requested_check_in_at
        ):
            raise ValueError("Departure time must be after arrival time")
        return self


class AttendancePetitionApprove(BaseModel):
    """The reviewer's confirmed times. Required: they decide the credit."""

    check_in_at: UTCDateTime
    check_out_at: UTCDateTime
    review_note: Optional[str] = Field(None, max_length=1000)
    confirm_outside_event: bool = Field(
        False,
        description=(
            "The officer has confirmed times that are off the event's day or "
            "longer than the event"
        ),
    )

    @model_validator(mode="after")
    def _times_in_order(self) -> "AttendancePetitionApprove":
        if self.check_out_at <= self.check_in_at:
            raise ValueError("Check-out time must be after check-in time")
        return self


class AttendancePetitionReject(BaseModel):
    """A rejection says why: the member cannot ask again, so the reason is
    the only thing they are told."""

    review_note: str = Field(..., min_length=1, max_length=1000)

    _strip_note = field_validator("review_note")(_strip_required_text)


class AttendancePetitionResponse(UTCResponseBase):
    id: UUID
    event_id: UUID
    user_id: UUID
    user_name: Optional[str] = None
    status: str
    reason: str
    requested_check_in_at: Optional[datetime] = None
    requested_check_out_at: Optional[datetime] = None
    reviewed_by: Optional[UUID] = None
    reviewed_by_name: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    review_note: Optional[str] = None
    created_at: datetime
    # How many times the member withdrew and resent this request, so a reviewer
    # notified more than once can see why.
    withdrawal_count: int = 0

    model_config = _response_config


class PendingAttendancePetitionResponse(AttendancePetitionResponse):
    """A pending request with the event it is about, for the cross-event list.

    Carries what the approve form needs (the times to start from, and whether
    attendance is finalized) so the list can decide without loading each
    event.
    """

    event_title: str
    event_start_datetime: datetime
    event_end_datetime: datetime
    event_actual_start_time: Optional[datetime] = None
    event_actual_end_time: Optional[datetime] = None
    attendance_finalized: bool = False


class MyAttendancePetitionResponse(BaseModel):
    """The caller's own petition, and whether they may make one.

    ``can_request`` is decided on the server (check-in closed, within the
    window, not already present, no earlier request) so the screen offers the
    button exactly when the request would be accepted.
    """

    petition: Optional[AttendancePetitionResponse] = None
    can_request: bool = False
    unavailable_reason: Optional[str] = None
    # Whether the pending request may still be taken back: false once it has
    # been withdrawn the maximum number of times, and for any decided request.
    can_withdraw: bool = False


class EventBusyBlock(UTCResponseBase):
    """A room a restricted meeting holds, as a member outside its audience
    sees it: the time and the room, nothing that names the meeting."""

    start_datetime: datetime
    end_datetime: datetime
    location_name: str


class OutreachCalendarItem(UTCResponseBase):
    """One outreach event on the Outreach Overview's calendar.

    The fill counts are null when the event has no live signup sheet, or no
    apparatus crew plan, so "no sheet" is never read as "an empty sheet".
    """

    event_id: str
    title: str
    event_type: str
    start_datetime: datetime
    end_datetime: datetime
    location: Optional[str] = None
    is_draft: bool
    request_id: Optional[str] = None
    request_organization: Optional[str] = None
    volunteers_filled: Optional[int] = None
    volunteers_total: Optional[int] = None
    crew_filled: Optional[int] = None
    crew_total: Optional[int] = None
    unit_numbers: List[str]
    attendance_finalized: bool
