"""
Finance Module Models

Handles fiscal years, budgets, purchase requests, expense reports,
check requests, dues/assessments, configurable approval chains,
and QuickBooks export mappings.
"""

import enum
from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Optional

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
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates

from app.core.database import Base
from app.core.encrypted_types import EncryptedJSON, EncryptedText
from app.core.utils import generate_uuid
from app.utils.link_tokens import link_token_hash

if TYPE_CHECKING:
    from app.models.apparatus import Apparatus
    from app.models.email_template import EmailTemplate
    from app.models.facilities import Facility
    from app.models.user import Organization, Position, User

# ============================================
# Enums
# ============================================


class FiscalYearStatus(str, enum.Enum):
    """Status of a fiscal year"""

    DRAFT = "draft"
    ACTIVE = "active"
    CLOSED = "closed"


class BudgetRequestStatus(str, enum.Enum):
    """Where a line owner's request for next year's money stands.

    ``draft`` and ``submitted`` belong to the owner (edit, submit, withdraw);
    the other three are the Treasurer's decision. ``adjusted`` is an approval
    for a different amount than was asked, and always carries a note.
    """

    DRAFT = "draft"
    SUBMITTED = "submitted"
    APPROVED = "approved"
    ADJUSTED = "adjusted"
    DECLINED = "declined"


class BudgetPlanningStage(str, enum.Enum):
    """Where a draft fiscal year's budget is on its way to adoption.

    Owners request amounts (``requests``), the Treasurer closes the draft to
    them and senior leadership adjusts the decided amounts
    (``leadership_review``), then the budget goes before the board
    (``board_review``). Recording the board's vote moves it to ``adopted``,
    where it waits for the Treasurer to start the year on or after its start
    date. Only a draft year has a stage.
    """

    REQUESTS = "requests"
    LEADERSHIP_REVIEW = "leadership_review"
    BOARD_REVIEW = "board_review"
    ADOPTED = "adopted"


class BudgetAmendmentStatus(str, enum.Enum):
    """Whether an amendment (or a reversal) has moved the line's budget.

    Entering one records it ``pending``; a second officer confirms it, which
    applies the amount, or rejects it, which never does. Amendments entered
    before confirmation existed were applied when entered, and migrate as
    ``confirmed``.
    """

    PENDING = "pending"
    CONFIRMED = "confirmed"
    REJECTED = "rejected"


class PurchaseRequestStatus(str, enum.Enum):
    """Status of a purchase request"""

    DRAFT = "draft"
    SUBMITTED = "submitted"
    PENDING_APPROVAL = "pending_approval"
    APPROVED = "approved"
    DENIED = "denied"
    ORDERED = "ordered"
    RECEIVED = "received"
    PAID = "paid"
    # Bought by the requester with their own money and paid back through an
    # expense report (``ExpenseReport.purchase_request_id``). The report's
    # lines carry the spend, so a reimbursed request counts as neither spent
    # nor committed anywhere -- counting it too would book the purchase twice.
    REIMBURSED = "reimbursed"
    CANCELLED = "cancelled"


class ExpenseReportStatus(str, enum.Enum):
    """Status of an expense report"""

    DRAFT = "draft"
    SUBMITTED = "submitted"
    PENDING_APPROVAL = "pending_approval"
    APPROVED = "approved"
    DENIED = "denied"
    PAID = "paid"
    CANCELLED = "cancelled"


class CheckRequestStatus(str, enum.Enum):
    """Status of a check request"""

    DRAFT = "draft"
    SUBMITTED = "submitted"
    PENDING_APPROVAL = "pending_approval"
    APPROVED = "approved"
    DENIED = "denied"
    ISSUED = "issued"
    VOIDED = "voided"
    CANCELLED = "cancelled"


class DuesFrequency(str, enum.Enum):
    """Frequency of dues collection"""

    ANNUAL = "annual"
    SEMI_ANNUAL = "semi_annual"
    QUARTERLY = "quarterly"
    MONTHLY = "monthly"


class DuesStatus(str, enum.Enum):
    """Status of a member's dues payment"""

    PENDING = "pending"
    PAID = "paid"
    PARTIAL = "partial"
    OVERDUE = "overdue"
    WAIVED = "waived"
    EXEMPT = "exempt"


class PurchaseRequestPriority(str, enum.Enum):
    """Priority of a purchase request"""

    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    URGENT = "urgent"


class FunctionalClass(str, enum.Enum):
    """What an expense was for, as IRS Form 990 Part IX reports it.

    ``fundraising`` is the cost of raising money (printing raffle tickets,
    renting the hall for a dinner), not what the money raised is spent on: a
    turnout set bought with donations is ``program``.
    """

    PROGRAM = "program"
    MANAGEMENT_GENERAL = "management_general"
    FUNDRAISING = "fundraising"


class ChargeAccess(str, enum.Enum):
    """Who may charge a budget category's lines on a request.

    ``open`` lines are offered to every member who can raise a request (a
    boot reimbursement); ``restricted`` lines only to the positions
    answerable for them and the positions they name (officer brass, kept for
    the Quartermaster). A category with no setting inherits its parent's,
    and a top-level category with none is open — how every line behaved
    before the setting existed (app/services/finance_budget_access.py).
    """

    OPEN = "open"
    RESTRICTED = "restricted"


class ExpenseType(str, enum.Enum):
    """Type of expense line item"""

    GENERAL = "general"
    UNIFORM_REIMBURSEMENT = "uniform_reimbursement"
    PPE_REPLACEMENT = "ppe_replacement"
    BOOT_ALLOWANCE = "boot_allowance"
    TRAINING_REIMBURSEMENT = "training_reimbursement"
    CERTIFICATION_FEE = "certification_fee"
    CONFERENCE = "conference"
    TRAVEL = "travel"
    MEALS = "meals"
    MILEAGE = "mileage"
    EQUIPMENT_PURCHASE = "equipment_purchase"
    OTHER = "other"


class ApprovalEntityType(str, enum.Enum):
    """Type of entity being approved"""

    PURCHASE_REQUEST = "purchase_request"
    EXPENSE_REPORT = "expense_report"
    CHECK_REQUEST = "check_request"
    # app/models/reimbursement_request.py: approval before the member spends.
    REIMBURSEMENT_REQUEST = "reimbursement_request"


class ApprovalStepType(str, enum.Enum):
    """Type of approval chain step"""

    APPROVAL = "approval"
    NOTIFICATION = "notification"


class ApproverType(str, enum.Enum):
    """How the approver is determined"""

    POSITION = "position"
    PERMISSION = "permission"
    SPECIFIC_USER = "specific_user"
    EMAIL = "email"


class ApprovalStepStatus(str, enum.Enum):
    """Status of a single approval step record"""

    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"
    SKIPPED = "skipped"
    AUTO_APPROVED = "auto_approved"
    SENT = "sent"


class ApprovalEmailStatus(str, enum.Enum):
    """Whether the last emailed approval link reached the mail provider.

    Stored as a plain string: NULL on a row is not a third state of the send
    but the absence of a record -- a link emailed before tracking began
    (20261101_1210_b2d4f6a8c0e3), or a step that never emailed anybody.
    Expiry is not stored; it is read from ``token_expires_at``.
    """

    SENT = "sent"
    FAILED = "failed"


