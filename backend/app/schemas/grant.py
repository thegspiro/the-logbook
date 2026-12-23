"""
Grant & Fundraising Pydantic Schemas

Request and response schemas for grant management, fundraising campaigns,
donations, donors, pledges, and fundraising events.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any, Dict, List, Literal, Optional
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    computed_field,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel

from app.models.finance import FunctionalClass
from app.models.grant import FinanceEntityType, GrantExpenditureSource
from app.models.grant import allowed_next_statuses as _allowed_next_statuses
from app.schemas.base import UTCDateTime, UTCResponseBase
from app.schemas.column_bounds import INT32_MAX, INT32_MIN, MONEY_MAX, decimal_max
from app.utils.csv_export import FORMULA_PREFIXES
from app.utils.external_url import validate_external_http_url
from app.utils.grant_spending import application_overspend, budget_item_overspend
from app.utils.grant_spending import total_expended as _total_expended

_response_config = ConfigDict(
    from_attributes=True, alias_generator=to_camel, populate_by_name=True
)

_request_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

# GF-9: the largest amount a money field accepts on a write. A cap catches a
# mistyped extra zero before it flows into every total and report; it is not
# a statement of what a department may raise. Gifts (a donation, a pledge, a
# ticket) are capped lower than awards, budgets and goals. Applied to request
# schemas only: a response must still serialize a row written before the cap.
MAX_GIFT_AMOUNT = Decimal("1000000")
MAX_AMOUNT = Decimal("100000000")

# ============================================
# Enum Literal Types
# Mirrors the SQLAlchemy enums in app.models.grant so that
# Pydantic rejects invalid values at request-parsing time.
# ============================================

DeadlineTypeLiteral = Literal["fixed", "recurring", "rolling"]

GrantCategoryLiteral = Literal[
    "equipment",
    "staffing",
    "training",
    "prevention",
    "facilities",
    "vehicles",
    "wellness",
    "community",
    "other",
]

ApplicationStatusLiteral = Literal[
    "researching",
    "preparing",
    "internal_review",
    "submitted",
    "under_review",
    "awarded",
    "denied",
    "active",
    "reporting",
    "closed",
]

ReportingFrequencyLiteral = Literal[
    "monthly",
    "quarterly",
    "semi_annual",
    "annual",
]

GrantPriorityLiteral = Literal["low", "medium", "high", "critical"]

BudgetItemCategoryLiteral = Literal[
    "equipment",
    "personnel",
    "training",
    "contractual",
    "supplies",
    "travel",
    "construction",
    "indirect",
    "other",
]

ComplianceTaskTypeLiteral = Literal[
    "performance_report",
    "financial_report",
    "progress_update",
    "site_visit",
    "audit",
    "equipment_inventory",
    "nfirs_submission",
    "closeout_report",
    "other",
]

ComplianceTaskStatusLiteral = Literal[
    "pending",
    "in_progress",
    "completed",
    "overdue",
    "waived",
]

GrantNoteTypeLiteral = Literal[
    "general",
    "status_change",
    "document_added",
    "contact_made",
    "milestone",
    "financial",
    "compliance",
]

CampaignTypeLiteral = Literal[
    "general",
    "equipment",
    "training",
    "community",
    "memorial",
    "event",
    "other",
]

CampaignStatusLiteral = Literal[
    "draft",
    "active",
    "paused",
    "completed",
    "cancelled",
]

DonorTypeLiteral = Literal[
    "individual",
    "business",
    "foundation",
    "government",
    "other",
]

PaymentMethodLiteral = Literal[
    "cash",
    "check",
    "credit_card",
    "bank_transfer",
    "paypal",
    "venmo",
    "other",
]

PaymentStatusLiteral = Literal[
    "pending",
    "completed",
    "failed",
    "refunded",
    "cancelled",
]

RecurringFrequencyLiteral = Literal[
    "weekly",
    "monthly",
    "quarterly",
    "annually",
]

DedicationTypeLiteral = Literal["in_honor", "in_memory"]

PledgeStatusLiteral = Literal[
    "pending",
    "partial",
    "fulfilled",
    "cancelled",
    "overdue",
]

FundraisingEventTypeLiteral = Literal[
    "dinner",
    "gala",
    "auction",
    "raffle",
    "golf_outing",
    "walkathon",
    "other",
]

FundraisingEventStatusLiteral = Literal[
    "planning",
    "open",
    "sold_out",
    "completed",
    "cancelled",
]


# ============================================
# Grant Opportunity Schemas
# ============================================


class GrantOpportunityBase(BaseModel):
    """Base grant opportunity schema"""

    model_config = _request_config

    name: str = Field(..., min_length=1, max_length=255)
    agency: Optional[str] = Field(None, max_length=255)
    description: Optional[str] = None
    eligible_uses: Optional[str] = None
    typical_award_min: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    typical_award_max: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    eligibility_criteria: Optional[str] = None
    application_url: Optional[str] = Field(None, max_length=500)
    program_url: Optional[str] = Field(None, max_length=500)

    _validate_urls = field_validator("application_url", "program_url", mode="before")(
        validate_external_http_url
    )
    match_required: bool = False
    match_percentage: Optional[Decimal] = Field(None, ge=0, le=100)
    match_description: Optional[str] = Field(None, max_length=500)
    deadline_type: Optional[DeadlineTypeLiteral] = None
    deadline_date: Optional[date] = None
    recurring_schedule: Optional[Dict[str, Any]] = None
    required_documents: Optional[List[str]] = None
    tags: Optional[List[str]] = None
    category: Optional[GrantCategoryLiteral] = None
    federal_program_code: Optional[str] = Field(None, max_length=50)
    notes: Optional[str] = None


class GrantOpportunityCreate(GrantOpportunityBase):
    """Schema for creating a new grant opportunity"""

    # Request-only bounds (GF-9); the shared base stays loose for responses.
    typical_award_min: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    typical_award_max: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)


class GrantOpportunityUpdate(BaseModel):
    """Schema for updating a grant opportunity"""

    model_config = _request_config

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    agency: Optional[str] = Field(None, max_length=255)
    description: Optional[str] = None
    eligible_uses: Optional[str] = None
    typical_award_min: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    typical_award_max: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    eligibility_criteria: Optional[str] = None
    application_url: Optional[str] = Field(None, max_length=500)
    program_url: Optional[str] = Field(None, max_length=500)

    _validate_urls = field_validator("application_url", "program_url", mode="before")(
        validate_external_http_url
    )
    match_required: Optional[bool] = None
    match_percentage: Optional[Decimal] = Field(None, ge=0, le=100)
    match_description: Optional[str] = Field(None, max_length=500)
    deadline_type: Optional[DeadlineTypeLiteral] = None
    deadline_date: Optional[date] = None
    recurring_schedule: Optional[Dict[str, Any]] = None
    required_documents: Optional[List[str]] = None
    tags: Optional[List[str]] = None
    category: Optional[GrantCategoryLiteral] = None
    federal_program_code: Optional[str] = Field(None, max_length=50)
    is_active: Optional[bool] = None
    notes: Optional[str] = None


class GrantOpportunityResponse(GrantOpportunityBase):
    """Schema for grant opportunity response"""

    id: UUID
    organization_id: UUID
    is_active: bool
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Grant Application Schemas
# ============================================


class GrantBudgetSummary(BaseModel):
    """An application's budget at a glance: an amount per budget category.

    The categories are the ones ``GrantBudgetItem`` lines use
    (``BudgetItemCategory``), so the summary and the line-item budget speak
    the same language. Amounts are floats rather than ``Decimal`` because the
    summary is stored in a JSON column, which cannot serialize a Decimal.
    """

    model_config = ConfigDict(extra="forbid")

    equipment: Optional[float] = Field(None, ge=0, le=float(MAX_AMOUNT))
    personnel: Optional[float] = Field(None, ge=0, le=float(MAX_AMOUNT))
    training: Optional[float] = Field(None, ge=0, le=float(MAX_AMOUNT))
    contractual: Optional[float] = Field(None, ge=0, le=float(MAX_AMOUNT))
    supplies: Optional[float] = Field(None, ge=0, le=float(MAX_AMOUNT))
    travel: Optional[float] = Field(None, ge=0, le=float(MAX_AMOUNT))
    construction: Optional[float] = Field(None, ge=0, le=float(MAX_AMOUNT))
    indirect: Optional[float] = Field(None, ge=0, le=float(MAX_AMOUNT))
    other: Optional[float] = Field(None, ge=0, le=float(MAX_AMOUNT))
    notes: Optional[str] = Field(None, max_length=5000)


class GrantKeyContact(BaseModel):
    """One person attached to an application (program officer, signatory...)."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=1, max_length=255)
    role: Optional[str] = Field(None, max_length=255)
    phone: Optional[str] = Field(None, max_length=50)
    email: Optional[EmailStr] = None


