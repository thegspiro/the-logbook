"""
Scheduling Pydantic Schemas

Request and response schemas for scheduling/shift management endpoints.
"""

from datetime import date, datetime
from enum import Enum as PyEnum
from typing import Annotated, Any, List, Optional
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

from app.models.call_tracking import (
    MAX_CALLS_PER_SHIFT,
    UNCLASSIFIED_CALL_TYPE,
    CallTrackingMode,
)
from app.schemas.base import RefusesNull, UTCDateTime, UTCResponseBase
from app.schemas.column_bounds import (
    FLOAT32_MAX,
    INT32_MAX,
    INT32_MIN,
    ColumnText,
)
from app.schemas.external_shift_hours import ExternalShiftHoursResponse
from app.utils.positions import (
    MAX_TRAINING_SEATS,
    SEAT_NAME_MAX_LENGTH,
    canonical_position,
)

_response_config = ConfigDict(from_attributes=True)

# Bounds that mirror the columns behind these fields. Without them an
# over-long value passed validation and was refused by the database as a
# generic 400 naming no field (SCH2-96).
_NAME_MAX = 200
_COLOR_MAX = 7
# A template's local time of day. One-digit hours stay accepted: the
# generator splits on the colon and reads both parts as integers.
_TIME_OF_DAY = r"^([01]?\d|2[0-3]):[0-5]\d$"


def _seat_text(value: Any) -> Any:
    # A ``ShiftPosition`` member from Python callers, a plain string from JSON.
    return getattr(value, "value", value)


def _settled_seat(value: str) -> str:
    seat = canonical_position(value)
    if not seat:
        raise ValueError("A seat is required")
    return seat


# A crew seat named in a request. Open vocabulary (SCHED-CUSTOM-SEAT): a built-in
# seat is case-folded onto its token, and a department's own seat is trimmed and
# otherwise kept verbatim — the same settling ``normalize_stored_positions``
# gives a seat when a template or shift is saved, so the two compare equal.
# Whether the seat exists on the shift is the service's question
# (``app.utils.positions.resolve_seat``), answered the same way on every path.
SeatToken = Annotated[
    str,
    BeforeValidator(_seat_text),
    Field(min_length=1, max_length=SEAT_NAME_MAX_LENGTH),
    AfterValidator(_settled_seat),
]


def _seat_names_within_cap(value: Any) -> Any:
    """Refuse a seat list naming a seat longer than an assignment can store.

    A seat is saved on a shift, template or apparatus as JSON, with no length
    limit, but the member who fills it is stored in a VARCHAR(100) column and
    every request naming a seat is capped there (``SeatToken``). A longer seat
    could be created and never filled. Only a flat list is a seat list; a
    template's event-metadata dict passes through untouched.
    """
    if not isinstance(value, list):
        return value
    for entry in value:
        if isinstance(entry, dict):
            name = entry.get("position")
        else:
            name = getattr(entry, "position", entry)
        if isinstance(name, str) and len(name.strip()) > SEAT_NAME_MAX_LENGTH:
            raise ValueError(
                f"A seat name can be at most {SEAT_NAME_MAX_LENGTH} characters."
            )
    return value


# ============================================
# Position Slot
# ============================================


class PositionSlot(BaseModel):
    """A single position seat on a shift or apparatus.

    Each slot represents one seat to fill.  Two EMTs = two separate
    ``PositionSlot`` objects.  ``required=True`` means the slot must be
    filled for the shift to be considered adequately staffed.
    """

    position: str
    required: bool = True
    allow_administrative_members: bool = False


# Request-side seat lists, held to the seat-name cap. Responses keep the plain
# types, so a row stored before the cap still reads.
SeatListInput = Annotated[
    Optional[List[PositionSlot | str]], AfterValidator(_seat_names_within_cap)
]
TemplatePositionsInput = Annotated[
    Optional[Any], AfterValidator(_seat_names_within_cap)
]


# ============================================
# Shift Schemas
# ============================================


class TrainingSeatRequest(BaseModel):
    """One training seat to put on a shift.

    ``position`` is the seat it trains for. ``in_place_of`` names the crew seat
    the trainee rides in; leave it out to use a spare seat on the apparatus.
    """

    position: SeatToken
    in_place_of: Optional[SeatToken] = None

    @model_validator(mode="before")
    @classmethod
    def _from_bare_name(cls, value: Any) -> Any:
        return {"position": value} if isinstance(value, str) else value


class ShiftCreate(BaseModel):
    """Schema for creating a shift"""

    shift_date: date
    start_time: UTCDateTime
    end_time: Optional[UTCDateTime] = None
    apparatus_id: Optional[str] = None
    station_id: Optional[str] = None
    shift_officer_id: Optional[str] = None
    color: Optional[str] = Field(None, max_length=_COLOR_MAX)
    positions: SeatListInput = None
    min_staffing: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    notes: Optional[ColumnText] = None
    activities: Optional[Any] = None
    # The template this shift was built from, when the caller built it from
    # one. Recorded rather than only copied: the equipment checklists a shift
    # carries are resolved through its template. Validated in-org before it is
    # stored.
    template_id: Optional[str] = None
    # Set to build the shift as a training shift from the start, under the
    # rules ``PUT /shifts/{id}/training-seats`` applies to one already made.
    training_positions: Optional[List[TrainingSeatRequest]] = Field(
        None, max_length=MAX_TRAINING_SEATS
    )

    @model_validator(mode="after")
    def validate_shift_times(self) -> "ShiftCreate":
        if self.end_time is not None and self.end_time <= self.start_time:
            raise ValueError("end_time must be after start_time")
        return self


class ShiftUpdate(BaseModel):
    """Schema for updating a shift"""

    shift_date: Optional[date] = None
    start_time: Optional[UTCDateTime] = None
    end_time: Optional[UTCDateTime] = None
    apparatus_id: Optional[str] = None
    station_id: Optional[str] = None
    shift_officer_id: Optional[str] = None
    color: Optional[str] = Field(None, max_length=_COLOR_MAX)
    positions: SeatListInput = None
    min_staffing: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    notes: Optional[ColumnText] = None
    activities: Optional[Any] = None

    @model_validator(mode="after")
    def validate_shift_times(self) -> "ShiftUpdate":
        if (
            self.start_time is not None
            and self.end_time is not None
            and self.end_time <= self.start_time
        ):
            raise ValueError("end_time must be after start_time")
        return self


class TrainingSeat(BaseModel):
    """One training seat on a training shift.

    ``position`` is the seat it trains for; ``seat`` is the token a member in
    it is assigned under, and the value to send when signing up for it or
    assigning somebody to it. Sent rather than left for a screen to build, so
    there is one definition of the token (Pitfall #29).
    """

    position: str
    seat: str
    # The crew seat the trainee rides in; None when they use a spare one.
    in_place_of: Optional[str] = None
    # The trainer rule, for a seat the department has named a trainer card
    # for. From the moment this training seat exists, the real seat beside it
    # is for a designated trainer. ``trainer_needed`` is true when no
    # designated trainer holds the real seat; ``trainer_user_id`` names the
    # one who does.
    # Both are the server's verdict, so no screen re-derives who is a trainer.
    trainer_needed: bool = False
    trainer_user_id: Optional[str] = None
    trainer_name: Optional[str] = None
    # Whether the trainer could finish the trainee's report if made its
    # evaluator: they hold training.manage or are the shift's officer, and
    # the department's authorship rule would hand them the draft. The switch
    # is offered only when this is true.
    trainer_can_evaluate: bool = False


class ShiftTrainingSeatsUpdate(BaseModel):
    """The training seats a shift should carry: the whole list, one per seat.

    Each entry names the seat it trains for ("driver", "officer"), alone or
    with the crew seat the trainee uses. An empty list makes the shift an
    ordinary one again.
    """

    positions: List[TrainingSeatRequest] = Field(
        default_factory=list, max_length=MAX_TRAINING_SEATS
    )
    # The member who comes off the shift when the seat the trainee will use is
    # taken. Ignored when it is free.
    remove_assignment_id: Optional[UUID] = None


class MoveToTrainingSeatRequest(BaseModel):
    """Move a seated member into the training seat for ``position``."""

    position: SeatToken


class ShiftRosterSeat(UTCResponseBase):
    """One occupied seat on a shift, as carried by every shift response.

    Deliberately thin: a calendar needs who holds which seat, not the full
    assignment record. Anything richer (training slots, evaluator, notes)
    stays on the assignment endpoints.
    """

    assignment_id: UUID
    user_id: UUID
    user_name: Optional[str] = None
    position: Optional[str] = None
    # What this member is doing at a community outreach event. NULL on a duty
    # shift, where `position` already says it.
    outreach_role: Optional[str] = None
    outreach_role_label: Optional[str] = None
    status: Optional[str] = None
    is_training: bool = False
    # A trainee's own: the crew seat they ride in (None in a spare seat), and
    # whether they fill it, which takes being cleared for that seat.
    crew_seat: Optional[str] = None
    counts_as_crew: bool = True

    model_config = _response_config


