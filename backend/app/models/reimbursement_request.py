"""
Reimbursement requests: approval before a member spends, payment after.

A member asks the department, before they enrol in EMT school or book a
conference, whether it will pay them back. Each department sets up its own
request types (``ReimbursementRequestType``): which approval chain decides
them, which budget category they come out of, the cost lines a member breaks
the total into, the schools or vendors it prefers, the documents it wants at
filing, and the eligibility gates a request is checked against. A request is
filed against one type and decided through the shared finance approval engine
(``ApprovalEntityType.REIMBURSEMENT_REQUEST``), exactly as a purchase request
is.

What a type's JSON columns hold is validated by
``app/schemas/reimbursement_request.py`` on every write, so each column has
one stored shape (CLAUDE.md pitfall #20):

* ``cost_lines`` -- ``[{"label": str, "required": bool}]``
* ``preferred_vendors`` -- ``[str]``
* ``documents`` -- ``[{"label": str, "required": bool,
  "non_preferred_only": bool}]``; a ``non_preferred_only`` document is asked
  for only when the member picks a vendor off the preferred list.
* ``gates`` -- ``{name: {"value": ..., "mode": "block" | "warn"}}`` for the
  names in ``app/services/reimbursement_request_gates.py``.
* ``completion_questions`` -- ``[{"label": str, "kind": "yes_no" | "number"
  | "date", "required": bool, "proof_required": bool}]``: what the member
  answers when they claim the course is done, and whether each answer needs
  a file to back it.
* ``payout_stages`` -- ``[{"label": str, "share": "50.00", "after":
  "approval" | "completion", "payee": "member" | "vendor" | "either"}]``:
  how an approved request is paid, as shares of its total that add up to 100.
  Empty means one payment of the whole, after the completion claim is
  verified, to the member or the vendor.

A request's ``cost_lines`` are ``[{"label": str, "amount": "12.34"}]`` and
its ``total_amount`` is their sum, worked out by the service. Its
``completion_answers`` are ``[{"label": str, "kind": str, "value": str |
null}]``, one per question as the type asked it at the claim, so a later
edit to the type does not rewrite what the member answered.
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
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.core.utils import generate_uuid

if TYPE_CHECKING:
    from app.models.document import Document
    from app.models.finance import (
        ApprovalChain,
        Budget,
        BudgetCategory,
        FiscalYear,
    )
    from app.models.training import TrainingCourse, TrainingRecord
    from app.models.user import User


class ReimbursementRequestStatus(str, enum.Enum):
    """Where a reimbursement request is in its approval."""

    DRAFT = "draft"
    PENDING_APPROVAL = "pending_approval"
    APPROVED = "approved"
    DENIED = "denied"
    CANCELLED = "cancelled"
    # Every payout stage is paid; the request's hold is used up.
    PAID = "paid"
    # The completion claim was not sent by the type's deadline after the
    # course end date (owner decision 2026-12-16): what was still held is
    # released, and any stage already paid stays paid.
    EXPIRED = "expired"
    # The member left the department (dropped, retired or archived) before
    # their service commitment ended: any unpaid stages are dropped and what
    # was still held is released (owner decision 2026-12-24). Stages already
    # paid stay paid, and what the member owes back is ``repayment_due``.
    MEMBER_LEFT = "member_left"


# Closed before every stage was paid, keeping what was paid: the paid part
# still counts in the yearly gates, the stages still show, and a void of a
# paid stage cannot reopen the request for another payment.
CLOSED_PART_PAID = (
    ReimbursementRequestStatus.EXPIRED,
    ReimbursementRequestStatus.MEMBER_LEFT,
)


class RepaymentKind(str, enum.Enum):
    """A line in what a member who left early has settled."""

    # Money the member paid back.
    REPAID = "repaid"
    # The rest written off by the finance office, with a reason.
    WAIVED = "waived"


class CompletionState(str, enum.Enum):
    """Where an approved request's completion claim stands. Null on the
    request means no claim is waiting: none filed yet, or one sent back."""

    CLAIMED = "claimed"
    VERIFIED = "verified"


class PayoutAfter(str, enum.Enum):
    """When a payout stage may be paid: once the request is approved (a
    deposit to the school at enrolment), or once its completion claim is
    verified."""

    APPROVAL = "approval"
    COMPLETION = "completion"


class PayoutPayee(str, enum.Enum):
    """Who a payout stage pays: the member, through an expense report and
    reimbursement check, or the vendor, through a check request."""

    MEMBER = "member"
    VENDOR = "vendor"
    EITHER = "either"


class ReimbursementRequestType(Base):
    """A kind of reimbursement a department pre-approves, and its rules."""

    __tablename__ = "reimbursement_request_types"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Inactive types are kept for the requests already filed against them and
    # are no longer offered on the form.
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    # Where the money is planned to come from. The approval chain is matched
    # on it too when the type names no chain of its own.
    budget_category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        # Named: the convention's name runs past MySQL's 64 characters.
        ForeignKey(
            "budget_categories.id",
            ondelete="SET NULL",
            name="fk_reimbursement_types_budget_category",
        ),
        nullable=True,
    )
    # A chain for reimbursement requests this type always uses; null leaves
    # the choice to the department's reimbursement chains (amount, category).
    approval_chain_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("approval_chains.id", ondelete="SET NULL"),
        nullable=True,
    )
    cost_lines: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    preferred_vendors: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    documents: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    gates: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    completion_questions: Mapped[list] = mapped_column(
        JSON, nullable=False, default=list
    )
    payout_stages: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    # Days after the course end date a member has to send the completion
    # claim; null means an approval of this type never lapses. Copied onto
    # each request as a date when it is approved, so a later edit here does
    # not move a deadline already given to a member.
    completion_window_days: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    # How long a member must stay after the request is settled, and the words
    # they agree to: {"months": int, "starts_from": "last_payout" |
    # "course_end" | "certification", "start_question": str | None,
    # "text": str}. Null when the type asks for none. Copied onto each request
    # when it is submitted, so a later edit here does not change what a
    # member agreed to.
    service_commitment: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    # The training course a request of this type starts for the member, as a
    # scheduled training record, when it is approved. The request never
    # completes it: the training officer does, as for any other record
    # (owner decision 2026-12-16). Null starts nothing.
    training_course_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "training_courses.id",
            ondelete="SET NULL",
            name="fk_reimbursement_types_training_course",
        ),
        nullable=True,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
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

    budget_category: Mapped[Optional["BudgetCategory"]] = relationship(
        "BudgetCategory", foreign_keys=[budget_category_id]
    )
    approval_chain: Mapped[Optional["ApprovalChain"]] = relationship(
        "ApprovalChain", foreign_keys=[approval_chain_id]
    )
    training_course: Mapped[Optional["TrainingCourse"]] = relationship(
        "TrainingCourse", foreign_keys=[training_course_id]
    )

    __table_args__ = (
        UniqueConstraint(
            "organization_id", "name", name="uq_reimbursement_request_types_org_name"
        ),
    )


class ReimbursementRequest(Base):
    """A member's request to be paid back for something they have yet to buy."""

    __tablename__ = "reimbursement_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    request_number: Mapped[str] = mapped_column(String(20), nullable=False)
    # RESTRICT: a type with requests is deactivated, never deleted, so a
    # request always knows the rules it was filed under.
    request_type_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey(
            "reimbursement_request_types.id",
            ondelete="RESTRICT",
            name="fk_reimbursement_requests_request_type",
        ),
        nullable=False,
        index=True,
    )
    # The budget year the request is for: its number, and the year its
    # limits ("per member per year") count in.
    fiscal_year_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("fiscal_years.id", ondelete="CASCADE"),
        nullable=False,
    )
    requested_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    # The budget line the request comes out of: chosen on the form, or the
    # one line of its type's category in its year, settled at submission.
    # Null when that year has no such line.
    budget_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "budgets.id", ondelete="SET NULL", name="fk_reimbursement_requests_budget"
        ),
        nullable=True,
        index=True,
    )
    # When approval held ``total_amount`` on ``budget_id``
    # (``amount_encumbered``). An approved request with a line and no hold is
    # in a draft year: a planned cost until the year starts and holds it
    # (owner decision 2026-12-18).
    budget_held_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    vendor: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    # Whether ``vendor`` is on the type's preferred list, decided by the
    # service when the vendor is saved and again at submission; it decides
    # which documents are asked for. A draft is judged by the list as it
    # stands (``vendor_is_preferred_now``), since finance can edit the list.
    vendor_is_preferred: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    start_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    end_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    cost_lines: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    total_amount: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    status: Mapped[ReimbursementRequestStatus] = mapped_column(
        SQLEnum(
            ReimbursementRequestStatus,
            values_callable=lambda x: [e.value for e in x],
        ),
        nullable=False,
        default=ReimbursementRequestStatus.DRAFT,
    )
    # The warning gates the request failed when it was submitted, kept so the
    # approvers see what the member saw: [{"gate": str, "message": str}].
    gate_warnings: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    submitted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # The columns the shared approval engine reads and writes on every kind
    # of request it decides (FinanceService._finalize_approval and friends).
    approved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    first_approved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    first_approved_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    second_approval_requested_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    denial_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # The completion claim: the member says the course is done, answers the
    # type's questions with their proof, and the finance office verifies it.
    # The request stays approved throughout, so its hold is untouched.
    completion_state: Mapped[Optional[CompletionState]] = mapped_column(
        SQLEnum(CompletionState, values_callable=lambda x: [e.value for e in x]),
        nullable=True,
    )
    completion_answers: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    completion_claimed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Who sent the claim: the member, or a finance manager on their behalf.
    # Neither may then decide it, so the check is always someone else's.
    completion_claimed_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "users.id",
            ondelete="SET NULL",
            name="fk_reimbursement_requests_completion_claimer",
        ),
        nullable=True,
    )
    # Counts the claims sent. A reviewer's decision names the claim they
    # read, so one left open on an earlier claim cannot verify or send back
    # the member's corrected one.
    completion_claim_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    completion_verified_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completion_verified_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "users.id",
            ondelete="SET NULL",
            name="fk_reimbursement_requests_completion_verifier",
        ),
        nullable=True,
    )
    # Why the last claim was sent back; cleared when the member claims again.
    completion_return_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # The last day to send the completion claim: the course end date plus
    # the type's window, set at approval. Null when the type has no window
    # or the request gives no end date, and then it never lapses.
    completion_due_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # The latest extension a finance manager gave, and why.
    completion_due_extended_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completion_due_extended_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "users.id",
            ondelete="SET NULL",
            name="fk_reimbursement_requests_due_extender",
        ),
        nullable=True,
    )
    completion_due_extension_reason: Mapped[Optional[str]] = mapped_column(
        Text, nullable=True
    )
    # The deadline the member was last reminded of. A reminder goes once per
    # deadline, so an extension, which moves the deadline, arms a new one.
    completion_reminder_sent_for: Mapped[Optional[date]] = mapped_column(
        Date, nullable=True
    )
    expired_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # The type's service commitment as the member accepted it at
    # submission, word for word; null when the type asked for none.
    commitment: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    commitment_accepted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    commitment_accepted_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "users.id",
            ondelete="SET NULL",
            name="fk_reimbursement_requests_commitment_accepter",
        ),
        nullable=True,
    )
    # The day the member left during the commitment (their status change, on
    # the department's calendar), recorded once by the daily check, which
    # then leaves the request alone.
    member_left_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # What the member owes back, worked out on the amount paid when they
    # left; null when they owe nothing.
    repayment_due: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    # When repayments and a waiver covered all of it.
    repayment_settled_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # The scheduled training record approval started from the type's course,
    # or an existing scheduled one for that course it adopted. The training
    # side owns it from then on; cancelling or closing the request leaves it.
    training_record_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "training_records.id",
            ondelete="SET NULL",
            name="fk_reimbursement_requests_training_record",
        ),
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

    request_type: Mapped["ReimbursementRequestType"] = relationship(
        "ReimbursementRequestType", foreign_keys=[request_type_id]
    )
    fiscal_year: Mapped["FiscalYear"] = relationship(
        "FiscalYear", foreign_keys=[fiscal_year_id]
    )
    requester: Mapped["User"] = relationship("User", foreign_keys=[requested_by])
    training_record: Mapped[Optional["TrainingRecord"]] = relationship(
        "TrainingRecord", foreign_keys=[training_record_id]
    )
    budget: Mapped[Optional["Budget"]] = relationship(
        "Budget", foreign_keys=[budget_id]
    )
    attachments: Mapped[list["ReimbursementRequestDocument"]] = relationship(
        "ReimbursementRequestDocument",
        back_populates="request",
        cascade="all, delete-orphan",
        order_by="ReimbursementRequestDocument.created_at",
    )
    payouts: Mapped[list["ReimbursementRequestPayout"]] = relationship(
        "ReimbursementRequestPayout",
        back_populates="request",
        cascade="all, delete-orphan",
        order_by="ReimbursementRequestPayout.position",
    )
    repayments: Mapped[list["ReimbursementRequestRepayment"]] = relationship(
        "ReimbursementRequestRepayment",
        back_populates="request",
        cascade="all, delete-orphan",
        order_by="ReimbursementRequestRepayment.created_at",
    )

    __table_args__ = (
        UniqueConstraint(
            "organization_id",
            "request_number",
            name="uq_reimbursement_requests_org_number",
        ),
        Index("ix_reimbursement_requests_org_status", "organization_id", "status"),
        Index(
            "ix_reimbursement_requests_org_requester_fy",
            "organization_id",
            "requested_by",
            "fiscal_year_id",
        ),
    )