class GrantApplicationBase(BaseModel):
    """Base grant application schema"""

    model_config = _request_config

    grant_program_name: Optional[str] = Field(None, max_length=255)
    grant_agency: Optional[str] = Field(None, max_length=255)
    application_status: ApplicationStatusLiteral = "researching"
    amount_requested: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    amount_awarded: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    match_amount: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    match_source: Optional[str] = Field(None, max_length=255)
    application_deadline: Optional[date] = None
    submitted_date: Optional[date] = None
    award_date: Optional[date] = None
    grant_start_date: Optional[date] = None
    grant_end_date: Optional[date] = None
    project_description: Optional[str] = None
    narrative_summary: Optional[str] = None
    federal_award_id: Optional[str] = Field(None, max_length=100)
    nfirs_compliant: Optional[bool] = None
    performance_period_months: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    reporting_frequency: Optional[ReportingFrequencyLiteral] = None
    next_report_due: Optional[date] = None
    final_report_due: Optional[date] = None
    priority: GrantPriorityLiteral = "medium"
    notes: Optional[str] = None


class GrantApplicationCreate(GrantApplicationBase):
    """Schema for creating a new grant application"""

    amount_requested: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    amount_awarded: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    match_amount: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)

    opportunity_id: Optional[UUID] = None
    assigned_to: Optional[UUID] = None
    # Declared on the request schemas, not the shared base, because the
    # response reads both columns back in a looser shape (see below).
    budget_summary: Optional[GrantBudgetSummary] = None
    key_contacts: Optional[List[GrantKeyContact]] = Field(None, max_length=50)


