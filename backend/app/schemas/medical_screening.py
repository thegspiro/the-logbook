"""
Medical Screening Pydantic Schemas

Request and response schemas for the medical screening endpoints.
"""

from datetime import date, datetime, time
from decimal import Decimal
from typing import Annotated, Any, Dict, List, Literal, Optional, Sequence, overload

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

from app.models.medical_screening import (
    ScreeningBillingCadence,
    ScreeningChargePayer,
    ScreeningDueBasis,
    ScreeningStatus,
    ScreeningType,
)
from app.schemas.base import UTCResponseBase
from app.schemas.column_bounds import INT32_MAX, INT32_MIN
from app.services.screening_costs import stored_position_costs
from app.utils.rich_text import FORMAT_HTML, html_to_text, sanitize_html

_SCREENING_TYPES = {e.value for e in ScreeningType}
_SCREENING_STATUSES = {e.value for e in ScreeningStatus}
_BILLING_CADENCES = {e.value for e in ScreeningBillingCadence}
_DUE_BASES = {e.value for e in ScreeningDueBasis}
_CHARGE_PAYERS = {e.value for e in ScreeningChargePayer}

#: The largest price a ``Numeric(10, 2)`` column holds.
MAX_SCREENING_COST = Decimal("99999999.99")

# MS2-20 (owner decision 2026-12-15). Beyond these a typo reads as "never due".
MAX_FREQUENCY_MONTHS = 1200
MAX_GRACE_PERIOD_DAYS = 3650
MAX_FOLLOW_UP_TEXT = 1000
FIRST_REFUSED_YEAR = 2200


def _before_year_limit(value: date) -> date:
    if value.year >= FIRST_REFUSED_YEAR:
        raise ValueError(f"Enter a date before the year {FIRST_REFUSED_YEAR}.")
    return value


#: A date a request may store on a screening record.
ScreeningDate = Annotated[date, AfterValidator(_before_year_limit)]
#: More rows than any department has positions; a bound, not a target.
MAX_POSITION_COSTS = 50


@overload
def _validate_enum(value: str, valid: set[str], field: str) -> str:
    """A string in, the normalized string out."""


@overload
def _validate_enum(value: Optional[str], valid: set[str], field: str) -> Optional[str]:
    """An optional value in: None passes through unchanged."""


def _validate_enum(value: Optional[str], valid: set[str], field: str) -> Optional[str]:
    """Reject request values the DB's ENUM column can't store.

    ``screening_type``/``status`` map to strict MySQL ENUM columns, but the
    request schemas type them as free strings. Without this check an out-of-enum
    value passes Pydantic, reaches MySQL, and fails there with a truncation error
    that surfaces as a 500 (the endpoints only convert ``ValueError`` to 400).
    Normalizing to lowercase first also absorbs the casing mismatch called out in
    the schema-contract pitfall. ``None``/unset is left for the field's own
    optionality to handle.
    """
    if value is None:
        return value
    normalized = value.lower() if isinstance(value, str) else value
    if normalized not in valid:
        raise ValueError(
            f"Invalid {field} '{value}'. Must be one of: {', '.join(sorted(valid))}"
        )
    return normalized


# --- Screening Requirement Schemas ---


class ScreeningPositionCost(BaseModel):
    """What one visit costs for a member holding ``position``.

    ``position`` is a position's name or slug, matched as ``applies_to_roles``
    is. The service refuses one the department does not have, so a typo cannot
    quietly price a member at the standard cost instead. ``position_id``, when
    sent, names the position directly and wins over ``position``: a form
    resending a price it was given keeps working after the position is renamed.
    """

    position_id: Optional[str] = Field(None, max_length=36)
    position: str = Field(..., min_length=1, max_length=100)
    cost: Decimal = Field(..., ge=0, le=MAX_SCREENING_COST, decimal_places=2)

    @field_validator("position")
    @classmethod
    def _strip_position(cls, v: str) -> str:
        stripped = v.strip()
        if not stripped:
            raise ValueError("Position is required")
        return stripped


class ScreeningPositionCostResponse(ScreeningPositionCost):
    """A saved position price, named as the position is named now.

    ``position_removed`` marks a price whose position no longer exists: its
    ``position`` is the name it had when the price was saved, and saving the
    requirement with it still there is refused until the row is removed or
    repointed, so the price never moves to another position on its own.
    """

    position_removed: bool = False


class ScreeningPosition(BaseModel):
    """A position a requirement can be limited to, or priced for."""

    id: str
    name: str
    slug: str


class ScreeningAppliesTo(BaseModel):
    """A position a requirement is limited to, named as it is named now.

    ``removed`` marks an entry no position answers to. Nobody can hold it, so
    it makes the requirement apply to no one; saving with it still listed is
    refused.
    """

    slug: str
    name: str
    removed: bool = False


def _cadence(value: Optional[str]) -> Optional[str]:
    return _validate_enum(value, _BILLING_CADENCES, "billing_cadence")


