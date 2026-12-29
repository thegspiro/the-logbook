"""
Reimbursement request schemas.

camelCase on the wire, like the rest of Finance (``schemas/finance.py``), and
the request schemas accept both spellings for the same reason it gives.

The JSON columns of a request type are validated here into the one shape
``app/models/reimbursement_request.py`` documents, so nothing else has to
tell several shapes apart (CLAUDE.md pitfall #20).
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel

from app.schemas.base import UTCResponseBase
from app.schemas.column_bounds import INT32_MAX
from app.schemas.finance import ApprovalStepRecordResponse
from app.services.reimbursement_request_gates import GATEABLE_STATUSES

_RESPONSE_CONFIG = ConfigDict(
    from_attributes=True,
    alias_generator=to_camel,
    populate_by_name=True,
)
_REQUEST_CONFIG = ConfigDict(
    alias_generator=to_camel,
    populate_by_name=True,
    loc_by_alias=False,
    extra="forbid",
)

MAX_COST_LINES = 20
MAX_VENDORS = 50
MAX_DOCUMENTS = 20
MAX_COMPLETION_QUESTIONS = 20
MAX_PAYOUT_STAGES = 10
# How far ahead a type's completion window or an extended deadline may
# reach: a bound on the input, not a business rule; no course runs this long.
MAX_WINDOW_DAYS = 730
MAX_MONEY = Decimal("9999999999.99")
# A bound on the input: ten years is longer than any department asks a
# member to stay for a course it paid for.
MAX_COMMITMENT_MONTHS = 120

GateMode = Literal["block", "warn"]
CompletionKind = Literal["yes_no", "number", "date"]
PayoutAfterValue = Literal["approval", "completion"]
PayoutPayeeValue = Literal["member", "vendor", "either"]
# Where a service commitment's months count from: the day the last stage is
# paid, the course end date, or a date the member answers on the completion
# claim (a certification date) once the claim is verified.
CommitmentStart = Literal["last_payout", "course_end", "certification"]
# What a member who leaves during the commitment pays back of what was paid:
# all of it, a share for the whole months left, or the percent of the tier
# they left in. Leaving before it starts repays everything paid (owner
# decision 2026-12-24).
RepaymentRule = Literal["full", "prorated", "tiers"]
MAX_REPAYMENT_TIERS = 12


def _clean_label(value: str) -> str:
    value = (value or "").strip()
    if not value:
        raise ValueError("A label cannot be blank")
    return value


def _unique(labels: list[str], what: str) -> None:
    seen: set[str] = set()
    for label in labels:
        key = label.casefold()
        if key in seen:
            raise ValueError(f"{what} '{label}' is listed twice")
        seen.add(key)


# ============================================
# Request type rules
# ============================================


class CostLineDefinition(BaseModel):
    """A line a member breaks the total into, such as Tuition or Books."""

    model_config = _REQUEST_CONFIG

    label: str = Field(..., max_length=100)
    required: bool = False

    _label = field_validator("label")(_clean_label)


class DocumentDefinition(BaseModel):
    """A document asked for when a request is filed."""

    model_config = _REQUEST_CONFIG

    label: str = Field(..., max_length=200)
    required: bool = True
    # Asked for only when the member picks a vendor off the preferred list.
    non_preferred_only: bool = False

    _label = field_validator("label")(_clean_label)


class CompletionQuestionDefinition(BaseModel):
    """A question the member answers when they claim the course is done."""

    model_config = _REQUEST_CONFIG

    label: str = Field(..., max_length=200)
    kind: CompletionKind
    required: bool = True
    # A file must be attached under this question's label before the claim
    # can be sent: a certificate, a transcript.
    proof_required: bool = False

    _label = field_validator("label")(_clean_label)


class PayoutStageDefinition(BaseModel):
    """A stage of the payout plan: a share of the request's total, paid
    once the request is approved or once its completion claim is verified,
    to the member, the vendor or either."""

    model_config = _REQUEST_CONFIG

    label: str = Field(..., max_length=200)
    share: Decimal = Field(..., gt=0, le=100, decimal_places=2)
    after: PayoutAfterValue = "completion"
    payee: PayoutPayeeValue = "either"

    _label = field_validator("label")(_clean_label)


class RepaymentTier(BaseModel):
    """Leaving before the end of ``through_month`` repays ``percent``."""

    model_config = _REQUEST_CONFIG

    through_month: int = Field(..., ge=1, le=MAX_COMMITMENT_MONTHS)
    percent: Decimal = Field(..., ge=0, le=100, max_digits=5, decimal_places=2)


class ServiceCommitmentDefinition(BaseModel):
    """How long a member must stay once the request is settled, and the words
    they agree to when they submit it."""

    model_config = _REQUEST_CONFIG

    months: int = Field(..., ge=1, le=MAX_COMMITMENT_MONTHS)
    starts_from: CommitmentStart = "last_payout"
    # The label of the date question whose answer starts the months; only
    # with starts_from "certification".
    start_question: Optional[str] = Field(None, max_length=200)
    text: str = Field(..., min_length=1, max_length=5000)
    repayment: RepaymentRule = "full"
    # With repayment "tiers" only: in order, each ending later than the one
    # before, the last no later than the commitment's end.
    tiers: Optional[list[RepaymentTier]] = Field(None, max_length=MAX_REPAYMENT_TIERS)

    @field_validator("text")
    @classmethod
    def _text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter the commitment the member agrees to")
        return value

    @model_validator(mode="after")
    def _question_when_certification(self):
        question = (self.start_question or "").strip() or None
        if self.starts_from == "certification":
            if question is None:
                raise ValueError(
                    "Choose the date question whose answer starts the commitment"
                )
            self.start_question = _clean_label(question)
        else:
            self.start_question = None
        if self.repayment != "tiers":
            self.tiers = None
            return self
        if not self.tiers:
            raise ValueError("Add at least one repayment tier")
        previous = 0
        for tier in self.tiers:
            if tier.through_month <= previous:
                raise ValueError(
                    "Each repayment tier must end later than the one before it"
                )
            previous = tier.through_month
        if previous > self.months:
            raise ValueError(
                "The last repayment tier cannot end after the commitment does"
            )
        return self


class StatusGate(BaseModel):
    model_config = _REQUEST_CONFIG

    value: list[str] = Field(..., min_length=1)
    mode: GateMode

    @field_validator("value")
    @classmethod
    def _known(cls, value: list[str]) -> list[str]:
        out: list[str] = []
        for status in value:
            normalized = status.strip().lower()
            if normalized not in GATEABLE_STATUSES:
                raise ValueError(
                    f"Unknown membership status '{status}'. Must be one of: "
                    f"{', '.join(GATEABLE_STATUSES)}"
                )
            if normalized not in out:
                out.append(normalized)
        return out


class MonthsGate(BaseModel):
    model_config = _REQUEST_CONFIG

    value: int = Field(..., ge=1, le=600)
    mode: GateMode


class CountGate(BaseModel):
    model_config = _REQUEST_CONFIG

    value: int = Field(..., ge=1, le=100)
    mode: GateMode


class AmountGate(BaseModel):
    model_config = _REQUEST_CONFIG

    value: Decimal = Field(..., gt=0, le=MAX_MONEY, decimal_places=2)
    mode: GateMode


class TypeGates(BaseModel):
    """Each gate is off when absent or null."""

    model_config = _REQUEST_CONFIG

    allowed_statuses: Optional[StatusGate] = None
    min_membership_months: Optional[MonthsGate] = None
    max_per_request: Optional[AmountGate] = None
    max_per_member_per_year: Optional[AmountGate] = None
    max_requests_per_year: Optional[CountGate] = None

    def stored(self) -> dict:
        """The stored shape: snake_case gate names, amounts as strings, and
        gates that are off left out."""
        return self.model_dump(mode="json", exclude_none=True)


class _TypeFields(BaseModel):
    model_config = _REQUEST_CONFIG

    description: Optional[str] = Field(None, max_length=5000)
    budget_category_id: Optional[str] = None
    approval_chain_id: Optional[str] = None
    cost_lines: Optional[list[CostLineDefinition]] = Field(
        None, max_length=MAX_COST_LINES
    )
    preferred_vendors: Optional[list[str]] = Field(None, max_length=MAX_VENDORS)
    documents: Optional[list[DocumentDefinition]] = Field(
        None, max_length=MAX_DOCUMENTS
    )
    gates: Optional[TypeGates] = None
    completion_questions: Optional[list[CompletionQuestionDefinition]] = Field(
        None, max_length=MAX_COMPLETION_QUESTIONS
    )
    # Empty: one payment of the whole, after completion, to either payee.
    payout_stages: Optional[list[PayoutStageDefinition]] = Field(
        None, max_length=MAX_PAYOUT_STAGES
    )
    # Days after the course end date to send the completion claim; null
    # means an approval of this type never lapses.
    completion_window_days: Optional[int] = Field(None, ge=1, le=MAX_WINDOW_DAYS)
    # Null: the type asks for no commitment.
    service_commitment: Optional[ServiceCommitmentDefinition] = None
    # The training course approval starts a scheduled record for; null
    # starts none.
    training_course_id: Optional[str] = None

    @field_validator("preferred_vendors")
    @classmethod
    def _vendors(cls, value: Optional[list[str]]) -> Optional[list[str]]:
        if value is None:
            return value
        cleaned = [_clean_label(v)[:300] for v in value]
        _unique(cleaned, "Vendor")
        return cleaned

    @field_validator("cost_lines")
    @classmethod
    def _cost_lines(cls, value):
        if value is not None:
            _unique([line.label for line in value], "Cost line")
        return value

    @field_validator("documents")
    @classmethod
    def _documents(cls, value):
        if value is not None:
            _unique([doc.label for doc in value], "Document")
        return value

    @field_validator("completion_questions")
    @classmethod
    def _questions(cls, value):
        if value is not None:
            _unique([question.label for question in value], "Question")
        return value

    @field_validator("payout_stages")
    @classmethod
    def _stages(cls, value):
        if not value:
            return value
        _unique([stage.label for stage in value], "Payout stage")
        total = sum((stage.share for stage in value), Decimal("0"))
        if total != Decimal("100"):
            raise ValueError(
                f"The payout stages' shares add up to {total}%; they must "
                "add up to 100%"
            )
        return value

    @field_validator(
        "description",
        "budget_category_id",
        "approval_chain_id",
        "training_course_id",
    )
    @classmethod
    def _blank_to_none(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.strip()
        return value or None


class ReimbursementTypeCreate(_TypeFields):
    name: str = Field(..., min_length=1, max_length=200)
    is_active: bool = True

    _name = field_validator("name")(_clean_label)


class ReimbursementTypeUpdate(_TypeFields):
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    is_active: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def _name(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_label(value)


class ReimbursementTypeResponse(UTCResponseBase):
    model_config = _RESPONSE_CONFIG

    id: str
    name: str
    description: Optional[str] = None
    is_active: bool
    budget_category_id: Optional[str] = None
    budget_category_name: Optional[str] = None
    approval_chain_id: Optional[str] = None
    approval_chain_name: Optional[str] = None
    cost_lines: list[dict] = []
    preferred_vendors: list[str] = []
    documents: list[dict] = []
    gates: dict = {}
    completion_questions: list[dict] = []
    payout_stages: list[dict] = []
    completion_window_days: Optional[int] = None
    service_commitment: Optional[dict] = None
    training_course_id: Optional[str] = None
    training_course_name: Optional[str] = None
    request_count: int = 0
    created_at: datetime
    updated_at: datetime


# ============================================
# Requests
# ============================================


class CostLineAmount(BaseModel):
    model_config = _REQUEST_CONFIG

    label: str = Field(..., max_length=100)
    amount: Decimal = Field(..., ge=0, le=MAX_MONEY, decimal_places=2)

    _label = field_validator("label")(_clean_label)


class _RequestFields(BaseModel):
    model_config = _REQUEST_CONFIG

    description: Optional[str] = Field(None, max_length=10000)
    vendor: Optional[str] = Field(None, max_length=300)
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    # The budget line it comes out of. Optional: at submission the year's
    # one line in the type's category is used when none was chosen.
    budget_id: Optional[str] = Field(None, min_length=1, max_length=36)

    @field_validator("description", "vendor")
    @classmethod
    def _blank_to_none(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.strip()
        return value or None

    @model_validator(mode="after")
    def _dates_in_order(self):
        if self.start_date and self.end_date and self.end_date < self.start_date:
            raise ValueError("The end date cannot be before the start date")
        return self


class ReimbursementRequestCreate(_RequestFields):
    request_type_id: str = Field(..., min_length=1)
    fiscal_year_id: str = Field(..., min_length=1)
    title: str = Field(..., min_length=1, max_length=300)
    cost_lines: list[CostLineAmount] = Field(..., min_length=1, max_length=50)

    _title = field_validator("title")(_clean_label)


class ReimbursementRequestUpdate(_RequestFields):
    """A draft's edit. An omitted key is left alone; a null clears it."""

    fiscal_year_id: Optional[str] = Field(None, min_length=1)
    title: Optional[str] = Field(None, min_length=1, max_length=300)
    cost_lines: Optional[list[CostLineAmount]] = Field(
        None, min_length=1, max_length=50
    )

    @field_validator("title")
    @classmethod
    def _title(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_label(value)


class CompletionAnswer(BaseModel):
    """One answer, as text: ``yes`` or ``no``, a number, or an ISO date,
    read against the question's kind by the service. Null or blank leaves
    an optional question unanswered."""

    model_config = _REQUEST_CONFIG

    label: str = Field(..., max_length=200)
    value: Optional[str] = Field(None, max_length=40)

    _label = field_validator("label")(_clean_label)

    @field_validator("value")
    @classmethod
    def _blank_to_none(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.strip()
        return value or None


class CompletionClaim(BaseModel):
    model_config = _REQUEST_CONFIG

    answers: list[CompletionAnswer] = Field(
        default_factory=list, max_length=MAX_COMPLETION_QUESTIONS
    )


class CompletionDecision(BaseModel):
    """A reviewer's decision on a claim names the claim they read
    (``completion_claim_number`` on the request), so a page left open on an
    earlier claim cannot decide the member's corrected one."""

    model_config = _REQUEST_CONFIG

    claim_number: int = Field(..., ge=1, le=INT32_MAX)


class CompletionReturn(CompletionDecision):
    """Why a claim goes back to the member, which they are emailed."""

    reason: str = Field(..., min_length=1, max_length=2000)

    _reason = field_validator("reason")(_clean_label)


class RepaymentRecord(BaseModel):
    """An amount a member who left early paid back, or the rest waived."""

    model_config = _REQUEST_CONFIG

    kind: Literal["repaid", "waived"]
    # The amount repaid; a waiver always covers what is left.
    amount: Optional[Decimal] = Field(None, gt=0, le=MAX_MONEY, decimal_places=2)
    received_on: Optional[date] = None
    method: Optional[str] = Field(None, max_length=50)
    reference: Optional[str] = Field(None, max_length=200)
    # A note on a repayment; the reason for a waiver, which needs one.
    note: Optional[str] = Field(None, max_length=2000)
    # What the recorder saw still owed. A second tap of the same entry, or
    # one entered by somebody else meanwhile, finds a different amount owed
    # and is refused rather than counted twice.
    expected_outstanding: Decimal = Field(..., ge=0, le=MAX_MONEY, decimal_places=2)

    @field_validator("method", "reference", "note")
    @classmethod
    def _blank_to_none(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.strip()
        return value or None

    @model_validator(mode="after")
    def _shape(self):
        if self.kind == "repaid":
            if self.amount is None:
                raise ValueError("Enter the amount repaid")
            if self.received_on is None:
                raise ValueError("Enter the day the repayment came in")
        else:
            if not self.note:
                raise ValueError("Say why the rest is waived")
            self.amount = None
            self.received_on = None
        return self


class RepaymentResponse(UTCResponseBase):
    model_config = _RESPONSE_CONFIG

    id: str
    kind: str
    amount: Decimal
    received_on: Optional[date] = None
    method: Optional[str] = None
    reference: Optional[str] = None
    note: Optional[str] = None
    recorded_by: Optional[str] = None
    created_at: datetime


class SubmitRequest(BaseModel):
    """What the member confirms when they submit."""

    model_config = _REQUEST_CONFIG

    # The commitment text exactly as the member was shown it. Required when
    # the type asks for a commitment, and refused if the type's text has
    # changed since, so nobody is held to words they did not read.
    accepted_commitment: Optional[str] = Field(None, max_length=5000)


class CompletionDeadlineExtension(BaseModel):
    """A finance manager's later deadline for the completion claim, and why."""

    model_config = _REQUEST_CONFIG

    due_on: date
    reason: str = Field(..., min_length=1, max_length=2000)

    _reason = field_validator("reason")(_clean_label)


class PayoutStageResponse(UTCResponseBase):
    """One payout stage of an approved request, with where it stands
    (``reimbursement_request_payouts.stage_state``) and the report or check
    paying it, if any."""

    model_config = _RESPONSE_CONFIG

    position: int
    label: str
    amount: Decimal
    after: str
    payee: str
    paid_at: Optional[datetime] = None
    state: str
    # "expense_report" or "check_request", with its id and number.
    payment_kind: Optional[str] = None
    payment_id: Optional[str] = None
    payment_number: Optional[str] = None
    payment_status: Optional[str] = None
    # Whether the viewer may raise the report (to the member) or the check
    # (to the vendor) for this stage now.
    can_pay_member: bool = False
    can_pay_vendor: bool = False


class PayoutPaymentResponse(BaseModel):
    """The draft report or check just raised for a stage, to open next."""

    model_config = _RESPONSE_CONFIG

    kind: Literal["expense_report", "check_request"]
    id: str
    number: str


class GateResultResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    gate: str
    mode: str
    message: str


class ReimbursementAttachmentResponse(UTCResponseBase):
    model_config = _RESPONSE_CONFIG

    id: str
    label: Optional[str] = None
    for_completion: bool = False
    document_id: str
    file_name: Optional[str] = None
    file_url: str = ""
    uploaded_by: Optional[str] = None
    created_at: datetime
    # Whether the viewer may take it off the request now (detail only).
    can_remove: bool = False


class MemberYearRequestResponse(UTCResponseBase):
    """Another request the same member filed in the same budget year, for
    the reviewer's panel."""

    model_config = _RESPONSE_CONFIG

    id: str
    request_number: str
    request_type_name: Optional[str] = None
    title: str
    total_amount: Decimal
    status: str
    submitted_at: Optional[datetime] = None


class ReimbursementRequestResponse(UTCResponseBase):
    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    request_number: str
    request_type_id: str
    request_type_name: Optional[str] = None
    fiscal_year_id: str
    fiscal_year_name: Optional[str] = None
    requested_by: str
    requester_name: Optional[str] = None
    title: str
    description: Optional[str] = None
    vendor: Optional[str] = None
    vendor_is_preferred: bool = False
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    cost_lines: list[dict] = []
    total_amount: Decimal
    budget_id: Optional[str] = None
    budget_name: Optional[str] = None
    # "held" once approval (or the year's start) holds the total on the
    # line; "planned" while an approved request waits for its draft year to
    # start; None before approval, or with no line to hold on.
    budget_hold: Optional[str] = None
    # What the line still holds for a "held" request, on the detail view
    # only: the total less every stage paid, each of which released its
    # amount. A request with nothing left held reports no hold.
    budget_amount_held: Optional[Decimal] = None
    budget_held_at: Optional[datetime] = None
    status: str
    gate_warnings: list[dict] = []
    submitted_at: Optional[datetime] = None
    approved_by: Optional[str] = None
    approved_at: Optional[datetime] = None
    first_approved_by: Optional[str] = None
    first_approved_at: Optional[datetime] = None
    denial_reason: Optional[str] = None
    # "claimed" while the finance office checks the member's completion
    # claim, "verified" once it has; None before a claim, or after one was
    # sent back (completion_return_reason says why).
    completion_state: Optional[str] = None
    completion_answers: list[dict] = []
    completion_claimed_at: Optional[datetime] = None
    completion_claimed_by: Optional[str] = None
    # Which claim this is; a verify or send-back names it.
    completion_claim_number: int = 0
    completion_verified_at: Optional[datetime] = None
    completion_verified_by: Optional[str] = None
    completion_return_reason: Optional[str] = None
    # The last day to send the completion claim; None when it never lapses.
    completion_due_on: Optional[date] = None
    completion_due_extended_at: Optional[datetime] = None
    completion_due_extension_reason: Optional[str] = None
    expired_at: Optional[datetime] = None
    # The terms the member accepted at submission; None when there were none.
    commitment: Optional[dict] = None
    commitment_accepted_at: Optional[datetime] = None
    # When the commitment's months began and when they end, once the event it
    # counts from has happened; None until then.
    commitment_starts_on: Optional[date] = None
    commitment_ends_on: Optional[date] = None
    # When the member left during the commitment, and what they owe back.
    member_left_on: Optional[date] = None
    repayment_due: Optional[Decimal] = None
    repayment_settled_at: Optional[datetime] = None
    # What is still owed (detail view only): the amount due less what was
    # repaid or waived.
    repayment_outstanding: Optional[Decimal] = None
    repayments: list[RepaymentResponse] = []
    can_record_repayment: bool = False
    # The scheduled training record approval started, and the course: that
    # record's, or before approval the one the type will start.
    training_record_id: Optional[str] = None
    training_course_name: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    # Detail responses only.
    # The type's commitment as it stands, for a draft's submit step.
    service_commitment: Optional[dict] = None
    attachments: list[ReimbursementAttachmentResponse] = []
    missing_documents: list[str] = []
    retired_cost_lines: list[str] = []
    missing_cost_lines: list[str] = []
    gate_results: list[GateResultResponse] = []
    other_requests_this_year: list[MemberYearRequestResponse] = []
    approval_steps: list[ApprovalStepRecordResponse] = []
    awaiting_second_approval: bool = False
    # Why approving would refuse the viewer on separation of duties, or null
    # (FinanceService.approve_refusal).
    approve_refusal: Optional[str] = None
    # The type's questions as they stand, for the claim form.
    completion_questions: list[dict] = []
    # Questions that need proof and have no file yet.
    missing_proof: list[str] = []
    can_claim: bool = False
    # Approved, no claim sent, and the claim's deadline has passed: the claim
    # is no longer taken while the request waits to lapse.
    completion_past_due: bool = False
    can_verify: bool = False
    # Whether the viewer may move the claim's deadline later.
    can_extend_deadline: bool = False
    payouts: list[PayoutStageResponse] = []
    # Whether the viewer may attach a file now.
    can_attach: bool = False
    can_edit: bool = False
    can_submit: bool = False
    can_cancel: bool = False