class ExportFormat(str, enum.Enum):
    """Format for QuickBooks export"""

    CSV = "csv"
    IIF = "iif"


class ExportEntryType(str, enum.Enum):
    """What one entry of a QuickBooks export file records"""

    PURCHASE_REQUEST = "purchase_request"
    EXPENSE_REPORT = "expense_report"
    CHECK_REQUEST = "check_request"
    CHECK_VOID = "check_void"
    DUES_PAYMENT = "dues_payment"
    DUES_REVERSAL = "dues_reversal"
    ADVANCE_RETURN = "advance_return"


class ExportMappingType(str, enum.Enum):
    """Type of QB account mapping"""

    EXPENSE = "expense"
    INCOME = "income"
    ASSET = "asset"


# ============================================
# Phase 1: Fiscal Years, Budget Categories, Budgets
# ============================================


class FiscalYear(Base):
    """Fiscal year definition for the organization"""

    __tablename__ = "fiscal_years"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    start_date: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    end_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[FiscalYearStatus] = mapped_column(
        SQLEnum(
            FiscalYearStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=FiscalYearStatus.DRAFT,
    )
    is_locked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # The last day line owners may propose amounts for this (draft) year, on
    # the department's calendar: requests stay open through the end of that
    # day in the org's timezone. NULL means no deadline.
    request_deadline: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # NULL on a draft year reads as REQUESTS, so a year drafted before stages
    # existed keeps taking requests; non-draft years carry NULL.
    planning_stage: Mapped[Optional[BudgetPlanningStage]] = mapped_column(
        SQLEnum(
            BudgetPlanningStage,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=True,
    )
    # The board's adoption of the budget, recorded from board review: the
    # vote is what allows the year to be started and its budget spent, so it
    # is kept with the year rather than only in the audit log.
    adopted_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    adoption_reference: Mapped[Optional[str]] = mapped_column(
        String(500), nullable=True
    )
    adoption_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    adoption_recorded_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    adoption_recorded_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # When the Treasurer began the year-end close (status became CLOSED
    # without the lock), and the reconciliation sign-off that locked it.
    closing_started_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    locked_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    locked_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    lock_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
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
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )
    creator: Mapped["User"] = relationship("User", foreign_keys=[created_by])
    adoption_recorder: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[adoption_recorded_by]
    )
    budgets: Mapped[list["Budget"]] = relationship(
        "Budget", back_populates="fiscal_year", cascade="all, delete-orphan"
    )

    __table_args__ = (Index("ix_fiscal_years_org_status", "organization_id", "status"),)


class BudgetCategory(Base):
    """Budget category (hierarchical)"""

    __tablename__ = "budget_categories"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    parent_category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("budget_categories.id", ondelete="SET NULL"),
        nullable=True,
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    qb_account_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    # The default classification of payments against this category's lines.
    # Null inherits the parent category's; a payment may override it.
    functional_class: Mapped[Optional[FunctionalClass]] = mapped_column(
        SQLEnum(FunctionalClass, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )
    # The position answerable for this category's lines. A line with no owner
    # of its own inherits this one (app/services/finance_budget_ownership.py).
    owner_position_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("positions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # Who may charge this category's lines. Null inherits the parent's; see
    # ChargeAccess and app/services/finance_budget_access.py.
    charge_access: Mapped[Optional[ChargeAccess]] = mapped_column(
        SQLEnum(ChargeAccess, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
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
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )
    owner_position: Mapped[Optional["Position"]] = relationship(
        "Position", foreign_keys=[owner_position_id]
    )
    parent: Mapped[Optional["BudgetCategory"]] = relationship(
        "BudgetCategory",
        remote_side=[id],
        foreign_keys=[parent_category_id],
        back_populates="children",
    )
    children: Mapped[list["BudgetCategory"]] = relationship(
        "BudgetCategory",
        foreign_keys=[parent_category_id],
        back_populates="parent",
    )

    __table_args__ = (Index("ix_budget_categories_org_id", "organization_id"),)


class BudgetCategoryChargePosition(Base):
    """A position named as able to charge a restricted category's lines.

    Only read while the category's own ``charge_access`` is ``restricted``:
    a category that inherits its rule inherits the parent's list with it, so
    the positions always belong to the category that set the restriction.
    """

    __tablename__ = "budget_category_charge_positions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    category_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("budget_categories.id", ondelete="CASCADE"),
        nullable=False,
    )
    position_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("positions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "category_id",
            "position_id",
            name="uq_budget_category_charge_positions_category_position",
        ),
    )


class Budget(Base):
    """Budget line for a category within a fiscal year"""

    __tablename__ = "budgets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    fiscal_year_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("fiscal_years.id", ondelete="CASCADE"),
        nullable=False,
    )
    category_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("budget_categories.id", ondelete="CASCADE"),
        nullable=False,
    )
    amount_budgeted: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=0
    )
    amount_spent: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=0
    )
    amount_encumbered: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=0
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    station_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("facilities.id", ondelete="SET NULL"),
        nullable=True,
    )
    # The line's own owner. NULL means "inherit the category's owner", not
    # "no owner" — app/services/finance_budget_ownership.py resolves which.
    owner_position_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("positions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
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
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )
    fiscal_year: Mapped["FiscalYear"] = relationship(
        "FiscalYear", back_populates="budgets"
    )
    category: Mapped["BudgetCategory"] = relationship(
        "BudgetCategory", foreign_keys=[category_id]
    )
    station: Mapped[Optional["Facility"]] = relationship(
        "Facility", foreign_keys=[station_id]
    )
    owner_position: Mapped[Optional["Position"]] = relationship(
        "Position", foreign_keys=[owner_position_id]
    )
    creator: Mapped["User"] = relationship("User", foreign_keys=[created_by])
    amendments: Mapped[list["BudgetAmendment"]] = relationship(
        "BudgetAmendment",
        back_populates="budget",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="BudgetAmendment.created_at.desc()",
    )

    __table_args__ = (
        Index(
            "ix_budgets_org_fy_cat",
            "organization_id",
            "fiscal_year_id",
            "category_id",
        ),
    )