class ScreeningRequirementBase(BaseModel):
    """Base schema for a screening requirement."""

    name: str = Field(..., min_length=1, max_length=255)
    screening_type: str = Field(
        ...,
        description="Type: physical_exam, medical_clearance, drug_screening, "
        "vision_hearing, fitness_assessment, psychological",
    )
    description: Optional[str] = None
    frequency_months: Optional[int] = Field(
        None,
        description="Recurrence in months. NULL = one-time.",
        ge=INT32_MIN,
        le=INT32_MAX,
    )
    due_basis: str = Field(
        default=ScreeningDueBasis.AFTER_VISIT.value,
        description="How the next due date is worked out: after_visit, "
        "calendar (due_month, and due_day or its last day) or birth_month.",
    )
    due_month: Optional[int] = Field(None, ge=1, le=12)
    due_day: Optional[int] = Field(
        None, ge=1, le=31, description="Null: the month's last day."
    )
    applies_to_roles: Optional[List[str]] = Field(
        None,
        description="Positions this requirement applies to, by slug or name; "
        "stored as slugs. Null: everyone.",
    )
    is_active: bool = True
    grace_period_days: int = Field(
        default=30,
        ge=0,
        description="Days past due before non-compliant.",
        le=INT32_MAX,
    )
    hard_limit_months: Optional[int] = Field(
        None,
        description="Months after the last physical that ended in clearance "
        "when it stops counting, even with a newer visit waiting on the "
        "doctor. Null: no limit.",
    )
    required_for_duty: bool = Field(
        default=False,
        description="Whether this requirement decides if a member is cleared "
        "for duty.",
    )
    standard_reference: Optional[str] = Field(
        None,
        max_length=120,
        description='Where the requirement comes from, e.g. "NFPA 1582" or a '
        "state code section.",
    )
    standard_cost: Optional[Decimal] = Field(
        None,
        ge=0,
        le=MAX_SCREENING_COST,
        decimal_places=2,
        description="What one visit costs, for a member no position price "
        "applies to. Null: not priced.",
    )
    # Sequence rather than List so the response can narrow the entry type.
    position_costs: Optional[Sequence[ScreeningPositionCost]] = Field(
        None,
        max_length=MAX_POSITION_COSTS,
        description="Prices for members holding particular positions; a "
        "member holding several is charged the highest.",
    )
    billing_cadence: str = Field(
        default=ScreeningBillingCadence.PER_VISIT.value,
        description="How often the clinic bills: per_visit, monthly, quarterly",
    )

    @field_validator("standard_reference")
    @classmethod
    def _blank_reference_is_none(cls, v: Optional[str]) -> Optional[str]:
        return (v.strip() or None) if v is not None else None


class ScreeningRequirementCreate(ScreeningRequirementBase):
    """Schema for creating a screening requirement."""

    # Narrowed here rather than on the base: the response inherits the base and
    # must still serialize a row saved before the limits.
    frequency_months: Optional[int] = Field(
        None,
        description="Recurrence in months. NULL = one-time.",
        ge=INT32_MIN,
        le=MAX_FREQUENCY_MONTHS,
    )
    grace_period_days: int = Field(
        default=30,
        ge=0,
        description="Days past due before non-compliant.",
        le=MAX_GRACE_PERIOD_DAYS,
    )
    hard_limit_months: Optional[int] = Field(None, ge=1, le=MAX_FREQUENCY_MONTHS)

    @field_validator("screening_type")
    @classmethod
    def _valid_screening_type(cls, v: str) -> str:
        return _validate_enum(v, _SCREENING_TYPES, "screening_type")

    @field_validator("due_basis")
    @classmethod
    def _valid_due_basis(cls, v: str) -> str:
        return _validate_enum(v, _DUE_BASES, "due_basis")

    @field_validator("billing_cadence")
    @classmethod
    def _valid_cadence(cls, v: str) -> str:
        return _validate_enum(v, _BILLING_CADENCES, "billing_cadence")


class ScreeningRequirementUpdate(BaseModel):
    """Schema for updating a screening requirement."""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    screening_type: Optional[str] = None
    description: Optional[str] = None
    frequency_months: Optional[int] = Field(None, ge=INT32_MIN, le=MAX_FREQUENCY_MONTHS)
    due_basis: Optional[str] = None
    due_month: Optional[int] = Field(None, ge=1, le=12)
    due_day: Optional[int] = Field(None, ge=1, le=31)
    applies_to_roles: Optional[List[str]] = None
    is_active: Optional[bool] = None
    grace_period_days: Optional[int] = Field(None, ge=0, le=MAX_GRACE_PERIOD_DAYS)
    required_for_duty: Optional[bool] = None
    hard_limit_months: Optional[int] = Field(None, ge=1, le=MAX_FREQUENCY_MONTHS)
    standard_reference: Optional[str] = Field(None, max_length=120)
    standard_cost: Optional[Decimal] = Field(
        None, ge=0, le=MAX_SCREENING_COST, decimal_places=2
    )
    # Replaces the whole list; null or [] clears it.
    position_costs: Optional[List[ScreeningPositionCost]] = Field(
        None, max_length=MAX_POSITION_COSTS
    )
    billing_cadence: Optional[str] = None

    @field_validator("screening_type")
    @classmethod
    def _valid_screening_type(cls, v: Optional[str]) -> Optional[str]:
        return _validate_enum(v, _SCREENING_TYPES, "screening_type")

    @field_validator("due_basis")
    @classmethod
    def _valid_due_basis(cls, v: Optional[str]) -> Optional[str]:
        return _validate_enum(v, _DUE_BASES, "due_basis")

    @field_validator("billing_cadence")
    @classmethod
    def _valid_cadence(cls, v: Optional[str]) -> Optional[str]:
        return _cadence(v)

    @field_validator("standard_reference")
    @classmethod
    def _blank_reference_is_none(cls, v: Optional[str]) -> Optional[str]:
        return (v.strip() or None) if v is not None else None