class GrantApplicationUpdate(BaseModel):
    """Schema for updating a grant application"""

    model_config = _request_config

    grant_program_name: Optional[str] = Field(None, max_length=255)
    grant_agency: Optional[str] = Field(None, max_length=255)
    application_status: Optional[ApplicationStatusLiteral] = None
    amount_requested: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    amount_awarded: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    match_amount: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    match_source: Optional[str] = Field(None, max_length=255)
    application_deadline: Optional[date] = None
    submitted_date: Optional[date] = None
    award_date: Optional[date] = None
    grant_start_date: Optional[date] = None
    grant_end_date: Optional[date] = None
    project_description: Optional[str] = None
    narrative_summary: Optional[str] = None
    budget_summary: Optional[GrantBudgetSummary] = None
    key_contacts: Optional[List[GrantKeyContact]] = Field(None, max_length=50)
    federal_award_id: Optional[str] = Field(None, max_length=100)
    nfirs_compliant: Optional[bool] = None
    performance_period_months: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    reporting_frequency: Optional[ReportingFrequencyLiteral] = None
    next_report_due: Optional[date] = None
    final_report_due: Optional[date] = None
    priority: Optional[GrantPriorityLiteral] = None
    assigned_to: Optional[UUID] = None
    linked_campaign_id: Optional[UUID] = None
    opportunity_id: Optional[UUID] = None
    notes: Optional[str] = None


class GrantApplicationResponse(GrantApplicationBase):
    """Schema for grant application response with nested relations"""

    # Read back as stored rather than through the request models: the columns
    # are untyped JSON and a direct API caller could have written any shape
    # before the request schemas were tightened, so a strict read would turn
    # one odd row into a 500 on the whole application.
    budget_summary: Optional[Dict[str, Any]] = None
    key_contacts: Optional[List[Dict[str, Any]]] = None

    id: UUID
    organization_id: UUID
    opportunity_id: Optional[UUID] = None
    assigned_to: Optional[UUID] = None
    linked_campaign_id: Optional[UUID] = None
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime
    # Nested relations (populated via eager loading in get_application)
    budget_items: List["GrantBudgetItemResponse"] = []
    expenditures: List["GrantExpenditureResponse"] = []
    compliance_tasks: List["GrantComplianceTaskResponse"] = []
    grant_notes: List["GrantNoteResponse"] = []

    model_config = _response_config

    # GF-7: the lifecycle and overspend are decided here, on the server, so
    # the status picker and the overspend banner read the same rule the
    # update path enforces rather than re-deriving it.
    @computed_field  # type: ignore[prop-decorator]
    @property
    def allowed_next_statuses(self) -> List[str]:
        return _allowed_next_statuses(self.application_status)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def total_expended(self) -> Decimal:
        return _total_expended(self.expenditures)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def overspent_by(self) -> Optional[Decimal]:
        return application_overspend(self.amount_awarded, self.expenditures)


class GrantApplicationListResponse(UTCResponseBase):
    """Schema for grant application list item"""

    id: UUID
    grant_program_name: Optional[str] = None
    grant_agency: Optional[str] = None
    application_status: ApplicationStatusLiteral
    amount_requested: Optional[Decimal] = None
    amount_awarded: Optional[Decimal] = None
    application_deadline: Optional[date] = None
    grant_start_date: Optional[date] = None
    grant_end_date: Optional[date] = None
    priority: GrantPriorityLiteral
    assigned_to: Optional[UUID] = None
    created_at: datetime

    model_config = _response_config


# ============================================
# Grant Budget Item Schemas
# ============================================


class GrantBudgetItemBase(BaseModel):
    """Base grant budget item schema"""

    model_config = _request_config

    category: BudgetItemCategoryLiteral
    description: Optional[str] = Field(None, max_length=500)
    amount_budgeted: Decimal = Field(..., ge=0, le=decimal_max(12, 2))
    federal_share: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    local_match: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    notes: Optional[str] = None
    sort_order: int = Field(0, ge=INT32_MIN, le=INT32_MAX)


class GrantBudgetItemCreate(GrantBudgetItemBase):
    """Schema for creating a new grant budget item.

    The parent application comes from the URL path
    (``/applications/{app_id}/budget-items``) and nowhere else. The same is
    true of the expenditure, compliance task and note create schemas below.
    """

    amount_budgeted: Decimal = Field(..., ge=0, le=MAX_AMOUNT)
    federal_share: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    local_match: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)