class OutreachRoleSlot(UTCResponseBase):
    """One role on a community outreach signup sheet, and how full it is."""

    role: str
    label: str
    total: int
    filled: int
    remaining: int
    # Members in line for this role. An open seat in a role with a line is
    # held for the line, so it is not one a member can sign up for directly.
    waiting: int = 0
    essential: bool = True
    # How many of ``total`` the day cannot run without; 0 for an optional role.
    required: Optional[int] = None

    model_config = _response_config


class ShiftApparatusUnavailable(UTCResponseBase):
    """The shift's rig cannot respond to calls."""

    status_name: str
    since: Optional[datetime] = None
    # Only for a viewer with an apparatus permission.
    reason: Optional[str] = None


class ShiftResponse(UTCResponseBase):
    """Schema for shift response"""

    id: UUID
    organization_id: UUID
    shift_date: date
    start_time: datetime
    end_time: Optional[datetime] = None
    apparatus_id: Optional[str] = None
    apparatus_name: Optional[str] = None
    apparatus_unit_number: Optional[str] = None
    # `_enrich_shift_dict` has always computed this — resolved across both
    # apparatus tables, lowercased — but the schema did not project it, so it
    # was dropped on serialization and every shift reached the client with no
    # type. The report form keys its per-apparatus skill and task defaults on
    # it, so those mappings could never apply to any shift in any department:
    # "+ Add" appended a blank task row on an engine and a ladder alike.
    apparatus_type: Optional[str] = None
    apparatus_unavailable: Optional[ShiftApparatusUnavailable] = None
    platoon: Optional[str] = None
    positions: Optional[List[PositionSlot | str]] = None
    apparatus_positions: Optional[List[PositionSlot | str]] = None
    # The training seats that make this a training shift; empty on every other
    # shift. Kept apart from ``positions``, which stays the whole crew list:
    # an entry's ``in_place_of`` says which of those seats the trainee uses.
    training_positions: List[TrainingSeat] = Field(default_factory=list)
    # Seats on the apparatus used by neither crew nor trainee. None when
    # nothing says how many people it carries, so there is no limit.
    spare_seats: Optional[int] = None
    # Seats the shift needs beyond what the apparatus has. Above 0, adding any
    # training seat is refused, whichever crew seat the trainee would use.
    seats_short: int = 0
    min_staffing: Optional[int] = None
    # The template this shift came from, when it came from one. NULL on ad-hoc
    # shifts and on every shift created before the column existed.
    template_id: Optional[UUID] = None
    # Set when leadership reopened signup on this shift past the department's
    # cutoff; the instant that reopening expires. NULL on every other shift.
    late_signup_until: Optional[datetime] = None
    station_id: Optional[str] = None
    shift_officer_id: Optional[UUID] = None
    shift_officer_name: Optional[str] = None
    color: Optional[str] = None
    notes: Optional[str] = None
    activities: Optional[Any] = None
    # A community outreach signup sheet rather than duty coverage. Its seats
    # are named by outreach role, not by crew position, so a member browsing
    # Open Shifts is offered "Tour Guide" instead of "Firefighter".
    is_outreach: bool = False
    outreach_roles: List[OutreachRoleSlot] = Field(default_factory=list)
    # What the sheet is for ("Station Tour for Lincoln Elementary"), so the
    # schedule can head it with the event rather than as a duty crew. None on
    # every shift that is not an outreach sheet.
    outreach_title: Optional[str] = None
    # ``in_station`` or ``on_call`` (a recall shift, the crew at home). Every
    # shift but an imported recall shift is ``in_station``.
    duty_type: str = "in_station"
    attendee_count: Optional[int] = 0
    roster: List[ShiftRosterSeat] = Field(default_factory=list)
    call_count: int = 0
    total_hours: Optional[float] = None
    is_finalized: bool = False
    finalized_at: Optional[datetime] = None
    finalized_by: Optional[UUID] = None
    status: str = "scheduled"
    cancelled_at: Optional[datetime] = None
    cancelled_by: Optional[UUID] = None
    cancellation_reason: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None

    model_config = _response_config


# ============================================
# Shift Attendance Schemas
# ============================================


class ShiftAttendanceCreate(BaseModel):
    """Schema for recording shift attendance"""

    user_id: UUID
    checked_in_at: Optional[UTCDateTime] = None
    checked_out_at: Optional[UTCDateTime] = None


class ShiftAttendanceUpdate(BaseModel):
    """Schema for updating shift attendance"""

    checked_in_at: Optional[UTCDateTime] = None
    checked_out_at: Optional[UTCDateTime] = None
    # Up to 48 hours, close-out's ceiling for manual hours. The 32-bit bound
    # alone stored a negative duration, which every hours total subtracted.
    duration_minutes: Optional[int] = Field(None, ge=0, le=48 * 60)


class ManualHoursEntry(BaseModel):
    """A single member's manually-entered hours for shift finalization."""

    user_id: UUID
    hours: float = Field(..., gt=0, le=48)


# Close-out payload ceilings (SCH-19, owner decision 2026-11-01). Each entry
# costs the server a per-member or per-type lookup, so an unbounded list is a
# cost multiplier on one authenticated request. 100 matches
# ``responding_members``; 200 matches the attach/detach id lists beside the
# tally, and sits well above the 50 types a department may configure
# (``MAX_CALL_TYPES``). Request-side only: no stored row is re-read through
# these schemas, so a close-out saved before the cap still loads.
MAX_MEMBER_CALL_CREDITS = 100
MAX_REPORTED_CALL_TYPES = 200


class MemberCallCredit(BaseModel):
    """One member's personal call credit for a shift.

    Distinct from the shift's own call count on purpose. A member who came on
    at 0300 was not on the 2200 call, so credit is per-member and is capped at
    — never derived from, and never summed into — the shift total.
    """

    user_id: UUID
    call_count: int = Field(..., ge=0, le=MAX_CALLS_PER_SHIFT)


class ShiftFinalizeRequest(BaseModel):
    """Optional request body for finalizing a shift."""

    manual_hours: Optional[List[ManualHoursEntry]] = None
    # Finalize despite outstanding end-of-shift checks (org enforcement on).
    # The reason is recorded in the audit log.
    override_incomplete_checks: bool = False
    override_reason: Optional[str] = None
    # Finalize without the trainee reports the department requires. Only a
    # scheduling admin may, and the reason is recorded in the audit log.
    override_missing_reports: bool = False
    report_override_reason: Optional[str] = Field(default=None, max_length=500)
    # Crew-to-crew handoff captured at finalize.
    pass_down_notes: Optional[ColumnText] = None

    # -- Call volume (count-only tracking) --------------------------------
    # How many calls this shift's apparatus ran. None means "not answered",
    # which is deliberately distinct from 0 ("we ran none"): one is a gap in
    # the record and the other is data, and a report that conflates them
    # understates the department's quiet nights as missing.
    reported_call_count: Optional[int] = Field(
        default=None, ge=0, le=MAX_CALLS_PER_SHIFT
    )
    # {"ems": 3, "fire": 1} keyed by the org's own type slugs. Must not exceed
    # reported_call_count; the remainder is recorded as unclassified.
    reported_call_types: Optional[
        dict[str, Annotated[int, Field(ge=0, le=INT32_MAX)]]
    ] = Field(default=None, max_length=MAX_REPORTED_CALL_TYPES)
    # Per-member credit. Omitted members default to the shift's count.
    member_call_counts: Optional[List[MemberCallCredit]] = Field(
        default=None, max_length=MAX_MEMBER_CALL_CREDITS
    )
    # Calls another unit already logged that this shift's apparatus was also
    # on. Attaching instead of re-reporting is what keeps one incident counted
    # once for the department when two units roll. Bounded to match the
    # picker's own ceiling (CallTrackingService.MAX_ATTACHABLE_CALLS) — each
    # id costs the server a lookup, so an unbounded list is a free multiplier
    # on a single authenticated request.
    attach_call_ids: Optional[List[UUID]] = Field(default=None, max_length=200)

    @model_validator(mode="after")
    def _validate_call_volume(self) -> "ShiftFinalizeRequest":
        if self.reported_call_types:
            for slug, count in self.reported_call_types.items():
                if not slug or not slug.strip():
                    raise ValueError("Call type slug cannot be blank")
                if count < 0:
                    raise ValueError("Call type counts cannot be negative")
            if self.reported_call_count is None:
                raise ValueError(
                    "A call-type breakdown needs a total call count as well"
                )
            if sum(self.reported_call_types.values()) > self.reported_call_count:
                raise ValueError("Call types add up to more than the total call count")
        if self.member_call_counts and self.reported_call_count is not None:
            for entry in self.member_call_counts:
                if entry.call_count > self.reported_call_count:
                    raise ValueError(
                        "A member cannot be credited with more calls than the "
                        "apparatus ran"
                    )
        return self

    @model_validator(mode="after")
    def _one_entry_per_member(self) -> "ShiftFinalizeRequest":
        """A member listed twice has two answers, and only one can be stored."""
        for entries in (self.manual_hours, self.member_call_counts):
            ids = [entry.user_id for entry in entries or []]
            if len(ids) != len(set(ids)):
                raise ValueError("Each member can be listed only once")
        return self

    @model_validator(mode="after")
    def _report_override_needs_a_reason(self) -> "ShiftFinalizeRequest":
        if (
            self.override_missing_reports
            and not (self.report_override_reason or "").strip()
        ):
            raise ValueError(
                "Give a reason for closing out without the trainee reports"
            )
        return self