class ScreeningRequirementResponse(ScreeningRequirementBase, UTCResponseBase):
    """Response schema for a screening requirement."""

    id: str
    organization_id: str
    standard_component_key: Optional[str] = Field(
        None,
        description="The standard-library component this requirement was "
        "adopted from, or None for one the department wrote itself.",
    )
    created_at: datetime
    updated_at: datetime

    applies_to_positions: List[ScreeningAppliesTo] = Field(default_factory=list)
    position_costs: Sequence[ScreeningPositionCostResponse] = Field(
        default_factory=list
    )

    model_config = ConfigDict(from_attributes=True)

    @field_validator("position_costs", mode="before")
    @classmethod
    def _stored_position_costs(cls, v: Any) -> List[Dict[str, Any]]:
        # Untyped JSON: a row written some other way reads as the entries it
        # holds in the canonical shape, never as a 500 on the whole list.
        return [
            {"position_id": p.position_id, "position": p.position, "cost": p.cost}
            for p in stored_position_costs(v)
        ]


#: A member's duty clearance: every duty requirement that applies to them is
#: met, one is not, or none applies. Never carries which requirement.
DutyClearanceState = Literal["cleared", "not_cleared", "not_applicable"]


# --- Screening Record Schemas ---


class ScreeningRecordBase(BaseModel):
    """Base schema for a screening record."""

    screening_type: str
    status: str = Field(
        default="scheduled",
        description="Status: scheduled, completed, passed, failed, "
        "pending_review, waived, expired",
    )
    scheduled_date: Optional[date] = None
    # The appointment's wall-clock time in the department's timezone, when
    # known; meaningless without scheduled_date.
    scheduled_time: Optional[time] = None
    completed_date: Optional[date] = None
    expiration_date: Optional[date] = None
    provider_name: Optional[str] = Field(None, max_length=255)
    result_summary: Optional[str] = None
    result_data: Optional[Dict[str, Any]] = None
    notes: Optional[str] = None
    follow_up_needed: Optional[str] = Field(
        None,
        description="What the member still has to provide, in words the member "
        "can read. Open while the status is pending_review or failed.",
    )
    follow_up_due: Optional[date] = None


class ScreeningRecordCreate(ScreeningRecordBase):
    """Schema for creating a screening record."""

    requirement_id: Optional[str] = None
    scheduled_date: Optional[ScreeningDate] = None
    completed_date: Optional[ScreeningDate] = None
    expiration_date: Optional[ScreeningDate] = None
    follow_up_needed: Optional[str] = Field(None, max_length=MAX_FOLLOW_UP_TEXT)
    follow_up_due: Optional[ScreeningDate] = None
    # Not stored: whether this save emails the member that follow-up is needed.
    notify_follow_up: bool = True
    user_id: Optional[str] = None
    prospect_id: Optional[str] = None
    # Not stored: whether this save emails the member a "your screening is
    # scheduled" confirmation, when it schedules them. Off for an appointment
    # the member booked and already knows about.
    notify_member: bool = True

    @field_validator("screening_type")
    @classmethod
    def _valid_screening_type(cls, v: str) -> str:
        return _validate_enum(v, _SCREENING_TYPES, "screening_type")

    @field_validator("status")
    @classmethod
    def _valid_status(cls, v: str) -> str:
        return _validate_enum(v, _SCREENING_STATUSES, "status")

    @field_validator("follow_up_needed")
    @classmethod
    def _blank_follow_up_is_none(cls, v: Optional[str]) -> Optional[str]:
        return (v.strip() or None) if v is not None else None

    @model_validator(mode="after")
    def _exactly_one_subject(self) -> "ScreeningRecordCreate":
        """A record belongs to one member or one prospect — never neither, never
        both (MS-13, owner decision 2026-10-05).

        Compliance resolves records by ``user_id`` or ``prospect_id``, so a
        record with neither counts toward nobody: a physical that was really
        performed and recorded still left the member reading as uncleared. A
        record with both would count twice, under two identities. The update
        schema accepts neither field, so this is the only place it can be set.
        """
        if bool(self.user_id) == bool(self.prospect_id):
            raise ValueError(
                "A screening record must be for exactly one member (user_id) "
                "or one prospect (prospect_id)."
            )
        return self

    @model_validator(mode="after")
    def _time_needs_a_date(self) -> "ScreeningRecordCreate":
        if self.scheduled_time is not None and self.scheduled_date is None:
            raise ValueError("Add the scheduled date for this appointment time.")
        return self