class GrantBudgetItemUpdate(BaseModel):
    """Schema for updating a grant budget item"""

    model_config = _request_config

    category: Optional[BudgetItemCategoryLiteral] = None
    description: Optional[str] = Field(None, max_length=500)
    amount_budgeted: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    federal_share: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    local_match: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    notes: Optional[str] = None
    sort_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)


class GrantBudgetItemPostingUpdate(BaseModel):
    """How Finance posts a grant line's spending (finance.manage).

    Update semantics: an omitted key leaves the field alone, an explicit null
    clears it (CLAUDE.md pitfall #1).
    """

    model_config = _request_config

    qb_account_name: Optional[str] = Field(None, max_length=200)
    qb_offset_account_name: Optional[str] = Field(None, max_length=200)
    # Null takes no class: the payment is reported unclassified.
    functional_class: Optional[FunctionalClass] = None

    @field_validator("qb_account_name", "qb_offset_account_name")
    @classmethod
    def _usable_account_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        name = value.strip()
        # The export escapes a cell starting with one of these so a
        # spreadsheet does not run it, and QuickBooks would then read the
        # escape as part of the name and match no account.
        if name.startswith(FORMULA_PREFIXES):
            raise ValueError(
                "An account name can't start with =, +, - or @: QuickBooks "
                "would not recognize it in the export"
            )
        return name or None


class GrantBudgetItemResponse(GrantBudgetItemBase):
    """Schema for grant budget item response"""

    id: UUID
    application_id: UUID
    amount_spent: Decimal = Decimal("0")
    # Approved Finance documents not yet paid.
    amount_committed: Decimal = Decimal("0")
    amount_remaining: Optional[Decimal] = None
    qb_account_name: Optional[str] = None
    qb_offset_account_name: Optional[str] = None
    functional_class: Optional[FunctionalClass] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config

    @computed_field  # type: ignore[prop-decorator]
    @property
    def overspent_by(self) -> Optional[Decimal]:
        """How far this line's spending exceeds its budget (GF-7)."""
        return budget_item_overspend(self.amount_budgeted, self.amount_spent)


# ============================================
# Grant Expenditure Schemas
# ============================================


class GrantExpenditureBase(BaseModel):
    """Base grant expenditure schema"""

    model_config = _request_config

    description: str = Field(..., min_length=1, max_length=500)
    amount: Decimal = Field(..., ge=0, le=decimal_max(12, 2))
    expenditure_date: date
    vendor: Optional[str] = Field(None, max_length=255)
    invoice_number: Optional[str] = Field(None, max_length=100)
    receipt_url: Optional[str] = Field(None, max_length=500)

    _validate_receipt_url = field_validator("receipt_url", mode="before")(
        validate_external_http_url
    )
    payment_method: Optional[str] = Field(None, max_length=100)
    notes: Optional[str] = None


class GrantExpenditureCreate(GrantExpenditureBase):
    """Schema for creating a new grant expenditure"""

    amount: Decimal = Field(..., ge=0, le=MAX_AMOUNT)

    budget_item_id: Optional[UUID] = None


class GrantExpenditureUpdate(BaseModel):
    """Schema for updating a grant expenditure"""

    model_config = _request_config

    description: Optional[str] = Field(None, min_length=1, max_length=500)
    amount: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    expenditure_date: Optional[date] = None
    vendor: Optional[str] = Field(None, max_length=255)
    invoice_number: Optional[str] = Field(None, max_length=100)
    receipt_url: Optional[str] = Field(None, max_length=500)

    _validate_receipt_url = field_validator("receipt_url", mode="before")(
        validate_external_http_url
    )
    payment_method: Optional[str] = Field(None, max_length=100)
    budget_item_id: Optional[UUID] = None
    notes: Optional[str] = None


class GrantExpenditureResponse(GrantExpenditureBase):
    """Schema for grant expenditure response"""

    id: UUID
    application_id: UUID
    budget_item_id: Optional[UUID] = None
    approved_by: Optional[UUID] = None
    approval_date: Optional[date] = None
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime
    # "finance" rows mirror a paid Finance document and are read-only here;
    # the document fields are filled by the endpoints, not read off the row.
    source: GrantExpenditureSource = GrantExpenditureSource.MANUAL
    finance_entity_type: Optional[FinanceEntityType] = None
    finance_entity_id: Optional[str] = None
    finance_document_number: Optional[str] = None
    finance_document_id: Optional[str] = None
    # A Finance row copies the payee, which a check request allows to 300
    # characters (the column's width); hand entry stays at 255.
    vendor: Optional[str] = Field(None, max_length=300)
    # Set on the response to a create or update when the write leaves the
    # grant or its budget line overspent (GF-7: warn, never block).
    warnings: List[str] = []

    model_config = _response_config


# ============================================
# Grant Compliance Task Schemas
# ============================================