class BudgetAmendment(Base):
    """Extra money leadership approved for a budget line, as recorded.

    Each row is an audit record of one increase: how much, why, who approved
    it and when, and which member entered it. An amendment is entered
    ``pending`` and moves nothing; a second officer -- a ``finance.budget_review``
    or ``finance.manage`` holder other than the member who entered it --
    confirms it, which raises the line's ``amount_budgeted`` by ``amount`` in
    the same transaction, or rejects it. ``amount_budgeted`` stays the single
    live ceiling the spend checks read. The line's *original* budget is not
    stored anywhere; it is ``amount_budgeted`` minus the sum of the
    *confirmed* rows (``FinanceService._budget_row``).

    There is no edit or delete path: an amendment is what the department
    approved. A mistaken one is corrected by a **reversing entry** (owner
    decision, 2026-10-09): a new row whose ``amount`` is negative -- the
    whole original, or since 2026-11-01 any part of it, so $2,500 entered for
    $250 is corrected by one reversal of $2,250 -- and whose
    ``reverses_amendment_id`` names it. The original stays
    on record, ``amount_budgeted`` drops by the amount, and the original
    budget -- current less the sum of every row, reversals included -- is
    unchanged. ``FinanceService.reverse_budget_amendment`` holds the rules.
    """

    __tablename__ = "budget_amendments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    budget_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("budgets.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    # Free text naming the approval, e.g. "Board vote 10/7".
    approved_by: Mapped[str] = mapped_column(String(200), nullable=False)
    approved_on: Mapped[date] = mapped_column(Date, nullable=False)
    # SET NULL rather than RESTRICT: removing a member must not be blocked by,
    # or delete, the record of money the department approved.
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    # Set only on a reversing entry: the amendment it cancels. UNIQUE so an
    # amendment is reversed at most once -- InnoDB lets any number of rows
    # hold NULL under a unique key, so ordinary amendments are unaffected,
    # and the unique index also serves the foreign key. SET NULL (hence
    # nullable) because the reversal's negative amount must keep counting
    # even if the link is ever lost; only a line's own cascade removes rows.
    reverses_amendment_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("budget_amendments.id", ondelete="SET NULL"),
        nullable=True,
        unique=True,
    )
    # The amendment a reversal was entered against, kept for display (owner
    # decision, 2026-11-01). Rejecting a reversal clears
    # ``reverses_amendment_id`` so its unique key frees the target; this copy
    # stays, so the rejected row still names what it tried to reverse. No
    # foreign or unique key on purpose: it must hold nothing back, and nothing
    # that moves money reads it.
    reverses_amendment_ref: Mapped[Optional[str]] = mapped_column(
        String(36), nullable=True
    )
    status: Mapped[BudgetAmendmentStatus] = mapped_column(
        SQLEnum(
            BudgetAmendmentStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=BudgetAmendmentStatus.PENDING,
    )
    # The second officer's decision: who confirmed or rejected it, when, and
    # (required on a rejection) why.
    decided_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    decided_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    decision_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Relationships
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )
    budget: Mapped["Budget"] = relationship("Budget", back_populates="amendments")
    creator: Mapped[Optional["User"]] = relationship("User", foreign_keys=[created_by])


class BudgetRequest(Base):
    """A line owner's proposed amount for a budget line in a draft year.

    Either ``budget_id`` names the draft-year line the request is for, or —
    for a line that does not exist yet — ``category_id`` and ``station_id``
    describe the proposed line and ``owner_position_id`` the position that
    will own it. Approving a proposal creates the line and links it here.

    Who may make one is the ownership rule in
    ``app/services/finance_budget_ownership.py``; the lifecycle is
    ``app/services/finance_budget_request_service.py``.
    """

    __tablename__ = "budget_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    fiscal_year_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("fiscal_years.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # SET NULL throughout: removing a line, category, station, position or
    # member must neither be blocked by nor delete the record of what was
    # asked for and decided.
    budget_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("budgets.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("budget_categories.id", ondelete="SET NULL"),
        nullable=True,
    )
    station_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("facilities.id", ondelete="SET NULL"),
        nullable=True,
    )
    owner_position_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("positions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # Null only while the request is a draft: a draft saves without either
    # (owner decision, 2026-11-11), and submitting needs both
    # (``FinanceBudgetRequestService.submit_request``).
    requested_amount: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    justification: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    status: Mapped[BudgetRequestStatus] = mapped_column(
        SQLEnum(
            BudgetRequestStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=BudgetRequestStatus.DRAFT,
    )
    approved_amount: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    decision_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    submitted_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    submitted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    decided_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    decided_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Senior leadership's change to a decided amount during leadership
    # review, kept beside the Treasurer's decision rather than over it so the
    # record shows who set which figure.
    review_amount: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    review_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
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


# ============================================
# Phase 1B: Approval Chains
# ============================================


class ApprovalChain(Base):
    """Configurable approval chain template"""

    __tablename__ = "approval_chains"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    applies_to: Mapped[ApprovalEntityType] = mapped_column(
        SQLEnum(
            ApprovalEntityType,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
    )
    min_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2), nullable=True)
    max_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2), nullable=True)
    budget_category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("budget_categories.id", ondelete="SET NULL"),
        nullable=True,
    )
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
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
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )
    budget_category: Mapped[Optional["BudgetCategory"]] = relationship(
        "BudgetCategory", foreign_keys=[budget_category_id]
    )
    creator: Mapped["User"] = relationship("User", foreign_keys=[created_by])
    steps: Mapped[list["ApprovalChainStep"]] = relationship(
        "ApprovalChainStep",
        back_populates="chain",
        cascade="all, delete-orphan",
        order_by="ApprovalChainStep.step_order",
    )

    __table_args__ = (
        Index(
            "ix_approval_chains_org_applies",
            "organization_id",
            "applies_to",
        ),
    )