class ScreeningRecordUpdate(BaseModel):
    """Schema for updating a screening record."""

    # The requirement the record satisfies, and the only one (owner decision
    # 2026-11-01). An explicit null unlinks it, after which it counts toward
    # nothing.
    requirement_id: Optional[str] = None
    screening_type: Optional[str] = None
    status: Optional[str] = None
    scheduled_date: Optional[ScreeningDate] = None
    scheduled_time: Optional[time] = None
    completed_date: Optional[ScreeningDate] = None
    expiration_date: Optional[ScreeningDate] = None
    provider_name: Optional[str] = Field(None, max_length=255)
    result_summary: Optional[str] = None
    result_data: Optional[Dict[str, Any]] = None
    notes: Optional[str] = None
    follow_up_needed: Optional[str] = Field(None, max_length=MAX_FOLLOW_UP_TEXT)
    follow_up_due: Optional[ScreeningDate] = None
    # Not stored: whether this save emails the member that follow-up is needed.
    notify_follow_up: bool = True
    # Not stored: whether this save emails the member a "your screening is
    # scheduled" confirmation, when it schedules them. Off for an appointment
    # the member booked and already knows about.
    notify_member: bool = True

    @field_validator("screening_type")
    @classmethod
    def _valid_screening_type(cls, v: Optional[str]) -> Optional[str]:
        return _validate_enum(v, _SCREENING_TYPES, "screening_type")

    @field_validator("status")
    @classmethod
    def _valid_status(cls, v: Optional[str]) -> Optional[str]:
        return _validate_enum(v, _SCREENING_STATUSES, "status")

    @field_validator("follow_up_needed")
    @classmethod
    def _blank_follow_up_is_none(cls, v: Optional[str]) -> Optional[str]:
        return (v.strip() or None) if v is not None else None


#: The clinical narrative on a record (MS-14, owner decision 2026-11-01): who
#: examined the member and what they found. ``medical_screening.view`` alone
#: reads a record without these — they come back null — and
#: ``medical_screening.view_details`` (or ``.manage``, whose edit form writes
#: them) reads them. Everything else on a record is compliance status: the
#: type, the dates, the passed/failed/waived outcome, the linked requirement,
#: who reviewed it.
NARRATIVE_FIELDS: tuple[str, ...] = (
    "provider_name",
    "result_summary",
    "result_data",
    "notes",
    "follow_up_needed",
)


class ScreeningRecordResponse(ScreeningRecordBase, UTCResponseBase):
    """Response schema for a screening record."""

    id: str
    organization_id: str
    requirement_id: Optional[str] = None
    user_id: Optional[str] = None
    prospect_id: Optional[str] = None
    reviewed_by: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    self_recorded: bool = Field(
        default=False,
        description="The record's status was last set by the member it is about.",
    )
    user_name: Optional[str] = None
    prospect_name: Optional[str] = None
    reviewer_name: Optional[str] = None
    requirement_name: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ScreeningChargeUpdate(BaseModel):
    """The screening officer's changes to one visit's charge.

    Owner decision 2026-12-17: a visit's cost comes from its requirement's
    prices, and the officer can set a different figure for this one visit.
    An omitted field is left alone; ``cost_override: null`` returns the visit
    to its price.
    """

    cost_override: Optional[Decimal] = Field(
        None, ge=0, le=MAX_SCREENING_COST, decimal_places=2
    )
    paid_by: Optional[str] = Field(
        None, description="Who paid the clinic: department or member."
    )

    @field_validator("paid_by")
    @classmethod
    def _valid_payer(cls, v: Optional[str]) -> Optional[str]:
        return _validate_enum(v, _CHARGE_PAYERS, "paid_by")


class ScreeningChargeResponse(UTCResponseBase):
    """What one visit cost, as finance will see it: no type, status or result.

    ``standard_cost`` is the visit's price when it was recorded, or null when
    nothing priced it; ``cost`` is what it cost, the override when one is set.
    """

    screening_record_id: str
    visit_date: date
    standard_cost: Optional[Decimal] = None
    cost_override: Optional[Decimal] = None
    cost: Optional[Decimal] = None
    paid_by: str
    override_set_by: Optional[str] = None
    override_set_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# --- Compliance Schemas ---