class CallTypeOption(BaseModel):
    """One department-defined call type.

    ``slug`` is the stored value and is permanent; ``label`` is display-only.
    Storing the label instead would orphan every historical call the first time
    somebody corrected a typo in settings.
    """

    slug: str = Field(..., min_length=1, max_length=50, pattern=r"^[a-z0-9_]+$")
    label: str = Field(..., min_length=1, max_length=100)

    @field_validator("slug")
    @classmethod
    def _reject_reserved_slug(cls, v: str) -> str:
        # `unclassified` is the synthetic bucket a call with no type falls
        # into. A configured type sharing that slug is indistinguishable from
        # the remainder: the call-volume report merges the two into one key,
        # the label map overwrites whatever the department named it, and the
        # combined count reconciles to neither.
        if v == UNCLASSIFIED_CALL_TYPE:
            raise ValueError(
                f"'{UNCLASSIFIED_CALL_TYPE}' is reserved for calls with no "
                f"type. Name the type something else."
            )
        return v

    # Retirement, not deletion. An inactive type is no longer offered at
    # close-out but stays configured, so the calls already filed under it keep
    # resolving to a label instead of reading as an orphaned slug in last
    # year's reports. Defaults True: entries stored before this field existed
    # are active, and an absent setting must mean current behaviour
    # (pitfall #19).
    active: bool = True


class CallTrackingSettings(BaseModel):
    """How the department records call volume.

    Defaults to ``detailed`` — what every existing org already does. A missing
    setting must never read as "off" (pitfall #19): that would silently stop
    call logging for every installation on upgrade.
    """

    mode: str = Field(default=CallTrackingMode.DETAILED)
    # Deliberately unbounded *here*. This class is built on the read path too,
    # from a JSON column that predates the cap and is hand-editable, so a
    # length limit on the field turns an over-long stored list into a 500 on
    # the one endpoint that could shorten it. The cap is enforced where it
    # means something — on a write, and as a ratchet, so an organization
    # already over it can still save a list that does not grow.
    call_types: List[CallTypeOption] = Field(default_factory=list)

    @model_validator(mode="after")
    def _validate(self) -> "CallTrackingSettings":
        if self.mode not in CallTrackingMode.ALL:
            raise ValueError(f"mode must be one of {', '.join(CallTrackingMode.ALL)}")
        seen = set()
        # Close-out renders the label and not the slug, so two types sharing
        # one label are two indistinguishable count fields writing to
        # different keys — and the officer has no way to tell which is which.
        # Normalized, because "EMS" and "ems" are the same word on screen.
        # Checked across retired types too: their labels still appear in
        # reports, where the same ambiguity reads as one type counted twice.
        labels_seen: dict = {}
        for entry in self.call_types:
            if entry.slug in seen:
                raise ValueError(f"Duplicate call type slug: {entry.slug}")
            seen.add(entry.slug)

            key = " ".join(entry.label.split()).casefold()
            if key in labels_seen:
                raise ValueError(
                    f"Two call types share the name '{entry.label}' "
                    f"({labels_seen[key]} and {entry.slug}). Officers see only "
                    f"the name, so it has to be unique."
                )
            labels_seen[key] = entry.slug
        return self


class CloseoutAttendanceEntry(BaseModel):
    """One member's actual on/off times, as confirmed by the officer."""

    user_id: UUID
    checked_in_at: Optional[UTCDateTime] = None
    checked_out_at: Optional[UTCDateTime] = None

    @model_validator(mode="after")
    def _order(self) -> "CloseoutAttendanceEntry":
        if (
            self.checked_in_at
            and self.checked_out_at
            and self.checked_out_at <= self.checked_in_at
        ):
            raise ValueError("A member cannot leave before they arrived")
        return self


class CloseoutAttendanceRequest(BaseModel):
    """Step 1 of close-out — who was on, and when."""

    entries: List[CloseoutAttendanceEntry] = Field(default_factory=list)


class CloseoutCallsRequest(BaseModel):
    """Step 2 of close-out — how many calls the apparatus ran.

    Carries no incident detail, for the same reason the finalize payload does
    not: there is nowhere to put an address or a narrative, so none can arrive.
    """

    reported_call_count: Optional[int] = Field(
        default=None, ge=0, le=MAX_CALLS_PER_SHIFT
    )
    reported_call_types: Optional[
        dict[str, Annotated[int, Field(ge=0, le=INT32_MAX)]]
    ] = Field(default=None, max_length=MAX_REPORTED_CALL_TYPES)
    # Bounded to match the picker's own ceiling
    # (CallTrackingService.MAX_ATTACHABLE_CALLS) — each id costs the server a
    # lookup, so an unbounded list is a free multiplier on a single
    # authenticated request.
    attach_call_ids: Optional[List[UUID]] = Field(default=None, max_length=200)
    # Calls this shift claimed earlier and the officer has unticked. Only this
    # shift's own response is removed, and only from a call another unit is
    # also on — a call this shift alone logged is corrected through the count.
    detach_call_ids: Optional[List[UUID]] = Field(default=None, max_length=200)

    @model_validator(mode="after")
    def _validate(self) -> "CloseoutCallsRequest":
        overlap = set(self.attach_call_ids or []) & set(self.detach_call_ids or [])
        if overlap:
            raise ValueError("A call cannot be attached and detached in one save")
        if self.reported_call_types:
            if self.reported_call_count is None:
                raise ValueError(
                    "A call-type breakdown needs a total call count as well"
                )
            if any(v < 0 for v in self.reported_call_types.values()):
                raise ValueError("Call type counts cannot be negative")
            if sum(self.reported_call_types.values()) > self.reported_call_count:
                raise ValueError("Call types add up to more than the total call count")
        return self


class CloseoutMemberState(UTCResponseBase):
    """A member's saved close-out state, for redisplay on resume."""

    user_id: UUID
    user_name: str = ""
    checked_in_at: Optional[datetime] = None
    checked_out_at: Optional[datetime] = None
    hours: float = 0.0
    # None means the officer has not set credit yet — the wizard shows the
    # apparatus count, not a deliberate zero.
    call_count: Optional[int] = None
    missing_checkout: bool = False


class CloseoutAttachableCall(UTCResponseBase):
    """A call another unit logged that this shift's apparatus may also claim."""

    id: UUID
    call_date: date
    call_type: Optional[str] = None
    source: str
    # The other units on the call — never this shift's own apparatus.
    apparatus_ids: List[str] = Field(default_factory=list)
    # What an officer recognises the call by ("Engine 5 logged an MVA").
    unit_labels: List[str] = Field(default_factory=list)
    # This shift already claims the call; unticking it in the picker detaches.
    attached: bool = False


class MissingTraineeReport(BaseModel):
    user_id: str
    name: str


class TraineeReportRequirementResponse(BaseModel):
    """What close-out still needs in trainee reports, for the close-out screens."""

    required: bool
    missing: List[MissingTraineeReport]
    # Shift evaluations still to be submitted. Listed whatever ``required``
    # says: an evaluation is required by the form attached to a program, not
    # by the report setting. ``name`` carries the program(s) in brackets.
    missing_evaluations: List[MissingTraineeReport] = []
    # Whether the caller may close out without them (scheduling.manage).
    can_override: bool


class CloseoutStateResponse(UTCResponseBase):
    """Everything the close-out wizard needs, including where to resume."""

    shift_id: UUID
    is_finalized: bool
    # 0 = not started, 1 = attendance saved, 2 = calls saved.
    closeout_step: int = 0
    call_tracking_mode: str
    call_types: List[CallTypeOption] = Field(default_factory=list)
    members: List[CloseoutMemberState] = Field(default_factory=list)
    combined_hours: float = 0.0
    reported_call_count: int = 0
    reported_call_types: dict[str, int] = Field(default_factory=dict)
    attachable_calls: List[CloseoutAttachableCall] = Field(default_factory=list)
    # The member whose times the caller may not change: their own, when they
    # are admitted as the shift's officer without scheduling.manage (owner
    # decision 2026-11-16, ADV2-8). None when the caller may record everyone.
    own_hours_locked_user_id: Optional[UUID] = None
    # Kept through a reopening, so the officer must see it to correct it.
    pass_down_notes: Optional[str] = None


class ShiftCancelRequest(BaseModel):
    """Optional request body for cancelling a shift."""

    reason: Optional[ColumnText] = None


class ShiftReopenRequest(BaseModel):
    """Request body for reopening a finalized shift for corrections."""

    reason: Optional[str] = None