class ApprovalChainStep(Base):
    """A single step in an approval chain"""

    __tablename__ = "approval_chain_steps"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    chain_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("approval_chains.id", ondelete="CASCADE"),
        nullable=False,
    )
    step_order: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    step_type: Mapped[ApprovalStepType] = mapped_column(
        SQLEnum(
            ApprovalStepType,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=ApprovalStepType.APPROVAL,
    )
    approver_type: Mapped[Optional[ApproverType]] = mapped_column(
        SQLEnum(
            ApproverType,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=True,
    )
    approver_value: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    notification_emails: Mapped[Optional[list[str]]] = mapped_column(
        EncryptedJSON, nullable=True
    )
    email_template_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("email_templates.id", ondelete="SET NULL"),
        nullable=True,
    )
    allow_self_approval: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    auto_approve_under: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    # Relationships
    chain: Mapped["ApprovalChain"] = relationship(
        "ApprovalChain", back_populates="steps"
    )
    email_template: Mapped[Optional["EmailTemplate"]] = relationship(
        "EmailTemplate", foreign_keys=[email_template_id]
    )

    __table_args__ = (Index("ix_approval_chain_steps_chain", "chain_id", "step_order"),)


class CoverApprovalStatus(str, enum.Enum):
    """Where the cover line owner's decision stands"""

    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"
    CANCELLED = "cancelled"


class GrantCoverApproval(Base):
    """The owner's decision on using a department line to cover a grant overrun.

    Its own table, not a step of ApprovalStepRecord: that model's step_id and
    chain_id are assumed present throughout the approval code, and a cover
    approval belongs to no chain. One per document, made at submit: the cover
    is changed only while the document is a draft, a denial is final, and
    cancelling the document marks a pending one cancelled.
    """

    __tablename__ = "grant_cover_approvals"
    __table_args__ = (
        UniqueConstraint(
            "entity_type", "entity_id", name="uq_grant_cover_approvals_entity"
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    entity_type: Mapped[ApprovalEntityType] = mapped_column(
        SQLEnum(
            ApprovalEntityType,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
    )
    entity_id: Mapped[str] = mapped_column(String(36), nullable=False)
    cover_budget_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("budgets.id", ondelete="RESTRICT"),
        nullable=False,
    )
    status: Mapped[CoverApprovalStatus] = mapped_column(
        SQLEnum(
            CoverApprovalStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=CoverApprovalStatus.PENDING,
        server_default="pending",
    )
    acted_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    acted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Acted on by an override holder rather than the line's owner.
    overridden: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class ApprovalStepRecord(Base):
    """Tracks actual approval step progression for a specific entity"""

    __tablename__ = "approval_step_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    chain_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("approval_chains.id", ondelete="CASCADE"),
        nullable=False,
    )
    step_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("approval_chain_steps.id", ondelete="CASCADE"),
        nullable=False,
    )
    entity_type: Mapped[ApprovalEntityType] = mapped_column(
        SQLEnum(
            ApprovalEntityType,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
    )
    entity_id: Mapped[str] = mapped_column(String(36), nullable=False)
    status: Mapped[ApprovalStepStatus] = mapped_column(
        SQLEnum(
            ApprovalStepStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=ApprovalStepStatus.PENDING,
    )
    assigned_to: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    acted_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    acted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # The emailed approve/deny link's bearer credential. approval_token_hash is
    # the only column a lookup may match on; the token is encrypted, because
    # with it anyone can approve the request. Assign approval_token only: the
    # validator keeps the hash in step.
    approval_token: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    approval_token_hash: Mapped[Optional[str]] = mapped_column(
        String(64), unique=True, index=True, nullable=True
    )
    token_expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # The outcome of the last attempt to email this step's link
    # (ApprovalEmailStatus values), and when it was made. NULL means no attempt
    # was recorded, not that one failed.
    email_status: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    email_status_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Bumped every time a link is minted. A re-send names the version it saw,
    # so a second click (or a retried request) on the same row finds the
    # version already moved on and sends nothing.
    email_link_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # When the members this step names were emailed that it had reached them
    # (owner decision 2026-11-01). Stamped in the transaction that makes the
    # step current, and a step already stamped is never emailed again, so
    # re-running the advance after a retry or a sibling step's approval
    # cannot repeat the notice (CLAUDE.md pitfall #36). NULL for a step that
    # has not been reached, an emailed-link step (whose link is its notice),
    # and every step reached before the notice existed.
    approvers_notified_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Set when the request went back for approval at a higher amount (FIN2-7).
    # The step is kept as history and decides nothing for the new round.
    superseded_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    # Relationships
    chain: Mapped["ApprovalChain"] = relationship(
        "ApprovalChain", foreign_keys=[chain_id]
    )
    step: Mapped["ApprovalChainStep"] = relationship(
        "ApprovalChainStep", foreign_keys=[step_id]
    )
    assignee: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[assigned_to]
    )
    actor: Mapped[Optional["User"]] = relationship("User", foreign_keys=[acted_by])

    @validates("approval_token")
    def _sync_approval_token_hash(self, _key: str, token: str | None) -> str | None:
        self.approval_token_hash = link_token_hash(token) if token else None
        return token

    __table_args__ = (
        Index(
            "ix_approval_step_records_entity",
            "entity_type",
            "entity_id",
        ),
        Index("ix_approval_step_records_assigned", "assigned_to", "status"),
    )


# ============================================
# Phase 2: Purchase Requests
# ============================================


class PurchaseRequest(Base):
    """Purchase request submitted by a member"""

    __tablename__ = "purchase_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    request_number: Mapped[str] = mapped_column(String(20), nullable=False)
    fiscal_year_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("fiscal_years.id", ondelete="CASCADE"),
        nullable=False,
    )
    budget_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("budgets.id", ondelete="SET NULL"),
        nullable=True,
    )
    # Overrides the budget category's classification for this payment
    # (app/services/functional_expenses.py); null uses the category's.
    functional_class: Mapped[Optional[FunctionalClass]] = mapped_column(
        SQLEnum(FunctionalClass, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )
    # The restricted fund (a fundraising campaign marked restricted) this
    # payment spends; app/services/restricted_funds.py. Null: none.
    fund_campaign_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("fundraising_campaigns.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # The grant budget line this payment is charged to
    # (app/services/grant_charges.py). Exclusive with budget_id and
    # fund_campaign_id. RESTRICT: a line that Finance documents charge cannot
    # be deleted out from under them.
    grant_budget_item_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("grant_budget_items.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    # A department budget line that covers what the grant line cannot pay
    # (docs/superpowers/specs/2026-12-20-grant-overrun-cover-design.md). Only
    # alongside grant_budget_item_id. RESTRICT: a line a document leans on
    # cannot be deleted out from under it.
    cover_budget_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("budgets.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    # The split, fixed once at final approval (grant line first, cover line the
    # rest) and read by every later money path; null until then.
    grant_portion: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    cover_portion: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    requested_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    vendor: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    estimated_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    actual_amount: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    # The amount approved before a payment more than 10% over it sent the
    # request back; estimated_amount is then the amount to be paid (FIN2-7).
    reapproval_from_amount: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    status: Mapped[PurchaseRequestStatus] = mapped_column(
        SQLEnum(
            PurchaseRequestStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=PurchaseRequestStatus.DRAFT,
    )
    # When it was first submitted. Null on one never submitted, including a
    # draft that was cancelled: the approvers' read access (``reviews_entity``)
    # opens only to a request that was submitted, and its status alone cannot
    # tell a draft cancelled from one cancelled after it was submitted.
    submitted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    priority: Mapped[PurchaseRequestPriority] = mapped_column(
        SQLEnum(
            PurchaseRequestPriority,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=PurchaseRequestPriority.MEDIUM,
    )
    approved_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    approved_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # An approval given outside an approval chain that did not complete the
    # request, because the department's dual-approval threshold wants a second,
    # different approver (app/utils/finance_settings.py).
    first_approved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    first_approved_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # When the eligible approvers were emailed that this request waits for its
    # second approval; set once, so the notice goes out once per request
    # (app/services/finance_second_approval.py).
    second_approval_requested_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    denial_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    ordered_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    received_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    paid_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # When a complete QuickBooks export file last carried this payment, and
    # which export. The export leaves out what is already stamped, so a
    # Treasurer who exports overlapping periods does not import it twice.
    qb_exported_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    qb_export_log_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("finance_export_logs.id", ondelete="SET NULL"),
        nullable=True,
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    receipt_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    # An uploaded receipt: a Document under Finance > Receipts. receipt_url is
    # the older typed link, kept for rows that have one.
    receipt_document_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("documents.id", ondelete="SET NULL"),
        nullable=True,
    )
    apparatus_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("apparatus.id", ondelete="SET NULL"),
        nullable=True,
    )
    facility_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("facilities.id", ondelete="SET NULL"),
        nullable=True,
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
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )
    fiscal_year: Mapped["FiscalYear"] = relationship(
        "FiscalYear", foreign_keys=[fiscal_year_id]
    )
    budget: Mapped[Optional["Budget"]] = relationship(
        "Budget", foreign_keys=[budget_id]
    )
    requester: Mapped["User"] = relationship("User", foreign_keys=[requested_by])
    approver: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[approved_by]
    )
    apparatus: Mapped[Optional["Apparatus"]] = relationship(
        "Apparatus", foreign_keys=[apparatus_id]
    )
    facility: Mapped[Optional["Facility"]] = relationship(
        "Facility", foreign_keys=[facility_id]
    )

    __table_args__ = (
        # Numbers are generated per org (PR-YYYY-NNNN), so uniqueness must be
        # per org too — a global unique made two orgs' first request of a year
        # collide. The constraint also backs the retry-on-conflict allocator.
        UniqueConstraint(
            "organization_id", "request_number", name="uq_purchase_requests_org_number"
        ),
        Index(
            "ix_purchase_requests_org_status",
            "organization_id",
            "status",
        ),
        Index(
            "ix_purchase_requests_org_fy",
            "organization_id",
            "fiscal_year_id",
        ),
    )


# ============================================
# Phase 3: Expense Reports & Check Requests
# ============================================


class ExpenseReport(Base):
    """Expense report submitted by a member for reimbursement"""

    __tablename__ = "expense_reports"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    report_number: Mapped[str] = mapped_column(String(20), nullable=False)
    submitted_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    fiscal_year_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("fiscal_years.id", ondelete="CASCADE"),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    total_amount: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=0
    )
    status: Mapped[ExpenseReportStatus] = mapped_column(
        SQLEnum(
            ExpenseReportStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=ExpenseReportStatus.DRAFT,
    )
    approved_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    approved_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # An approval given outside an approval chain that did not complete the
    # request, because the department's dual-approval threshold wants a second,
    # different approver (app/utils/finance_settings.py).
    first_approved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    first_approved_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # When the eligible approvers were emailed that this request waits for its
    # second approval; set once, so the notice goes out once per request
    # (app/services/finance_second_approval.py).
    second_approval_requested_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    denial_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    paid_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # The cash advance (a check request marked ``is_advance``) this report
    # accounts for, and how much of the report the advance covers, fixed when
    # the report is submitted (app/services/cash_advances.py). The rest is
    # reimbursed to the member as usual.
    advance_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("check_requests.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    advance_applied: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    # The approved purchase request the member bought themselves and this
    # report claims back. Paying the report closes the request as
    # ``reimbursed`` and releases its encumbrance; until then the request's
    # estimate stays encumbered (app/services/finance_reimbursement.py).
    purchase_request_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("purchase_requests.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # The stage of an approved reimbursement request this report pays the
    # member, which plays the part ``purchase_request_id`` does for a
    # purchase: the request's hold stays on its line until the report is
    # paid, then is released as the lines are spent
    # (app/services/reimbursement_request_payouts.py).
    reimbursement_payout_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "reimbursement_request_payouts.id",
            ondelete="SET NULL",
            name="fk_expense_reports_reimbursement_payout",
        ),
        nullable=True,
        index=True,
    )
    # When the member submitted the report. Null on reports submitted before
    # this was recorded (2026-10-12).
    submitted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Under the department's "warn" substantiation rule, the first approver
    # who confirmed reviewing the lines submitted outside the accountable
    # plan's deadline (app/utils/finance_settings.py). An approval through an
    # emailed token records the time with no user.
    late_acknowledged_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    late_acknowledged_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # When approval encumbered the lines' amounts on the budget lines they
    # charge (owner decision 2026-11-01: the member picks the line, approval
    # commits it). Paying, cancelling or a voided check releases exactly that
    # commitment, and only when this is set: a report approved before the
    # commitment existed, or one claiming back a purchase whose own approval
    # already encumbered it, never committed anything to release, and
    # releasing it anyway would eat into other requests' encumbrances on the
    # same line.
    budget_committed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # When a complete QuickBooks export file last carried this payment, and
    # which export. The export leaves out what is already stamped, so a
    # Treasurer who exports overlapping periods does not import it twice.
    qb_exported_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    qb_export_log_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("finance_export_logs.id", ondelete="SET NULL"),
        nullable=True,
    )
    payment_method: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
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
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )
    submitter: Mapped["User"] = relationship("User", foreign_keys=[submitted_by])
    fiscal_year: Mapped["FiscalYear"] = relationship(
        "FiscalYear", foreign_keys=[fiscal_year_id]
    )
    approver: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[approved_by]
    )
    # Ordered so a report's lines keep their places on screen as one is
    # edited or removed; unordered, the database returned them in any order.
    line_items: Mapped[list["ExpenseLineItem"]] = relationship(
        "ExpenseLineItem",
        back_populates="expense_report",
        cascade="all, delete-orphan",
        order_by="(ExpenseLineItem.created_at, ExpenseLineItem.id)",
    )

    __table_args__ = (
        # Per-org uniqueness — see PurchaseRequest.__table_args__.
        UniqueConstraint(
            "organization_id", "report_number", name="uq_expense_reports_org_number"
        ),
        Index(
            "ix_expense_reports_org_status",
            "organization_id",
            "status",
        ),
    )


