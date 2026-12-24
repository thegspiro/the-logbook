"""
Admin Hours Pydantic Schemas

Request and response schemas for admin hours endpoints.
"""

from datetime import datetime
from typing import Any, List, Optional

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator
from pydantic.alias_generators import to_camel

from app.models.event import EventType
from app.schemas.base import UTCResponseBase
from app.schemas.column_bounds import FLOAT32_MAX, INT32_MAX

# AH2-29 (owner decision, 2026-12-16): the same limit the historical import
# truncates to. The columns are TEXT, which MySQL refuses past 64 KB as a 500.
MAX_NOTE_LENGTH = 5000

# Shared camelCase response config
_RESPONSE_CONFIG = ConfigDict(
    from_attributes=True, alias_generator=to_camel, populate_by_name=True
)


# =============================================================================
# Category Schemas
# =============================================================================


class AdminHoursCategoryCreate(BaseModel):
    """Schema for creating a new admin hours category"""

    name: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=MAX_NOTE_LENGTH)
    color: Optional[str] = Field(None, max_length=7, pattern=r"^#[0-9A-Fa-f]{6}$")
    require_approval: bool = True
    auto_approve_under_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    max_hours_per_session: Optional[float] = Field(12.0, ge=0.5, le=FLOAT32_MAX)
    sort_order: int = Field(0, ge=0, le=INT32_MAX)


class AdminHoursCategoryUpdate(BaseModel):
    """Schema for updating an admin hours category"""

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=MAX_NOTE_LENGTH)
    color: Optional[str] = Field(None, max_length=7, pattern=r"^#[0-9A-Fa-f]{6}$")
    require_approval: Optional[bool] = None
    auto_approve_under_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    max_hours_per_session: Optional[float] = Field(None, ge=0.5, le=FLOAT32_MAX)
    is_active: Optional[bool] = None
    sort_order: Optional[int] = Field(None, ge=0, le=INT32_MAX)


class AdminHoursCategoryResponse(UTCResponseBase):
    """Response schema for admin hours category"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    name: str
    description: Optional[str] = None
    color: Optional[str] = None
    require_approval: bool
    auto_approve_under_hours: Optional[float] = None
    max_hours_per_session: Optional[float] = None
    is_active: bool
    sort_order: int
    created_at: datetime
    updated_at: datetime


# =============================================================================
# Entry Schemas
# =============================================================================


class AdminHoursClockInResponse(UTCResponseBase):
    """Response after clocking in via QR code"""

    model_config = _RESPONSE_CONFIG

    id: str
    category_id: str
    category_name: str
    clock_in_at: datetime
    status: str
    message: str


class AdminHoursClockOutResponse(UTCResponseBase):
    """Response after clocking out"""

    model_config = _RESPONSE_CONFIG

    id: str
    category_id: str
    category_name: str
    clock_in_at: datetime
    clock_out_at: datetime
    duration_minutes: int
    status: str
    message: str


class AdminHoursEntryCreate(BaseModel):
    """Schema for manual admin hours entry"""

    category_id: str
    clock_in_at: datetime
    clock_out_at: datetime
    description: Optional[str] = Field(None, max_length=MAX_NOTE_LENGTH)


class AdminHoursEntryResponse(UTCResponseBase):
    """Full response schema for an admin hours entry"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    user_id: str
    category_id: str
    clock_in_at: datetime
    clock_out_at: Optional[datetime] = None
    duration_minutes: Optional[int] = None
    description: Optional[str] = None
    # What the system did to the session; the member cannot edit it.
    system_note: Optional[str] = None
    # The member changed the times of a session they did not enter by hand.
    times_changed_by_member: bool = False
    entry_method: str
    status: str
    approved_by: Optional[str] = None
    approved_at: Optional[datetime] = None
    rejection_reason: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    # Event attendance source
    source_event_id: Optional[str] = None
    source_rsvp_id: Optional[str] = None

    # Joined fields
    category_name: Optional[str] = None
    category_color: Optional[str] = None
    user_name: Optional[str] = None
    approver_name: Optional[str] = None
    source_event_name: Optional[str] = None


class AdminHoursActiveSession(UTCResponseBase):
    """Response for the user's currently active session"""

    model_config = _RESPONSE_CONFIG

    id: str
    category_id: str
    category_name: str
    category_color: Optional[str] = None
    clock_in_at: datetime
    elapsed_minutes: int
    max_session_minutes: Optional[int] = None


class AdminHoursEntryEdit(BaseModel):
    """Edit to an entry's times — by an officer, or by the member who owns it"""

    clock_in_at: Optional[datetime] = None
    clock_out_at: Optional[datetime] = None
    description: Optional[str] = Field(None, max_length=MAX_NOTE_LENGTH)
    category_id: Optional[str] = None


class AdminHoursApprovalAction(BaseModel):
    """Schema for approving or rejecting an entry"""

    action: str = Field(..., pattern=r"^(approve|reject)$")
    rejection_reason: Optional[str] = Field(None, max_length=MAX_NOTE_LENGTH)


class AdminHoursCategoryTotal(UTCResponseBase):
    """One category's share of a summary period.

    Typed rather than left as a bare ``dict``. The alias generator that gives
    this module its camelCase responses only rewrites *declared* fields, so an
    untyped list passed its snake_case keys straight through: the summary's own
    totals arrived as ``totalHours`` while the rows beneath them arrived as
    ``total_hours``. The breakdown then rendered six nameless bars reading
    "hrs · entries · 0%" under a heading promising a ranking, while the cards
    above it were correct — the shape of a defect nobody reports as a bug,
    because the page looks like it merely has no data.
    """

    model_config = _RESPONSE_CONFIG

    category_id: str
    category_name: str
    category_color: Optional[str] = None
    total_minutes: int
    total_hours: float
    entry_count: int