class LateSignupOpenRequest(BaseModel):
    """Reopen signup on one shift for a bounded number of minutes.

    Capped at twelve hours: an officer needs minutes to fill a seat on the
    night, and an unbounded value would silently switch the cutoff off for
    that shift forever, which is the state this feature exists to end.
    """

    minutes: int = Field(..., ge=1, le=720)


class ShiftAttendanceResponse(UTCResponseBase):
    """Schema for shift attendance response"""

    id: UUID
    shift_id: UUID
    user_id: UUID
    user_name: Optional[str] = None
    checked_in_at: Optional[datetime] = None
    checked_out_at: Optional[datetime] = None
    duration_minutes: Optional[int] = None
    call_count: Optional[int] = None
    created_at: datetime
    # Set by the member's own check-out when it came more than an hour after
    # the shift ended and was recorded at that hour instead (SCH2-5).
    check_out_capped: bool = False

    model_config = _response_config


# ============================================
# Pre-Shift Work Schemas
# ============================================


class PreShiftWorkDecision(str, PyEnum):
    APPROVE = "approve"
    REJECT = "reject"


class PreShiftEligibleShift(UTCResponseBase):
    """An upcoming shift a member may log pre-shift work against."""

    id: UUID
    shift_date: date
    start_time: datetime
    end_time: Optional[datetime] = None
    apparatus_id: Optional[str] = None
    apparatus_name: Optional[str] = None
    apparatus_unit_number: Optional[str] = None
    position: Optional[str] = None
    on_scanned_apparatus: bool = False


class PreShiftEligibleShiftsResponse(BaseModel):
    """``enabled`` is false when the department has turned the feature off."""

    enabled: bool
    shifts: List[PreShiftEligibleShift] = Field(default_factory=list)


class PreShiftWorkStart(BaseModel):
    shift_id: UUID
    # The vehicle that was scanned; either apparatus table's id.
    apparatus_id: Optional[str] = Field(default=None, max_length=36)


class PreShiftWorkEnd(BaseModel):
    note: Optional[str] = Field(default=None, max_length=2000)


class PreShiftWorkReview(BaseModel):
    """An officer's decision. Times are optional corrections, and ``ended_at``
    is required only for a session the member never ended."""

    decision: PreShiftWorkDecision
    approved_minutes: Optional[int] = Field(default=None, ge=1, le=1440)
    started_at: Optional[datetime] = None
    ended_at: Optional[datetime] = None
    review_note: Optional[str] = Field(default=None, max_length=2000)


class PreShiftWorkSessionResponse(UTCResponseBase):
    id: UUID
    shift_id: UUID
    user_id: UUID
    user_name: Optional[str] = None
    apparatus_id: Optional[str] = None
    apparatus_name: Optional[str] = None
    started_at: datetime
    ended_at: Optional[datetime] = None
    duration_minutes: Optional[int] = None
    note: Optional[str] = None
    status: str
    approved_minutes: Optional[int] = None
    reviewed_by: Optional[UUID] = None
    reviewed_by_name: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    review_note: Optional[str] = None
    created_at: Optional[datetime] = None
    shift_date: Optional[date] = None
    shift_start_time: Optional[datetime] = None
    shift_end_time: Optional[datetime] = None
    shift_apparatus_name: Optional[str] = None
    shift_officer_id: Optional[UUID] = None
    shift_is_finalized: bool = False


# ============================================
# Shift Detail & List Schemas
# ============================================


class PlatoonRosterEntry(BaseModel):
    """A platoon member's status for a specific shift."""

    user_id: UUID
    user_name: str
    # "assigned" (on the shift), "on_leave" (a leave of absence that date),
    # "time_off" (approved scheduling time off that date, 2026-12-01),
    # "not_cleared" (not cleared to take a crew seat that date), or "available" (in the platoon, not assigned, could fill in).
    status: str

    model_config = _response_config


class PlatoonMember(BaseModel):
    """A member shown in the department-wide platoon overview."""

    user_id: UUID
    user_name: str
    rank: Optional[str] = None

    model_config = _response_config


class PlatoonGroup(BaseModel):
    """A platoon (or the unassigned bucket) and its members.

    ``platoon`` is ``None`` for members with no platoon assigned.
    """

    platoon: Optional[str] = None
    member_count: int = 0
    members: List[PlatoonMember] = []

    model_config = _response_config


class PlatoonOverviewResponse(BaseModel):
    """Department-wide platoon roster: every platoon plus the unassigned bucket."""

    platoons_enabled: bool = False
    groups: List[PlatoonGroup] = []

    model_config = _response_config


class PlatoonBulkAssign(BaseModel):
    """Assign a platoon (or clear it, with ``platoon=None``) for many members."""

    user_ids: List[UUID] = Field(..., min_length=1, max_length=500)
    platoon: Optional[str] = Field(None, max_length=20)


class PlatoonBulkAssignResult(BaseModel):
    """Result of a bulk platoon assignment."""

    updated: int = 0
    platoon: Optional[str] = None

    model_config = _response_config


class ShiftDetailResponse(ShiftResponse):
    """Extended shift response with attendees"""

    attendees: List[ShiftAttendanceResponse] = []
    # Full duty-platoon roster for the shift's platoon (when set), so officers
    # can see who is on, who is on leave, and who could fill in / be held over.
    platoon_roster: List[PlatoonRosterEntry] = []
    # Whether check-in is inside its window, and the reason when it is not.
    # Declared so the response model does not strip them: the check-in screen
    # disables its button on these rather than reimplementing the rule, and
    # undeclared keys leave it offering an action the API refuses.
    checkin_open: bool = True
    checkin_closed_reason: Optional[str] = None
    # Whether *this viewer* may still be seated on the shift, and why not when
    # they may not. Resolved against the viewer's own deadline — a member's
    # closes at the start, an officer's after the department's grace window —
    # so the panel disables the right button rather than reimplementing the
    # rule and drifting from what the API enforces.
    signup_open: bool = True
    signup_closed_reason: Optional[str] = None

    model_config = _response_config


class ShiftsListResponse(BaseModel):
    """Schema for paginated shifts list"""

    shifts: List[ShiftResponse]
    total: int
    skip: int
    limit: int


# ============================================
# Summary Schemas
# ============================================


class OutreachCreditSummary(BaseModel):
    """What crediting past outreach sheets does, or would do.

    ``applied`` is False for the preview, which changes nothing.
    """

    applied: bool
    sheets: int
    sheets_waiting_for_event: int
    sheets_awaiting_finalize: int
    volunteers: int
    attendance_updated: int
    entries_credited: int
    hours: float


class SchedulingSummary(BaseModel):
    """Schema for scheduling module summary.

    The shift counts are of *scheduled* shifts; the hours figure is of hours
    actually *worked* (from attendance). The names carry that distinction
    because the two are routinely compared and will not match.
    """

    shifts_scheduled: int
    shifts_scheduled_this_week: int
    shifts_scheduled_this_month: int
    hours_worked_this_month: float
    # Setup progress, read by the administration hub's getting-started guide.
    active_templates: int = 0
    active_patterns: int = 0


class MemberHoursMonth(BaseModel):
    """One calendar month of a member's own shift work.

    Credited and pending are reported side by side rather than combined:
    hours count toward the member's record once an officer finalizes the
    shift, and showing the two as one number would have a member believe
    time is credited that a close-out could still change.
    """

    year: int
    month: int = Field(ge=1, le=12)
    shifts: int = 0
    hours: float = 0.0
    calls: int = 0
    pending_shifts: int = 0
    pending_hours: float = 0.0
    # Shifts logged on another jurisdiction's apparatus. Counted, but kept
    # apart from ``hours`` so the department's own shift record is not
    # silently mixed with time the member reported themselves.
    external_shifts: int = 0
    external_hours: float = 0.0
    # Calls credited on outside units (recorded only by a historical import).
    external_calls: int = 0
    # How much of ``shifts`` / ``hours`` was on recall shifts — a part of
    # them, never added to them.
    on_call_shifts: int = 0
    on_call_hours: float = 0.0


class MemberHoursTotals(BaseModel):
    """Totals over a run of :class:`MemberHoursMonth`, on the same terms."""

    shifts: int = 0
    hours: float = 0.0
    calls: int = 0
    pending_shifts: int = 0
    pending_hours: float = 0.0
    # Shifts logged on another jurisdiction's apparatus. Counted, but kept
    # apart from ``hours`` so the department's own shift record is not
    # silently mixed with time the member reported themselves.
    external_shifts: int = 0
    external_hours: float = 0.0
    # Calls credited on outside units (recorded only by a historical import).
    external_calls: int = 0
    # How much of ``shifts`` / ``hours`` was on recall shifts — a part of
    # them, never added to them.
    on_call_shifts: int = 0
    on_call_hours: float = 0.0


class MemberHoursYear(BaseModel):
    """One year of :class:`MemberHoursMonth`, with its totals."""

    year: int
    totals: MemberHoursTotals
    months: List[MemberHoursMonth]