class ExpenseLineItem(Base):
    """Individual line item within an expense report"""

    __tablename__ = "expense_line_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    expense_report_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("expense_reports.id", ondelete="CASCADE"),
        nullable=False,
    )
    budget_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("budgets.id", ondelete="SET NULL"),
        nullable=True,
    )
    # Overrides the budget category's classification for this payment
    # (app/services/functional_expenses.py); null uses the category's.
    functional_class: Mapped[Optional[FunctionalClass]] = mapped_column(
        SQLEnum(FunctionalClass, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )
    # The restricted fund (a fundraising campaign marked restricted) this
    # payment spends; app/services/restricted_funds.py. Null: none.
    fund_campaign_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("fundraising_campaigns.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # The grant budget line this payment is charged to
    # (app/services/grant_charges.py). Exclusive with budget_id and
    # fund_campaign_id. RESTRICT: a line that Finance documents charge cannot
    # be deleted out from under them.
    grant_budget_item_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("grant_budget_items.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    description: Mapped[str] = mapped_column(String(500), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    date_incurred: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    expense_type: Mapped[ExpenseType] = mapped_column(
        SQLEnum(
            ExpenseType,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=ExpenseType.GENERAL,
    )
    receipt_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    # An uploaded receipt: a Document under Finance > Receipts. receipt_url is
    # the older typed link, kept for rows that have one.
    receipt_document_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("documents.id", ondelete="SET NULL"),
        nullable=True,
    )
    merchant: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    # A mileage line's trip log (owner decision 2026-11-01: record trips in
    # the form instead of uploading a log). One canonical shape, settled by
    # app/services/expense_mileage.py on every write (Pitfall #20):
    # [{"trip_date": "YYYY-MM-DD", "from_location", "to_location", "purpose",
    #   "miles": "12.5"}], miles as a decimal string so no float rounds them.
    # A line with a log takes its amount from miles x mileage_rate and needs
    # no uploaded receipt; null or empty is an ordinary line.
    mileage_trips: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    # The department's rate per mile when the log was priced, kept so a later
    # change to the rate does not reprice a line already claimed.
    mileage_rate: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(6, 3), nullable=True
    )
    # Submitted more than the department's substantiation deadline after it
    # was incurred, decided once at submission so a later change to the rule
    # does not re-grade a submitted report.
    substantiated_late: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    # Relationships
    expense_report: Mapped["ExpenseReport"] = relationship(
        "ExpenseReport", back_populates="line_items"
    )
    budget: Mapped[Optional["Budget"]] = relationship(
        "Budget", foreign_keys=[budget_id]
    )

    __table_args__ = (Index("ix_expense_line_items_report", "expense_report_id"),)


def check_request_needs_receipt(
    is_advance: Optional[bool], expense_report_id: Optional[str]
) -> bool:
    """Whether issuing a check waits on a receipt of its own (owner decision
    2026-11-01). An advance is paid before anything is bought, and a
    reimbursement check pays an expense report whose every line already
    carries one, so neither does. The one definition: ``issue_check``
    enforces it and the response reports it to the screens."""
    return not is_advance and not expense_report_id


class CheckRequest(Base):
    """Request to cut a check for payment"""

    __tablename__ = "check_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    request_number: Mapped[str] = mapped_column(String(20), nullable=False)
    requested_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    fiscal_year_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("fiscal_years.id", ondelete="CASCADE"),
        nullable=False,
    )
    budget_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("budgets.id", ondelete="SET NULL"),
        nullable=True,
    )
    # Overrides the budget category's classification for this payment
    # (app/services/functional_expenses.py); null uses the category's.
    functional_class: Mapped[Optional[FunctionalClass]] = mapped_column(
        SQLEnum(FunctionalClass, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )
    # The restricted fund (a fundraising campaign marked restricted) this
    # payment spends; app/services/restricted_funds.py. Null: none.
    fund_campaign_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("fundraising_campaigns.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # The grant budget line this payment is charged to
    # (app/services/grant_charges.py). Exclusive with budget_id and
    # fund_campaign_id. RESTRICT: a line that Finance documents charge cannot
    # be deleted out from under them.
    grant_budget_item_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("grant_budget_items.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    # A department budget line that covers what the grant line cannot pay
    # (docs/superpowers/specs/2026-12-20-grant-overrun-cover-design.md). Only
    # alongside grant_budget_item_id. RESTRICT: a line a document leans on
    # cannot be deleted out from under it.
    cover_budget_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("budgets.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    # The split, fixed once at final approval (grant line first, cover line the
    # rest) and read by every later money path; null until then.
    grant_portion: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    cover_portion: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    # Cash advanced to the requesting member ahead of an expense, under the
    # accountable plan (app/services/cash_advances.py). An advance charges no
    # budget line or fund: the expense report that accounts for it does.
    is_advance: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # The finance officer who raised an advance on behalf of the member in
    # ``requested_by`` (owner decision 2026-11-01). The member stays the
    # holder -- the one who owes it, is reminded and is blocked while it is
    # overdue -- and the raiser may neither approve nor issue it. Null: the
    # member raised it themselves.
    raised_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # How an advance's return deadline is worked out, fixed when its check is
    # issued from the department's setting at that moment, so changing the
    # setting never moves the deadline of an advance already paid out
    # (app/services/cash_advances.py). Null reads as the fixed-date method,
    # the only one before 2026-11-06.
    advance_return_method: Mapped[Optional[str]] = mapped_column(
        String(20), nullable=True
    )
    # The stage of an approved reimbursement request this check pays
    # straight to the vendor. Issuing it spends ``budget_id`` and releases
    # the stage's amount from the request's hold on that line, in one budget
    # change (app/services/reimbursement_request_payouts.py).
    reimbursement_payout_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "reimbursement_request_payouts.id",
            ondelete="SET NULL",
            name="fk_check_requests_reimbursement_payout",
        ),
        nullable=True,
        index=True,
    )
    # The approved expense report this check reimburses the member for. Like
    # an advance it charges no budget line or fund -- the report's lines do --
    # and issuing it is what pays the report. Fixed at creation
    # (app/services/finance_reimbursement.py). ``use_alter``: with
    # ``ExpenseReport.advance_id`` pointing back here the two tables reference
    # each other, so this key is added after both exist and left out of
    # metadata's table ordering, which the member-deletion sweep relies on.
    expense_report_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("expense_reports.id", ondelete="SET NULL", use_alter=True),
        nullable=True,
        index=True,
    )
    payee_name: Mapped[str] = mapped_column(String(300), nullable=False)
    payee_address: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    memo: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    purpose: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # The invoice or bill the check pays: a Document under Finance > Receipts.
    # Required before the check is issued (owner decision 2026-11-01), except
    # for an advance and a reimbursement check, whose receipts are the expense
    # report's lines. Indexed because a document delete reads the rows naming
    # it with NOWAIT locking reads (documents_service, DOC-31), which must lock
    # only those rows.
    receipt_document_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("documents.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    status: Mapped[CheckRequestStatus] = mapped_column(
        SQLEnum(
            CheckRequestStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=CheckRequestStatus.DRAFT,
    )
    # When it was first submitted. Null on one never submitted, including a
    # draft that was cancelled: the approvers' read access (``reviews_entity``)
    # opens only to a request that was submitted, and its status alone cannot
    # tell a draft cancelled from one cancelled after it was submitted.
    submitted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    approved_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    approved_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # An approval given outside an approval chain that did not complete the
    # request, because the department's dual-approval threshold wants a second,
    # different approver (app/utils/finance_settings.py).
    first_approved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    first_approved_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # When the eligible approvers were emailed that this request waits for its
    # second approval; set once, so the notice goes out once per request
    # (app/services/finance_second_approval.py).
    second_approval_requested_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    denial_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    check_number: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    check_date: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    voided_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # When a complete QuickBooks export file last carried this payment, and
    # which export. The export leaves out what is already stamped, so a
    # Treasurer who exports overlapping periods does not import it twice.
    qb_exported_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    qb_export_log_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("finance_export_logs.id", ondelete="SET NULL"),
        nullable=True,
    )
    # The accounts the export posted the check to. A void is reversed against
    # these, not whatever the category maps to by then, so the reversal
    # cancels exactly the entry QuickBooks holds.
    qb_export_account: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    qb_export_offset_account: Mapped[Optional[str]] = mapped_column(
        String(200), nullable=True
    )
    # A reimbursement check's whole journal entry as exported, one
    # ``[account, debit, credit, description]`` per row: its report's lines go
    # to several accounts, so the two columns above cannot hold it. A void is
    # reversed from this, never re-derived from mappings that may have moved.
    # Written once by the export and never mutated in place.
    qb_export_entry: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    # A covered check posts to two lines, which the pair above cannot hold:
    # ``[account, paid_from, amount]`` per line as exported, so a void reverses
    # exactly what was sent. Written once by the export, never edited in place.
    qb_export_parts: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    # When a reversing entry for the void was exported, and in which export.
    qb_void_exported_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    qb_void_export_log_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("finance_export_logs.id", ondelete="SET NULL"),
        nullable=True,
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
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
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )
    requester: Mapped["User"] = relationship("User", foreign_keys=[requested_by])
    fiscal_year: Mapped["FiscalYear"] = relationship(
        "FiscalYear", foreign_keys=[fiscal_year_id]
    )
    budget: Mapped[Optional["Budget"]] = relationship(
        "Budget", foreign_keys=[budget_id]
    )
    approver: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[approved_by]
    )

    __table_args__ = (
        # Per-org uniqueness — see PurchaseRequest.__table_args__.
        UniqueConstraint(
            "organization_id", "request_number", name="uq_check_requests_org_number"
        ),
        Index(
            "ix_check_requests_org_status",
            "organization_id",
            "status",
        ),
    )