class AdminHoursSummary(UTCResponseBase):
    """Summary of hours for reporting"""

    model_config = _RESPONSE_CONFIG

    total_hours: float
    total_entries: int
    approved_hours: float = 0
    approved_entries: int = 0
    pending_hours: float = 0
    pending_entries: int = 0
    by_category: list[AdminHoursCategoryTotal]
    period_start: Optional[datetime] = None
    period_end: Optional[datetime] = None


class AdminHoursPaginatedEntries(BaseModel):
    """Paginated list of entries"""

    model_config = _RESPONSE_CONFIG

    entries: List[AdminHoursEntryResponse]
    total: int
    skip: int
    limit: int


class AdminHoursBulkApproveRequest(BaseModel):
    """Request to bulk approve multiple entries"""

    # Capped like every other sibling bulk-id request in this codebase
    # (e.g. shift_completion.crew_member_ids, nfc_tag.tag_ids): the service
    # locks and processes one entry per id in a loop, so an uncapped list
    # is an uncapped number of sequential locking reads in one request/
    # transaction (CLAUDE.md Pitfall #9's "no size cap" shape, applied to a
    # request body instead of an in-memory tracking dict). 200 matches the
    # Pending Review screen's own page size ceiling, well above anything a
    # legitimate bulk-approve click selects.
    entry_ids: List[str] = Field(..., min_length=1, max_length=200)


class AdminHoursBulkApproveResponse(BaseModel):
    """Response from bulk approval"""

    model_config = _RESPONSE_CONFIG

    approved_count: int
    # AH2-4: entries the caller owns are skipped, not approved, unless the
    # department has turned self-approval on. Surfacing the count lets the
    # UI say why a selection of 5 approved only 3, instead of going quiet
    # about the other 2 (the service always computed this; only the wire
    # response was dropping it).
    skipped_self: int = 0


class AdminHoursReviewSettingsResponse(BaseModel):
    """The department's review rules, as the server resolves them."""

    model_config = _RESPONSE_CONFIG

    allow_self_approval: bool
    resync_requeue_growth_percent: int


class AdminHoursClosedStaleResponse(BaseModel):
    """Response from closing stale sessions"""

    model_config = _RESPONSE_CONFIG

    closed_count: int


class AdminHoursActiveSessionAdmin(UTCResponseBase):
    """Active session details for admin view (includes user info)"""

    model_config = _RESPONSE_CONFIG

    id: str
    category_id: str
    category_name: str
    category_color: Optional[str] = None
    user_id: str
    user_name: str
    clock_in_at: datetime
    elapsed_minutes: int
    max_session_minutes: Optional[int] = None
    description: Optional[str] = None


class AdminHoursQRData(BaseModel):
    """Data returned for QR code display page"""

    model_config = _RESPONSE_CONFIG

    category_id: str
    category_name: str
    category_description: Optional[str] = None
    category_color: Optional[str] = None
    organization_name: Optional[str] = None


# =============================================================================
# Event Hour Mapping Schemas
# =============================================================================


class AdminHoursComplianceItem(UTCResponseBase):
    """Single category compliance progress for a user"""

    model_config = _RESPONSE_CONFIG

    category_id: str
    category_name: str
    category_color: Optional[str] = None
    # The target after leave: what the member owes and is graded against.
    required_hours: float
    # The profile's target before leave lowered it.
    base_required_hours: float
    # Months of the period a leave of absence excused at least part of.
    waived_months: int = 0
    # Leave covers the whole period: nothing is owed and the status is met.
    excused: bool = False
    logged_hours: float
    frequency: str
    status: str
    period_start: str
    period_end: str


class EventHourMappingCreate(BaseModel):
    """Schema for creating an event-to-admin-hours mapping"""

    # A typo used to be stored, listed and audited, and never matched an event.
    event_type: Optional[EventType] = None
    custom_category: Optional[str] = Field(None, max_length=100)
    admin_hours_category_id: str
    percentage: int = Field(100, ge=1, le=100)


class EventHourMappingUpdate(BaseModel):
    """Schema for updating an event hour mapping"""

    percentage: Optional[int] = Field(None, ge=1, le=100)
    is_active: Optional[bool] = None

    # The service reads None as "not provided", so an explicit null on either NOT
    # NULL column used to be answered 200 and change nothing. A validator does
    # not run for a key that was not sent, so omitting a field still leaves it.
    @field_validator("percentage", "is_active")
    @classmethod
    def _cannot_be_cleared(cls, value: Any, info: ValidationInfo) -> Any:
        if value is None:
            raise ValueError(
                f"{info.field_name} cannot be null; leave the field out to keep "
                "its current value"
            )
        return value


class EventHourMappingResponse(UTCResponseBase):
    """Response schema for an event hour mapping"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    event_type: Optional[str] = None
    custom_category: Optional[str] = None
    admin_hours_category_id: str
    admin_hours_category_name: Optional[str] = None
    admin_hours_category_color: Optional[str] = None
    percentage: int
    is_active: bool
    created_at: datetime
    # False for a mapping stored for an event type that no longer credits
    # admin hours (training), so the settings screen can say so instead of
    # listing it as live. Defaults keep older clients reading what they did.
    in_effect: bool = True
    not_in_effect_reason: Optional[str] = None