class SeatHoursMember(BaseModel):
    """One member's credited department shifts in the seat asked about."""

    user_id: str
    shifts: int = 0
    hours: float = 0.0
    calls: int = 0


class SeatHoursResponse(BaseModel):
    """Every member's time in one seat over a period, for the roster's
    Time in seat filter: the same figures Hours by Position reports."""

    position: str
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    members: List[SeatHoursMember]


class MemberPositionTotals(BaseModel):
    """A member's credited department shifts in one position.

    ``position`` is the seat they held (``driver``, ``officer``, a
    department's own seat), or None for shifts with no seat recorded. Outside
    agencies' hours are not positions; they are ``external_*`` on the totals.
    """

    position: Optional[str] = None
    shifts: int = 0
    hours: float = 0.0
    calls: int = 0


class MemberHoursHistoryResponse(BaseModel):
    """A member's own year of shift hours and calls, month by month.

    ``months`` always holds twelve entries, so a quiet month reads as a
    quiet month rather than as missing data. ``current_month`` and
    ``previous_month`` carry their own year because the month that just
    ended is in the previous year every January.
    """

    year: int
    # None when the member has no attendance at all — the year picker then
    # has only the current year to offer.
    earliest_year: Optional[int] = None
    timezone: str
    months: List[MemberHoursMonth]
    #: The selected year only. ``all_time`` is every year on record.
    totals: MemberHoursTotals
    all_time: MemberHoursTotals
    current_month: MemberHoursMonth
    # Kept for the endpoint contract. The member's own screen stopped
    # rendering it when the summary cards moved to this month / this year /
    # all time; dropping the field would break any other caller for nothing.
    previous_month: MemberHoursMonth
    #: Every year on record, newest first, each with its twelve months — the
    #: year headings of the member's shift list, which show every year at
    #: once rather than only the selected one. Slices of the same per-month
    #: aggregate as ``months`` and ``all_time``, so a heading cannot disagree
    #: with the chart for its year.
    years: List[MemberHoursYear] = Field(default_factory=list)
    #: What the department calls itself beside its own shifts: its short name,
    #: or its full name when none is set.
    department_label: Optional[str] = None
    #: Every month with any attendance, credited, pending or external, oldest
    #: first. The same buckets ``months`` and ``all_time`` are cut from, so the
    #: Past view of My Shifts can show any year, or all time, in the figures the
    #: Hours tab shows, from one request.
    history: List[MemberHoursMonth] = Field(default_factory=list)
    #: Credited department shifts by the position held, in the selected year
    #: and over all time; most hours first.
    positions: List[MemberPositionTotals] = Field(default_factory=list)
    all_time_positions: List[MemberPositionTotals] = Field(default_factory=list)


class MemberDepartmentShift(UTCResponseBase):
    """One of a member's shifts on this department's own schedule.

    ``hours`` is the member's attendance plus any approved pre-shift work on
    the shift — what the shift contributes to the month totals beside it once
    it is credited. ``credited`` is false until an officer finalizes the
    shift; until then the hours are not in any total, and ``calls`` is None
    because call credit is only recorded at finalization.
    """

    shift_id: str
    shift_date: date
    start_time: datetime
    end_time: Optional[datetime] = None
    hours: float
    calls: Optional[int] = None
    credited: bool
    on_call: bool = False
    unit: Optional[str] = None
    template_name: Optional[str] = None
    position: Optional[str] = None


class MemberShiftHistoryResponse(BaseModel):
    """A member's shifts in one year: the department's own and those logged
    with other departments, as two lists the screen interleaves by date.

    External entries are every status, not only counted ones — the member
    sees a pending entry awaiting approval and a rejected one with its reason.
    ``external_total`` exceeds ``len(external_shifts)`` only when the year
    holds more entries than the endpoint returns at once.
    """

    year: int
    department_shifts: List[MemberDepartmentShift]
    external_shifts: List[ExternalShiftHoursResponse]
    external_total: int


class SchedulingWidgetFilters(BaseModel):
    """Saved defaults for the scheduling dashboard widgets."""

    platoon: Optional[str] = Field(None, max_length=20)
    horizon_days: int = Field(14, ge=1, le=93)


class SchedulingWidgetPreferences(BaseModel):
    widgets: dict[str, SchedulingWidgetFilters] = Field(default_factory=dict)


class SchedulingWidgetPreferencesResponse(SchedulingWidgetPreferences):
    """Saved defaults plus the filter values a save would accept.

    The platoon filter only accepts a value some shift in the department
    carries, so the dashboard offers these as choices rather than asking an
    officer to type one.
    """

    available_platoons: list[str] = Field(default_factory=list)


class SchedulingWidgetSummary(BaseModel):
    timezone: str
    window_start: datetime
    window_end: datetime
    today_staffing: int
    future_coverage_gaps: int
    open_slots: int
    pending_staffing_changes: int
    incomplete_closeouts: int
    workload_imbalance: int
    scheduling_enabled: bool = True


# ============================================
# Shift Call Schemas
# ============================================


class ShiftCallCreate(BaseModel):
    """Schema for creating a shift call"""

    # Length bounds mirror the String(100) DB columns (a clean 422 instead of
    # a DB-level error) and cap the Text/JSON columns against oversized
    # payloads. responding_members holds user-id strings.
    incident_number: Optional[str] = Field(None, max_length=100)
    incident_type: str = Field(min_length=1, max_length=100)
    dispatched_at: Optional[UTCDateTime] = None
    on_scene_at: Optional[UTCDateTime] = None
    cleared_at: Optional[UTCDateTime] = None
    cancelled_en_route: bool = False
    medical_refusal: bool = False
    responding_members: Optional[List[Annotated[str, Field(max_length=64)]]] = Field(
        None, max_length=100
    )
    notes: Optional[str] = Field(None, max_length=2000)


class ShiftCallUpdate(RefusesNull):
    """Schema for updating a shift call"""

    incident_number: Optional[str] = Field(None, max_length=100)
    incident_type: Optional[str] = Field(None, min_length=1, max_length=100)
    dispatched_at: Optional[UTCDateTime] = None
    on_scene_at: Optional[UTCDateTime] = None
    cleared_at: Optional[UTCDateTime] = None
    cancelled_en_route: Optional[bool] = None
    medical_refusal: Optional[bool] = None
    responding_members: Optional[List[Annotated[str, Field(max_length=64)]]] = Field(
        None, max_length=100
    )
    notes: Optional[str] = Field(None, max_length=2000)

    # All three are nullable columns behind response fields that are plain
    # str / bool, so a stored NULL would be written and then fail to serialize
    # on every read of the call.
    null_refused = frozenset({"incident_type", "cancelled_en_route", "medical_refusal"})


class ShiftCallResponse(UTCResponseBase):
    """Schema for shift call response"""

    id: UUID
    organization_id: UUID
    shift_id: UUID
    incident_number: Optional[str] = None
    incident_type: str
    dispatched_at: Optional[datetime] = None
    on_scene_at: Optional[datetime] = None
    cleared_at: Optional[datetime] = None
    cancelled_en_route: bool = False
    medical_refusal: bool = False
    responding_members: Optional[List[str]] = None
    notes: Optional[str] = None
    created_at: datetime

    model_config = _response_config


# ============================================
# Enums
# ============================================


class ShiftPosition(str, PyEnum):
    """The built-in crew seats.

    Not the set a request may name: requests carry a ``SeatToken``, which also
    admits a department's own seats. This names the built-ins for code and for
    ``CANONICAL_POSITIONS``, which ``tests/test_position_slots.py`` holds equal.
    """

    OFFICER = "officer"
    DRIVER = "driver"
    FIREFIGHTER = "firefighter"
    EMS = "ems"
    # A distinct seat from EMS, not a synonym: a department that staffs an ALS
    # unit needs to say a medic is required, and "was a paramedic, still an
    # EMT" is a state one shared bucket cannot express.
    PARAMEDIC = "paramedic"
    CAPTAIN = "captain"
    LIEUTENANT = "lieutenant"
    PROBATIONARY = "probationary"
    VOLUNTEER = "volunteer"
    OTHER = "other"


class AssignmentStatus(str, PyEnum):
    """Enum for shift assignment statuses"""

    ASSIGNED = "assigned"
    CONFIRMED = "confirmed"
    DECLINED = "declined"
    PENDING = "pending"
    CANCELLED = "cancelled"
    NO_SHOW = "no_show"


class SwapRequestStatus(str, PyEnum):
    """Enum for shift swap request statuses"""

    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"
    CANCELLED = "cancelled"


class TimeOffStatus(str, PyEnum):
    """Enum for time off request statuses"""

    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"
    CANCELLED = "cancelled"


class PatternType(str, PyEnum):
    """Enum for shift pattern types"""

    DAILY = "daily"
    WEEKLY = "weekly"
    PLATOON = "platoon"
    CUSTOM = "custom"


# ============================================
# Shift Template Schemas
# ============================================