class ReimbursementRequestDocument(Base):
    """A file attached to a reimbursement request, under one of its type's
    document labels (or none, for something extra the member added)."""

    __tablename__ = "reimbursement_request_documents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    request_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey(
            "reimbursement_requests.id",
            ondelete="CASCADE",
            name="fk_reimbursement_documents_request",
        ),
        nullable=False,
        index=True,
    )
    label: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    # Proof for the completion claim, added after approval under a
    # completion question's label; the filing documents are the rest.
    for_completion: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # CASCADE: Documents refuses to delete a file a submitted request holds
    # (DocumentsService._release_document_references), so the only row this
    # takes with it is a draft's.
    document_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("documents.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    uploaded_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    request: Mapped["ReimbursementRequest"] = relationship(
        "ReimbursementRequest", back_populates="attachments"
    )
    document: Mapped["Document"] = relationship("Document", foreign_keys=[document_id])


class ReimbursementRequestPayout(Base):
    """One stage of how an approved request is paid, set out from its type's
    payout plan when it is approved, so a later change to the plan does not
    rewrite what was approved.

    A stage is paid by an expense report (to the member) or a check request
    (to the vendor) that names it (``reimbursement_payout_id`` on each). The
    request's hold on its budget line stays in place until a stage is paid;
    paying it releases the stage's amount in the same budget change that
    spends the report's lines or the check, so the money is counted once
    (app/services/reimbursement_request_payouts.py).
    """

    __tablename__ = "reimbursement_request_payouts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    request_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey(
            "reimbursement_requests.id",
            ondelete="CASCADE",
            name="fk_reimbursement_payouts_request",
        ),
        nullable=False,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    label: Mapped[str] = mapped_column(String(200), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    after: Mapped[PayoutAfter] = mapped_column(
        SQLEnum(PayoutAfter, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    payee: Mapped[PayoutPayee] = mapped_column(
        SQLEnum(PayoutPayee, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    paid_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    request: Mapped["ReimbursementRequest"] = relationship(
        "ReimbursementRequest", back_populates="payouts"
    )

    __table_args__ = (
        UniqueConstraint(
            "request_id", "position", name="uq_reimbursement_payouts_position"
        ),
    )


class ReimbursementRequestRepayment(Base):
    """Money a member who left early paid back, or the rest waived.

    Recorded as money in, in the manner of a dues payment, not as a reversal
    of what was spent: the spend happened, and the line keeps it.
    """

    __tablename__ = "reimbursement_request_repayments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    request_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey(
            "reimbursement_requests.id",
            ondelete="CASCADE",
            name="fk_reimbursement_repayments_request",
        ),
        nullable=False,
        index=True,
    )
    kind: Mapped[RepaymentKind] = mapped_column(
        SQLEnum(RepaymentKind, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    # The day the money came in; null for a waiver.
    received_on: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    method: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    reference: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    # A note on a repayment; the reason, always given, for a waiver.
    note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # SET NULL requires nullable=True (MySQL 1830). The record of money in
    # outlives the treasurer who entered it.
    recorded_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "users.id",
            ondelete="SET NULL",
            name="fk_reimbursement_repayments_recorder",
        ),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    request: Mapped["ReimbursementRequest"] = relationship(
        "ReimbursementRequest", back_populates="repayments"
    )