class GrantComplianceTaskBase(BaseModel):
    """Base grant compliance task schema"""

    model_config = _request_config

    task_type: ComplianceTaskTypeLiteral
    title: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    due_date: date
    priority: GrantPriorityLiteral = "medium"
    reminder_days_before: int = Field(default=14, ge=0, le=INT32_MAX)
    report_template: Optional[str] = None
    submission_url: Optional[str] = Field(None, max_length=500)
    _validate_submission_url = field_validator("submission_url", mode="before")(
        validate_external_http_url
    )
    notes: Optional[str] = None


class GrantComplianceTaskCreate(GrantComplianceTaskBase):
    """Schema for creating a new grant compliance task"""

    # W68: a task could be given an assignee only by editing it after it was
    # created. Kept off the Base so the response's own field is unchanged.
    assigned_to: Optional[UUID] = None


class GrantComplianceTaskUpdate(BaseModel):
    """Schema for updating a grant compliance task"""

    model_config = _request_config

    task_type: Optional[ComplianceTaskTypeLiteral] = None
    title: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    due_date: Optional[date] = None
    completed_date: Optional[date] = None
    status: Optional[ComplianceTaskStatusLiteral] = None
    priority: Optional[GrantPriorityLiteral] = None
    reminder_days_before: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    report_template: Optional[str] = None
    submission_url: Optional[str] = Field(None, max_length=500)
    _validate_submission_url = field_validator("submission_url", mode="before")(
        validate_external_http_url
    )
    assigned_to: Optional[UUID] = None
    notes: Optional[str] = None


class GrantComplianceTaskResponse(GrantComplianceTaskBase):
    """Schema for grant compliance task response"""

    id: UUID
    application_id: UUID
    completed_date: Optional[date] = None
    status: ComplianceTaskStatusLiteral = "pending"
    assigned_to: Optional[UUID] = None
    last_reminder_sent: Optional[datetime] = None
    attachments: Optional[List[Dict[str, Any]]] = None
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Grant Note Schemas
# ============================================


class GrantNoteCreate(BaseModel):
    """Schema for creating a new grant note"""

    note_type: GrantNoteTypeLiteral = "general"
    content: str = Field(..., min_length=1)
    note_metadata: Optional[Dict[str, Any]] = Field(
        default=None, validation_alias="metadata"
    )

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class GrantNoteResponse(UTCResponseBase):
    """Schema for grant note response"""

    id: UUID
    application_id: UUID
    note_type: GrantNoteTypeLiteral
    content: str
    note_metadata: Optional[Dict[str, Any]] = Field(
        default=None, serialization_alias="metadata"
    )
    created_by: Optional[UUID] = None
    # Resolved by the endpoint. Without it the activity log has only the author
    # id to show, and renders the raw UUID beside every entry.
    created_by_name: Optional[str] = None
    created_at: datetime

    model_config = _response_config


# ============================================
# Fundraising Campaign Schemas
# ============================================


class CampaignBase(BaseModel):
    """Base fundraising campaign schema"""

    model_config = _request_config

    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    campaign_type: CampaignTypeLiteral
    goal_amount: Decimal = Field(..., ge=0, le=decimal_max(12, 2))
    start_date: date
    end_date: Optional[date] = None
    public_page_enabled: bool = False
    public_show_goal: bool = False
    public_show_raised: bool = False
    public_show_progress: bool = False
    public_donor_display: Literal["off", "count", "names"] = "off"
    hero_image_url: Optional[str] = Field(None, max_length=500)
    _validate_hero_image_url = field_validator("hero_image_url", mode="before")(
        validate_external_http_url
    )
    thank_you_message: Optional[str] = None
    allow_anonymous: bool = True
    minimum_donation: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    suggested_amounts: Optional[List[Decimal]] = None
    # A restricted fund: donors gave for this purpose, and finance payments
    # can be charged to it (app/services/restricted_funds.py).
    is_restricted: bool = False
    restriction_purpose: Optional[str] = Field(None, max_length=2000)


class CampaignCreate(CampaignBase):
    """Schema for creating a new fundraising campaign"""

    goal_amount: Decimal = Field(..., ge=0, le=MAX_AMOUNT)
    minimum_donation: Optional[Decimal] = Field(None, ge=0, le=MAX_GIFT_AMOUNT)
    suggested_amounts: Optional[
        List[Annotated[Decimal, Field(gt=0, le=MAX_GIFT_AMOUNT)]]
    ] = None

    # W69: the form offers a starting status; without this field a campaign
    # created as Active was stored as Draft, and nothing could change it after.
    status: CampaignStatusLiteral = "draft"

    @model_validator(mode="after")
    def _restricted_needs_purpose(self):
        if self.is_restricted and not (self.restriction_purpose or "").strip():
            raise ValueError("A restricted fund needs the purpose it is for.")
        return self