class ComplianceItem(BaseModel):
    """Compliance status for a single screening requirement."""

    requirement_id: str
    requirement_name: str
    screening_type: str
    is_compliant: bool
    last_screening_date: Optional[date] = None
    expiration_date: Optional[date] = None
    expiration_from_frequency: bool = Field(
        default=False,
        description="The record has no expiration date of its own; this one is "
        "its completed date plus the requirement's frequency (W71-1).",
    )
    days_until_expiration: Optional[int] = Field(
        default=None,
        description="Days until the due date; negative while in the grace period.",
    )
    in_grace_period: bool = Field(
        default=False,
        description="Past its due date and still compliant: inside the "
        "requirement's grace_period_days (MS-16). Counted as expiring soon.",
    )
    grace_period_ends: Optional[date] = Field(
        default=None,
        description="The last day the screening still counts, when in grace.",
    )
    expiring_soon: bool = Field(
        default=False,
        description="Compliant and due within EXPIRING_SOON_DAYS, or in its "
        "grace period: the items expiring_soon_count counts.",
    )
    status: Optional[str] = None
    self_recorded: bool = Field(
        default=False,
        description="The record this item is graded on was recorded by its own "
        "subject (MS-7). It still counts; it is shown so it is not trusted "
        "silently.",
    )
    due_basis: str = Field(
        default=ScreeningDueBasis.AFTER_VISIT.value,
        description="How the requirement's due date is worked out.",
    )
    awaiting_result_since: Optional[date] = Field(
        default=None,
        description="The day of a visit the doctor has not answered yet. It "
        "counts meanwhile only when it was on time; is_compliant says so.",
    )
    hard_limit_on: Optional[date] = Field(
        default=None,
        description="The last day this can count under the requirement's hard "
        "limit, measured from the last physical that ended in clearance.",
    )
    follow_up_record_id: Optional[str] = Field(
        default=None,
        description="The record on which the member still owes something, when "
        "one is open. What they owe is narrative and is not said here.",
    )
    follow_up_due: Optional[date] = None
    missing_birthday: bool = Field(
        default=False,
        description="Due by birth month, and no birthday is on file, so no "
        "due date can be worked out.",
    )
    due_without_chief_approval: Optional[date] = Field(
        default=None,
        description="The date the requirement gives, when expiration_date was "
        "brought forward to 13 months after the entry screening because the "
        "Chief has not allowed the longer gap.",
    )


class ComplianceSummary(BaseModel):
    """Overall compliance summary for a user or prospect."""

    subject_id: str
    subject_name: str
    subject_type: str = Field(description="'user' or 'prospect'")
    total_requirements: int
    compliant_count: int
    non_compliant_count: int
    expiring_soon_count: int
    is_fully_compliant: bool
    self_recorded_count: int = Field(
        default=0,
        description="Compliant items whose record the subject recorded themself.",
    )
    items: List[ComplianceItem]


# What the roster can be narrowed to: a standing, or one of two states that cut
# across them.
ComplianceRosterFilter = Literal[
    "not_compliant",
    "expiring_soon",
    "compliant",
    "awaiting_result",
    "follow_up",
    "missing_birthday",
]
# A row's standing adds "not_applicable": with no active requirement nobody is
# graded, and an empty requirement set must not read as a compliant one.
ComplianceRowStanding = Literal[
    "not_compliant", "expiring_soon", "compliant", "not_applicable"
]


class ComplianceRosterRow(BaseModel):
    """One member's or prospect's standing on the compliance roster.

    Counts only. Which screening is missing is read by opening the row, a
    per-subject read that is audit-logged with the subject named.
    """

    subject_id: str
    subject_name: str
    subject_type: str = Field(description="'user' or 'prospect'")
    compliant_count: int
    non_compliant_count: int
    expiring_soon_count: int
    awaiting_result_count: int = 0
    follow_up_count: int = 0
    missing_birthday: bool = False
    standing: ComplianceRowStanding


class ComplianceRoster(BaseModel):
    """The department's screening standing, optionally filtered by standing.

    The totals always describe every screenable member and open prospect; only
    ``rows`` is filtered.
    """

    total_requirements: int
    total_subjects: int
    not_compliant: int
    expiring_soon: int
    compliant: int
    awaiting_result: int = 0
    follow_up: int = 0
    missing_birthday: int = 0
    rows: List[ComplianceRosterRow]


class ScreeningBirthdaySet(BaseModel):
    """A missing birthday, for one member or one applicant."""

    user_id: Optional[str] = Field(None, max_length=36)
    prospect_id: Optional[str] = Field(None, max_length=36)
    date_of_birth: date

    @model_validator(mode="after")
    def _one_subject(self) -> "ScreeningBirthdaySet":
        if bool(self.user_id) == bool(self.prospect_id):
            raise ValueError("Name one member or one applicant.")
        return self


class ScreeningLongGap(BaseModel):
    """A first annual that would fall more than 13 months after the entry
    screening, for the Chief to allow or not (owner decision, 2026-12-22).

    Names and dates only: no screening type, status or result.
    """

    record_id: str
    member_name: str
    requirement_name: str
    entry_date: date
    standard_due_date: date = Field(
        description="13 months after the entry screening; applies until allowed."
    )
    extended_due_date: date = Field(
        description="The date the requirement gives; applies once allowed."
    )
    approved: bool
    approved_by_name: Optional[str] = None
    approved_at: Optional[datetime] = None


class ScreeningLongGapDecision(BaseModel):
    """Allow the longer gap, or withdraw it."""

    approved: bool