class AdvanceReturn(Base):
    """Unspent cash a member handed back against a cash advance.

    Append-only once exported; one recorded by mistake may be deleted until a
    QuickBooks export has carried it.
    """

    __tablename__ = "advance_returns"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    advance_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("check_requests.id", ondelete="CASCADE"),
        nullable=False,
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    returned_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    payment_method: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    reference: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    recorded_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    qb_exported_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    qb_export_log_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("finance_export_logs.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        Index("ix_advance_returns_advance", "advance_id"),
        Index("ix_advance_returns_org_returned", "organization_id", "returned_at"),
    )


class AdvanceStatement(Base):
    """A quarterly statement emailed to a cash advance's holder.

    Only an advance on the periodic-statement method has them
    (app/services/cash_advances.py works out when each is due, and
    app/services/cash_advance_statements.py sends them). The row is the
    delivery record: what the statement listed as outstanding and when it
    reached the member's inbox. The unique key is what makes a second run of
    the scheduled task, or two at once, send a statement once (CLAUDE.md
    pitfall #36).
    """

    __tablename__ = "advance_statements"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    advance_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("check_requests.id", ondelete="CASCADE"),
        nullable=False,
    )
    # The quarter's last day on the department's calendar.
    statement_date: Mapped[date] = mapped_column(Date, nullable=False)
    # The last day to account for or return what it lists.
    due_date: Mapped[date] = mapped_column(Date, nullable=False)
    outstanding: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    # Null until the mailer accepted it; a row left null by a crash is sent
    # on the next run.
    emailed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "advance_id", "statement_date", name="uq_advance_statement_quarter"
        ),
        Index("ix_advance_statements_org", "organization_id"),
    )