class CampaignUpdate(BaseModel):
    """Schema for updating a fundraising campaign"""

    model_config = _request_config

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    campaign_type: Optional[CampaignTypeLiteral] = None
    goal_amount: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    status: Optional[CampaignStatusLiteral] = None
    public_page_enabled: Optional[bool] = None
    public_show_goal: Optional[bool] = None
    public_show_raised: Optional[bool] = None
    public_show_progress: Optional[bool] = None
    public_donor_display: Optional[Literal["off", "count", "names"]] = None
    hero_image_url: Optional[str] = Field(None, max_length=500)
    _validate_hero_image_url = field_validator("hero_image_url", mode="before")(
        validate_external_http_url
    )
    thank_you_message: Optional[str] = None
    allow_anonymous: Optional[bool] = None
    minimum_donation: Optional[Decimal] = Field(None, ge=0, le=MAX_GIFT_AMOUNT)
    suggested_amounts: Optional[
        List[Annotated[Decimal, Field(gt=0, le=MAX_GIFT_AMOUNT)]]
    ] = None
    is_restricted: Optional[bool] = None
    restriction_purpose: Optional[str] = Field(None, max_length=2000)
    # Refused once the campaign has been listed on the public website, and
    # checked against the address rules by the service.
    public_slug: Optional[str] = Field(None, min_length=1, max_length=100)


class CampaignResponse(CampaignBase):
    """Schema for fundraising campaign response"""

    id: UUID
    organization_id: UUID
    status: CampaignStatusLiteral = "draft"
    current_amount: Decimal = Decimal("0")
    public_page_url: Optional[str] = None
    #: The last part of the campaign's address on the public website
    #: (``/support/<public_slug>``), cut from the name by the server.
    public_slug: Optional[str] = None
    #: True once the campaign has been listed, when its address can no longer
    #: be changed.
    public_address_fixed: bool = False
    active: bool = True
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class CampaignPublicNameResponse(BaseModel):
    """One gift's name, as offered for the public website, and where its
    review stands."""

    donation_id: UUID
    name: str
    donation_date: datetime
    status: Literal["pending", "approved", "declined"]

    model_config = _response_config


class CampaignPublicNameDecision(BaseModel):
    """A reviewer's decision on one name. ``name`` is the text they were
    shown: a decision on a name that has since changed is refused."""

    name: str = Field(..., min_length=1, max_length=255)
    decision: Literal["approved", "declined"]

    model_config = _request_config


class CampaignPublicNameReviewed(BaseModel):
    """One gift in a batch, with the name the reviewer was shown."""

    donation_id: UUID
    name: str = Field(..., min_length=1, max_length=255)

    model_config = _request_config


class CampaignPublicNamesDecision(BaseModel):
    """One decision on several names. The cap is the review list's own
    length (``campaign_public_names.MAX_NAMES``)."""

    decision: Literal["approved", "declined"]
    names: List[CampaignPublicNameReviewed] = Field(..., min_length=1, max_length=2000)

    model_config = _request_config


class CampaignPublicNamesDecided(BaseModel):
    """What a batch did. ``skipped`` holds the gifts whose name no longer
    read as the reviewer saw it; nothing about them was changed."""

    decided: List[CampaignPublicNameResponse]
    skipped: List[UUID]

    model_config = _response_config


class CampaignPublicNamesWaiting(BaseModel):
    """How many of one campaign's donor names are waiting for review."""

    campaign_id: UUID
    waiting: int

    model_config = _response_config


# ============================================
# Donor Schemas
# ============================================


class DonorBase(BaseModel):
    """Base donor schema"""

    model_config = _request_config

    # Optional since W69-6: a non-individual donor may give only company_name.
    # FundraisingService.check_donor_name holds the rule for both create and
    # update, because an update can change donor_type or clear a name.
    first_name: Optional[str] = Field(None, min_length=1, max_length=100)
    last_name: Optional[str] = Field(None, min_length=1, max_length=100)
    email: Optional[str] = Field(None, max_length=255)
    phone: Optional[str] = Field(None, max_length=20)
    address_line1: Optional[str] = Field(None, max_length=255)
    address_line2: Optional[str] = Field(None, max_length=255)
    city: Optional[str] = Field(None, max_length=100)
    state: Optional[str] = Field(None, max_length=50)
    postal_code: Optional[str] = Field(None, max_length=20)
    country: Optional[str] = Field(None, max_length=100)
    donor_type: DonorTypeLiteral = "individual"
    company_name: Optional[str] = Field(None, max_length=255)
    notes: Optional[str] = None
    tags: Optional[List[str]] = None
    communication_preferences: Optional[Dict[str, Any]] = None
    is_anonymous: bool = False


class DonorCreate(DonorBase):
    """Schema for creating a new donor"""


class DonorUpdate(BaseModel):
    """Schema for updating a donor"""

    model_config = _request_config

    first_name: Optional[str] = Field(None, min_length=1, max_length=100)
    last_name: Optional[str] = Field(None, min_length=1, max_length=100)
    email: Optional[str] = Field(None, max_length=255)
    phone: Optional[str] = Field(None, max_length=20)
    address_line1: Optional[str] = Field(None, max_length=255)
    address_line2: Optional[str] = Field(None, max_length=255)
    city: Optional[str] = Field(None, max_length=100)
    state: Optional[str] = Field(None, max_length=50)
    postal_code: Optional[str] = Field(None, max_length=20)
    country: Optional[str] = Field(None, max_length=100)
    donor_type: Optional[DonorTypeLiteral] = None
    company_name: Optional[str] = Field(None, max_length=255)
    notes: Optional[str] = None
    tags: Optional[List[str]] = None
    communication_preferences: Optional[Dict[str, Any]] = None
    is_anonymous: Optional[bool] = None