class MyComplianceSummary(BaseModel):
    """The caller's own screening compliance, reduced to counts.

    Deliberately carries no requirement names, screening types, dates or
    statuses — only how many are outstanding and how soon the next one lapses.

    This is what the dashboard reads, and the dashboard is a shared surface:
    The Logbook is installed as a kiosk on tablets left at stations, so a line
    reading "Psychological evaluation expired" is legible to whoever walks past.
    Counts answer "am I clear tonight" without disclosing which screening or
    what it found. The member sees the detail on their own screening page,
    which they open deliberately.
    """

    member_view: Literal["determination", "standing", "full"] = Field(
        default="standing",
        description="What the department shows members about their own "
        "screenings. Under 'determination' every count below is None and only "
        "duty_clearance is reported.",
    )
    duty_clearance: DutyClearanceState = Field(
        default="not_applicable",
        description="Whether the member is cleared for duty: every requirement "
        "marked required for duty that applies to them is met.",
    )
    total_requirements: Optional[int] = None
    compliant_count: Optional[int] = None
    non_compliant_count: Optional[int] = None
    expiring_soon_count: Optional[int] = None
    is_fully_compliant: Optional[bool] = None
    days_until_next_expiration: Optional[int] = Field(
        default=None,
        description=(
            "Days until the soonest still-valid screening falls due, or None "
            "when nothing is due. Negative values are never returned — one past "
            "due but inside its grace period reads 0, and an already lapsed "
            "screening is counted in non_compliant_count instead."
        ),
    )


# --- A member's own physicals (owner, 2026-12-07) ---


class MyScreeningAppointment(BaseModel):
    """The member's booked appointment for one requirement."""

    record_id: str
    scheduled_date: date
    scheduled_time: Optional[time] = None


class MyScreeningItem(BaseModel):
    """One requirement on the member's own physicals page.

    The member's standing and their next appointment, read from the module's
    one grade (``_grade``). It names the requirement, because the member
    opens this page deliberately; it carries no result, provider or notes —
    a failed result reads as "not up to date", which is all the member needs
    to book again. The dashboard keeps reading ``MyComplianceSummary``.
    """

    requirement_id: str
    requirement_name: str
    is_compliant: bool
    expiring_soon: bool = False
    due_date: Optional[date] = None
    in_grace_period: bool = False
    last_done: Optional[date] = None
    awaiting_result_since: Optional[date] = Field(
        default=None,
        description="The day of a visit the doctor has not answered yet.",
    )
    hard_limit_on: Optional[date] = None
    follow_up_needed: Optional[str] = Field(
        default=None,
        description="What the member still has to provide, written for them.",
    )
    follow_up_due: Optional[date] = None
    self_recorded: bool = False
    appointment: Optional[MyScreeningAppointment] = None


class MyScreenings(BaseModel):
    """The member's own requirements, and whether hours can be claimed."""

    member_view: Literal["determination", "standing", "full"] = Field(
        default="standing",
        description="What the department shows members about their own "
        "screenings. Under 'determination' items is always empty and the "
        "member cannot book or mark screenings themselves.",
    )
    duty_clearance: DutyClearanceState = "not_applicable"
    items: List[MyScreeningItem]
    claims_admin_hours: bool = Field(
        description="The department credits physicals to an admin-hours "
        "category, so marking one done may claim the time spent."
    )
    confirmation_sent: Optional[bool] = Field(
        default=None,
        description="After booking an appointment: whether its confirmation "
        "email went out. Null when none was asked for.",
    )


class MyAppointmentSet(BaseModel):
    """The member books, or moves, their own appointment for a requirement."""

    scheduled_date: ScreeningDate
    scheduled_time: Optional[time] = None
    notify: bool = Field(
        default=True,
        description="Email the member the confirmation and its calendar invite.",
    )


class MyScreeningComplete(BaseModel):
    """The member marks a requirement done, optionally claiming the time.

    ``hours_start`` and ``hours_end`` are UTC instants and come together or
    not at all; with them, a pending admin-hours entry is created in the
    department's category for physicals.
    """

    completed_date: ScreeningDate
    hours_start: Optional[datetime] = None
    hours_end: Optional[datetime] = None

    @model_validator(mode="after")
    def _hours_together(self) -> "MyScreeningComplete":
        if (self.hours_start is None) != (self.hours_end is None):
            raise ValueError("Enter both the start and end time, or neither.")
        return self


class MyScreeningCompleted(MyScreenings):
    """The member's page after marking one done."""

    hours_claimed: bool


class ScreeningSubject(BaseModel):
    """Someone a screening record can be filed against."""

    id: str
    name: str


class ScreeningSubjects(BaseModel):
    """The members and prospects the Add Record dialog offers.

    Names and ids only — nothing about anyone's screenings.
    """

    members: List[ScreeningSubject]
    prospects: List[ScreeningSubject]


