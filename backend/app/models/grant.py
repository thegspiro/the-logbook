"""
Grant & Fundraising Models

Database models for grant management, fundraising campaigns, donations,
donors, and pledges. Grant models track grant opportunities, applications,
budgets, expenditures, compliance tasks, and activity notes. Fundraising
models map to existing migration tables for campaigns, donors, donations,
pledges, and fundraising events.
"""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from enum import Enum
from typing import Any, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
)
from sqlalchemy import Enum as SQLEnum
from sqlalchemy import (
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.encrypted_types import EncryptedText, keep_email_fingerprint
from app.core.utils import generate_uuid
from app.models.finance import FunctionalClass

#: The longest address a campaign may have on the public website.
CAMPAIGN_SLUG_MAX_LENGTH = 100

# ---------------------------------------------------------------------------
# Grant Enums
# ---------------------------------------------------------------------------


class DeadlineType(str, Enum):
    """Deadline type for grant opportunities"""

    FIXED = "fixed"
    RECURRING = "recurring"
    ROLLING = "rolling"


class GrantCategory(str, Enum):
    """Category of grant opportunity"""

    EQUIPMENT = "equipment"
    STAFFING = "staffing"
    TRAINING = "training"
    PREVENTION = "prevention"
    FACILITIES = "facilities"
    VEHICLES = "vehicles"
    WELLNESS = "wellness"
    COMMUNITY = "community"
    OTHER = "other"


class ApplicationStatus(str, Enum):
    """Status of a grant application through the pipeline"""

    RESEARCHING = "researching"
    PREPARING = "preparing"
    INTERNAL_REVIEW = "internal_review"
    SUBMITTED = "submitted"
    UNDER_REVIEW = "under_review"
    AWARDED = "awarded"
    DENIED = "denied"
    ACTIVE = "active"
    REPORTING = "reporting"
    CLOSED = "closed"


# The grant lifecycle (GF-7): from each status, the statuses an application
# may move to next. Staying put is always allowed and is not listed.
#
# - Before submission an application moves freely between the three drafting
#   stages, and from any of them to Submitted, since a department reworks a
#   proposal before it goes out and does not always record every stage.
# - Once submitted it can only advance to a funder decision (or back from
#   Under Review to Submitted, when a funder asks for a resubmission); a
#   submitted application cannot quietly return to drafting.
# - A denial can be reopened as new research for the next cycle; the denied
#   record itself is the history of that attempt.
# - An award runs Awarded -> Active -> Reporting -> Closed, with Active and
#   Reporting alternating while a grant period has several reports. Awarded
#   may close directly (an award declined or returned).
# - Closed may reopen to Reporting only, for a report a funder asks for after
#   closeout -- never back to an earlier, pre-award stage.
APPLICATION_STATUS_TRANSITIONS: dict[
    ApplicationStatus, frozenset[ApplicationStatus]
] = {
    ApplicationStatus.RESEARCHING: frozenset(
        {
            ApplicationStatus.PREPARING,
            ApplicationStatus.INTERNAL_REVIEW,
            ApplicationStatus.SUBMITTED,
        }
    ),
    ApplicationStatus.PREPARING: frozenset(
        {
            ApplicationStatus.RESEARCHING,
            ApplicationStatus.INTERNAL_REVIEW,
            ApplicationStatus.SUBMITTED,
        }
    ),
    ApplicationStatus.INTERNAL_REVIEW: frozenset(
        {
            ApplicationStatus.RESEARCHING,
            ApplicationStatus.PREPARING,
            ApplicationStatus.SUBMITTED,
        }
    ),
    ApplicationStatus.SUBMITTED: frozenset(
        {
            ApplicationStatus.UNDER_REVIEW,
            ApplicationStatus.AWARDED,
            ApplicationStatus.DENIED,
        }
    ),
    ApplicationStatus.UNDER_REVIEW: frozenset(
        {
            ApplicationStatus.SUBMITTED,
            ApplicationStatus.AWARDED,
            ApplicationStatus.DENIED,
        }
    ),
    ApplicationStatus.AWARDED: frozenset(
        {ApplicationStatus.ACTIVE, ApplicationStatus.CLOSED}
    ),
    ApplicationStatus.DENIED: frozenset({ApplicationStatus.RESEARCHING}),
    ApplicationStatus.ACTIVE: frozenset(
        {ApplicationStatus.REPORTING, ApplicationStatus.CLOSED}
    ),
    ApplicationStatus.REPORTING: frozenset(
        {ApplicationStatus.ACTIVE, ApplicationStatus.CLOSED}
    ),
    ApplicationStatus.CLOSED: frozenset({ApplicationStatus.REPORTING}),
}


def allowed_next_statuses(current: "ApplicationStatus | str") -> list[str]:
    """The statuses ``current`` may move to, in pipeline order."""
    status = ApplicationStatus(current)
    allowed = APPLICATION_STATUS_TRANSITIONS.get(status, frozenset())
    return [s.value for s in ApplicationStatus if s in allowed]


def assert_status_transition(
    current: "ApplicationStatus | str", target: "ApplicationStatus | str"
) -> None:
    """Raise ValueError when ``current -> target`` is not a lifecycle step."""
    old, new = ApplicationStatus(current), ApplicationStatus(target)
    if old == new or new in APPLICATION_STATUS_TRANSITIONS.get(old, frozenset()):
        return
    allowed = allowed_next_statuses(old)
    raise ValueError(
        f"A grant cannot move from {old.value} to {new.value}. "
        + (
            f"From {old.value} it can move to: {', '.join(allowed)}."
            if allowed
            else f"{old.value} is final."
        )
    )


# Named sets of statuses that a dashboard figure counts and that the
# applications list can filter by (GF-27a). One definition for both: the
# "Active Grants" card counts active *and* reporting, so the list it links to
# must show exactly that set, not the one status the link used to carry.
APPLICATION_STATUS_GROUPS: dict[str, tuple[ApplicationStatus, ...]] = {
    # Awarded and being spent or reported on.
    "active": (ApplicationStatus.ACTIVE, ApplicationStatus.REPORTING),
    # Not yet decided by the funder.
    "pending": (
        ApplicationStatus.RESEARCHING,
        ApplicationStatus.PREPARING,
        ApplicationStatus.INTERNAL_REVIEW,
        ApplicationStatus.SUBMITTED,
        ApplicationStatus.UNDER_REVIEW,
    ),
    # Every status whose amount_awarded counts toward total grant funding.
    "funded": (
        ApplicationStatus.AWARDED,
        ApplicationStatus.ACTIVE,
        ApplicationStatus.REPORTING,
        ApplicationStatus.CLOSED,
    ),
}


class ReportingFrequency(str, Enum):
    """Frequency of grant reporting requirements"""

    MONTHLY = "monthly"
    QUARTERLY = "quarterly"
    SEMI_ANNUAL = "semi_annual"
    ANNUAL = "annual"


class GrantPriority(str, Enum):
    """Priority level for grant applications and compliance tasks"""

    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    CRITICAL = "critical"


class BudgetItemCategory(str, Enum):
    """Category of a grant budget line item"""

    EQUIPMENT = "equipment"
    PERSONNEL = "personnel"
    TRAINING = "training"
    CONTRACTUAL = "contractual"
    SUPPLIES = "supplies"
    TRAVEL = "travel"
    CONSTRUCTION = "construction"
    INDIRECT = "indirect"
    OTHER = "other"


class ComplianceTaskType(str, Enum):
    """Type of grant compliance task"""

    PERFORMANCE_REPORT = "performance_report"
    FINANCIAL_REPORT = "financial_report"
    PROGRESS_UPDATE = "progress_update"
    SITE_VISIT = "site_visit"
    AUDIT = "audit"
    EQUIPMENT_INVENTORY = "equipment_inventory"
    NFIRS_SUBMISSION = "nfirs_submission"
    CLOSEOUT_REPORT = "closeout_report"
    OTHER = "other"


class ComplianceTaskStatus(str, Enum):
    """Status of a grant compliance task"""

    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    OVERDUE = "overdue"
    WAIVED = "waived"


class GrantNoteType(str, Enum):
    """Type of grant activity note"""

    GENERAL = "general"
    STATUS_CHANGE = "status_change"
    DOCUMENT_ADDED = "document_added"
    CONTACT_MADE = "contact_made"
    MILESTONE = "milestone"
    FINANCIAL = "financial"
    COMPLIANCE = "compliance"


# ---------------------------------------------------------------------------
# Fundraising Enums (matching existing migration enum values)
# ---------------------------------------------------------------------------


class CampaignType(str, Enum):
    """Type of fundraising campaign"""

    GENERAL = "general"
    EQUIPMENT = "equipment"
    TRAINING = "training"
    COMMUNITY = "community"
    MEMORIAL = "memorial"
    EVENT = "event"
    OTHER = "other"


class CampaignStatus(str, Enum):
    """Status of a fundraising campaign"""

    DRAFT = "draft"
    ACTIVE = "active"
    PAUSED = "paused"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class DonorType(str, Enum):
    """Type of donor"""

    INDIVIDUAL = "individual"
    BUSINESS = "business"
    FOUNDATION = "foundation"
    GOVERNMENT = "government"
    OTHER = "other"


class PaymentMethod(str, Enum):
    """Payment method for donations"""

    CASH = "cash"
    CHECK = "check"
    CREDIT_CARD = "credit_card"
    BANK_TRANSFER = "bank_transfer"
    PAYPAL = "paypal"
    VENMO = "venmo"
    OTHER = "other"


class PaymentStatus(str, Enum):
    """Payment status for donations"""

    PENDING = "pending"
    COMPLETED = "completed"
    FAILED = "failed"
    REFUNDED = "refunded"
    CANCELLED = "cancelled"


class RecurringFrequency(str, Enum):
    """Recurring donation frequency"""

    WEEKLY = "weekly"
    MONTHLY = "monthly"
    QUARTERLY = "quarterly"
    ANNUALLY = "annually"


class DedicationType(str, Enum):
    """Dedication type for donations"""

    IN_HONOR = "in_honor"
    IN_MEMORY = "in_memory"


class PledgeStatus(str, Enum):
    """Status of a donation pledge"""

    PENDING = "pending"
    PARTIAL = "partial"
    FULFILLED = "fulfilled"
    CANCELLED = "cancelled"
    OVERDUE = "overdue"


class FundraisingEventType(str, Enum):
    """Type of fundraising event"""

    DINNER = "dinner"
    GALA = "gala"
    AUCTION = "auction"
    RAFFLE = "raffle"
    GOLF_OUTING = "golf_outing"
    WALKATHON = "walkathon"
    OTHER = "other"


class FundraisingEventStatus(str, Enum):
    """Status of a fundraising event"""

    PLANNING = "planning"
    OPEN = "open"
    SOLD_OUT = "sold_out"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


# ---------------------------------------------------------------------------
# Grant Models
# ---------------------------------------------------------------------------


class GrantOpportunity(Base):
    """
    Library of available grant programs.

    Tracks grant opportunities from federal, state, and local agencies that
    the organization may be eligible to apply for.
    """

    __tablename__ = "grant_opportunities"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Grant program details
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    agency: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    eligible_uses: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Award range
    typical_award_min: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    typical_award_max: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )

    # Eligibility
    eligibility_criteria: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Links
    application_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    program_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

    # Match requirements
    match_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    match_percentage: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(5, 2), nullable=True
    )
    match_description: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

    # Deadline info
    deadline_type: Mapped[Optional[DeadlineType]] = mapped_column(
        SQLEnum(DeadlineType, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )
    deadline_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    recurring_schedule: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )  # month/day patterns

    # Requirements and metadata
    required_documents: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # list of strings
    tags: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)

    # Classification
    category: Mapped[Optional[GrantCategory]] = mapped_column(
        SQLEnum(GrantCategory, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )
    federal_program_code: Mapped[Optional[str]] = mapped_column(
        String(50), nullable=True
    )  # e.g. "AFG", "SAFER"

    # Status
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Metadata
    created_by: Mapped[Optional[str]] = mapped_column(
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

    # Relationships. No cascade, and passive_deletes=True:
    # GrantApplication.opportunity_id is ondelete="SET NULL" (an
    # application is deliberately allowed to outlive the opportunity it
    # was linked from — "may be a custom/manual entry"). Without
    # passive_deletes, SQLAlchemy's unit-of-work would try to null out (or,
    # with the cascade this line used to carry, delete-orphan and actually
    # delete) every linked application in Python before issuing the
    # DELETE — an implicit lazy-load of `applications` in an async session
    # (MissingGreenlet) at best, or, under the old cascade, silently erasing
    # every linked application's full financial history (budget items,
    # expenditures, compliance tasks, notes) at worst — the opposite of
    # what the FK's own ondelete says. passive_deletes=True leaves this
    # entirely to the DB's own ON DELETE SET NULL.
    applications: Mapped[list["GrantApplication"]] = relationship(
        "GrantApplication", back_populates="opportunity", passive_deletes=True
    )

    __table_args__ = (
        Index("ix_grant_opportunities_organization_id", "organization_id"),
        Index("ix_grant_opportunities_category", "category"),
        Index("ix_grant_opportunities_is_active", "is_active"),
        Index("ix_grant_opportunities_deadline_date", "deadline_date"),
        Index("ix_grant_opportunities_federal_program_code", "federal_program_code"),
    )


class GrantApplication(Base):
    """
    Individual grant application tracked through the pipeline.

    Represents a specific application to a grant program, including
    financial details, timeline, compliance requirements, and status.
    """

    __tablename__ = "grant_applications"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Link to opportunity (optional - may be a custom/manual entry)
    opportunity_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("grant_opportunities.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Grant program info (for when no opportunity is linked)
    grant_program_name: Mapped[Optional[str]] = mapped_column(
        String(255), nullable=True
    )
    grant_agency: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    # Pipeline status
    application_status: Mapped[ApplicationStatus] = mapped_column(
        SQLEnum(ApplicationStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=ApplicationStatus.RESEARCHING,
        server_default="researching",
    )

    # Financial
    amount_requested: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    amount_awarded: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    match_amount: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    match_source: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    # Timeline
    application_deadline: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    submitted_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    award_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    grant_start_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    grant_end_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # Description
    project_description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    narrative_summary: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Structured data
    budget_summary: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    key_contacts: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )

    # Federal tracking
    federal_award_id: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    nfirs_compliant: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)

    # Performance and reporting
    performance_period_months: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    reporting_frequency: Mapped[Optional[ReportingFrequency]] = mapped_column(
        SQLEnum(ReportingFrequency, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )
    next_report_due: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    final_report_due: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # Set once `_generate_compliance_tasks` has generated the standard
    # report/closeout/inventory task set for this application (GF-14) — not
    # inferable from the tasks table's own contents, since `task_type` on a
    # manually-created task is fully client-chosen and can collide with the
    # auto-generated set's types.
    compliance_tasks_generated: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    # Assignment
    assigned_to: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Priority
    priority: Mapped[GrantPriority] = mapped_column(
        SQLEnum(GrantPriority, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=GrantPriority.MEDIUM,
        server_default="medium",
    )

    # Link to fundraising campaign (for match campaigns)
    linked_campaign_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("fundraising_campaigns.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Notes
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Metadata
    created_by: Mapped[Optional[str]] = mapped_column(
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

    # Relationships
    opportunity: Mapped[Optional["GrantOpportunity"]] = relationship(
        "GrantOpportunity", back_populates="applications"
    )
    budget_items: Mapped[list["GrantBudgetItem"]] = relationship(
        "GrantBudgetItem",
        back_populates="application",
        cascade="all, delete-orphan",
        # The Budget tab renders this collection as it comes; order it the way
        # list_budget_items does, by the line's own sort order.
        order_by="(GrantBudgetItem.sort_order, GrantBudgetItem.id)",
    )
    expenditures: Mapped[list["GrantExpenditure"]] = relationship(
        "GrantExpenditure",
        back_populates="application",
        cascade="all, delete-orphan",
        # Newest first, as list_expenditures returns them: the Expenditures
        # tab renders this collection directly.
        order_by="(desc(GrantExpenditure.expenditure_date), GrantExpenditure.id)",
    )
    compliance_tasks: Mapped[list["GrantComplianceTask"]] = relationship(
        "GrantComplianceTask",
        back_populates="application",
        cascade="all, delete-orphan",
        # Soonest first. The Compliance & Follow-Up tab renders this collection
        # as it comes, and with UUID keys an unordered one came back shuffled.
        order_by="(GrantComplianceTask.due_date, GrantComplianceTask.created_at)",
    )
    grant_notes: Mapped[list["GrantNote"]] = relationship(
        "GrantNote",
        back_populates="application",
        cascade="all, delete-orphan",
        # Newest first. The activity log renders this collection directly, and
        # an unordered relationship comes back in whatever order the rows land
        # in, which reads as a shuffled history rather than a timeline.
        order_by="desc(GrantNote.created_at)",
    )
    linked_campaign: Mapped[Optional["FundraisingCampaign"]] = relationship(
        "FundraisingCampaign", foreign_keys=[linked_campaign_id]
    )

    __table_args__ = (
        Index("ix_grant_applications_organization_id", "organization_id"),
        Index("ix_grant_applications_opportunity_id", "opportunity_id"),
        Index("ix_grant_applications_status", "application_status"),
        Index("ix_grant_applications_assigned_to", "assigned_to"),
        Index("ix_grant_applications_priority", "priority"),
        Index("ix_grant_applications_deadline", "application_deadline"),
        Index("ix_grant_applications_linked_campaign_id", "linked_campaign_id"),
    )


class GrantExpenditureSource(str, Enum):
    """Who wrote a grant expenditure."""

    MANUAL = "manual"
    FINANCE = "finance"


class FinanceEntityType(str, Enum):
    """The Finance document a finance-sourced expenditure was paid from."""

    PURCHASE_REQUEST = "purchase_request"
    CHECK_REQUEST = "check_request"
    EXPENSE_LINE = "expense_line"


class GrantBudgetItem(Base):
    """
    Budget line item for a grant application.

    Tracks budgeted amounts, spending, and the split between
    federal share and local match for each budget category.
    """

    __tablename__ = "grant_budget_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    application_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("grant_applications.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Budget item details
    category: Mapped[BudgetItemCategory] = mapped_column(
        SQLEnum(BudgetItemCategory, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    description: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

    # Financial
    amount_budgeted: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    amount_spent: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=0, server_default="0"
    )
    # Approved Finance documents not yet paid; amount_remaining is
    # budgeted - spent - committed (app/services/grant_charges.py).
    amount_committed: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=0, server_default="0"
    )
    amount_remaining: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    federal_share: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    local_match: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )

    # How Finance posts spending against this line in the accounting export
    # and the functional-expense report; null falls back to the usual defaults.
    qb_account_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    qb_offset_account_name: Mapped[Optional[str]] = mapped_column(
        String(200), nullable=True
    )
    functional_class: Mapped[Optional[FunctionalClass]] = mapped_column(
        SQLEnum(FunctionalClass, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )

    # Notes and ordering
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    sort_order: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )

    # Metadata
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
    application: Mapped["GrantApplication"] = relationship(
        "GrantApplication", back_populates="budget_items"
    )
    expenditures: Mapped[list["GrantExpenditure"]] = relationship(
        "GrantExpenditure", back_populates="budget_item"
    )

    __table_args__ = (
        Index("ix_grant_budget_items_application_id", "application_id"),
        Index("ix_grant_budget_items_category", "category"),
    )


class GrantExpenditure(Base):
    """
    Individual spending record against a grant budget.

    Tracks actual expenditures including vendor, invoice details,
    and approval workflow.
    """

    __tablename__ = "grant_expenditures"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    application_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("grant_applications.id", ondelete="CASCADE"),
        nullable=False,
    )
    budget_item_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("grant_budget_items.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Expenditure details
    description: Mapped[str] = mapped_column(String(500), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    expenditure_date: Mapped[date] = mapped_column(Date, nullable=False)

    # Vendor / payment info
    # 300 is the width of Finance's vendor / payee_name, so a copied vendor fits.
    vendor: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    invoice_number: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    receipt_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    payment_method: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)

    # Where the row came from. A finance row is written by the treasurer's
    # payment and is read-only here; the unique pair below is what makes a
    # retried payment record one expenditure, not two.
    source: Mapped[GrantExpenditureSource] = mapped_column(
        SQLEnum(GrantExpenditureSource, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=GrantExpenditureSource.MANUAL,
        server_default="manual",
    )
    finance_entity_type: Mapped[Optional[FinanceEntityType]] = mapped_column(
        SQLEnum(FinanceEntityType, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )
    finance_entity_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)

    # Approval
    approved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approval_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # Notes
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Metadata
    created_by: Mapped[Optional[str]] = mapped_column(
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

    # Relationships
    application: Mapped["GrantApplication"] = relationship(
        "GrantApplication", back_populates="expenditures"
    )
    budget_item: Mapped[Optional["GrantBudgetItem"]] = relationship(
        "GrantBudgetItem", back_populates="expenditures"
    )

    __table_args__ = (
        Index("ix_grant_expenditures_application_id", "application_id"),
        Index("ix_grant_expenditures_budget_item_id", "budget_item_id"),
        Index("ix_grant_expenditures_expenditure_date", "expenditure_date"),
        UniqueConstraint(
            "finance_entity_type",
            "finance_entity_id",
            name="uq_grant_expenditures_finance_entity",
        ),
    )


class GrantComplianceTask(Base):
    """
    Follow-up task, report, or compliance obligation for a grant.

    Tracks required reports, audits, site visits, and other
    compliance activities with due dates and reminders.
    """

    __tablename__ = "grant_compliance_tasks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    application_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("grant_applications.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Task details
    task_type: Mapped[ComplianceTaskType] = mapped_column(
        SQLEnum(ComplianceTaskType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Dates
    due_date: Mapped[date] = mapped_column(Date, nullable=False)
    completed_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # Status
    status: Mapped[ComplianceTaskStatus] = mapped_column(
        SQLEnum(ComplianceTaskStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=ComplianceTaskStatus.PENDING,
        server_default="pending",
    )

    # Priority
    priority: Mapped[GrantPriority] = mapped_column(
        SQLEnum(GrantPriority, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=GrantPriority.MEDIUM,
        server_default="medium",
    )

    # Assignment
    assigned_to: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Reminders
    reminder_days_before: Mapped[int] = mapped_column(
        Integer, nullable=False, default=14, server_default="14"
    )
    last_reminder_sent: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Report guidance
    report_template: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Submission
    submission_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

    # Attachments and notes
    attachments: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Metadata
    created_by: Mapped[Optional[str]] = mapped_column(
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

    # Relationships
    application: Mapped["GrantApplication"] = relationship(
        "GrantApplication", back_populates="compliance_tasks"
    )

    __table_args__ = (
        Index("ix_grant_compliance_tasks_application_id", "application_id"),
        Index("ix_grant_compliance_tasks_status", "status"),
        Index("ix_grant_compliance_tasks_due_date", "due_date"),
        Index("ix_grant_compliance_tasks_assigned_to", "assigned_to"),
    )


class GrantNote(Base):
    """
    Activity log / note for a grant application.

    Records status changes, documents added, contacts made,
    milestones, and other activity on a grant application.
    """

    __tablename__ = "grant_notes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    application_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("grant_applications.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Note details
    note_type: Mapped[GrantNoteType] = mapped_column(
        SQLEnum(GrantNoteType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=GrantNoteType.GENERAL,
        server_default="general",
    )
    content: Mapped[str] = mapped_column(Text, nullable=False)

    # Structured metadata (e.g. old_status, new_status for status changes)
    # "metadata" is reserved by SQLAlchemy Declarative; map via Column("metadata")
    note_metadata: Mapped[Optional[dict[str, Any]]] = mapped_column(
        "metadata", JSON, nullable=True
    )

    # Metadata
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    # Relationships
    application: Mapped["GrantApplication"] = relationship(
        "GrantApplication", back_populates="grant_notes"
    )

    __table_args__ = (
        Index("ix_grant_notes_application_id", "application_id"),
        Index("ix_grant_notes_note_type", "note_type"),
        Index("ix_grant_notes_created_at", "created_at"),
    )


# ---------------------------------------------------------------------------
# Fundraising Models (mapping to existing migration tables)
# ---------------------------------------------------------------------------


class FundraisingCampaign(Base):
    """
    Fundraising campaign model mapping to the existing fundraising_campaigns table.

    Represents a fundraising initiative with a goal amount, date range,
    and optional public donation page.
    """

    __tablename__ = "fundraising_campaigns"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Campaign details
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    campaign_type: Mapped[CampaignType] = mapped_column(
        SQLEnum(CampaignType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )

    # Financial
    goal_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    current_amount: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, server_default="0.00"
    )

    # Timeline
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # Status
    status: Mapped[CampaignStatus] = mapped_column(
        SQLEnum(CampaignStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        server_default="draft",
    )

    # Public page
    public_page_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="0"
    )
    public_page_url: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    # The campaign's address on the department's public website
    # (``/support/<public_slug>``). Cut from the name when the campaign is
    # made and not changed by a rename, so a link printed on a flyer keeps
    # working. It can be changed by hand until the campaign is first listed
    # (``public_address_fixed``). Every campaign has one, listed or not; the
    # page answers only while the campaign is listed.
    public_slug: Mapped[Optional[str]] = mapped_column(
        String(CAMPAIGN_SLUG_MAX_LENGTH), nullable=True
    )
    # When the campaign was first seen marked, Active and started. Set once and
    # kept through an unmarking: its address may be in print by then.
    public_first_listed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    hero_image_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    thank_you_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # What the department's public website may say about this campaign's
    # money, read only while public_page_enabled is on. Each is a separate
    # choice and all start off, so listing a campaign publishes its name and
    # description and no figure until somebody chooses one.
    public_show_goal: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    public_show_raised: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    public_show_progress: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    # What the public website may say about who gave: "off", "count" (the
    # number of completed gifts) or "names" (the names somebody with
    # fundraising.manage approved one by one; app.services.
    # campaign_public_names). Never an amount, and never a gift marked
    # anonymous.
    public_donor_display: Mapped[str] = mapped_column(
        String(10), nullable=False, default="off", server_default="off"
    )

    # Donation settings
    allow_anonymous: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="1"
    )
    minimum_donation: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(10, 2), nullable=True
    )
    suggested_amounts: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)
    custom_fields: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)

    # Restricted fund: the donors gave for a stated purpose, so what was
    # raised may be spent only on it. Finance payments charge such a campaign
    # through their fund_campaign_id; app/services/restricted_funds.py.
    is_restricted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="0"
    )
    restriction_purpose: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Active flag
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="1")

    # Metadata
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )

    # Relationships
    donations: Mapped[list["Donation"]] = relationship(
        "Donation", back_populates="campaign"
    )
    pledges: Mapped[list["Pledge"]] = relationship("Pledge", back_populates="campaign")
    fundraising_events: Mapped[list["FundraisingEvent"]] = relationship(
        "FundraisingEvent", back_populates="campaign"
    )

    __table_args__ = (
        UniqueConstraint(
            "organization_id",
            "public_slug",
            name="uq_fundraising_campaigns_org_public_slug",
        ),
        Index("idx_fundraising_campaigns_status", "organization_id", "status"),
        Index("idx_fundraising_campaigns_type", "organization_id", "campaign_type"),
        Index("idx_fundraising_campaigns_dates", "start_date", "end_date"),
    )

    @property
    def public_address_fixed(self) -> bool:
        """Whether the campaign has been listed on the public website.

        Its start date can bring it onto the site with nothing being saved, so
        the current state counts as well as the stamp. The date is the latest
        one begun anywhere, which fixes an address up to a day early rather
        than letting one change while it is public. The website's own switches
        are not read: a campaign on a site not yet turned on counts as listed.
        """
        if self.public_first_listed_at is not None:
            return True
        latest_date = (datetime.now(timezone.utc) + timedelta(hours=14)).date()
        return bool(
            self.public_page_enabled
            and self.status == CampaignStatus.ACTIVE
            and self.start_date <= latest_date
        )


class Donor(Base):
    """
    Donor model mapping to the existing donors table.

    Tracks donor contact information, donation history summaries,
    and communication preferences.
    """

    __tablename__ = "donors"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Contact info
    # Nullable since W69-6: a business, foundation or government donor may be
    # recorded by company_name alone. An individual still needs both names;
    # FundraisingService enforces that, since the rule turns on donor_type.
    first_name: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    last_name: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    email: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    email_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    phone: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)

    # Address
    address_line1: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    address_line2: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    city: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    state: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    postal_code: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    country: Mapped[Optional[str]] = mapped_column(
        String(100), server_default="USA", nullable=True
    )

    # Donor classification
    donor_type: Mapped[DonorType] = mapped_column(
        SQLEnum(DonorType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        server_default="individual",
    )
    company_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    # Donation summary
    total_donated: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, server_default="0.00"
    )
    donation_count: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0"
    )
    first_donation_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    last_donation_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # Notes and preferences
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    tags: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)
    communication_preferences: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )

    # Flags
    is_anonymous: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="0"
    )
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="1")

    # Metadata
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
    donations: Mapped[list["Donation"]] = relationship(
        "Donation", back_populates="donor"
    )
    pledges: Mapped[list["Pledge"]] = relationship("Pledge", back_populates="donor")

    __table_args__ = (
        Index("idx_donors_user", "user_id"),
        Index("idx_donors_email_hash", "organization_id", "email_hash"),
        Index("idx_donors_type", "organization_id", "donor_type"),
        Index("idx_donors_name", "organization_id", "last_name", "first_name"),
    )