# ============================================
# Phase 4: Dues & Assessments
# ============================================


class DuesSchedule(Base):
    """Schedule for dues collection"""

    __tablename__ = "dues_schedules"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    frequency: Mapped[DuesFrequency] = mapped_column(
        SQLEnum(
            DuesFrequency,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
    )
    due_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    grace_period_days: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    late_fee_amount: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    fiscal_year_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("fiscal_years.id", ondelete="SET NULL"),
        nullable=True,
    )
    applies_to_membership_types: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )
    # When the four terms above (grace period, late fee, fiscal year,
    # membership types) began to apply. NULL is a schedule saved before they
    # were read (owner decision 2026-11-01): it keeps billing every active
    # member and charges no late fee, whatever those columns hold, until it is
    # next saved. A late fee is charged only on dues whose grace period ends
    # after this instant, so turning the terms on never charges a fee for a
    # lateness that happened before. Set by create/update_dues_schedule.
    terms_effective_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # The QuickBooks accounts this schedule's payments post to: the income
    # account credited and the bank account debited. Null takes the
    # department's default (organization settings, finance.qb_dues_*).
    qb_income_account: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    qb_deposit_account: Mapped[Optional[str]] = mapped_column(
        String(200), nullable=True
    )
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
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
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )
    fiscal_year: Mapped[Optional["FiscalYear"]] = relationship(
        "FiscalYear", foreign_keys=[fiscal_year_id]
    )
    creator: Mapped["User"] = relationship("User", foreign_keys=[created_by])
    member_dues: Mapped[list["MemberDues"]] = relationship(
        "MemberDues",
        back_populates="dues_schedule",
        cascade="all, delete-orphan",
    )

    __table_args__ = (Index("ix_dues_schedules_org_id", "organization_id"),)


class MemberDues(Base):
    """Individual member dues payment record"""

    __tablename__ = "member_dues"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    dues_schedule_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("dues_schedules.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # Which period of the schedule these dues are for: "2027", "2027-H1",
    # "2027-Q2" or "2027-03" (app/services/dues_periods.period_key).
    billing_period: Mapped[str] = mapped_column(String(10), nullable=False)
    amount_due: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    amount_paid: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=0
    )
    status: Mapped[DuesStatus] = mapped_column(
        SQLEnum(
            DuesStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=DuesStatus.PENDING,
    )
    due_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    paid_date: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    payment_method: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    transaction_reference: Mapped[Optional[str]] = mapped_column(
        String(200), nullable=True
    )
    # The late fee charged on these dues, already included in amount_due. Its
    # being set is also what stops the daily dues_late_fees task charging it
    # again (pitfall #36): the task's UPDATE requires it to be NULL.
    late_fee_applied: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    # When the dues_reminders task emailed the member that these dues are
    # coming due / are overdue; each is sent at most once per record.
    due_reminder_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    overdue_reminder_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    waived_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    waived_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    waive_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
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
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )
    dues_schedule: Mapped["DuesSchedule"] = relationship(
        "DuesSchedule", back_populates="member_dues"
    )
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])
    waiver_approver: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[waived_by]
    )
    payments: Mapped[list["DuesPayment"]] = relationship(
        "DuesPayment",
        back_populates="member_dues",
        cascade="all, delete-orphan",
        order_by="DuesPayment.received_at",
    )

    __table_args__ = (
        Index("ix_member_dues_org_id", "organization_id"),
        Index("ix_member_dues_user", "user_id", "status"),
        Index("ix_member_dues_schedule", "dues_schedule_id", "status"),
        # A schedule bills a member once per period (FIN2-4, and the owner's
        # decision of 2026-12-23 to bill each period from one schedule).
        UniqueConstraint(
            "dues_schedule_id",
            "user_id",
            "billing_period",
            name="uq_member_dues_schedule_user_period",
        ),
    )


class DuesPayment(Base):
    """A single payment received against a member's dues (FIN-6).

    ``MemberDues`` used to be the only record of payment: one ``amount_paid``
    total plus one set of ``payment_method`` / ``transaction_reference`` /
    ``notes`` columns, all overwritten by whichever payment was entered last.
    Nothing recorded that a payment had *happened*, so a retry could not be
    distinguished from a second instalment, and the detail of every earlier
    payment was destroyed as soon as another arrived.

    Each payment is now a row here, and the columns on ``MemberDues`` are
    derived from this ledger rather than mutated in place — see
    ``_apply_payment_totals``. That makes the total recomputable rather than
    accumulated, which is what allows a double-submission to be rejected
    without guessing.

    A payment that did not stand (a returned check, a refund) is reversed, not
    deleted: the row stays with who reversed it, when and why, and the totals
    leave it out (owner decision 2026-12-26).
    """

    __tablename__ = "dues_payments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    member_dues_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("member_dues.id", ondelete="CASCADE"),
        nullable=False,
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    payment_method: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    transaction_reference: Mapped[Optional[str]] = mapped_column(
        String(200), nullable=True
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    # SET NULL requires nullable=True (MySQL 1830). The ledger row must outlive
    # the member who entered it — losing the treasurer must not lose the money.
    recorded_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    # When a complete QuickBooks export last carried this payment, and which;
    # the next export leaves it out.
    qb_exported_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    qb_export_log_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("finance_export_logs.id", ondelete="SET NULL"),
        nullable=True,
    )
    # The accounts that export posted it to, so a reversal cancels exactly
    # that entry even if the schedule's accounts have changed since.
    qb_deposit_account: Mapped[Optional[str]] = mapped_column(
        String(200), nullable=True
    )
    qb_income_account: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    # Set once, together; a reversed payment counts in no total.
    reversed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reversed_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    reversal_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # When a complete export carried the reversing entry. Needed only for a
    # payment QuickBooks had already received.
    qb_reversal_exported_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    qb_reversal_export_log_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("finance_export_logs.id", ondelete="SET NULL"),
        nullable=True,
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

    member_dues: Mapped["MemberDues"] = relationship(
        "MemberDues", back_populates="payments"
    )
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )
    recorder: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[recorded_by]
    )

    __table_args__ = (
        # Idempotency key. MySQL permits multiple NULLs in a unique index, so
        # cash taken at a meeting with no reference is unaffected — the
        # constraint binds only when a reference identifies the transaction.
        UniqueConstraint(
            "member_dues_id",
            "transaction_reference",
            name="uq_dues_payment_reference",
        ),
        Index("ix_dues_payments_org_id", "organization_id"),
        Index("ix_dues_payments_dues", "member_dues_id", "received_at"),
    )