class ShiftTemplateCreate(BaseModel):
    """Schema for creating a shift template"""

    name: str = Field(min_length=1, max_length=_NAME_MAX)
    description: Optional[str] = None
    start_time_of_day: str = Field(pattern=_TIME_OF_DAY)
    end_time_of_day: str = Field(pattern=_TIME_OF_DAY)
    duration_hours: float = Field(..., ge=0, le=FLOAT32_MAX)
    color: Optional[str] = Field(None, max_length=_COLOR_MAX)
    positions: TemplatePositionsInput = None
    min_staffing: int = Field(1, ge=0, le=INT32_MAX)
    category: Optional[str] = Field("standard", max_length=20)
    apparatus_type: Optional[str] = Field(None, max_length=50)
    apparatus_id: Optional[str] = None
    is_default: bool = False
    open_to_all_members: bool = False
    # The equipment checklists shifts from this template carry. Naming any
    # replaces apparatus-based resolution; leaving it empty or omitted keeps
    # it. Every id is verified to be in the caller's org before it is stored.
    equipment_check_template_ids: Optional[List[str]] = None


class ShiftTemplateUpdate(BaseModel):
    """Schema for updating a shift template"""

    name: Optional[str] = Field(None, min_length=1, max_length=_NAME_MAX)
    description: Optional[str] = None
    start_time_of_day: Optional[str] = Field(None, pattern=_TIME_OF_DAY)
    end_time_of_day: Optional[str] = Field(None, pattern=_TIME_OF_DAY)
    duration_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    color: Optional[str] = Field(None, max_length=_COLOR_MAX)
    positions: TemplatePositionsInput = None
    min_staffing: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    category: Optional[str] = Field(None, max_length=20)
    apparatus_type: Optional[str] = Field(None, max_length=50)
    apparatus_id: Optional[str] = None
    is_default: Optional[bool] = None
    # A template in use is deactivated rather than deleted; sending True is how
    # it comes back, which resumes the patterns it was holding.
    is_active: Optional[bool] = None
    open_to_all_members: Optional[bool] = None
    # Omitting the key leaves the links alone; sending [] clears them. The
    # form owns this field, so it sends it on every save — an omitted key on
    # an update means "leave this alone" (CLAUDE.md pitfall #1), which would
    # silently keep checklists the officer had just unticked.
    equipment_check_template_ids: Optional[List[str]] = None


class ShiftTemplateResponse(UTCResponseBase):
    """Schema for shift template response"""

    id: UUID
    organization_id: UUID
    name: str
    description: Optional[str] = None
    start_time_of_day: str
    end_time_of_day: str
    duration_hours: float
    color: Optional[str] = None
    positions: Optional[Any] = None
    min_staffing: int = 1
    category: Optional[str] = "standard"
    apparatus_type: Optional[str] = None
    apparatus_id: Optional[str] = None
    is_default: bool = False
    is_active: bool = True
    open_to_all_members: bool = False
    # Read off the ShiftTemplate.equipment_check_template_ids property, in the
    # order an officer arranged them.
    equipment_check_template_ids: List[str] = []
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None

    model_config = _response_config


# ============================================
# Shift Pattern Schemas
# ============================================


class ShiftPatternCreate(BaseModel):
    """Schema for creating a shift pattern"""

    name: str = Field(min_length=1, max_length=_NAME_MAX)
    description: Optional[str] = None
    pattern_type: PatternType
    template_id: Optional[UUID] = None
    rotation_days: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    # Not negative: 2 on and -2 off made the cycle zero days long, and
    # generation divided by it.
    days_on: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    days_off: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    schedule_config: Optional[Any] = None
    start_date: date
    end_date: Optional[date] = None
    assigned_members: Optional[Any] = None


class ShiftPatternUpdate(BaseModel):
    """Schema for updating a shift pattern"""

    name: Optional[str] = Field(None, min_length=1, max_length=_NAME_MAX)
    description: Optional[str] = None
    pattern_type: Optional[PatternType] = None
    template_id: Optional[UUID] = None
    rotation_days: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    # Not negative: 2 on and -2 off made the cycle zero days long, and
    # generation divided by it.
    days_on: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    days_off: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    schedule_config: Optional[Any] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    assigned_members: Optional[Any] = None
    # False pauses the pattern: neither the scheduled run nor manual generation
    # makes new shifts from it until it is set True again.
    is_active: Optional[bool] = None


class ShiftPatternResponse(UTCResponseBase):
    """Schema for shift pattern response"""

    id: UUID
    organization_id: UUID
    name: str
    description: Optional[str] = None
    pattern_type: PatternType
    template_id: Optional[UUID] = None
    rotation_days: Optional[int] = None
    days_on: Optional[int] = None
    days_off: Optional[int] = None
    schedule_config: Optional[Any] = None
    start_date: date
    end_date: Optional[date] = None
    assigned_members: Optional[Any] = None
    is_active: bool = True
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None
    # Names of the inactive templates the pattern names (its own, or the
    # day/night ones in schedule_config). Non-empty means the pattern is not
    # generating shifts (SchedulingService.inactive_templates_by_pattern).
    inactive_templates: list[str] = Field(default_factory=list)

    model_config = _response_config


class PatternAutoGeneration(BaseModel):
    """What automatic generation did with a pattern as it was created."""

    shifts_created: int
    driver_warnings: list[str] = Field(default_factory=list)
    seat_warnings: list[str] = Field(default_factory=list)
    # Why no shifts were made. The pattern itself is saved either way.
    error: Optional[str] = None


class ShiftPatternCreateResponse(ShiftPatternResponse):
    """A new pattern, with the shifts automatic generation made from it.

    ``auto_generated`` is null when automatic generation is off, or when the
    pattern has no dates within the weeks it covers yet.
    """

    auto_generated: Optional[PatternAutoGeneration] = None


class GenerateShiftsRequest(BaseModel):
    """Schema for requesting shift generation from a pattern"""

    start_date: date
    end_date: date


# ============================================
# Shift Assignment Schemas
# ============================================


class ShiftAssignmentCreate(BaseModel):
    """Schema for creating a shift assignment"""

    user_id: UUID
    position: SeatToken = ShiftPosition.FIREFIGHTER.value
    # Required when the shift is a community-outreach signup sheet, ignored
    # otherwise. See ShiftAssignment.outreach_role.
    outreach_role: Optional[str] = Field(None, max_length=100)
    notes: Optional[ColumnText] = None
    # Training slot: mark this seat as a supervised training/rider position and
    # optionally link the trainee's program and the evaluating officer.
    is_training: bool = False
    training_program_id: Optional[str] = None
    training_evaluator_id: Optional[str] = None
    # Seat the member in a custom seat no rank, certification, program or open
    # position grants (SCHED-CUSTOM-SEAT owner decision, 2026-11-01). Requires
    # scheduling.manage; waives only the eligibility check for that seat, is
    # noted on the assignment and audited with ``override_reason``.
    override_seat_eligibility: bool = False
    # Seat a member who is not medically cleared for a seat the department
    # gates under block enforcement (owner decisions, 2026-12-14). Requires
    # scheduling.manage and its own reason, which is audited and never noted
    # on the assignment. Not ``override_reason``: that one is written on the
    # notes the whole crew reads whenever the seat override also applies.
    override_medical_clearance: bool = False
    override_medical_clearance_reason: Optional[str] = Field(None, max_length=500)
    override_reason: Optional[str] = Field(None, max_length=500)


class ShiftAssignmentUpdate(BaseModel):
    """Schema for updating a shift assignment"""

    position: Optional[SeatToken] = None
    assignment_status: Optional[AssignmentStatus] = None
    notes: Optional[ColumnText] = None
    is_training: Optional[bool] = None
    training_program_id: Optional[str] = None
    training_evaluator_id: Optional[str] = None
    # As on ShiftAssignmentCreate, for an edit that moves the member's seat.
    override_seat_eligibility: bool = False
    override_medical_clearance: bool = False
    override_medical_clearance_reason: Optional[str] = Field(None, max_length=500)
    override_reason: Optional[str] = Field(None, max_length=500)


class EmbeddedShiftInfo(BaseModel):
    """Minimal shift data embedded in assignment responses."""

    id: str
    shift_date: Optional[str] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    notes: Optional[str] = None
    apparatus_id: Optional[str] = None
    # Resolved so a member's own shift list can name the rig. Without these the
    # row could only show a date and a position — the id alone is not something
    # anyone can read.
    apparatus_name: Optional[str] = None
    apparatus_unit_number: Optional[str] = None
    shift_officer_id: Optional[str] = None
    color: Optional[str] = None
    # A community outreach signup sheet, and the event it staffs, so a
    # member's own list names the station tour rather than a bare date.
    is_outreach: bool = False
    outreach_title: Optional[str] = None


