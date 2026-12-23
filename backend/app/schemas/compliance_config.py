"""
Compliance Requirements Configuration Schemas

Pydantic request/response schemas for compliance config endpoints.
"""

from datetime import datetime
from typing import Annotated, Any, List, Literal, Optional

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel

from app.models.event import EventType
from app.schemas.base import UTCResponseBase
from app.schemas.column_bounds import FLOAT32_MAX, INT32_MAX, INT32_MIN
from app.schemas.reminder_limits import ReminderLeadDays
from app.services.monthly_training_settings import normalize_monthly_emails
from app.utils.compliance_profiles import ordered_profiles

# Mirrors ``LeaveMonthRule`` in app/models/compliance_config.py.
LeaveMonthRuleValue = Literal["full_month", "proportional", "half"]

ThresholdType = Literal["percentage", "all_required"]
AutoReportFrequency = Literal["none", "monthly", "quarterly", "yearly"]
# The two periods admin_hours_service grades an hours requirement over.
AdminHoursFrequency = Literal["annual", "quarterly"]

# =============================================================================
# Admin Hours Requirement (embedded in ComplianceProfile)
# =============================================================================


class AdminHoursRequirementItem(BaseModel):
    """A single admin hours category requirement within a compliance profile."""

    category_id: str
    required_hours: float = Field(..., gt=0, le=FLOAT32_MAX)
    frequency: AdminHoursFrequency = "annual"


# =============================================================================
# Event Count Requirement (embedded in ComplianceProfile)
# =============================================================================

#: The periods a requirement can be counted over; the hours board's own.
EventCountPeriod = Literal["year", "half_year", "quarter", "month"]

#: How a member who joins after a period begins has their target reduced
#: (owner decision 2026-12-19, the department picks): not at all, by the share
#: of the period left, or by one fixed percentage.
EventCountProration = Literal["none", "time_left", "fixed_percent"]

#: Enough for any department's list, small enough that one profile's
#: progress is a handful of queries.
MAX_EVENT_COUNT_REQUIREMENTS = 20


class EventCountRequirementItem(BaseModel):
    """Check in to ``required_count`` events of these kinds each period.

    Stored by ``normalize_event_count_requirements``; snake_case on the wire
    like the admin hours items beside it.
    """

    # Absent on a new requirement; the server assigns one on save.
    id: Optional[str] = Field(None, max_length=36)
    name: str = Field(..., min_length=1, max_length=100)
    event_types: List[EventType] = Field(default_factory=list, max_length=20)
    custom_categories: List[Annotated[str, Field(min_length=1, max_length=100)]] = (
        Field(default_factory=list, max_length=50)
    )
    required_count: int = Field(..., ge=1, le=1000)
    period: EventCountPeriod = "year"
    period_start_month: int = Field(1, ge=1, le=12)
    # Capped at 28 so every month has the day.
    period_start_day: int = Field(1, ge=1, le=28)
    proration: EventCountProration = "time_left"
    # fixed_percent only: the share of the count a mid-period joiner owes.
    proration_percent: Optional[int] = Field(None, ge=1, le=100)
    # Email members who have not met it yet a progress reminder at the start
    # of each quarter of its year (owner decision 2026-12-19: the department
    # chooses; quarterly). Read by ``event_count_reminders``.
    quarterly_reminders: bool = False

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Give the requirement a name")
        return value

    @model_validator(mode="after")
    def _has_something_to_count(self) -> "EventCountRequirementItem":
        if not self.event_types and not any(c.strip() for c in self.custom_categories):
            raise ValueError(
                f"Choose at least one event type or category for {self.name}"
            )
        if self.proration == "fixed_percent" and self.proration_percent is None:
            raise ValueError(f"Give the percentage a new member owes for {self.name}")
        if self.proration != "fixed_percent":
            # Stored only where it is read, so a switched-off percentage
            # cannot come back to life when the option is picked again.
            self.proration_percent = None
        return self


def _check_event_count_list(
    items: Optional[List[EventCountRequirementItem]],
) -> Optional[List[EventCountRequirementItem]]:
    if items is None:
        return None
    if len(items) > MAX_EVENT_COUNT_REQUIREMENTS:
        raise ValueError(
            f"A profile can hold at most {MAX_EVENT_COUNT_REQUIREMENTS} "
            "event count requirements"
        )
    names = [item.name.casefold() for item in items]
    if len(set(names)) != len(names):
        raise ValueError("Each event count requirement needs its own name")
    return items


# =============================================================================
# Compliance Profile Schemas
# =============================================================================


class ComplianceProfileBase(BaseModel):
    """Shared fields for compliance profiles."""

    name: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = None
    membership_types: Optional[List[str]] = None
    role_ids: Optional[List[str]] = None
    compliant_threshold_override: Optional[float] = Field(
        None,
        ge=0,
        le=100,
    )
    at_risk_threshold_override: Optional[float] = Field(
        None,
        ge=0,
        le=100,
    )
    required_requirement_ids: Optional[List[str]] = None
    optional_requirement_ids: Optional[List[str]] = None
    admin_hours_requirements: Optional[List[AdminHoursRequirementItem]] = None
    event_count_requirements: Optional[List[EventCountRequirementItem]] = None
    is_active: bool = True
    priority: int = Field(0, ge=INT32_MIN, le=INT32_MAX)

    @field_validator("event_count_requirements")
    @classmethod
    def _event_counts(
        cls, value: Optional[List[EventCountRequirementItem]]
    ) -> Optional[List[EventCountRequirementItem]]:
        return _check_event_count_list(value)