class Donation(Base):
    """
    Donation model mapping to the existing donations table.

    Records individual donations including payment details,
    receipt/thank-you tracking, and dedications.
    """

    __tablename__ = "donations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    campaign_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("fundraising_campaigns.id", ondelete="SET NULL"),
        nullable=True,
    )
    donor_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("donors.id", ondelete="SET NULL"),
        nullable=True,
    )
    # The pledge this gift pays toward (owner decision, 2026-11-01). Recording,
    # editing or refunding such a donation moves the pledge's fulfilled amount
    # and status (FundraisingService). SET NULL: a gift outlives a pledge
    # record somebody removes.
    pledge_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("pledges.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Financial
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    currency: Mapped[str] = mapped_column(
        String(3), nullable=False, server_default="USD"
    )
    donation_date: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )

    # Payment
    payment_method: Mapped[PaymentMethod] = mapped_column(
        SQLEnum(PaymentMethod, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    payment_status: Mapped[PaymentStatus] = mapped_column(
        SQLEnum(PaymentStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        server_default="completed",
    )
    transaction_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    check_number: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)

    # Recurring
    is_recurring: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="0"
    )
    recurring_frequency: Mapped[Optional[RecurringFrequency]] = mapped_column(
        SQLEnum(RecurringFrequency, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )

    # Anonymous / display
    is_anonymous: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="0"
    )
    donor_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    donor_email: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)

    # The public website's check on this gift's name. ``public_name`` is the
    # exact text somebody reviewed and ``public_name_decision`` what they
    # decided ("approved" or "declined"). The decision holds only while the
    # gift's name still reads as that text, so a name changed after approval
    # goes back to review instead of reaching the public unchecked.
    public_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    # The wording the donor asked to be shown under on the public website,
    # typed by whoever records the gift. Where set it is the name offered for
    # review instead of the gift's own; it is published by nothing but an
    # approval of that exact text.
    public_name_requested: Mapped[Optional[str]] = mapped_column(
        String(255), nullable=True
    )
    public_name_decision: Mapped[Optional[str]] = mapped_column(
        String(10), nullable=True
    )

    # Dedication
    dedication_type: Mapped[Optional[DedicationType]] = mapped_column(
        SQLEnum(DedicationType, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )
    dedication_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    # Notes
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Receipt and thank you tracking
    receipt_sent: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="0"
    )
    thank_you_sent: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="0"
    )

    # Tax
    tax_deductible: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="1"
    )

    # Custom fields
    custom_fields: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)

    # Recorded by
    recorded_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )

    # Metadata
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
    campaign: Mapped[Optional["FundraisingCampaign"]] = relationship(
        "FundraisingCampaign", back_populates="donations"
    )
    donor: Mapped[Optional["Donor"]] = relationship("Donor", back_populates="donations")

    __table_args__ = (
        Index("idx_donations_campaign", "campaign_id"),
        Index("idx_donations_donor", "donor_id"),
        Index("idx_donations_pledge", "pledge_id"),
        Index("idx_donations_date", "donation_date"),
        Index("idx_donations_status", "organization_id", "payment_status"),
        Index("idx_donations_method", "organization_id", "payment_method"),
    )