class ExpiringScreening(BaseModel):
    """A screening record that is expiring soon."""

    record_id: str
    screening_type: str
    requirement_id: Optional[str] = None
    requirement_name: Optional[str] = None
    user_id: Optional[str] = None
    user_name: Optional[str] = None
    prospect_id: Optional[str] = None
    prospect_name: Optional[str] = None
    expiration_date: date
    days_until_expiration: int
    self_recorded: bool = False
    # A waiver about to lapse is listed beside screenings (MS2-7); the status
    # is what lets the list say which one it is.
    status: Optional[str] = None
    # No expiration date on the record; due as its requirement says (due_basis).
    expiration_from_frequency: bool = False
    due_basis: str = ScreeningDueBasis.AFTER_VISIT.value
    # Past due but inside the requirement's grace period (MS-16): still
    # compliant, lapsing on grace_period_ends. days_until_expiration is
    # negative for these.
    in_grace_period: bool = False
    grace_period_ends: Optional[date] = None


# --- Physicals Information Page ---

#: Bounds for the page's free text. Text columns hold far more; these keep one
#: page readable on a phone and one save from carrying a novel.
INFO_TEXT_MAX = 5000
FAQ_MAX_ENTRIES = 50
FAQ_QUESTION_MAX = 500
#: The stored length a formatted field may reach. Markup roughly triples the
#: length of what a member reads, and INFO_TEXT_MAX still bounds the words.
INFO_RICH_MAX = 20_000

#: The page's instructions and FAQ answers: plain text, or the rich-text subset
#: of app/utils/rich_text.py. The office fields are always plain — they are
#: written into emails.
RICH_INFO_FIELDS = (
    "scheduling_instructions",
    "preparation_instructions",
    "general_information",
)


def _blank_to_none(value: Any) -> Any:
    """Strip a string; an empty one is stored as NULL, never as ``''``."""
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


class ScreeningFaqEntry(BaseModel):
    """One question and its answer on the information page."""

    question: str = Field(..., min_length=1, max_length=FAQ_QUESTION_MAX)
    # INFO_RICH_MAX rather than INFO_TEXT_MAX: a formatted answer carries its
    # markup. ScreeningInfoPageUpdate holds the words to INFO_TEXT_MAX.
    answer: str = Field(..., min_length=1, max_length=INFO_RICH_MAX)

    @field_validator("question", "answer", mode="before")
    @classmethod
    def _strip(cls, v: Any) -> Any:
        return v.strip() if isinstance(v, str) else v


class ScreeningInfoPageUpdate(BaseModel):
    """The whole information page, as the officer's form submits it.

    A replace, not a patch: the form owns every field and sends them all, so
    an omitted or blank field is cleared (pitfall #1's update half). The one
    exception is ``admin_hours_category_id``, added later: a form loaded
    before it existed does not send it, so omitted it is left alone, and only
    an explicit null or blank clears it.
    """

    office_name: Optional[str] = Field(None, max_length=255)
    address_line1: Optional[str] = Field(None, max_length=255)
    address_line2: Optional[str] = Field(None, max_length=255)
    city: Optional[str] = Field(None, max_length=100)
    state: Optional[str] = Field(None, max_length=50)
    zip_code: Optional[str] = Field(None, max_length=20)
    phone: Optional[str] = Field(None, max_length=50)
    email: Optional[str] = Field(None, max_length=255)
    hours: Optional[str] = Field(None, max_length=INFO_TEXT_MAX)
    scheduling_instructions: Optional[str] = Field(None, max_length=INFO_RICH_MAX)
    preparation_instructions: Optional[str] = Field(None, max_length=INFO_RICH_MAX)
    general_information: Optional[str] = Field(None, max_length=INFO_RICH_MAX)
    faq_entries: List[ScreeningFaqEntry] = Field(
        default_factory=list, max_length=FAQ_MAX_ENTRIES
    )
    # How the instructions and FAQ answers are written. "html" is the editor's
    # subset, cleaned here on every write; anything else is plain text.
    content_format: Literal["text", "html"] = "text"
    # The admin-hours category a member's own physical is credited to; empty
    # offers no hours. Checked in-org when saved.
    admin_hours_category_id: Optional[str] = Field(None, max_length=36)

    @field_validator(
        "admin_hours_category_id",
        "office_name",
        "address_line1",
        "address_line2",
        "city",
        "state",
        "zip_code",
        "phone",
        "email",
        "hours",
        "scheduling_instructions",
        "preparation_instructions",
        "general_information",
        mode="before",
    )
    @classmethod
    def _blank(cls, v: Any) -> Any:
        return _blank_to_none(v)

    @field_validator("email")
    @classmethod
    def _plausible_email(cls, v: Optional[str]) -> Optional[str]:
        # Shown as a mailto: link, so it must not carry anything a link could
        # be bent with: "?" opens the header section (cc=, body=), and space,
        # angle brackets and quotes end or break the address. "'" and "&" are
        # legal in a local part (o'brien@...) and inert in a mailto: path. A
        # full RFC check is the mail server's job.
        if v is None:
            return v
        local, sep, domain = v.partition("@")
        if not sep or not local or "." not in domain or any(c in v for c in ' <>"?'):
            raise ValueError("Enter a valid email address for the office")
        return v

    @model_validator(mode="after")
    def _settle_formatting(self) -> "ScreeningInfoPageUpdate":
        """Clean formatted text, and hold every field to INFO_TEXT_MAX words.

        The server is the authority on what HTML is stored (the browser cleans
        again only as a second line). A field whose cleaned HTML holds no words
        — an editor's empty paragraph — is stored as NULL, as a blank plain
        field is.
        """
        rich = self.content_format == FORMAT_HTML

        def settle(value: Optional[str], label: str) -> Optional[str]:
            if value is None:
                return None
            if rich:
                value = sanitize_html(value)
                words = html_to_text(value)
            else:
                words = value
            if len(words) > INFO_TEXT_MAX:
                raise ValueError(
                    f"{label} is too long: keep it under {INFO_TEXT_MAX} characters"
                )
            return value if words.strip() else None

        for field in RICH_INFO_FIELDS:
            setattr(
                self,
                field,
                settle(getattr(self, field), field.replace("_", " ").capitalize()),
            )
        entries = []
        for number, entry in enumerate(self.faq_entries, start=1):
            answer = settle(entry.answer, f"The answer to question {number}")
            if answer is None:
                raise ValueError(f"Question {number} needs an answer")
            entries.append(ScreeningFaqEntry(question=entry.question, answer=answer))
        self.faq_entries = entries
        return self

    @field_validator("faq_entries", mode="before")
    @classmethod
    def _drop_empty_entries(cls, v: Any) -> Any:
        # A blank row the officer added and never filled is not an entry.
        if not isinstance(v, list):
            return v
        return [
            entry
            for entry in v
            if not (
                isinstance(entry, dict)
                and not str(entry.get("question") or "").strip()
                and not str(entry.get("answer") or "").strip()
            )
        ]