class ComplianceProfileCreate(ComplianceProfileBase):
    """Schema for creating a compliance profile."""

    pass


class ComplianceProfileUpdate(BaseModel):
    """Schema for updating a compliance profile."""

    name: Optional[str] = Field(None, min_length=1, max_length=100)
    description: Optional[str] = None
    membership_types: Optional[List[str]] = None
    role_ids: Optional[List[str]] = None
    compliant_threshold_override: Optional[float] = Field(
        None,
        ge=0,
        le=100,
    )
    at_risk_threshold_override: Optional[float] = Field(
        None,
        ge=0,
        le=100,
    )
    required_requirement_ids: Optional[List[str]] = None
    optional_requirement_ids: Optional[List[str]] = None
    admin_hours_requirements: Optional[List[AdminHoursRequirementItem]] = None
    event_count_requirements: Optional[List[EventCountRequirementItem]] = None
    is_active: Optional[bool] = None
    priority: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)

    @field_validator("event_count_requirements")
    @classmethod
    def _event_counts(
        cls, value: Optional[List[EventCountRequirementItem]]
    ) -> Optional[List[EventCountRequirementItem]]:
        return _check_event_count_list(value)


class ComplianceProfileResponse(ComplianceProfileBase):
    """Response schema for compliance profile."""

    model_config = ConfigDict(
        from_attributes=True,
        alias_generator=to_camel,
        populate_by_name=True,
    )

    id: str
    config_id: str
    created_at: datetime
    updated_at: datetime


# =============================================================================
# Compliance Config Schemas
# =============================================================================


# =============================================================================
# Monthly training emails (stored on ComplianceConfig.monthly_emails)
# =============================================================================

# camelCase on the wire both ways, like the rest of the config response; the
# snake_case spelling is accepted too (populate_by_name), as the update
# payload's other fields are snake_case.
_MONTHLY_CONFIG = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class MemberSummarySettings(BaseModel):
    model_config = _MONTHLY_CONFIG

    enabled: bool = False
    expiring_within_days: int = Field(90, ge=1, le=365)


class PositionEmailSettings(BaseModel):
    model_config = _MONTHLY_CONFIG

    enabled: bool = False
    # Office keys (``chief``, ``training_officer``) or the department's own
    # position slugs; checked against the department on save.
    positions: List[str] = Field(default_factory=list, max_length=20)


class MonthlyEmailsSettings(BaseModel):
    """Which monthly training emails the department sends, and to whom."""

    model_config = _MONTHLY_CONFIG

    member_summary: MemberSummarySettings = Field(default_factory=MemberSummarySettings)
    officer_report: PositionEmailSettings = Field(default_factory=PositionEmailSettings)
    chief_escalation: PositionEmailSettings = Field(
        default_factory=PositionEmailSettings
    )


class ComplianceConfigBase(BaseModel):
    """Shared fields for compliance config."""

    threshold_type: ThresholdType = "percentage"
    compliant_threshold: float = Field(100.0, ge=0, le=100)
    at_risk_threshold: float = Field(75.0, ge=0, le=100)
    grace_period_days: int = Field(0, ge=0, le=365)
    include_current_month: bool = Field(
        True,
        description=(
            "When false, compliance calculations stop at the end of the "
            "previous month instead of counting the in-progress current month."
        ),
    )
    count_excluded_month: bool = Field(
        False,
        description=(
            "Read while a requirement excludes the current month: whether "
            "training dated in that month still counts (true) or every "
            "requirement type stops at the end of last month (false)."
        ),
    )
    leave_month_rule: LeaveMonthRuleValue = Field(
        "full_month",
        description=(
            "How a month that leave or a waiver only partly covers reduces a "
            "target: full_month (any day excuses the month), proportional (by "
            "the share of its days on leave) or half (15+ days excuses half)."
        ),
    )
    auto_report_frequency: AutoReportFrequency = "none"
    report_email_recipients: Optional[List[str]] = None
    report_day_of_month: Optional[int] = Field(1, ge=1, le=28)
    notify_non_compliant_members: bool = False
    notify_days_before_deadline: Optional[List[int]] = None

    @model_validator(mode="after")
    def _check_threshold_order(self) -> "ComplianceConfigBase":
        # at_risk is the lower band and compliant the upper; an inverted pair
        # (e.g. compliant=50, at_risk=90) produces incoherent status bucketing.
        if self.at_risk_threshold > self.compliant_threshold:
            raise ValueError(
                "at_risk_threshold must be less than or equal to compliant_threshold"
            )
        return self