class ShiftAssignmentResponse(UTCResponseBase):
    """Schema for shift assignment response"""

    id: UUID
    organization_id: UUID
    shift_id: UUID
    user_id: UUID
    user_name: Optional[str] = None
    position: str
    outreach_role: Optional[str] = None
    outreach_role_label: Optional[str] = None
    assignment_status: AssignmentStatus
    assigned_by: Optional[UUID] = None
    confirmed_at: Optional[datetime] = None
    notes: Optional[str] = None
    is_training: bool = False
    training_program_id: Optional[str] = None
    training_program_name: Optional[str] = None
    training_evaluator_id: Optional[str] = None
    training_evaluator_name: Optional[str] = None
    # The member is on a leave of absence that shift's day: a seat they held
    # before the leave was edited, or an outreach sheet they joined.
    on_leave: bool = False
    shift: Optional[EmbeddedShiftInfo] = None
    # Soft, non-blocking advisories attached by the endpoint (EVOC driver
    # eligibility, overtime/hours). Declared here so response_model does not
    # strip them from the assign/signup responses.
    evoc_warnings: Optional[List[Any]] = None
    overtime_warnings: Optional[List[str]] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Shift Swap Request Schemas
# ============================================


class ShiftSwapRequestCreate(BaseModel):
    """Schema for creating a shift swap request"""

    offering_shift_id: UUID
    requesting_shift_id: Optional[UUID] = None
    target_user_id: Optional[UUID] = None
    reason: Optional[ColumnText] = None


class ShiftSwapReview(BaseModel):
    """Schema for reviewing a shift swap request"""

    status: SwapRequestStatus
    reviewer_notes: Optional[ColumnText] = None
    # Approve a two-way exchange even though a member is not qualified for the
    # seat they would take. Waives only that check; the override is noted on
    # the request and audited.
    override_qualification: bool = False


class ShiftSwapOfferResponseRequest(BaseModel):
    """A member answering an offer of someone else's seat.

    Distinct from ``ShiftSwapReview``: that carries a manager's verdict on any
    swap, this one is the answer from the member the offer was made to.
    """

    accept: bool
    note: Optional[str] = None


class ShiftSwapRequestResponse(UTCResponseBase):
    """Schema for shift swap request response"""

    id: UUID
    organization_id: UUID
    requesting_user_id: UUID
    requesting_user_name: Optional[str] = None
    target_user_id: Optional[UUID] = None
    target_user_name: Optional[str] = None
    offering_shift_id: UUID
    offering_shift_date: Optional[date] = None
    offering_shift_start_time: Optional[str] = None
    requesting_shift_id: Optional[UUID] = None
    requesting_shift_date: Optional[date] = None
    requesting_shift_start_time: Optional[str] = None
    # Set once the named colleague agrees to a two-way exchange.
    target_accepted_at: Optional[datetime] = None
    # The exchange is still waiting on that colleague, so no officer may
    # decide it yet.
    awaiting_target: bool = False
    status: SwapRequestStatus
    reason: Optional[str] = None
    reviewed_by: Optional[UUID] = None
    reviewer_notes: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class ShiftSwapRequestsPage(BaseModel):
    """Paginated shift swap request response."""

    items: List[ShiftSwapRequestResponse]
    total: int
    skip: int
    limit: int


class TradeCandidateResponse(BaseModel):
    """A member who could take over the caller's seat on a shift."""

    user_id: str
    user_name: Optional[str] = None
    rank: Optional[str] = None
    rank_display_name: Optional[str] = None
    position: str
    shifts_this_month: int = 0
    owes_trade: bool = False

    model_config = _response_config


class OpenSwapPickupResponse(BaseModel):
    """An open swap the caller is cleared to pick up (W33-4)."""

    swap_request_id: str
    shift_id: str
    shift_date: date
    start_time: Optional[datetime] = None
    end_time: Optional[datetime] = None
    position: Optional[str] = None
    requesting_user_name: Optional[str] = None
    apparatus_label: Optional[str] = None
    reason: Optional[str] = None

    model_config = _response_config


class ExchangeCandidateResponse(BaseModel):
    """A seat the caller could exchange theirs for, with both sides qualified."""

    shift_id: str
    shift_date: date
    start_time: Optional[datetime] = None
    user_id: str
    user_name: Optional[str] = None
    position: Optional[str] = None

    model_config = _response_config


# ============================================
# Standing Shift Schemas
# ============================================


class StandingShiftPattern(str, PyEnum):
    """How often a standing shift claim repeats."""

    WEEKLY = "weekly"
    BIWEEKLY = "biweekly"
    MONTHLY = "monthly"


class StandingShiftPeriod(str, PyEnum):
    """Which half of the day a standing claim targets."""

    DAY = "day"
    NIGHT = "night"


class StandingShiftBase(BaseModel):
    """The pattern a standing claim repeats on."""

    pattern: StandingShiftPattern = StandingShiftPattern.WEEKLY
    # 0 = Sunday … 6 = Saturday, matching the member-facing weekday picker.
    weekday: int = Field(..., ge=0, le=6)
    period: StandingShiftPeriod = StandingShiftPeriod.DAY
    start_date: date
    end_date: date
    apparatus_id: Optional[str] = None

    @model_validator(mode="after")
    def _check_range(self) -> "StandingShiftBase":
        if self.end_date < self.start_date:
            raise ValueError("end_date must be on or after start_date")
        return self


class StandingShiftCreate(StandingShiftBase):
    """Schema for creating a standing shift claim."""

    position: SeatToken = ShiftPosition.FIREFIGHTER.value


class StandingShiftResponse(UTCResponseBase):
    """Schema for a standing shift claim."""

    id: UUID
    organization_id: UUID
    user_id: UUID
    pattern: str
    weekday: int
    period: str
    position: str
    apparatus_id: Optional[str] = None
    start_date: date
    end_date: date
    is_active: bool = True
    ended_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class StandingShiftPreviewDate(BaseModel):
    """One date in a standing series, and whether it can be claimed.

    ``status`` is reported for every date rather than only the claimable ones:
    a preview that silently dropped the rest would understate the commitment
    the member is about to make.
    """

    date: date
    shift_id: Optional[str] = None
    # available | conflict | already_yours | full | no_shift
    status: str


class StandingShiftPreviewResponse(BaseModel):
    """The dates a standing claim would cover, with conflicts flagged."""

    dates: List[StandingShiftPreviewDate]
    claimable_count: int = 0
    conflict_count: int = 0
    missing_count: int = 0


class StandingShiftCreateResult(BaseModel):
    """What creating a standing claim actually did."""

    claim: StandingShiftResponse
    claimed: int = 0
    skipped: int = 0
    no_shift: int = 0


# ============================================
# Shift Time Off Schemas
# ============================================


class ShiftTimeOffCreate(BaseModel):
    """Schema for creating a time off request"""

    start_date: date
    end_date: date
    reason: Optional[ColumnText] = None

    @model_validator(mode="after")
    def validate_date_range(self) -> "ShiftTimeOffCreate":
        if self.end_date < self.start_date:
            raise ValueError("end_date must not be before start_date")
        return self


class ShiftTimeOffReview(BaseModel):
    """Schema for reviewing a time off request"""

    status: TimeOffStatus
    reviewer_notes: Optional[ColumnText] = None


class ShiftTimeOffResponse(UTCResponseBase):
    """Schema for time off request response"""

    id: UUID
    organization_id: UUID
    user_id: UUID
    user_name: Optional[str] = None
    start_date: date
    end_date: date
    status: TimeOffStatus
    reason: Optional[str] = None
    reviewer_notes: Optional[str] = None
    approved_by: Optional[UUID] = None
    approved_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime
    # True when the caller may approve or deny this pending request as the
    # requester's supervisor today (owner decision 2026-11-01). Scheduling
    # officers review every request regardless; this flags the extra path.
    reviewable_as_supervisor: bool = False

    model_config = _response_config


class ShiftTimeOffRequestsPage(BaseModel):
    """Paginated time-off request response."""

    items: List[ShiftTimeOffResponse]
    total: int
    skip: int
    limit: int


# ============================================
# Shift Signup (Member Self-Service)
# ============================================


class ShiftSignupRequest(BaseModel):
    """Schema for a member signing up for an open shift position"""

    position: SeatToken = ShiftPosition.FIREFIGHTER.value
    # Required on a community-outreach signup sheet and ignored everywhere
    # else. Its vocabulary is the department's own (tour guide, educator,
    # facilitator) and it is not a crew seat, which is why it is a separate
    # field from ``position`` — see ShiftAssignment.outreach_role.
    outreach_role: Optional[str] = Field(None, max_length=100)


class ShiftWaitlistRequest(BaseModel):
    """A member asking to wait for a role on a full volunteer signup sheet."""

    outreach_role: Optional[str] = Field(None, max_length=100)


class ShiftWaitlistResponse(BaseModel):
    """The member's place on a signup sheet's waiting list."""

    shift_id: str
    outreach_role: str
    outreach_role_label: str


# ============================================
# Position Eligibility
# ============================================