class ScreeningInfoDocument(BaseModel):
    """A file in the Medical Screening documents folder, for download."""

    id: str
    name: str
    description: Optional[str] = None
    file_name: Optional[str] = None
    file_size: Optional[int] = None
    file_type: Optional[str] = None


class ScreeningInfoPageResponse(UTCResponseBase):
    """The information page as every member reads it.

    ``is_configured`` is False until an officer first saves the page; the
    content fields are then all empty. ``documents`` lists only the files the
    caller may open — empty for a member without ``documents.view``.
    """

    is_configured: bool
    office_name: Optional[str] = None
    address_line1: Optional[str] = None
    address_line2: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    zip_code: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    hours: Optional[str] = None
    scheduling_instructions: Optional[str] = None
    preparation_instructions: Optional[str] = None
    general_information: Optional[str] = None
    faq_entries: List[ScreeningFaqEntry] = Field(default_factory=list)
    # "html" when the instructions and FAQ answers are the rich-text subset;
    # "text" (every page saved before formatting existed) when they are plain.
    content_format: Literal["text", "html"] = "text"
    updated_at: Optional[datetime] = None
    documents: List[ScreeningInfoDocument] = Field(default_factory=list)
    documents_folder_id: Optional[str] = None
    # For the officer's edit form. Never set on an applicant's page.
    admin_hours_category_id: Optional[str] = None


# --- Department settings and standards (owner, 2026-12-14) ---


class MedicalScreeningSettings(BaseModel):
    """The department's medical-screening settings."""

    member_view: Literal["determination", "standing", "full"] = Field(
        description="What members see about their own screenings: only "
        "whether they are cleared for duty, their requirements and due dates, "
        "or also their own records with results."
    )


class StandardComponentResponse(BaseModel):
    """One component of a standard, and whether this department adopted it."""

    key: str
    name: str
    screening_type: str
    description: str
    frequency_months: Optional[int] = None
    adopted_requirement_id: Optional[str] = None


class ScreeningStandardResponse(BaseModel):
    """A standard a department may adopt requirements from."""

    key: str
    name: str
    reference: str
    note: str
    components: List[StandardComponentResponse]


class StandardComponentChoice(BaseModel):
    key: str = Field(..., min_length=1, max_length=64)
    required_for_duty: bool = False


class StandardAdoption(BaseModel):
    """The components of a standard a department adopts."""

    components: List[StandardComponentChoice] = Field(..., min_length=1)


class StandardAdoptionResult(BaseModel):
    created: List[ScreeningRequirementResponse]
    skipped: List[str] = Field(
        default_factory=list,
        description="Component keys already adopted, left untouched.",
    )


class SeatClearanceResponse(BaseModel):
    """One member in a seat that needs medical clearance, and their state."""

    assignment_id: str
    user_id: str
    position: str
    state: DutyClearanceState


class ShiftClearanceResponse(BaseModel):
    """The badges for a shift's gated seats (owner decisions, 2026-12-14).

    Only for holders of ``medical_screening.view``. Empty while enforcement is
    off or no seat is gated.
    """

    enforcement: Literal["off", "warn", "block"]
    seats: List[SeatClearanceResponse] = Field(default_factory=list)