class DonorResponse(DonorBase):
    """Schema for donor response"""

    id: UUID
    organization_id: UUID
    user_id: Optional[UUID] = None
    total_donated: Decimal = Decimal("0")
    donation_count: int = 0
    first_donation_date: Optional[date] = None
    last_donation_date: Optional[date] = None
    active: bool = True
    # True when the caller holds only fundraising.view and the contact details
    # were left out, so a screen can say why they are blank (GF-9).
    contact_hidden: bool = False
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Donation Schemas
# ============================================


class DonationBase(BaseModel):
    """Base donation schema"""

    model_config = _request_config

    amount: Decimal = Field(..., ge=0, le=MONEY_MAX)
    donation_date: UTCDateTime
    payment_method: PaymentMethodLiteral
    payment_status: PaymentStatusLiteral = "completed"
    is_recurring: bool = False
    recurring_frequency: Optional[RecurringFrequencyLiteral] = None
    is_anonymous: bool = False
    donor_name: Optional[str] = Field(None, max_length=255)
    donor_email: Optional[str] = Field(None, max_length=255)
    # The wording the donor asked for on the public website. Offered for
    # review in place of the gift's own name; never published unreviewed.
    public_name_requested: Optional[str] = Field(None, max_length=255)
    dedication_type: Optional[DedicationTypeLiteral] = None
    dedication_name: Optional[str] = Field(None, max_length=255)
    notes: Optional[str] = None
    tax_deductible: bool = True


class DonationCreate(DonationBase):
    """Schema for creating a new donation"""

    amount: Decimal = Field(..., gt=0, le=MAX_GIFT_AMOUNT)

    campaign_id: Optional[UUID] = None
    donor_id: Optional[UUID] = None
    # An open pledge of the same donor this gift pays toward; its fulfilled
    # amount and status follow the donation from then on.
    pledge_id: Optional[UUID] = None


class DonationUpdate(BaseModel):
    """Schema for updating a donation"""

    model_config = _request_config

    amount: Optional[Decimal] = Field(None, gt=0, le=MAX_GIFT_AMOUNT)
    donation_date: Optional[UTCDateTime] = None
    payment_method: Optional[PaymentMethodLiteral] = None
    payment_status: Optional[PaymentStatusLiteral] = None
    is_recurring: Optional[bool] = None
    recurring_frequency: Optional[RecurringFrequencyLiteral] = None
    is_anonymous: Optional[bool] = None
    donor_name: Optional[str] = Field(None, max_length=255)
    donor_email: Optional[str] = Field(None, max_length=255)
    # null clears it, and the gift offers its own name again.
    public_name_requested: Optional[str] = Field(None, max_length=255)
    dedication_type: Optional[DedicationTypeLiteral] = None
    dedication_name: Optional[str] = Field(None, max_length=255)
    notes: Optional[str] = None
    tax_deductible: Optional[bool] = None
    campaign_id: Optional[UUID] = None
    donor_id: Optional[UUID] = None
    # null unlinks the gift from its pledge, which gives the amount back.
    pledge_id: Optional[UUID] = None


class DonationResponse(DonationBase):
    """Schema for donation response"""

    id: UUID
    organization_id: UUID
    campaign_id: Optional[UUID] = None
    donor_id: Optional[UUID] = None
    pledge_id: Optional[UUID] = None
    currency: str = "USD"
    transaction_id: Optional[str] = None
    check_number: Optional[str] = None
    receipt_sent: bool = False
    thank_you_sent: bool = False
    custom_fields: Optional[Dict[str, Any]] = None
    recorded_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Pledge Schemas
# ============================================


class PledgeBase(BaseModel):
    """Base pledge schema"""

    model_config = _request_config

    pledged_amount: Decimal = Field(..., ge=0, le=MONEY_MAX)
    pledge_date: date
    due_date: Optional[date] = None
    payment_schedule: Optional[Dict[str, Any]] = None
    reminder_enabled: bool = True
    notes: Optional[str] = None


class PledgeCreate(PledgeBase):
    """Schema for creating a new pledge"""

    pledged_amount: Decimal = Field(..., gt=0, le=MAX_GIFT_AMOUNT)

    campaign_id: Optional[UUID] = None
    donor_id: Optional[UUID] = None


class PledgeUpdate(BaseModel):
    """Schema for updating a pledge"""

    model_config = _request_config

    pledged_amount: Optional[Decimal] = Field(None, gt=0, le=MAX_GIFT_AMOUNT)
    fulfilled_amount: Optional[Decimal] = Field(None, ge=0, le=MAX_GIFT_AMOUNT)
    pledge_date: Optional[date] = None
    due_date: Optional[date] = None
    status: Optional[PledgeStatusLiteral] = None
    payment_schedule: Optional[Dict[str, Any]] = None
    reminder_enabled: Optional[bool] = None
    notes: Optional[str] = None
    campaign_id: Optional[UUID] = None
    donor_id: Optional[UUID] = None