class EligiblePositionsResponse(BaseModel):
    """Positions the current user is eligible to sign up for."""

    positions: List[str]
    is_excluded: bool = False
    #: Of ``positions``, the ones that still have an unclaimed seat on the
    #: shift — empty when no ``shift_id`` was asked about. Reported separately
    #: rather than by narrowing ``positions`` so a screen can tell "you are not
    #: cleared for this shift" apart from "your positions are all taken", which
    #: need different answers and send the member to different people.
    open_positions: List[str] = []


class SchedulingEligibilitySettings(BaseModel):
    """Org-level scheduling eligibility configuration."""

    excluded_membership_types: Optional[List[str]] = None
    open_positions: Optional[List[str]] = None


class SchedulingEligibilitySettingsResponse(BaseModel):
    """Current scheduling eligibility settings for the org."""

    excluded_membership_types: List[str]
    open_positions: List[str]


class PositionEligibilitySource(BaseModel):
    """One reason a member holds a position.

    ``type`` is ``rank``, ``position``, ``qualification``, ``training`` or
    ``open``; ``label`` names the specific rank, held position, qualification
    or completed program so an officer can see *why* without cross-referencing
    the settings screens. Every type here needs a matching entry in the roster
    page's ``SOURCE_STYLES`` — an unmapped one falls back to the rank badge's
    icon and colour and reads as a duplicate rank rather than as a distinct
    source, which is how three different source types came to render
    identically.

    ``expires_on`` is set only for ``qualification``, and only when that card
    actually expires. It is the one source that lapses without anyone editing a
    record, so the date is the difference between "cleared" and "cleared until
    March" on a screen used to staff future shifts.
    """

    type: str
    label: str
    expires_on: Optional[date] = None


class RosterApparatusClearance(BaseModel):
    """An apparatus the member holds a current operator record on."""

    apparatus_id: str
    unit_number: str
    certification_expiration: Optional[date] = None


class PositionRosterMember(BaseModel):
    """A member eligible for a position, with the basis for that eligibility."""

    user_id: str
    user_name: str
    rank: Optional[str] = None
    rank_display_name: Optional[str] = None
    membership_type: str
    platoon: Optional[str] = None
    sources: List[PositionEligibilitySource]
    evoc_level_number: Optional[int] = None
    evoc_level_name: Optional[str] = None
    apparatus_cleared: List[RosterApparatusClearance] = []


class PositionRosterResponse(BaseModel):
    """Department-wide roster of everyone eligible for a shift position."""

    position: str
    members: List[PositionRosterMember]
    excluded_membership_types: List[str]
    is_open_position: bool


class CalendarFeedResponse(BaseModel):
    """The member's personal ICS calendar-feed token and relative path."""

    token: str
    feed_path: str


class SchedulingFeatureSettings(BaseModel):
    """Department-wide scheduling feature toggles (readable by any member)."""

    platoons_enabled: bool = False
    # Overtime advisory: when max_hours_per_window > 0, assigning a member is
    # flagged (soft, non-blocking) if their scheduled hours in the trailing
    # window exceed the cap. 0/None disables the check.
    max_hours_per_window: Optional[float] = Field(default=None, ge=0, le=336)
    hours_window_days: int = Field(default=7, ge=1, le=31)
    # Auto-generation: when enabled, a daily task keeps active patterns
    # generating shifts this many weeks ahead.
    auto_generate_enabled: bool = False
    auto_generate_weeks: int = Field(default=4, ge=1, le=52)
    # Lifecycle enforcement
    require_end_of_shift_checks: bool = False
    restrict_checkin_to_assigned: bool = False
    # Members may log timed pre-shift work against an upcoming shift from the
    # vehicle check-in screen while that shift's check-in is not yet open.
    # Defaults on; an officer approves each session before it counts.
    pre_shift_work_enabled: bool = True
    # Signup window. Self-signup closes this many minutes *before* the shift
    # starts; 0 keeps it open right up to the start instant, which is the
    # behaviour every existing department has (pitfall #19 — an absent setting
    # must mean "current behaviour", never a new restriction nobody asked for).
    signup_closes_minutes_before: int = Field(default=0, ge=0, le=10080)
    # How long past the start an officer holding scheduling.assign may still
    # seat somebody. Members are already closed out by then. scheduling.manage
    # is never bounded, and an officer can reopen an individual shift for
    # longer, so this is the routine case rather than the only way in.
    late_signup_grace_minutes: int = Field(default=60, ge=0, le=1440)
    # How long past its start a shift with no recorded `end_time` still counts
    # as running, for the roster lock. Resolved server-side from the
    # department's check-in setting and reported so the client's own lock
    # agrees rather than hardcoding a second number; read-only, and ignored on
    # a PUT.
    open_ended_shift_cushion_hours: int = Field(default=12, ge=0, le=72)
    # Driver qualification. Defaults on: a member without the EVOC level an
    # apparatus requires cannot be seated as its driver. Inert until an admin
    # sets required_evoc_level_id on an apparatus, so switching it on for
    # existing orgs changes nothing until they opt into the requirement.
    enforce_evoc: bool = True
    # Outside-department shifts a member logs wait for an officer's approval
    # before their hours count. Defaults off: an absent setting keeps today's
    # behaviour, where an entry counts as soon as it is logged (pitfall #19).
    external_shifts_require_approval: bool = False
    # Call-volume tracking mode and the department's own call-type list.
    call_tracking: Optional[CallTrackingSettings] = None
    # Calls on record per type slug, all dates. Server-computed and ignored on
    # write — the settings screen needs it to tell an unused type (safe to
    # delete outright) from one carrying a decade of history (retire it
    # instead), and asking the client to supply that would let it decide.
    call_type_usage: dict[str, Annotated[int, Field(ge=0, le=INT32_MAX)]] = Field(
        default_factory=dict
    )
    # Types the editor must not offer to delete. Broader than a non-zero
    # usage count: a filed shift report can outlive the calls it was built
    # from, and deleting the type would leave that report showing a raw slug.
    call_type_locked: List[str] = Field(default_factory=list)


# ============================================
# Basic Apparatus (Lightweight, for non-module departments)
# ============================================


class ApparatusOption(BaseModel):
    """A single vehicle option for shift template assignment"""

    id: Optional[str] = None
    name: str
    unit_number: Optional[str] = None
    apparatus_type: str
    source: str  # "apparatus", "basic", or "default"
    positions: Optional[List[PositionSlot | str]] = None
    min_staffing: Optional[int] = None
    seating_capacity: Optional[int] = None


class ApparatusOptionsResponse(BaseModel):
    """Response for apparatus options endpoint"""

    options: List[ApparatusOption]
    source: str  # primary source used: "apparatus", "basic", or "default"


class BasicApparatusCreate(BaseModel):
    """Schema for creating a basic apparatus entry"""

    unit_number: str = Field(..., min_length=1, max_length=20)
    name: str = Field(..., min_length=1, max_length=100)
    apparatus_type: str = Field(default="engine", max_length=50)
    min_staffing: Optional[int] = Field(default=1, ge=1, le=50)
    positions: SeatListInput = None


class BasicApparatusUpdate(BaseModel):
    """Schema for updating a basic apparatus entry"""

    unit_number: Optional[str] = Field(None, min_length=1, max_length=20)
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    apparatus_type: Optional[str] = Field(None, max_length=50)
    min_staffing: Optional[int] = Field(None, ge=1, le=50)
    positions: SeatListInput = None


class BasicApparatusResponse(UTCResponseBase):
    """Schema for basic apparatus response"""

    id: UUID
    organization_id: UUID
    unit_number: str
    name: str
    apparatus_type: str
    min_staffing: Optional[int] = None
    positions: Optional[List[PositionSlot | str]] = None
    is_active: bool = True
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Shift Compliance Schemas
# ============================================


class MemberComplianceRecord(BaseModel):
    """Per-member compliance status for a single requirement"""

    user_id: str
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    full_name: Optional[str] = None
    rank: Optional[str] = None
    completed_value: float
    percentage: float
    compliant: bool
    shift_count: int
    total_hours: float
    # The part of shift_count / total_hours that came from shifts logged on
    # another jurisdiction's apparatus.
    external_shift_count: int = 0
    external_hours: float = 0.0
    # Set (an ISO date) when a member is short of the target but still inside
    # the requirement's catch-up period. The service already leaves such a
    # member out of total/compliant/non_compliant counts; without the field
    # here the response model stripped it, and the list painted that member
    # red under a header count that excluded them.
    catch_up_deadline: Optional[str] = None


class RequirementComplianceSummary(BaseModel):
    """Compliance summary for a single shift/hours requirement"""

    requirement_id: str
    requirement_name: str
    requirement_type: str
    required_value: float
    frequency: str
    # The window counted. None on a side the window leaves open: a one-time
    # SHIFTS requirement counts every shift on record.
    period_start: Optional[str] = None
    period_end: Optional[str] = None
    members: List[MemberComplianceRecord]
    total_members: int
    compliant_count: int
    non_compliant_count: int
    compliance_rate: float


class ShiftComplianceResponse(BaseModel):
    """Response for shift compliance endpoint"""

    requirements: List[RequirementComplianceSummary]
    reference_date: str
    total_requirements: int