class ComplianceConfigCreate(ComplianceConfigBase):
    """Schema for creating compliance config (initial setup)."""

    # Request-only: ComplianceConfigResponse inherits the base, and a stored
    # list from before the 30-day limit must still serialize.
    notify_days_before_deadline: Optional[List[ReminderLeadDays]] = None
    report_email_recipients: Optional[List[EmailStr]] = None
    # The page's first save goes through initialize; without this field the
    # settings were dropped there and every email stayed off.
    monthly_emails: Optional[MonthlyEmailsSettings] = None


class ComplianceConfigUpdate(BaseModel):
    """Schema for updating compliance config."""

    threshold_type: Optional[ThresholdType] = None
    compliant_threshold: Optional[float] = Field(None, ge=0, le=100)
    at_risk_threshold: Optional[float] = Field(None, ge=0, le=100)
    grace_period_days: Optional[int] = Field(None, ge=0, le=365)
    include_current_month: Optional[bool] = None
    count_excluded_month: Optional[bool] = None
    leave_month_rule: Optional[LeaveMonthRuleValue] = None
    auto_report_frequency: Optional[AutoReportFrequency] = None
    report_email_recipients: Optional[List[EmailStr]] = None
    report_day_of_month: Optional[int] = Field(None, ge=1, le=28)
    notify_non_compliant_members: Optional[bool] = None
    notify_days_before_deadline: Optional[List[ReminderLeadDays]] = None
    # Replaces the stored settings as a whole; the service normalizes it.
    monthly_emails: Optional[MonthlyEmailsSettings] = None

    @model_validator(mode="after")
    def _check_threshold_order(self) -> "ComplianceConfigUpdate":
        # Only enforce when both are supplied in the same partial update; a
        # cross-field check against the stored value would need the service.
        if (
            self.at_risk_threshold is not None
            and self.compliant_threshold is not None
            and self.at_risk_threshold > self.compliant_threshold
        ):
            raise ValueError(
                "at_risk_threshold must be less than or equal to compliant_threshold"
            )
        return self


class ComplianceConfigResponse(ComplianceConfigBase):
    """Response schema for compliance config."""

    model_config = ConfigDict(
        from_attributes=True,
        alias_generator=to_camel,
        populate_by_name=True,
    )

    id: str
    organization_id: str
    profiles: List[ComplianceProfileResponse] = []
    created_at: datetime
    updated_at: datetime
    updated_by: Optional[str] = None
    # Always present: a config never given the setting reads as all off.
    monthly_emails: MonthlyEmailsSettings = Field(default_factory=MonthlyEmailsSettings)

    @field_validator("monthly_emails", mode="before")
    @classmethod
    def _normalized(cls, value: Any) -> Any:
        if isinstance(value, MonthlyEmailsSettings):
            return value
        return normalize_monthly_emails(value)

    @field_validator("profiles", mode="after")
    @classmethod
    def _in_resolution_order(
        cls, profiles: List[ComplianceProfileResponse]
    ) -> List[ComplianceProfileResponse]:
        # The order grading resolves profiles in, so the editor lists the one
        # that applies to a member matched by two first, without deciding it.
        return ordered_profiles(profiles)


# =============================================================================
# Report Schemas
# =============================================================================


class ComplianceReportGenerate(BaseModel):
    """Request schema for generating a report."""

    report_type: Literal["monthly", "quarterly", "annual", "yearly"] = Field(
        ...,
        description=(
            "monthly, quarterly, annual, or yearly ('yearly' is an alias of "
            "'annual')"
        ),
    )
    year: int = Field(..., ge=2020, le=2100)
    month: Optional[int] = Field(
        None,
        ge=1,
        le=12,
        description="The month, or any month of the quarter for a quarterly report",
    )
    send_email: bool = Field(
        False,
        description="Email the report to configured recipients",
    )
    additional_recipients: Optional[List[EmailStr]] = None

    @model_validator(mode="after")
    def _monthly_needs_a_month(self) -> "ComplianceReportGenerate":
        if self.report_type in ("monthly", "quarterly") and self.month is None:
            raise ValueError(f"month is required for a {self.report_type} report")
        return self


class ComplianceReportSummary(UTCResponseBase):
    """Summary response for a stored report."""

    model_config = ConfigDict(
        from_attributes=True,
        alias_generator=to_camel,
        populate_by_name=True,
    )

    id: str
    organization_id: str
    report_type: str
    period_label: str
    period_year: int
    period_month: Optional[int] = None
    status: str
    summary: Optional[dict] = None
    emailed_to: Optional[List[str]] = None
    emailed_at: Optional[datetime] = None
    generated_by: Optional[str] = None
    generated_at: datetime
    generation_duration_ms: Optional[int] = None
    error_message: Optional[str] = None


class ComplianceReportDetail(ComplianceReportSummary):
    """Full report detail including report data."""

    report_data: Optional[dict] = None


# =============================================================================
# Monthly training email preview
# =============================================================================


class MonthlyEmailPreviewRequest(BaseModel):
    """Which monthly training email to send the caller as a preview."""

    kind: Literal["member_summary", "officer_report", "chief_escalation"]


class MonthlyEmailPreviewResponse(BaseModel):
    sent: bool
    detail: str