class Pledge(Base):
    """
    Pledge model mapping to the existing pledges table.

    Tracks donation pledges/commitments with fulfillment tracking
    and payment schedules.
    """

    __tablename__ = "pledges"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    campaign_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("fundraising_campaigns.id", ondelete="SET NULL"),
        nullable=True,
    )
    donor_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("donors.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Financial
    pledged_amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    fulfilled_amount: Mapped[Decimal] = mapped_column(
        Numeric(10, 2), nullable=False, server_default="0.00"
    )

    # Dates
    pledge_date: Mapped[date] = mapped_column(Date, nullable=False)
    due_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # Status
    status: Mapped[PledgeStatus] = mapped_column(
        SQLEnum(PledgeStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        server_default="pending",
    )

    # Schedule and reminders
    payment_schedule: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    reminder_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="1"
    )
    last_reminder_sent: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Notes
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Metadata
    created_by: Mapped[Optional[str]] = mapped_column(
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

    # Relationships
    campaign: Mapped[Optional["FundraisingCampaign"]] = relationship(
        "FundraisingCampaign", back_populates="pledges"
    )
    donor: Mapped[Optional["Donor"]] = relationship("Donor", back_populates="pledges")

    __table_args__ = (
        Index("idx_pledges_campaign", "campaign_id"),
        Index("idx_pledges_donor", "donor_id"),
        Index("idx_pledges_status", "organization_id", "status"),
        Index("idx_pledges_due_date", "due_date"),
    )


class FundraisingEvent(Base):
    """
    Fundraising event model mapping to the existing fundraising_events table.

    Represents events tied to fundraising campaigns such as dinners,
    galas, auctions, and other fundraising activities.
    """

    __tablename__ = "fundraising_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    campaign_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("fundraising_campaigns.id", ondelete="CASCADE"),
        nullable=True,
    )
    event_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("events.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Event details
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    event_type: Mapped[FundraisingEventType] = mapped_column(
        SQLEnum(FundraisingEventType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    event_date: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    location: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)

    # Ticketing
    ticket_price: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(10, 2), nullable=True
    )
    max_attendees: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    current_attendees: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0"
    )

    # Financial
    revenue_goal: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    actual_revenue: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, server_default="0.00"
    )
    expenses: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, server_default="0.00"
    )

    # Status
    status: Mapped[FundraisingEventStatus] = mapped_column(
        SQLEnum(FundraisingEventStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        server_default="planning",
    )

    # Registration
    registration_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

    # Sponsors and notes
    sponsors: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Metadata
    created_by: Mapped[Optional[str]] = mapped_column(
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

    # Relationships
    campaign: Mapped[Optional["FundraisingCampaign"]] = relationship(
        "FundraisingCampaign", back_populates="fundraising_events"
    )

    __table_args__ = (
        Index("idx_fundraising_events_campaign", "campaign_id"),
        Index("idx_fundraising_events_date", "event_date"),
        Index("idx_fundraising_events_status", "organization_id", "status"),
    )


keep_email_fingerprint(Donor.email, "email_hash")