class PledgeResponse(PledgeBase):
    """Schema for pledge response"""

    id: UUID
    organization_id: UUID
    campaign_id: Optional[UUID] = None
    donor_id: Optional[UUID] = None
    # The donor and notes were withheld: an anonymous gift is behind them.
    donor_hidden: bool = False
    fulfilled_amount: Decimal = Decimal("0")
    status: PledgeStatusLiteral = "pending"
    last_reminder_sent: Optional[datetime] = None
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Fundraising Event Schemas
# ============================================


class FundraisingEventBase(BaseModel):
    """Base fundraising event schema"""

    model_config = _request_config

    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    event_type: FundraisingEventTypeLiteral
    event_date: UTCDateTime
    location: Optional[str] = Field(None, max_length=300)
    ticket_price: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    max_attendees: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    revenue_goal: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    registration_url: Optional[str] = Field(None, max_length=500)
    _validate_registration_url = field_validator("registration_url", mode="before")(
        validate_external_http_url
    )
    sponsors: Optional[List[Dict[str, Any]]] = None
    notes: Optional[str] = None


class FundraisingEventCreate(FundraisingEventBase):
    """Schema for creating a new fundraising event"""

    ticket_price: Optional[Decimal] = Field(None, ge=0, le=MAX_GIFT_AMOUNT)
    revenue_goal: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)

    campaign_id: Optional[UUID] = None
    event_id: Optional[UUID] = None


class FundraisingEventUpdate(BaseModel):
    """Schema for updating a fundraising event"""

    model_config = _request_config

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    event_type: Optional[FundraisingEventTypeLiteral] = None
    event_date: Optional[UTCDateTime] = None
    location: Optional[str] = Field(None, max_length=300)
    ticket_price: Optional[Decimal] = Field(None, ge=0, le=MAX_GIFT_AMOUNT)
    max_attendees: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    revenue_goal: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    registration_url: Optional[str] = Field(None, max_length=500)
    _validate_registration_url = field_validator("registration_url", mode="before")(
        validate_external_http_url
    )
    sponsors: Optional[List[Dict[str, Any]]] = None
    notes: Optional[str] = None
    status: Optional[FundraisingEventStatusLiteral] = None
    actual_revenue: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    expenses: Optional[Decimal] = Field(None, ge=0, le=MAX_AMOUNT)
    current_attendees: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    campaign_id: Optional[UUID] = None
    event_id: Optional[UUID] = None


class FundraisingEventResponse(FundraisingEventBase):
    """Schema for fundraising event response"""

    id: UUID
    organization_id: UUID
    campaign_id: Optional[UUID] = None
    event_id: Optional[UUID] = None
    current_attendees: int = 0
    actual_revenue: Decimal = Decimal("0")
    expenses: Decimal = Decimal("0")
    status: FundraisingEventStatusLiteral = "planning"
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Dashboard & Report Schemas
# ============================================


class GrantsDashboardResponse(BaseModel):
    """Dashboard summary for grants and fundraising"""

    total_raised_ytd: Decimal = Decimal("0")
    total_raised_12mo: Decimal = Decimal("0")
    active_campaigns_count: int = 0
    active_campaigns: List[CampaignResponse] = []
    pending_applications: int = 0
    active_grants: int = 0
    upcoming_deadlines: List[GrantOpportunityResponse] = []
    recent_donations: List[DonationResponse] = []
    compliance_tasks_due: List[GrantComplianceTaskResponse] = []
    total_grant_funding: Decimal = Decimal("0")
    total_donors: int = 0
    outstanding_pledges: Decimal = Decimal("0")
    pipeline_summary: List[Dict[str, Any]] = []

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class ComplianceSummary(BaseModel):
    """Compliance summary for grant report"""

    total_tasks: int = 0
    completed: int = 0
    overdue: int = 0
    pending: int = 0
    waived: int = 0

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class GrantReportResponse(BaseModel):
    """Grant report summary"""

    total_applications: int = 0
    total_requested: Decimal = Decimal("0")
    total_awarded: Decimal = Decimal("0")
    total_spent: Decimal = Decimal("0")
    success_rate: Decimal = Decimal("0")
    awarded_count: int = 0
    denied_count: int = 0
    compliance_summary: ComplianceSummary = ComplianceSummary()
    spending_by_category: Dict[str, Decimal] = {}

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class FundraisingReportResponse(BaseModel):
    """Fundraising report summary"""

    total_donations: Decimal = Decimal("0")
    donation_count: int = 0
    unique_donors: int = 0
    average_gift: Decimal = Decimal("0")
    donations_by_method: Dict[str, Decimal] = {}
    monthly_totals: List[Dict[str, Any]] = []

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


# Rebuild models that use forward references
GrantApplicationResponse.model_rebuild()