# ============================================
# Phase 5: Export Mappings & Logs
# ============================================


class ExportMapping(Base):
    """Mapping between internal budget categories and QuickBooks accounts"""

    __tablename__ = "finance_export_mappings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    internal_category: Mapped[str] = mapped_column(String(200), nullable=False)
    qb_account_name: Mapped[str] = mapped_column(String(200), nullable=False)
    qb_account_number: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    # The balancing side of each journal entry: the account the money left
    # (expenses) or arrived in. QuickBooks rejects an entry whose debits and
    # credits differ, so a category without one cannot be exported.
    qb_offset_account_name: Mapped[Optional[str]] = mapped_column(
        String(200), nullable=True
    )
    mapping_type: Mapped[ExportMappingType] = mapped_column(
        SQLEnum(
            ExportMappingType,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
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
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )

    __table_args__ = (Index("ix_export_mappings_org_id", "organization_id"),)


class ExportLog(Base):
    """Log of an export attempt, including interrupted streams."""

    __tablename__ = "finance_export_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    export_type: Mapped[str] = mapped_column(String(50), nullable=False)
    date_range_start: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    date_range_end: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    record_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    file_format: Mapped[ExportFormat] = mapped_column(
        SQLEnum(
            ExportFormat,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
    )
    exported_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    exported_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    # pending -> successful, failed (nothing delivered), or partial (some rows
    # delivered before a generator error/client disconnect).
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    error_message: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # When the Treasurer confirmed the file was imported into QuickBooks. The
    # export can only see that a file was produced; this is the one record of
    # what QuickBooks actually holds, and sending its payments again is
    # refused until the Treasurer confirms that too.
    imported_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    imported_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships
    organization: Mapped["Organization"] = relationship(
        "Organization", foreign_keys=[organization_id]
    )
    exporter: Mapped["User"] = relationship("User", foreign_keys=[exported_by])

    __table_args__ = (Index("ix_export_logs_org_id", "organization_id"),)


class ExportEntry(Base):
    """One payment, or the reversal of one, that a complete export carried.

    Each payment's own ``qb_export_log_id`` names only the newest file it went
    out in. A period sent twice is in two files, and the one the Treasurer
    imported may be the first, so the check for payments QuickBooks already
    holds reads every file from here.
    """

    __tablename__ = "finance_export_entries"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    export_log_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("finance_export_logs.id", ondelete="CASCADE"),
        nullable=False,
    )
    entry_type: Mapped[ExportEntryType] = mapped_column(
        SQLEnum(ExportEntryType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    # The payment's id, in the table ``entry_type`` names. No foreign key: it
    # points into one of five tables.
    entry_id: Mapped[str] = mapped_column(String(36), nullable=False)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    # The Treasurer said this file's entry was deleted in QuickBooks before
    # sending the payment again. Marking the file as imported anew clears it.
    deleted_in_quickbooks: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    __table_args__ = (
        UniqueConstraint(
            "export_log_id",
            "entry_type",
            "entry_id",
            name="uq_finance_export_entries_entry",
        ),
        Index(
            "ix_finance_export_entries_entry",
            "organization_id",
            "entry_type",
            "entry_id",
        ),
    )


class QuickBooksChartAccount(Base):
    """One account of the department's QuickBooks chart of accounts, as the
    Treasurer last uploaded it.

    The journal-entry import matches accounts by name, so a name the chart
    does not hold fails at import, after the file has left. With a chart on
    file the export refuses such a name first. Each upload replaces the whole
    set; none on file turns the check off.
    """

    __tablename__ = "finance_qb_chart_accounts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    # The full name, subaccounts as Parent:Child, exactly as QuickBooks lists it.
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    account_type: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    uploaded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    uploaded_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (Index("ix_finance_qb_chart_accounts_org_id", "organization_id"),)


class QuickBooksConnection(Base):
    """A department's connection to its QuickBooks Online company.

    One row per department. The tokens Intuit issues are encrypted at rest;
    the refresh token changes as Intuit rotates it, and the newest one is the
    only one kept ("Always store the latest refresh_token value", Intuit's
    OAuth 2.0 guide). ``pending_attempt`` holds the one connect attempt in
    flight (its nonce, who started it, when it expires), encrypted too, so a
    callback can be completed once and only by the browser that began it.
    """

    __tablename__ = "quickbooks_connections"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    # disconnected, connected, or reconnect_required (Intuit refused the
    # refresh token or the scope; posting waits until someone reconnects).
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default="disconnected"
    )
    # sandbox or production: the environment the tokens were issued for, so a
    # change of QBO_ENVIRONMENT does not send them to the other one.
    environment: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    # The QuickBooks company (Intuit's realmId) the tokens reach.
    realm_id: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    access_token: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    refresh_token: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    access_token_expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    refresh_token_expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    pending_attempt: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    # Payments made before this are left to the CSV export: connecting must
    # not post a department's history into books that already hold it.
    post_from: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    connected_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    connected_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_sync_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_error: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    # A run holds this lease while it talks to Intuit, so the scheduled task
    # and a Treasurer's "Post now" never refresh the same token at once.
    sync_lease_until: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class QuickBooksPosting(Base):
    """One payment's journey to QuickBooks Online as a Purchase.

    The unique key on (organization, payment type, payment) is what makes a
    payment post once whatever runs twice: a second sweep finds the row and
    leaves it. ``request_id`` is sent as Intuit's ``requestid``, which makes
    Intuit answer a resent create with the original response instead of a
    second Purchase; it is kept across transient failures and replaced only
    after Intuit refused the request outright, when nothing was created.
    """

    __tablename__ = "quickbooks_postings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    # purchase_request, check_request or expense_report.
    payment_type: Mapped[str] = mapped_column(String(20), nullable=False)
    payment_id: Mapped[str] = mapped_column(String(36), nullable=False)
    document_number: Mapped[str] = mapped_column(String(20), nullable=False)
    # queued, retrying (sent, outcome unknown or temporarily refused: resent
    # with the same request id), posted, failed (refused; nothing created),
    # or superseded (sent in a CSV export file instead).
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="queued")
    request_id: Mapped[str] = mapped_column(String(50), nullable=False, unique=True)
    realm_id: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    qb_purchase_id: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    qb_vendor_id: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    vendor_name: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_attempt_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_error: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    posted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    __table_args__ = (
        UniqueConstraint(
            "organization_id",
            "payment_type",
            "payment_id",
            name="uq_quickbooks_postings_payment",
        ),
        # QuickBooks ids are unique within one company; two postings naming
        # the same Purchase would mean one payment was recorded twice.
        UniqueConstraint(
            "realm_id", "qb_purchase_id", name="uq_quickbooks_postings_purchase"
        ),
        Index("ix_quickbooks_postings_org_status", "organization_id", "status"),
    )
