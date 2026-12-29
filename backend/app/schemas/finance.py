"""
Finance Module Schemas

Pydantic request/response schemas for fiscal years, budgets,
purchase requests, expense reports, check requests, dues,
approval chains, and export operations.
"""

from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Annotated, Literal, Optional

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationInfo,
    field_serializer,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel

from app.models.finance import (
    ApprovalEntityType,
    ApprovalStepType,
    ApproverType,
    ChargeAccess,
    DuesFrequency,
    ExpenseType,
    ExportMappingType,
    FunctionalClass,
    PurchaseRequestPriority,
    check_request_needs_receipt,
)
from app.schemas.base import UTCDateTime, UTCResponseBase
from app.schemas.column_bounds import INT32_MAX, INT32_MIN
from app.utils.external_url import safe_external_url, validate_external_http_url

# applies_to / step_type / approver_type / frequency / expense_type / mapping_type /
# priority map to strict MySQL ENUM columns, but were typed as free str and stored
# raw — an out-of-set value passed Pydantic, reached MySQL, and 500'd (FIN2-1, the B1
# latent-500 class). Validating the enum INPUT (→ 422) is safe hardening and does not
# touch any money math.
_APPLIES_TO = {e.value for e in ApprovalEntityType}
_STEP_TYPES = {e.value for e in ApprovalStepType}
_APPROVER_TYPES = {e.value for e in ApproverType}
_DUES_FREQUENCIES = {e.value for e in DuesFrequency}
_EXPENSE_TYPES = {e.value for e in ExpenseType}
_MAPPING_TYPES = {e.value for e in ExportMappingType}
_PRIORITIES = {e.value for e in PurchaseRequestPriority}


def _enum_check(valid: set, field: str):
    def _check(value):
        if value is None:
            return value
        normalized = value.lower() if isinstance(value, str) else value
        if normalized not in valid:
            raise ValueError(
                f"Invalid {field} '{value}'. Must be one of: {', '.join(sorted(valid))}"
            )
        return normalized

    return _check


_RESPONSE_CONFIG = ConfigDict(
    from_attributes=True,
    alias_generator=to_camel,
    populate_by_name=True,
)

# The Finance pages build request bodies from the camelCase response types, so
# every request schema takes a camelCase alias alongside the field name — without
# it a create 422'd on "missing" required fields and an update silently dropped
# every multi-word key (a cleared budgetId acknowledged the save and changed
# nothing). populate_by_name keeps snake_case callers working (the approval-chain
# page, the public token-approval page). loc_by_alias=False keeps 422 field names
# snake_case, exactly as they were before the alias. Dumps stay by field name, so
# services receive snake_case keys; do not dump these with by_alias=True.
_REQUEST_CONFIG = ConfigDict(
    alias_generator=to_camel,
    populate_by_name=True,
    loc_by_alias=False,
)


def _one_charge_target(value: Optional[str], info: ValidationInfo) -> Optional[str]:
    """A grant line is the whole charge: never beside a department budget
    line or a restricted fund (app/services/grant_charges.py). Declared after
    both, so ``info.data`` holds them; FinanceService checks the same rule
    against the stored row on an update."""
    if value:
        if info.data.get("budget_id"):
            raise ValueError(
                "Charge a grant line or a department budget line, not both"
            )
        if info.data.get("fund_campaign_id"):
            raise ValueError("Charge a grant line or a restricted fund, not both")
    return value


def _cover_needs_grant_line(
    value: Optional[str], info: ValidationInfo
) -> Optional[str]:
    """A second account only covers a grant line. Declared after the grant line
    and the other charge targets, so ``info.data`` holds them; a request that
    names a department line or fund beside a cover fails here for the missing
    grant line, or in ``_one_charge_target`` for the pair."""
    if value and not info.data.get("grant_budget_item_id"):
        raise ValueError("A second account only covers a grant line.")
    return value


def _cover_beside_no_other_target(
    value: Optional[str], info: ValidationInfo
) -> Optional[str]:
    """The Update schemas' half of the cover rule: only a conflict inside the
    payload. Whether the stored row has a grant line is not known here (an
    update may send the cover alone), so the service checks the merged row."""
    if value and (info.data.get("budget_id") or info.data.get("fund_campaign_id")):
        raise ValueError("A second account only covers a grant line.")
    return value


# ============================================
# Fiscal Year Schemas
# ============================================


class FiscalYearCreate(BaseModel):
    """Create a new fiscal year"""

    model_config = _REQUEST_CONFIG

    name: str = Field(..., min_length=1, max_length=100)
    start_date: datetime
    end_date: datetime


class FiscalYearUpdate(BaseModel):
    """Update a fiscal year"""

    model_config = _REQUEST_CONFIG

    name: Optional[str] = Field(None, min_length=1, max_length=100)
    start_date: Optional[datetime] = None
    end_date: Optional[datetime] = None
    # The last day line owners may make budget requests, on the department's
    # calendar. Settable only on a draft year; an explicit null clears it.
    request_deadline: Optional[date] = None


class FiscalYearResponse(UTCResponseBase):
    """Fiscal year response"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    name: str
    start_date: datetime
    end_date: datetime
    status: str
    is_locked: bool
    request_deadline: Optional[date] = None
    # A draft year in the requests stage whose deadline (if any) has not
    # passed in the org's timezone — requests_open decides it.
    requests_open: bool = False
    # requests, leadership_review, board_review or adopted; null unless a
    # draft.
    planning_stage: Optional[str] = None
    # The board's adoption, recorded from board review.
    adopted_on: Optional[date] = None
    adoption_reference: Optional[str] = None
    adoption_notes: Optional[str] = None
    adoption_recorded_by: Optional[str] = None
    adoption_recorded_at: Optional[datetime] = None
    # Set when the year-end close began; a closed year without the lock is in
    # its closing period.
    closing_started_at: Optional[datetime] = None
    # The active year's end date has passed on the department's calendar and
    # its close has not been begun.
    close_due: bool = False
    # The Treasurer's reconciliation sign-off that locked the year.
    locked_by: Optional[str] = None
    locked_at: Optional[datetime] = None
    lock_notes: Optional[str] = None
    created_by: str
    created_at: datetime
    updated_at: datetime


class FiscalYearStageChange(BaseModel):
    """Move a draft year one planning stage forward or back."""

    model_config = _REQUEST_CONFIG

    stage: str

    _check_stage = field_validator("stage")(
        _enum_check({"requests", "leadership_review", "board_review"}, "stage")
    )


class FiscalYearAdoption(BaseModel):
    """The board's adoption of a draft year's budget."""

    model_config = _REQUEST_CONFIG

    adopted_on: date
    adoption_reference: str = Field(..., max_length=500)
    adoption_notes: Optional[str] = Field(None, max_length=4000)

    @field_validator("adoption_reference")
    @classmethod
    def _reference_required(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter the motion or minutes reference.")
        return value

    @field_validator("adoption_notes")
    @classmethod
    def _blank_is_none(cls, value: Optional[str]) -> Optional[str]:
        return _strip_or_none(value)


class FiscalYearLock(BaseModel):
    """The Treasurer's reconciliation sign-off that locks a closing year."""

    model_config = _REQUEST_CONFIG

    notes: str = Field(..., max_length=4000)

    @field_validator("notes")
    @classmethod
    def _notes_required(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Add the reconciliation notes for the sign-off.")
        return value


class FiscalYearOpenItemResponse(UTCResponseBase):
    """A request still in flight at a year's close (``blocks_lock``: whether it
    stops the year from locking)."""

    model_config = _RESPONSE_CONFIG

    # purchase_request, expense_report, check_request, reimbursement_request,
    # budget_amendment or cash_advance
    kind: str
    entity_id: str
    number: str
    description: str
    status: str
    amount: Optional[Decimal] = None
    # False for a cash advance still outstanding: listed so the Treasurer
    # sees what is owed at year end, but it does not stop the lock.
    blocks_lock: bool = True


class StartFromLastYearResponse(BaseModel):
    """What "Start from last year" did: lines copied, lines already there, and
    lines left behind because their category is retired."""

    model_config = _RESPONSE_CONFIG

    created: int
    skipped: int
    retired: int = 0


# ============================================
# Budget Category Schemas
# ============================================


class BudgetCategoryCreate(BaseModel):
    """Create a budget category"""

    model_config = _REQUEST_CONFIG

    name: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = None
    parent_category_id: Optional[str] = None
    sort_order: int = Field(0, ge=INT32_MIN, le=INT32_MAX)
    qb_account_name: Optional[str] = Field(None, max_length=200)
    owner_position_id: Optional[str] = None
    # Null inherits the parent category's (app/services/functional_expenses.py).
    functional_class: Optional[FunctionalClass] = None
    # Null inherits the parent's rule (app/services/finance_budget_access.py).
    charge_access: Optional[ChargeAccess] = None
    # Positions beyond the answerable owners that may charge a restricted
    # category's lines. Omitted names none.
    charge_position_ids: Optional[list[str]] = None


class BudgetCategoryUpdate(BaseModel):
    """Update a budget category"""

    model_config = _REQUEST_CONFIG

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    parent_category_id: Optional[str] = None
    sort_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    is_active: Optional[bool] = None
    qb_account_name: Optional[str] = Field(None, max_length=200)
    # Omitted leaves the owner alone; an explicit null clears it.
    owner_position_id: Optional[str] = None
    # Omitted leaves it alone; an explicit null inherits the parent's again.
    functional_class: Optional[FunctionalClass] = None
    # Omitted leaves it alone; an explicit null inherits the parent's rule.
    charge_access: Optional[ChargeAccess] = None
    # Omitted leaves the named positions alone; a list replaces them.
    charge_position_ids: Optional[list[str]] = None


class BudgetCategoryResponse(UTCResponseBase):
    """Budget category response"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    name: str
    description: Optional[str] = None
    parent_category_id: Optional[str] = None
    sort_order: int
    is_active: bool
    qb_account_name: Optional[str] = None
    owner_position_id: Optional[str] = None
    owner_position_name: Optional[str] = None
    functional_class: Optional[str] = None
    # The category's own setting; null inherits.
    charge_access: Optional[str] = None
    # The rule its lines are actually under, and the ancestor it came from
    # when it is inherited (null when the category set it, or nothing did).
    effective_charge_access: str = "open"
    charge_access_inherited_from: Optional[str] = None
    charge_position_ids: list[str] = Field(default_factory=list)
    # Names from the top-level category down to this one.
    path: list[str] = Field(default_factory=list)
    # The inactive ancestor that closes this category to new charges, lines
    # and proposals while it is itself active; null otherwise.
    inactive_through: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class BudgetCategoryChargeAccessUpdate(BaseModel):
    """Who may charge a category's lines, as its owner or the Treasurer sets it.

    The whole setting at once: ``charge_access`` null inherits the parent's
    rule, and ``charge_position_ids`` replaces the named positions.
    """

    model_config = _REQUEST_CONFIG

    charge_access: Optional[ChargeAccess] = None
    charge_position_ids: list[str] = Field(default_factory=list, max_length=200)


# ============================================
# Budget Schemas
# ============================================


class BudgetCreate(BaseModel):
    """Create a budget line"""

    model_config = _REQUEST_CONFIG

    fiscal_year_id: str
    category_id: str
    amount_budgeted: Decimal = Field(..., ge=0, max_digits=12, decimal_places=2)
    notes: Optional[str] = None
    station_id: Optional[str] = None
    # None: the line inherits its category's owner.
    owner_position_id: Optional[str] = None


class BudgetUpdate(BaseModel):
    """Update a budget line.

    Dumped with ``exclude_unset``: an omitted key leaves the field alone and
    an explicit null clears it (a cleared owner falls back to the category's).
    """

    model_config = _REQUEST_CONFIG

    amount_budgeted: Optional[Decimal] = Field(
        None, ge=0, max_digits=12, decimal_places=2
    )
    notes: Optional[str] = None
    station_id: Optional[str] = None
    owner_position_id: Optional[str] = None


class BudgetResponse(UTCResponseBase):
    """Budget response"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    fiscal_year_id: str
    category_id: str
    amount_budgeted: Decimal
    amount_spent: Decimal
    amount_encumbered: Decimal
    notes: Optional[str] = None
    # Names of the line's category and fiscal year, so a reader who cannot
    # list either (an owner without finance.view) can still label the line.
    category_name: Optional[str] = None
    fiscal_year_name: Optional[str] = None
    fiscal_year_status: Optional[str] = None
    # Closed is not locked: a closing year still takes amendments.
    fiscal_year_locked: bool = False
    station_id: Optional[str] = None
    station_name: Optional[str] = None
    # The line's own owner; None when it has none (and may inherit).
    owner_position_id: Optional[str] = None
    owner_position_name: Optional[str] = None
    # Who actually owns the line: its own owner, else its category's.
    effective_owner_position_id: Optional[str] = None
    effective_owner_position_name: Optional[str] = None
    owner_inherited: bool = False
    # amount_budgeted is the current budget, amendments included; the
    # original is derived from it (FinanceService._budget_row), never stored.
    original_amount: Decimal
    # Confirmed amendments only; pending ones have moved nothing yet.
    amendments_total: Decimal = Decimal("0")
    amendment_count: int = 0
    pending_amendment_count: int = 0
    # False once the budget is before the board, adopted, active, closing or
    # locked: the amount then changes only through a confirmed amendment.
    amount_editable: bool = True
    # Approved reimbursement requests on this line in a draft year: what the
    # line must hold once the year starts (reimbursement_request_budget).
    amount_planned: Decimal = Decimal("0")
    created_by: str
    created_at: datetime
    updated_at: datetime


class MyBudgetResponse(BudgetResponse):
    """A line the caller owns, as "My budgets" shows it.

    The budget detail row plus the two figures the owner's page reports
    rather than works out: what is left, and the share used (spent plus
    committed — the encumbered amount — over the current budget).
    """

    amount_remaining: Decimal
    percent_used: float


class MyBudgetsSummaryResponse(BaseModel):
    """Whether the caller owns any budget line, for the navigation.

    ``plans_next_year`` is the "Next year's budget" entry's signal: the caller
    owns a line in a draft fiscal year, or has a budget request for one.
    """

    model_config = _RESPONSE_CONFIG

    owns_any: bool
    plans_next_year: bool = False


class BudgetTransactionResponse(UTCResponseBase):
    """One record that moved a budget line's spent or encumbered total.

    ``effect`` is ``spent``, ``encumbered`` or ``none`` (a voided check, listed
    because it was once spent and was reversed). ``entity_id`` is the purchase
    request, check request or expense report the row came from; ``id`` is the
    row itself (an expense report contributes one row per line item).
    """

    model_config = _RESPONSE_CONFIG

    id: str
    kind: str
    entity_id: str
    number: str
    description: Optional[str] = None
    counterparty: Optional[str] = None
    requester_name: Optional[str] = None
    status: str
    amount: Decimal
    effect: str
    occurred_at: Optional[datetime] = None


class BudgetTransactionPageResponse(BaseModel):
    """A page of a line's transactions, newest first."""

    model_config = _RESPONSE_CONFIG

    items: list[BudgetTransactionResponse]
    total: int
    limit: int
    offset: int


class BudgetAmendmentCreate(BaseModel):
    """Record extra money leadership approved for a budget line.

    The approval date's "not in the future" check needs the department's
    calendar, so the service makes it rather than this schema.
    """

    model_config = _REQUEST_CONFIG

    # max_digits=12 with two places is the Numeric(12, 2) column's own limit.
    amount: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    reason: str = Field(..., max_length=2000)
    approved_by: str = Field(..., max_length=200)
    approved_on: date

    @field_validator("reason", "approved_by")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("must not be blank")
        return value


class BudgetAmendmentReverse(BaseModel):
    """Reverse a mistaken amendment with an entry of its own.

    ``amount`` is how much to take back: any part of the amendment, up to the
    whole (owner decision, 2026-11-01). Left out, the whole amendment is
    reversed, as before partial reversals. Whether it exceeds the amendment
    needs the row, so the service checks that; so does the approval date's
    "not in the future", which needs the department's calendar.
    """

    model_config = _REQUEST_CONFIG

    # Two places within Numeric(12, 2), as for an amendment.
    amount: Optional[Decimal] = Field(None, gt=0, max_digits=12, decimal_places=2)
    reason: str = Field(..., max_length=2000)
    approved_by: str = Field(..., max_length=200)
    approved_on: date

    @field_validator("reason", "approved_by")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("must not be blank")
        return value


class BudgetAmendmentReject(BaseModel):
    """Reject a pending amendment (or withdraw one's own), saying why."""

    model_config = _REQUEST_CONFIG

    note: str = Field(..., max_length=2000)

    @field_validator("note")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("must not be blank")
        return value


class BudgetAmendmentResponse(UTCResponseBase):
    """One recorded amendment to a budget line.

    A reversing entry has a negative ``amount`` and names the amendment it
    cancels in ``reverses_amendment_id``; ``is_reversal`` says which kind a
    row is. On a reversed amendment, ``reversed_by_amendment_id``,
    ``reversed_at`` (when the reversal was entered), ``reversed_by_name`` (who
    entered it) and ``reversal_status`` are filled from that reversal.
    ``status`` is ``pending`` until a second officer confirms it (applied) or
    rejects it; ``decided_by_name``, ``decided_at`` and ``decision_note``
    record that decision.
    """

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    budget_id: str
    amount: Decimal
    reason: str
    approved_by: str
    approved_on: date
    created_by: Optional[str] = None
    entered_by_name: Optional[str] = None
    created_at: datetime
    reverses_amendment_id: Optional[str] = None
    is_reversal: bool = False
    reversed_by_amendment_id: Optional[str] = None
    reversed_at: Optional[datetime] = None
    reversed_by_name: Optional[str] = None
    reversal_status: Optional[str] = None
    # How much the reversal takes back: the whole amendment, or a part of it.
    reversed_amount: Optional[Decimal] = None
    # On a reversal, the amendment it was entered against -- kept after a
    # rejection clears ``reverses_amendment_id``. Display only.
    reverses_amendment_ref: Optional[str] = None
    status: str = "confirmed"
    decided_by: Optional[str] = None
    decided_by_name: Optional[str] = None
    decided_at: Optional[datetime] = None
    decision_note: Optional[str] = None


class PendingBudgetAmendmentResponse(BudgetAmendmentResponse):
    """An amendment awaiting confirmation, with the line it is on.

    The pending queue's row. On a reversal, ``reversed_amendment_amount`` and
    ``reversed_amendment_approved_on`` describe the amendment it reverses.
    """

    category_name: Optional[str] = None
    station_name: Optional[str] = None
    fiscal_year_id: str
    fiscal_year_name: str
    year_locked: bool = False
    reversed_amendment_amount: Optional[Decimal] = None
    reversed_amendment_approved_on: Optional[date] = None


class BudgetAmendmentCreatedResponse(BaseModel):
    """The amendment (or reversal) and the line as it now stands."""

    model_config = _RESPONSE_CONFIG

    amendment: BudgetAmendmentResponse
    budget: BudgetResponse


class FinanceNamedOptionResponse(BaseModel):
    """An id and a name, for the budget form's position and station pickers."""

    model_config = _RESPONSE_CONFIG

    id: str
    name: str


class ChargeAccessSettingsResponse(BaseModel):
    """The categories whose charge rule the caller may set, and the positions
    they may name — an id and a name each, as the owner may hold no
    position-administration grant."""

    model_config = _RESPONSE_CONFIG

    categories: list[BudgetCategoryResponse]
    positions: list[FinanceNamedOptionResponse]


class BudgetRequestProposalOptionsResponse(BaseModel):
    """What the owner's "Propose a new line" form may offer.

    ``positions`` are only the positions the caller holds — a proposal is
    made for one of them. ``categories`` and ``stations`` are ids and names
    and are empty for a caller who holds no position, who could not propose
    anything.
    """

    model_config = _RESPONSE_CONFIG

    positions: list[FinanceNamedOptionResponse]
    categories: list[FinanceNamedOptionResponse]
    stations: list[FinanceNamedOptionResponse]


class BudgetOptionResponse(BaseModel):
    """A budget line as a request form offers it: a name, and what is left
    only for a caller allowed to see it.

    Deliberately not ``BudgetResponse``. ``finance.request`` holders see this
    and nothing more of the budget — the budgeted, spent and encumbered
    figures stay behind ``finance.view``, and so does ``amount_remaining``
    unless the caller owns the line (it is None otherwise).
    """

    model_config = _RESPONSE_CONFIG

    id: str
    label: str
    amount_remaining: Optional[Decimal] = None
    # False when the line's category is inactive: still listed so a request
    # already on the line can show it, never offered as a new choice.
    category_active: bool = True


class FiscalYearOptionResponse(BaseModel):
    """A fiscal year a request can be raised against."""

    model_config = _RESPONSE_CONFIG

    id: str
    name: str
    status: str
    request_deadline: Optional[date] = None
    requests_open: bool = False
    planning_stage: Optional[str] = None


class BudgetSummaryResponse(BaseModel):
    """Aggregated budget summary"""

    model_config = _RESPONSE_CONFIG

    total_budgeted: Decimal
    total_spent: Decimal
    total_encumbered: Decimal
    total_remaining: Decimal
    percent_used: float
    category_breakdown: list[dict] = []


# ============================================
# Budget Request Schemas
# ============================================

_BUDGET_REQUEST_DECISIONS = {"approve", "adjust", "decline"}


def _strip_or_none(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    value = value.strip()
    return value or None


class BudgetRequestCreate(BaseModel):
    """Propose next year's amount for a budget line.

    Either ``budget_id`` names a line in the draft year, or ``category_id``
    (with an optional ``station_id``) describes a line that does not exist
    yet, owned by ``owner_position_id``. The service decides which, and who
    may make it.
    """

    model_config = _REQUEST_CONFIG

    fiscal_year_id: str
    budget_id: Optional[str] = None
    category_id: Optional[str] = None
    station_id: Optional[str] = None
    owner_position_id: Optional[str] = None
    # A draft may leave both out (owner decision, 2026-11-11); submitting
    # needs both, and the service refuses it on the fields that are missing.
    # max_digits=12 with two places is the Numeric(12, 2) column's own limit.
    requested_amount: Optional[Decimal] = Field(
        None, ge=0, max_digits=12, decimal_places=2
    )
    justification: Optional[str] = Field(None, max_length=4000)

    @field_validator("justification")
    @classmethod
    def _blank_justification_is_none(cls, value: Optional[str]) -> Optional[str]:
        return _strip_or_none(value)


class BudgetRequestUpdate(BaseModel):
    """Change a draft or submitted request's amount or justification.

    Dumped with ``exclude_unset``: an omitted key leaves the field alone, and
    an explicit null (or a blank justification) clears it. Clearing is a
    draft's alone: the service refuses it on a submitted request, which the
    Treasurer is reading.
    """

    model_config = _REQUEST_CONFIG

    requested_amount: Optional[Decimal] = Field(
        None, ge=0, max_digits=12, decimal_places=2
    )
    justification: Optional[str] = Field(None, max_length=4000)

    @field_validator("justification")
    @classmethod
    def _blank_justification_is_none(cls, value: Optional[str]) -> Optional[str]:
        return _strip_or_none(value)


class BudgetRequestDecision(BaseModel):
    """The Treasurer's decision: approve as asked, adjust with a note, decline.

    ``adjust`` needs the amount approved and a note saying why; ``decline``
    needs a note. A blank note counts as none.
    """

    model_config = _REQUEST_CONFIG

    decision: str
    approved_amount: Optional[Decimal] = Field(
        None, ge=0, max_digits=12, decimal_places=2
    )
    decision_note: Optional[str] = Field(None, max_length=4000)

    _check_decision = field_validator("decision")(
        _enum_check(_BUDGET_REQUEST_DECISIONS, "decision")
    )

    @field_validator("decision_note")
    @classmethod
    def _blank_note_is_none(cls, value: Optional[str]) -> Optional[str]:
        return _strip_or_none(value)

    @model_validator(mode="after")
    def _decision_needs_what_it_needs(self):
        if self.decision == "adjust":
            if self.approved_amount is None:
                raise ValueError("An adjusted request needs the amount approved.")
            if not self.decision_note:
                raise ValueError("Say why the amount was adjusted.")
        if self.decision == "decline" and not self.decision_note:
            raise ValueError("Say why the request was declined.")
        return self


class BudgetRequestReview(BaseModel):
    """Senior leadership's change to a decided request's amount, with why."""

    model_config = _REQUEST_CONFIG

    amount: Decimal = Field(..., ge=0, max_digits=12, decimal_places=2)
    note: str = Field(..., max_length=4000)

    @field_validator("note")
    @classmethod
    def _note_required(cls, value: str) -> str:
        stripped = _strip_or_none(value)
        if not stripped:
            raise ValueError("Say why the amount was changed.")
        return stripped


class BudgetRequestResponse(UTCResponseBase):
    """One budget request, as the owner's and the Treasurer's screens show it.

    ``line_label`` is "Category · Station" (or the category alone).
    ``owner_position_*`` is the line's effective owner when the request is
    for an existing line, else the position named on the proposal.
    ``last_year_*`` are the ACTIVE year's figures for the same category and
    station — "this year" seen from the draft year being planned — and are
    null when there is no such line.
    """

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    fiscal_year_id: str
    fiscal_year_name: Optional[str] = None
    budget_id: Optional[str] = None
    category_id: Optional[str] = None
    category_name: Optional[str] = None
    station_id: Optional[str] = None
    station_name: Optional[str] = None
    line_label: str
    is_proposed_line: bool
    owner_position_id: Optional[str] = None
    owner_position_name: Optional[str] = None
    # Null only on a draft (owner decision, 2026-11-11).
    requested_amount: Optional[Decimal] = None
    approved_amount: Optional[Decimal] = None
    status: str
    justification: Optional[str] = None
    decision_note: Optional[str] = None
    submitted_by: Optional[str] = None
    submitted_by_name: Optional[str] = None
    submitted_at: Optional[datetime] = None
    decided_by: Optional[str] = None
    decided_by_name: Optional[str] = None
    decided_at: Optional[datetime] = None
    # Senior leadership's change during leadership review, if any; the line
    # holds this amount when it is set.
    review_amount: Optional[Decimal] = None
    review_note: Optional[str] = None
    reviewed_by: Optional[str] = None
    reviewed_by_name: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    last_year_fiscal_year_name: Optional[str] = None
    last_year_budgeted: Optional[Decimal] = None
    last_year_spent: Optional[Decimal] = None
    created_at: datetime
    updated_at: datetime


class MyBudgetRequestLineResponse(BaseModel):
    """A draft-year line the caller owns, with its request if there is one.

    ``request`` is the line's current (not declined) request, else its most
    recent declined one, else null.
    """

    model_config = _RESPONSE_CONFIG

    budget: BudgetResponse
    request: Optional[BudgetRequestResponse] = None
    last_year_fiscal_year_name: Optional[str] = None
    last_year_budgeted: Optional[Decimal] = None
    last_year_spent: Optional[Decimal] = None


class MyBudgetRequestLinesResponse(BaseModel):
    """Everything the owner's request screen needs for one draft year."""

    model_config = _RESPONSE_CONFIG

    fiscal_year: FiscalYearOptionResponse
    lines: list[MyBudgetRequestLineResponse]


# ============================================
# Approval Chain Schemas
# ============================================


class ApprovalChainStepCreate(BaseModel):
    """Create a step in an approval chain"""

    model_config = _REQUEST_CONFIG

    _check_step_type = field_validator("step_type")(
        _enum_check(_STEP_TYPES, "step_type")
    )
    _check_approver_type = field_validator("approver_type")(
        _enum_check(_APPROVER_TYPES, "approver_type")
    )

    step_order: int = Field(..., ge=1, le=INT32_MAX)
    name: str = Field(..., min_length=1, max_length=200)
    step_type: str = "approval"
    approver_type: Optional[str] = None
    approver_value: Optional[str] = Field(None, max_length=500)
    notification_emails: Optional[list[str]] = None
    email_template_id: Optional[str] = None
    allow_self_approval: bool = False
    auto_approve_under: Optional[Decimal] = Field(
        None, ge=0, max_digits=12, decimal_places=2
    )
    required: bool = True


class ApprovalChainStepOrder(BaseModel):
    """Every step of a chain, in the order requests should pass them"""

    model_config = _REQUEST_CONFIG

    step_ids: list[str] = Field(..., min_length=1, max_length=200)


class ApprovalChainStepUpdate(BaseModel):
    """Update a step in an approval chain"""

    model_config = _REQUEST_CONFIG

    _check_step_type = field_validator("step_type")(
        _enum_check(_STEP_TYPES, "step_type")
    )
    _check_approver_type = field_validator("approver_type")(
        _enum_check(_APPROVER_TYPES, "approver_type")
    )

    step_order: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    step_type: Optional[str] = None
    approver_type: Optional[str] = None
    approver_value: Optional[str] = Field(None, max_length=500)
    notification_emails: Optional[list[str]] = None
    email_template_id: Optional[str] = None
    allow_self_approval: Optional[bool] = None
    auto_approve_under: Optional[Decimal] = Field(
        None, ge=0, max_digits=12, decimal_places=2
    )
    required: Optional[bool] = None


class ApprovalChainStepResponse(UTCResponseBase):
    """Approval chain step response"""

    model_config = _RESPONSE_CONFIG

    id: str
    chain_id: str
    step_order: int
    name: str
    step_type: str
    approver_type: Optional[str] = None
    approver_value: Optional[str] = None
    notification_emails: Optional[list[str]] = None
    email_template_id: Optional[str] = None
    allow_self_approval: bool
    auto_approve_under: Optional[Decimal] = Field(None, decimal_places=2)
    required: bool
    created_at: datetime


def _require_ordered_range(
    min_amount: Optional[Decimal], max_amount: Optional[Decimal]
) -> None:
    """A chain's minimum cannot be above its maximum: no amount could fit it."""
    if min_amount is not None and max_amount is not None and min_amount > max_amount:
        raise ValueError("The minimum amount cannot be above the maximum amount")


class ApprovalChainCreate(BaseModel):
    """Create an approval chain"""

    model_config = _REQUEST_CONFIG

    _check_applies_to = field_validator("applies_to")(
        _enum_check(_APPLIES_TO, "applies_to")
    )

    name: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = None
    applies_to: str
    min_amount: Optional[Decimal] = Field(None, ge=0, max_digits=12, decimal_places=2)
    max_amount: Optional[Decimal] = Field(None, ge=0, max_digits=12, decimal_places=2)
    budget_category_id: Optional[str] = None
    is_default: bool = False
    steps: Optional[list[ApprovalChainStepCreate]] = None

    @model_validator(mode="after")
    def _check_range(self) -> "ApprovalChainCreate":
        _require_ordered_range(self.min_amount, self.max_amount)
        return self


class ApprovalChainUpdate(BaseModel):
    """Update an approval chain"""

    model_config = _REQUEST_CONFIG

    _check_applies_to = field_validator("applies_to")(
        _enum_check(_APPLIES_TO, "applies_to")
    )

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    applies_to: Optional[str] = None
    min_amount: Optional[Decimal] = Field(None, ge=0, max_digits=12, decimal_places=2)
    max_amount: Optional[Decimal] = Field(None, ge=0, max_digits=12, decimal_places=2)
    budget_category_id: Optional[str] = None
    is_default: Optional[bool] = None
    is_active: Optional[bool] = None

    @model_validator(mode="after")
    def _check_range(self) -> "ApprovalChainUpdate":
        _require_ordered_range(self.min_amount, self.max_amount)
        return self


class ApprovalRouteStepResponse(BaseModel):
    """One step a request would wait on, as its timeline would describe it."""

    model_config = _RESPONSE_CONFIG

    name: str
    step_order: int
    step_type: str
    # Who the step waits on; null on a notification step, which waits on
    # nobody.
    assignee_label: Optional[str] = None
    # The amount falls under the step's auto-approve limit.
    auto_approved: bool = False


class ApprovalRoutePreviewResponse(BaseModel):
    """Who a request would wait on if it were submitted now."""

    model_config = _RESPONSE_CONFIG

    chain_name: Optional[str] = None
    # No chain applies: a finance approver decides by hand.
    manual: bool
    steps: list[ApprovalRouteStepResponse] = []
    # At or over the department's dual-approval threshold.
    second_approver_required: bool = False


class ApprovalChainResponse(UTCResponseBase):
    """Approval chain response"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    name: str
    description: Optional[str] = None
    applies_to: str
    min_amount: Optional[Decimal] = Field(None, decimal_places=2)
    max_amount: Optional[Decimal] = Field(None, decimal_places=2)
    budget_category_id: Optional[str] = None
    is_default: bool
    is_active: bool
    created_by: str
    created_at: datetime
    updated_at: datetime
    steps: list[ApprovalChainStepResponse] = []


class ApprovalStepRecordResponse(UTCResponseBase):
    """Approval step record response"""

    model_config = _RESPONSE_CONFIG

    id: str
    chain_id: str
    step_id: str
    entity_type: str
    entity_id: str
    status: str
    assigned_to: Optional[str] = None
    acted_by: Optional[str] = None
    acted_at: Optional[datetime] = None
    notes: Optional[str] = None
    step_name: Optional[str] = None
    step_order: Optional[int] = None
    created_at: datetime
    # Filled by the request detail endpoints for the viewer, from
    # finance_approver_matching — the same rule approve/deny enforce — so a
    # detail page shows who a step waits on without re-deriving it.
    assignee_label: Optional[str] = None
    can_act: bool = False
    requires_override: bool = False
    # Why approving would refuse the viewer on separation of duties (their
    # own request, or a cash advance they raised for a member); Deny is still
    # theirs. FinanceService.approve_refusal.
    approve_refusal: Optional[str] = None


class ApprovalActionRequest(BaseModel):
    """Request to approve or deny a step"""

    model_config = _REQUEST_CONFIG

    notes: Optional[str] = None
    # Only an approvals admin (finance.configure_approvals) who is not the
    # step's named approver needs this; it is recorded in the audit log.
    override_reason: Optional[str] = Field(None, max_length=2000)
    # Approving an expense report with lines submitted after the department's
    # substantiation deadline needs this set: the approver has reviewed them.
    acknowledge_late_substantiation: bool = False

    @field_validator("override_reason")
    @classmethod
    def _blank_reason_is_none(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return value.strip() or None


class PendingApprovalResponse(UTCResponseBase):
    """Pending approval for the current user"""

    model_config = _RESPONSE_CONFIG

    step_record_id: str
    entity_type: str
    entity_id: str
    entity_title: str
    entity_amount: Decimal
    requester_name: str
    step_name: str
    step_order: int
    submitted_at: datetime
    approver_type: Optional[str] = None
    approver_value: Optional[str] = None
    assignee_label: str = "any finance approver"
    # True when the caller is the step's named approver. An approvals admin
    # also sees steps they are not named on, with requires_override=True: they
    # may act only by giving an override reason.
    can_act: bool = False
    requires_override: bool = False
    # The caller's own request, or a cash advance they raised. Listed only for
    # an approvals admin whose emailed step can be re-sent; both flags above
    # are then false, since they may not decide it.
    is_own_request: bool = False
    # Expense reports: lines submitted after the substantiation deadline. An
    # approval must acknowledge them (acknowledgeLateSubstantiation).
    late_line_count: int = 0
    # How far it would take its restricted funds past what they have left;
    # null when it fits or charges no fund.
    fund_shortfall: Optional[Decimal] = None
    # Grant overspend warnings while it is undecided or awaiting payment, and
    # after a payment writes the spend; never a refusal (GF-7,
    # app/services/grant_charges.py). Empty when it fits or charges no grant.
    grant_warnings: list[str] = Field(default_factory=list)
    # An "email" approver step's link: "sent" | "failed" | "expired" |
    # "not_sent" | "unknown" (emailed before send status was recorded); null
    # for every other step. The link itself is never returned.
    email_delivery: Optional[str] = None
    # When the last send was attempted; null when none was recorded.
    email_status_at: Optional[datetime] = None
    # Named back by a re-send, so a repeated one sends nothing.
    email_link_version: int = 0
    # The caller may re-send the link (an approvals admin, on an email step).
    can_resend_email: bool = False


class ApprovalEmailResendRequest(BaseModel):
    """Re-send an email approver's link"""

    model_config = _REQUEST_CONFIG

    # The emailLinkVersion the queue showed. A re-send naming a version the
    # step has already moved past sends nothing.
    link_version: int = Field(..., ge=0, le=1_000_000)


class ApprovalEmailResendResponse(UTCResponseBase):
    """The link's state after a re-send; never the link itself"""

    model_config = _RESPONSE_CONFIG

    step_record_id: str
    # False when the step had already moved past the named link version.
    resent: bool
    email_delivery: Optional[str] = None
    email_status_at: Optional[datetime] = None
    email_link_version: int


class ApproverCoverageResponse(UTCResponseBase):
    """One approval step, and whether anybody can act on it"""

    model_config = _RESPONSE_CONFIG

    chain_id: str
    chain_name: str
    chain_is_active: bool
    step_id: str
    step_name: str
    step_order: int
    approver_type: Optional[str] = None
    approver_value: Optional[str] = None
    assignee_label: str
    eligible_active_count: int
    # null | "no_value" | "not_found" | "no_active_members" | "invalid_email"
    problem: Optional[str] = None
    pending_request_count: int


class UnroutedApprovalResponse(UTCResponseBase):
    """A request waiting for approval that no approval chain applies to"""

    model_config = _RESPONSE_CONFIG

    entity_type: str
    entity_id: str
    entity_title: str
    entity_amount: Decimal
    requester_name: str
    submitted_at: datetime
    # Held for a second, different approver by the dual-approval threshold.
    awaiting_second_approval: bool = False
    first_approved_by: Optional[str] = None
    # Expense reports: lines submitted after the substantiation deadline, and
    # whether the report waits for an approver to acknowledge them.
    late_line_count: int = 0
    awaiting_late_acknowledgement: bool = False
    # How far it would take its restricted funds past what they have left;
    # null when it fits or charges no fund.
    fund_shortfall: Optional[Decimal] = None
    # Grant overspend warnings while it is undecided or awaiting payment, and
    # after a payment writes the spend; never a refusal (GF-7,
    # app/services/grant_charges.py). Empty when it fits or charges no grant.
    grant_warnings: list[str] = Field(default_factory=list)


# ============================================
# Board Reports
# ============================================


class BudgetVsActualRowResponse(BaseModel):
    """One budget line, through the report's date."""

    model_config = _RESPONSE_CONFIG

    budget_id: str
    category_name: str
    station_name: Optional[str] = None
    original_budget: Decimal
    # Confirmed amendments that had taken effect by the report's date.
    amendments: Decimal
    budget: Decimal
    # Payments dated through the report's date.
    spent: Decimal
    # Open commitments; reported only for a report run through today.
    committed: Optional[Decimal] = None
    remaining: Decimal
    percent_used: Optional[float] = None
    # Today's report only: the line's running total, and whether it disagrees
    # with the payments summed for ``spent``.
    running_spent: Optional[Decimal] = None
    running_spent_differs: bool = False


class BudgetVsActualTotalsResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    original_budget: Decimal
    amendments: Decimal
    budget: Decimal
    spent: Decimal
    committed: Optional[Decimal] = None
    remaining: Decimal


class BudgetVsActualReportResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    fiscal_year_id: str
    fiscal_year_name: str
    as_of: date
    includes_committed: bool
    rows: list[BudgetVsActualRowResponse]
    totals: BudgetVsActualTotalsResponse


class AmendmentLogRowResponse(UTCResponseBase):
    model_config = _RESPONSE_CONFIG

    amendment_id: str
    budget_id: str
    category_name: str
    station_name: Optional[str] = None
    amount: Decimal
    is_reversal: bool
    reason: str
    approved_by: str
    approved_on: date
    entered_by_name: Optional[str] = None
    entered_at: datetime
    status: str
    decided_by_name: Optional[str] = None
    decided_at: Optional[datetime] = None
    decision_note: Optional[str] = None


class AmendmentLogReportResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    fiscal_year_id: str
    fiscal_year_name: str
    rows: list[AmendmentLogRowResponse]
    # Net of the confirmed rows: what the amendments moved the year's budget by.
    confirmed_net: Decimal


class PaymentsRegisterRowResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    # The department's calendar day the money moved.
    paid_on: date
    # purchase_request, check_request, check_void, expense_report,
    # cash_advance or advance_return
    kind: str
    entity_id: str
    number: str
    payee: str
    description: str
    budget_line: Optional[str] = None
    check_number: Optional[str] = None
    # A void, and cash returned against an advance, are negative: they put
    # back what a check took out. A report accounting for a cash advance shows
    # only what was paid to the member beyond it.
    amount: Decimal


class PaymentsRegisterReportResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    start: date
    end: date
    rows: list[PaymentsRegisterRowResponse]
    total: Decimal


class FunctionalClassUpdate(BaseModel):
    """Set or clear one payment's functional classification (finance.manage)."""

    model_config = _REQUEST_CONFIG

    # Null clears the override, so the payment takes its category's again.
    functional_class: Optional[FunctionalClass]


class FunctionalExpenseCategoryResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    # Null: payments with no budget line.
    category_id: Optional[str] = None
    category_name: Optional[str] = None
    amount: Decimal


class FunctionalExpenseClassResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    # program, management_general or fundraising; null is unclassified.
    functional_class: Optional[str] = None
    categories: list[FunctionalExpenseCategoryResponse]
    total: Decimal


class FunctionalExpensesReportResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    start: date
    end: date
    classes: list[FunctionalExpenseClassResponse]
    total: Decimal


class FundBalanceResponse(BaseModel):
    """One restricted fund: what it has received, what is charged to it, and
    what it has left (app/services/restricted_funds.py)."""

    model_config = _RESPONSE_CONFIG

    campaign_id: str
    name: str
    purpose: Optional[str] = None
    # False once the campaign is deleted; its charges still count.
    active: bool = True
    received: Decimal
    spent: Decimal
    committed: Decimal
    # Submitted and not yet decided; not subtracted from available.
    awaiting_approval: Decimal
    available: Decimal


class FundBalancesReportResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    funds: list[FundBalanceResponse]
    received: Decimal
    spent: Decimal
    committed: Decimal
    awaiting_approval: Decimal
    available: Decimal


class FundOptionResponse(BaseModel):
    """A restricted fund a payment may be charged to, for the request forms."""

    model_config = _RESPONSE_CONFIG

    campaign_id: str
    name: str
    purpose: Optional[str] = None
    # None for a viewer who may not read the fund's figures
    # (``viewer_sees_fund_figures``); the form asks ``shortfall-check`` instead.
    available: Optional[Decimal] = None


class GrantChargeLineOptionResponse(BaseModel):
    """A grant budget line a payment may be charged to: its name only."""

    model_config = _RESPONSE_CONFIG

    id: str
    name: str
    category: str


class GrantChargeOptionResponse(BaseModel):
    """An open grant and its lines, for the request forms' picker. Names
    only: a requester has no grant permission, so no amounts or funder."""

    model_config = _RESPONSE_CONFIG

    grant_id: str
    grant_title: str
    lines: list[GrantChargeLineOptionResponse]


class ShortfallCheckRequest(BaseModel):
    """The amount a request form is about to charge a grant line or a
    restricted fund"""

    model_config = _REQUEST_CONFIG

    amount: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)


class ShortfallCheckResponse(BaseModel):
    """Whether the amount is more than the grant line or fund has left. A
    bare flag: a requester reads neither balance, so no figure is sent."""

    model_config = _RESPONSE_CONFIG

    short: bool


class CoverLineOptionResponse(BaseModel):
    """A department budget line that may cover a grant overrun, by name only"""

    model_config = _RESPONSE_CONFIG

    id: str
    name: str
    category_name: str


class GrantAccountsLineResponse(BaseModel):
    """A grant line's posting settings, for Finance's QuickBooks settings."""

    model_config = _RESPONSE_CONFIG

    id: str
    name: str
    category: str
    qb_account_name: Optional[str] = None
    qb_offset_account_name: Optional[str] = None
    functional_class: Optional[str] = None


class GrantAccountsGrantResponse(BaseModel):
    """A grant whose payments the export may carry, and its lines' posting
    settings. A treasurer may hold no fundraising permission, so this carries
    no amounts, funder or application details."""

    model_config = _RESPONSE_CONFIG

    grant_id: str
    grant_title: str
    status: str
    lines: list[GrantAccountsLineResponse]


class LateSubstantiationRowResponse(BaseModel):
    """One expense line reimbursed outside the accountable plan."""

    model_config = _RESPONSE_CONFIG

    # The department's calendar day the report was paid.
    paid_on: date
    report_id: str
    report_number: str
    member_name: str
    description: str
    budget_line: Optional[str] = None
    incurred_on: date
    # Null for a report submitted before submission was recorded.
    submitted_on: Optional[date] = None
    days_to_submit: Optional[int] = None
    amount: Decimal
    acknowledged_by_name: Optional[str] = None


class LateSubstantiationReportResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    start: date
    end: date
    rows: list[LateSubstantiationRowResponse]
    total: Decimal


class ExpenseSummaryMemberRowResponse(BaseModel):
    """One member's reimbursements in a period (from the payments register)."""

    model_config = _RESPONSE_CONFIG

    member_id: str
    member_name: str
    # Expense reports paid to the member in the period, and reimbursement
    # checks to them voided in it.
    report_count: int
    voided_checks: int = 0
    amount: Decimal


class ExpenseSummaryByMemberReportResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    start: date
    end: date
    rows: list[ExpenseSummaryMemberRowResponse]
    total: Decimal


class DuesDelinquencyRowResponse(BaseModel):
    """A member with dues overdue, under the dues screen's own rule."""

    model_config = _RESPONSE_CONFIG

    member_id: str
    member_name: str
    overdue_records: int
    # Amount due (late fees included) less what was paid, over the overdue
    # records.
    amount_overdue: Decimal
    late_fees: Decimal
    # The department's calendar day the oldest overdue record fell due, and
    # how many days ago that was.
    oldest_due: date
    days_overdue: int


class DuesDelinquencyReportResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    start: date
    end: date
    # Delinquency is as of today, the day the report was run.
    as_of: date
    expected: Decimal
    collected: Decimal
    waived: Decimal
    outstanding: Decimal
    members_overdue: int
    rows: list[DuesDelinquencyRowResponse]
    total_overdue: Decimal


class VendorPurchasesRowResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    # Null: requests with no vendor named.
    vendor: Optional[str] = None
    orders: int
    # Approved, ordered and received, at their estimate.
    open: Decimal
    # Paid (or bought by the member and reimbursed), at what was paid.
    paid: Decimal
    total: Decimal


class PurchasesByVendorReportResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    fiscal_year_id: str
    fiscal_year_name: str
    rows: list[VendorPurchasesRowResponse]
    total_open: Decimal
    total_paid: Decimal
    total: Decimal


class DualApprovalTypeThresholdResponse(BaseModel):
    """The dual-approval threshold in force for one request type."""

    model_config = _RESPONSE_CONFIG

    entity_type: str
    # None: off for this type.
    threshold: Optional[Decimal] = None
    # True when the type has no figure of its own and follows the
    # department's dual_approval_threshold.
    follows_default: bool = True


class FinanceSettingsResponse(BaseModel):
    """The finance rules the server applies (app/utils/finance_settings.py)."""

    model_config = _RESPONSE_CONFIG

    # None: off. Otherwise requests of this amount or more need two different
    # approvers. The department figure; dual_approval_thresholds says what
    # each request type actually uses.
    dual_approval_threshold: Optional[Decimal] = None
    dual_approval_thresholds: list[DualApprovalTypeThresholdResponse] = Field(
        default_factory=list
    )
    # The slug of the position whose holder must be one of the two approvers,
    # and its name; the name is None when no such position exists any more
    # (the rule then holds every large request until it is changed).
    second_approver_position: Optional[str] = None
    second_approver_position_name: Optional[str] = None
    # The accountable-plan deadline for expense reports: "off", "warn" or
    # "block", and the days allowed between incurring and submitting.
    substantiation_mode: str = "off"
    substantiation_days: int = 60
    # A payment charged to a restricted fund for more than it has left:
    # "off", "warn" or "block".
    fund_overspend_mode: str = "warn"
    # Dollars per mile a mileage line's trip log is priced at; None until the
    # department sets one, when trip logs are refused
    # (app/services/expense_mileage.py).
    mileage_rate: Optional[Decimal] = None
    # How a cash advance issued now has its return deadline worked out:
    # "fixed_date" or "periodic_statement" (app/services/cash_advances.py).
    advance_return_method: str = "fixed_date"


class ScreeningCostSettingsResponse(BaseModel):
    """The budget category medical screening costs are charged to.

    Both null until the finance office chooses one, or when the chosen one
    has since been deleted.
    """

    model_config = _RESPONSE_CONFIG

    budget_category_id: Optional[str] = None
    budget_category_name: Optional[str] = None


class ScreeningCostSettingsUpdate(BaseModel):
    """Choose the category; null clears the choice. The key is required."""

    model_config = _REQUEST_CONFIG

    budget_category_id: Optional[str] = Field(..., max_length=36)


class ScreeningCostMonthResponse(BaseModel):
    """Screening payments expected in one month: counts and amounts only."""

    model_config = _RESPONSE_CONFIG

    # "YYYY-MM", the month the clinic is expected to bill.
    month: str
    # The bill falls after the fiscal year ends (a visit late in the year
    # billed monthly or quarterly). A year ending mid-month gives that month
    # two rows, one each way.
    after_year_end: bool
    booked_count: int
    booked_amount: Decimal
    due_count: int
    due_amount: Decimal
    total: Decimal


class ScreeningCostRequirementResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    requirement_id: str
    name: str
    billing_cadence: str
    visits: int
    amount: Decimal


class ScreeningCostForecastResponse(BaseModel):
    """What screenings will cost from today to the end of a fiscal year
    (app/services/screening_cost_forecast.py). Totals only: no member, result
    or record reaches finance (owner decision 2026-12-16)."""

    model_config = _RESPONSE_CONFIG

    fiscal_year_id: str
    fiscal_year_name: str
    window_start: date
    window_end: date
    budget_category_id: Optional[str] = None
    budget_category_name: Optional[str] = None
    # The chosen category's budget lines in this year, summed; null when no
    # category is chosen.
    budgeted: Optional[Decimal] = None
    # Bills paid within the year; these are what the budget is set beside.
    booked_total: Decimal
    due_total: Decimal
    total: Decimal
    # Bills from visits late in the year that fall after it ends: listed in
    # the month rows, paid from (and counted in) the next year's report.
    after_year_end_total: Decimal
    # Expected visits nothing prices: an unpriced requirement, or a booking
    # linked to no requirement.
    unpriced_visits: int
    months: list[ScreeningCostMonthResponse]
    requirements: list[ScreeningCostRequirementResponse]


class ScreeningInvoiceBase(BaseModel):
    """A clinic's invoice for screening visits (owner decision 2026-12-18)."""

    model_config = _REQUEST_CONFIG

    vendor_name: str = Field(..., min_length=1, max_length=200)
    invoice_number: Optional[str] = Field(None, max_length=100)
    invoice_date: date
    amount: Decimal = Field(..., ge=0, max_digits=10, decimal_places=2)
    notes: Optional[str] = Field(None, max_length=2000)

    @field_validator("vendor_name", "invoice_number", "notes")
    @classmethod
    def _strip(cls, value: Optional[str]) -> Optional[str]:
        # A clinic typed with a trailing space is the same clinic, and the
        # invoice number is unique per clinic.
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class ScreeningInvoiceCreate(ScreeningInvoiceBase):
    @field_validator("vendor_name")
    @classmethod
    def _vendor_required(cls, value: Optional[str]) -> str:
        if not value:
            raise ValueError("Enter the clinic's name.")
        return value


class ScreeningInvoiceUpdate(BaseModel):
    """Change an invoice. An omitted field is left alone.

    ``status`` "paid" needs ``paid_on``, given here or already stored;
    "open" clears it.
    """

    model_config = _REQUEST_CONFIG

    vendor_name: Optional[str] = Field(None, min_length=1, max_length=200)
    invoice_number: Optional[str] = Field(None, max_length=100)
    invoice_date: Optional[date] = None
    amount: Optional[Decimal] = Field(None, ge=0, max_digits=10, decimal_places=2)
    notes: Optional[str] = Field(None, max_length=2000)
    status: Optional[Literal["open", "paid"]] = None
    paid_on: Optional[date] = None

    @field_validator("vendor_name", "invoice_number", "notes")
    @classmethod
    def _strip(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class ScreeningInvoiceChargesUpdate(BaseModel):
    """The whole set of visits the invoice covers, replacing the last one."""

    model_config = _REQUEST_CONFIG

    charge_ids: list[str] = Field(..., max_length=1000)

    @field_validator("charge_ids")
    @classmethod
    def _ids(cls, value: list[str]) -> list[str]:
        if any(len(i) > 36 or not i for i in value):
            raise ValueError("Each visit id must be a record id.")
        return list(dict.fromkeys(value))


class ScreeningVisitChargeResponse(BaseModel):
    """One screening visit as finance sees it: who, when and what it cost.

    Never the kind of screening or its outcome (owner decision 2026-12-18).
    """

    model_config = _RESPONSE_CONFIG

    id: str
    member_id: Optional[str] = None
    member_name: str
    visit_date: date
    cost: Optional[Decimal] = None
    paid_by: str
    invoice_id: Optional[str] = None


class ScreeningInvoiceResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    id: str
    vendor_name: str
    invoice_number: Optional[str] = None
    invoice_date: date
    amount: Decimal
    status: str
    paid_on: Optional[date] = None
    visit_count: int
    # The matched visits' costs summed; a visit with no cost counts as none.
    matched_total: Decimal
    # amount - matched_total: what the clinic billed beyond (or short of) the
    # visits marked as covered.
    difference: Decimal
    # Matched visits nothing prices yet, so the difference cannot be trusted.
    unpriced_visits: int
    created_at: Optional[UTCDateTime] = None


class ScreeningInvoiceDetailResponse(ScreeningInvoiceResponse):
    # Free text that may name a member or a finding: only in the detail,
    # whose read is audited, never in the list.
    notes: Optional[str] = None
    visits: list[ScreeningVisitChargeResponse]


class BudgetRequestReminderSettingsResponse(BaseModel):
    """The budget-request reminder schedule the scheduled task follows
    (app/utils/finance_settings.py, ``budget_request_reminders_in``)."""

    model_config = _RESPONSE_CONFIG

    # Days before the request deadline, most distant first; empty when the
    # department turned the reminder off.
    offsets_days: list[int]
    bell_notices: bool
    # True until the department chooses a schedule of its own (7 and 1).
    is_default: bool


class BudgetRequestReminderSettingsUpdate(BaseModel):
    """Set the reminder schedule. Every save sends both fields."""

    model_config = _REQUEST_CONFIG

    offsets_days: list[int] = Field(..., max_length=5)
    bell_notices: bool

    @field_validator("offsets_days")
    @classmethod
    def _days_in_range(cls, value: list[int]) -> list[int]:
        # 0 is the deadline day itself; 60 matches the longest window a
        # request period plausibly runs.
        if any(day < 0 or day > 60 for day in value):
            raise ValueError("Reminder days must be between 0 and 60")
        return value


class CoverApprovalActionRequest(BaseModel):
    """Approve using the cover line. ``reason`` is required only from an
    approvals administrator acting for the line's owner."""

    model_config = _REQUEST_CONFIG

    reason: Optional[str] = Field(None, max_length=5000)


class ManualDenyRequest(BaseModel):
    """Deny a request that has no approval steps. A reason is required."""

    model_config = _REQUEST_CONFIG

    reason: str = Field(..., min_length=1, max_length=5000)

    @field_validator("reason")
    @classmethod
    def _reason_not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("A reason is required to deny a request")
        return value


# ============================================
# Purchase Request Schemas
# ============================================


class CoverApprovalResponse(UTCResponseBase):
    """The cover line owner's decision on a grant overrun"""

    model_config = _RESPONSE_CONFIG

    id: str
    status: str
    entity_type: str
    entity_id: str
    cover_budget_id: str
    acted_by: Optional[str] = None
    acted_at: Optional[datetime] = None
    reason: Optional[str] = None
    overridden: bool = False
    # What the owner is asked to fund, on the pending list only: the
    # document's title, number, requester and its own amount. Never the
    # grant/cover split, which would tell the owner what the grant has left.
    entity_title: Optional[str] = None
    entity_number: Optional[str] = None
    # Null for a viewer without a grant-figure permission: the amount less the
    # cover share the owner's line later shows is what the grant had left.
    entity_amount: Optional[Decimal] = None
    requester_name: Optional[str] = None


class PurchaseRequestCreate(BaseModel):
    """Create a purchase request"""

    model_config = _REQUEST_CONFIG

    _check_priority = field_validator("priority")(_enum_check(_PRIORITIES, "priority"))

    fiscal_year_id: str
    budget_id: Optional[str] = None
    # A restricted fund (a fundraising campaign marked restricted) this
    # payment spends; app/services/restricted_funds.py.
    fund_campaign_id: Optional[str] = None
    # A grant budget line this payment spends, in place of a budget line or
    # fund (app/services/grant_charges.py).
    grant_budget_item_id: Optional[str] = None
    _check_charge_target = field_validator("grant_budget_item_id")(_one_charge_target)
    # A department budget line that covers what the grant line cannot pay
    # (docs/superpowers/specs/2026-12-20-grant-overrun-cover-design.md).
    cover_budget_id: Optional[str] = None
    _check_cover = field_validator("cover_budget_id")(_cover_needs_grant_line)
    title: str = Field(..., min_length=1, max_length=300)
    description: Optional[str] = None
    vendor: Optional[str] = Field(None, max_length=300)
    estimated_amount: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    priority: str = "medium"
    notes: Optional[str] = None
    apparatus_id: Optional[str] = None
    facility_id: Optional[str] = None


class PurchaseRequestUpdate(BaseModel):
    """Update a purchase request"""

    model_config = _REQUEST_CONFIG

    _check_priority = field_validator("priority")(_enum_check(_PRIORITIES, "priority"))

    # The edit form sends the year it shows; update_purchase_request checks
    # it is this department's and open, and that a cover line still fits.
    fiscal_year_id: Optional[str] = None
    budget_id: Optional[str] = None
    # A restricted fund (a fundraising campaign marked restricted) this
    # payment spends; app/services/restricted_funds.py.
    fund_campaign_id: Optional[str] = None
    # A grant budget line this payment spends, in place of a budget line or
    # fund (app/services/grant_charges.py).
    grant_budget_item_id: Optional[str] = None
    _check_charge_target = field_validator("grant_budget_item_id")(_one_charge_target)
    # A department budget line that covers what the grant line cannot pay
    # (docs/superpowers/specs/2026-12-20-grant-overrun-cover-design.md).
    cover_budget_id: Optional[str] = None
    _check_cover = field_validator("cover_budget_id")(_cover_beside_no_other_target)
    title: Optional[str] = Field(None, min_length=1, max_length=300)
    description: Optional[str] = None
    vendor: Optional[str] = Field(None, max_length=300)
    estimated_amount: Optional[Decimal] = Field(
        None, gt=0, max_digits=12, decimal_places=2
    )
    actual_amount: Optional[Decimal] = Field(
        None, gt=0, max_digits=12, decimal_places=2
    )
    priority: Optional[str] = None
    notes: Optional[str] = None
    receipt_url: Optional[str] = Field(None, max_length=500)
    apparatus_id: Optional[str] = None
    facility_id: Optional[str] = None

    # The link is rendered as an anchor; only an HTTP(S) one may be stored.
    _check_receipt_url = field_validator("receipt_url", mode="before")(
        validate_external_http_url
    )


class PurchaseRequestResponse(UTCResponseBase):
    """Purchase request response"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    request_number: str
    fiscal_year_id: str
    budget_id: Optional[str] = None
    # This payment's own classification, and the one it takes once its budget
    # category's is applied (detail responses; app/services/functional_expenses.py).
    functional_class: Optional[str] = None
    effective_functional_class: Optional[str] = None
    # The restricted fund this payment spends, and its name (detail
    # responses; app/services/restricted_funds.py).
    fund_campaign_id: Optional[str] = None
    fund_name: Optional[str] = None
    # The grant line this payment spends, the grant's name and the line's
    # (detail responses; app/services/grant_charges.py).
    grant_budget_item_id: Optional[str] = None
    grant_title: Optional[str] = None
    grant_line_name: Optional[str] = None
    # How far this payment would take its restricted funds past what they
    # have left, while it is not yet approved; null when it fits or charges
    # no fund (detail responses), and for a viewer who may not read a fund's
    # figures, who reads ``fund_overspent`` alone.
    fund_shortfall: Optional[Decimal] = None
    # Whether there is a shortfall, for every viewer (detail responses).
    fund_overspent: bool = False
    # Grant overspend warnings while it is undecided or awaiting payment, and
    # after a payment writes the spend; never a refusal (GF-7,
    # app/services/grant_charges.py). Empty when it fits or charges no grant.
    grant_warnings: list[str] = Field(default_factory=list)
    # The department line covering the grant shortfall and its name, the split
    # fixed at final approval, and the cover owner's decision (detail
    # responses). Portions are for viewers who may see grant figures only.
    cover_budget_id: Optional[str] = None
    cover_budget_name: Optional[str] = None
    grant_portion: Optional[Decimal] = None
    cover_portion: Optional[Decimal] = None
    cover_approval: Optional["CoverApprovalResponse"] = None
    requested_by: str
    title: str
    description: Optional[str] = None
    vendor: Optional[str] = None
    # Every amount is null, with ``amounts_withheld``, for a reader who sees
    # the request only as its cover line's owner (detail responses;
    # FinanceService.reads_only_as_cover_owner).
    estimated_amount: Optional[Decimal] = None
    actual_amount: Optional[Decimal] = None
    # The amount approved before a payment more than 10% over it sent the
    # request back for approval at estimated_amount.
    reapproval_from_amount: Optional[Decimal] = None
    # Once paid, what was paid less what was approved: positive when the
    # invoice came in over the estimate, negative under it. Null until paid,
    # and for a request paid before the amount was asked for (2026-11-06)
    # with none recorded.
    paid_difference: Optional[Decimal] = None
    status: str
    priority: str
    approved_by: Optional[str] = None
    approved_at: Optional[datetime] = None
    # A first approval held for a second approver by the dual-approval
    # threshold, and whether the request is waiting on that second approval
    # (set on detail responses, from FinanceService.is_awaiting_second_approval).
    first_approved_by: Optional[str] = None
    first_approved_at: Optional[datetime] = None
    awaiting_second_approval: bool = False
    # Detail responses: why approving would refuse the viewer on separation
    # of duties, or null (FinanceService.approve_refusal).
    approve_refusal: Optional[str] = None
    denial_reason: Optional[str] = None
    ordered_at: Optional[datetime] = None
    received_at: Optional[datetime] = None
    paid_at: Optional[datetime] = None
    qb_exported_at: Optional[datetime] = None
    notes: Optional[str] = None
    receipt_url: Optional[str] = None
    receipt_document_id: Optional[str] = None
    receipt_file_url: Optional[str] = None
    apparatus_id: Optional[str] = None
    facility_id: Optional[str] = None
    # The expense report claiming this purchase back for the requester, while
    # one does (app/services/finance_reimbursement.py; detail responses).
    reimbursement_report_id: Optional[str] = None
    reimbursement_report_number: Optional[str] = None
    reimbursement_report_status: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    approval_steps: list[ApprovalStepRecordResponse] = []
    amounts_withheld: bool = False

    # A link stored before input validation existed is withheld unless it is
    # HTTP(S), rather than handed to an href.
    _safe_receipt_url = field_validator("receipt_url", mode="before")(safe_external_url)

    @model_validator(mode="after")
    def _set_receipt_file_url(self):
        if self.receipt_document_id:
            self.receipt_file_url = (
                f"/api/v1/finance/purchase-requests/{self.id}/receipt"
            )
        return self

    @model_validator(mode="after")
    def _set_paid_difference(self):
        # Only a paid request's actual amount is what was paid: a draft's edit
        # form can also set the column, and that is nobody's payment.
        if (
            self.status == "paid"
            and self.actual_amount is not None
            and self.estimated_amount is not None
        ):
            self.paid_difference = self.actual_amount - self.estimated_amount
        return self


# ============================================
# Expense Report Schemas
# ============================================


class MileageTrip(BaseModel):
    """One trip on a mileage line's log (app/services/expense_mileage.py)."""

    model_config = _REQUEST_CONFIG

    trip_date: date
    from_location: str = Field(..., min_length=1, max_length=200)
    to_location: str = Field(..., min_length=1, max_length=200)
    purpose: str = Field(..., min_length=1, max_length=500)
    # Tenths of a mile, as an odometer or a map reads.
    miles: Decimal = Field(..., gt=0, le=1000, max_digits=5, decimal_places=1)

    @field_validator("from_location", "to_location", "purpose")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Each trip needs where it started, where it ended and why")
        return value

    def stored(self) -> dict:
        """The canonical stored shape (ExpenseLineItem.mileage_trips)."""
        return {
            "trip_date": self.trip_date.isoformat(),
            "from_location": self.from_location,
            "to_location": self.to_location,
            "purpose": self.purpose,
            "miles": str(self.miles.quantize(Decimal("0.1"))),
        }


def _stored_trips(trips: Optional[list[MileageTrip]]) -> Optional[list[dict]]:
    # Dumped in the stored shape, so the JSON column never receives a date or
    # a Decimal it cannot serialize, and every writer stores one shape.
    return None if trips is None else [trip.stored() for trip in trips]


class ExpenseLineItemCreate(BaseModel):
    """Create an expense line item"""

    model_config = _REQUEST_CONFIG

    # mode="before": the field is typed as the enum, so an after-validator
    # received an ExpenseType and handed back a plain lowercased str, which
    # the serializer then warned about on every dump. Normalizing first lets
    # the enum type coerce the result.
    _check_expense_type = field_validator("expense_type", mode="before")(
        _enum_check(_EXPENSE_TYPES, "expense_type")
    )

    budget_id: Optional[str] = None
    # A restricted fund (a fundraising campaign marked restricted) this
    # payment spends; app/services/restricted_funds.py.
    fund_campaign_id: Optional[str] = None
    # A grant budget line this payment spends, in place of a budget line or
    # fund (app/services/grant_charges.py).
    grant_budget_item_id: Optional[str] = None
    _check_charge_target = field_validator("grant_budget_item_id")(_one_charge_target)
    description: str = Field(..., min_length=1, max_length=500)
    # Required unless the line carries a trip log, whose amount and date the
    # server works out from the trips (app/services/expense_mileage.py); a
    # figure sent beside a log is replaced.
    amount: Optional[Decimal] = Field(None, gt=0, max_digits=12, decimal_places=2)
    date_incurred: Optional[datetime] = None
    # Typed as the enum so an unknown value is rejected with a 422 here rather
    # than reaching MySQL, where the column is an ENUM and the insert fails with
    # "Data truncated for column 'expense_type'" — surfaced to the client as a
    # bare 500 with nothing pointing at the offending field.
    expense_type: ExpenseType = ExpenseType.GENERAL
    receipt_url: Optional[str] = Field(None, max_length=500)
    merchant: Optional[str] = Field(None, max_length=300)
    # A mileage line's trips, in place of an uploaded log.
    mileage_trips: Optional[list[MileageTrip]] = Field(None, max_length=100)

    _check_receipt_url = field_validator("receipt_url", mode="before")(
        validate_external_http_url
    )

    @field_serializer("mileage_trips")
    def _dump_trips(self, trips: Optional[list[MileageTrip]]):
        return _stored_trips(trips)

    @model_validator(mode="after")
    def _log_only_on_mileage(self):
        # A line without a log still needs its amount and date; the service
        # checks that (FinanceService._price_trip_logs), where it knows
        # whether a log is in force.
        if self.mileage_trips and self.expense_type != ExpenseType.MILEAGE:
            raise ValueError("Only a mileage line can carry a trip log")
        return self


class ExpenseLineItemUpdate(BaseModel):
    """Edit a line on a draft expense report. Omitted fields are left alone;
    null clears an optional one (description, amount, date and type cannot be
    cleared)."""

    model_config = _REQUEST_CONFIG

    _check_expense_type = field_validator("expense_type", mode="before")(
        _enum_check(_EXPENSE_TYPES, "expense_type")
    )

    budget_id: Optional[str] = None
    fund_campaign_id: Optional[str] = None
    # A grant budget line this payment spends, in place of a budget line or
    # fund (app/services/grant_charges.py).
    grant_budget_item_id: Optional[str] = None
    _check_charge_target = field_validator("grant_budget_item_id")(_one_charge_target)
    description: Optional[str] = Field(None, min_length=1, max_length=500)
    amount: Optional[Decimal] = Field(None, gt=0, max_digits=12, decimal_places=2)
    date_incurred: Optional[datetime] = None
    expense_type: Optional[ExpenseType] = None
    merchant: Optional[str] = Field(None, max_length=300)
    # The whole log, replacing the stored one; null removes it (the line then
    # needs a receipt like any other). While a line has a log its amount and
    # date are worked out from it, so a figure sent beside one is replaced.
    mileage_trips: Optional[list[MileageTrip]] = Field(None, max_length=100)

    @field_serializer("mileage_trips")
    def _dump_trips(self, trips: Optional[list[MileageTrip]]):
        return _stored_trips(trips)


class MileageTripResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    trip_date: date
    from_location: str
    to_location: str
    purpose: str
    miles: Decimal


class ShareLineReceiptRequest(BaseModel):
    """Use the receipt already on another line of the same report."""

    model_config = _REQUEST_CONFIG

    from_item_id: str = Field(..., min_length=1, max_length=36)


class ExpenseLineItemResponse(UTCResponseBase):
    """Expense line item response"""

    model_config = _RESPONSE_CONFIG

    id: str
    expense_report_id: str
    budget_id: Optional[str] = None
    # The budget line's name as the request forms' picker shows it (detail
    # responses; FinanceService.list_budget_options).
    budget_label: Optional[str] = None
    description: str
    amount: Decimal
    date_incurred: datetime
    expense_type: str
    receipt_url: Optional[str] = None
    receipt_document_id: Optional[str] = None
    receipt_file_url: Optional[str] = None
    merchant: Optional[str] = None
    # Submitted after the department's substantiation deadline; decided at
    # submission.
    substantiated_late: bool = False
    # This payment's own classification, and the one it takes once its budget
    # category's is applied (detail responses; app/services/functional_expenses.py).
    functional_class: Optional[str] = None
    effective_functional_class: Optional[str] = None
    # The restricted fund this payment spends, and its name (detail
    # responses; app/services/restricted_funds.py).
    fund_campaign_id: Optional[str] = None
    fund_name: Optional[str] = None
    # The grant line this payment spends, the grant's name and the line's
    # (detail responses; app/services/grant_charges.py).
    grant_budget_item_id: Optional[str] = None
    grant_title: Optional[str] = None
    grant_line_name: Optional[str] = None
    # A mileage line's trip log, the rate it was priced at and its miles
    # (app/services/expense_mileage.py). A line with a log needs no receipt.
    mileage_trips: Optional[list[MileageTripResponse]] = None
    mileage_rate: Optional[Decimal] = None
    total_miles: Optional[Decimal] = None
    created_at: datetime

    _safe_receipt_url = field_validator("receipt_url", mode="before")(safe_external_url)

    @model_validator(mode="after")
    def _set_receipt_file_url(self):
        if self.receipt_document_id:
            self.receipt_file_url = (
                f"/api/v1/finance/expense-reports/{self.expense_report_id}"
                f"/items/{self.id}/receipt"
            )
        return self

    @model_validator(mode="after")
    def _set_total_miles(self):
        if self.mileage_trips:
            self.total_miles = sum(
                (trip.miles for trip in self.mileage_trips), Decimal("0")
            )
        return self


class ExpenseReportCreate(BaseModel):
    """Create an expense report"""

    model_config = _REQUEST_CONFIG

    fiscal_year_id: str
    title: str = Field(..., min_length=1, max_length=300)
    description: Optional[str] = None
    notes: Optional[str] = None
    # The member's own issued cash advance this report accounts for
    # (app/services/cash_advances.py).
    advance_id: Optional[str] = None
    line_items: Optional[list[ExpenseLineItemCreate]] = None


class ExpenseReportUpdate(BaseModel):
    """Update an expense report"""

    model_config = _REQUEST_CONFIG

    title: Optional[str] = Field(None, min_length=1, max_length=300)
    description: Optional[str] = None
    notes: Optional[str] = None
    # Null clears it; only while the report is a draft.
    advance_id: Optional[str] = None


class ExpenseReportResponse(UTCResponseBase):
    """Expense report response"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    report_number: str
    submitted_by: str
    fiscal_year_id: str
    title: str
    description: Optional[str] = None
    total_amount: Decimal
    status: str
    approved_by: Optional[str] = None
    approved_at: Optional[datetime] = None
    # A first approval held for a second approver by the dual-approval
    # threshold, and whether the request is waiting on that second approval
    # (set on detail responses, from FinanceService.is_awaiting_second_approval).
    first_approved_by: Optional[str] = None
    first_approved_at: Optional[datetime] = None
    awaiting_second_approval: bool = False
    # Detail responses: why approving would refuse the viewer on separation
    # of duties, or null (FinanceService.approve_refusal).
    approve_refusal: Optional[str] = None
    denial_reason: Optional[str] = None
    paid_at: Optional[datetime] = None
    payment_method: Optional[str] = None
    qb_exported_at: Optional[datetime] = None
    notes: Optional[str] = None
    # The cash advance this report accounts for, and how much of the report
    # it covers (set on submission); the rest is reimbursed.
    advance_id: Optional[str] = None
    advance_applied: Optional[Decimal] = None
    # When the member submitted it; null on reports submitted before this was
    # recorded.
    submitted_at: Optional[datetime] = None
    # The substantiation deadline: how many lines were submitted after it, who
    # first acknowledged them on approval, and whether the report is waiting
    # for that acknowledgement (set on detail responses).
    late_line_count: int = 0
    late_acknowledged_by: Optional[str] = None
    late_acknowledged_at: Optional[datetime] = None
    awaiting_late_acknowledgement: bool = False
    # When approval committed the lines to their budget lines; null before
    # approval, and for a report approved before 2026-11-06 or one claiming
    # back a purchase, which committed nothing of its own.
    budget_committed_at: Optional[datetime] = None
    # How far this payment would take its restricted funds past what they
    # have left, while it is not yet approved; null when it fits or charges
    # no fund (detail responses), and for a viewer who may not read a fund's
    # figures, who reads ``fund_overspent`` alone.
    fund_shortfall: Optional[Decimal] = None
    # Whether there is a shortfall, for every viewer (detail responses).
    fund_overspent: bool = False
    # Grant overspend warnings while it is undecided or awaiting payment, and
    # after a payment writes the spend; never a refusal (GF-7,
    # app/services/grant_charges.py). Empty when it fits or charges no grant.
    grant_warnings: list[str] = Field(default_factory=list)
    # The purchase request this report claims back, and the check paying the
    # member, while one does (app/services/finance_reimbursement.py; detail
    # responses). ``amount_owed`` is what a check would pay: the total less
    # what a cash advance already covered.
    purchase_request_id: Optional[str] = None
    purchase_request_number: Optional[str] = None
    reimbursement_check_id: Optional[str] = None
    reimbursement_check_number: Optional[str] = None
    reimbursement_check_status: Optional[str] = None
    amount_owed: Optional[Decimal] = None
    created_at: datetime
    updated_at: datetime
    line_items: list[ExpenseLineItemResponse] = []
    approval_steps: list[ApprovalStepRecordResponse] = []

    @model_validator(mode="after")
    def _count_late_lines(self):
        self.late_line_count = sum(
            1 for item in self.line_items if item.substantiated_late
        )
        return self


# ============================================
# Check Request Schemas
# ============================================


class CheckRequestCreate(BaseModel):
    """Create a check request"""

    model_config = _REQUEST_CONFIG

    fiscal_year_id: str
    budget_id: Optional[str] = None
    # A restricted fund (a fundraising campaign marked restricted) this
    # payment spends; app/services/restricted_funds.py.
    fund_campaign_id: Optional[str] = None
    # A grant budget line this payment spends, in place of a budget line or
    # fund (app/services/grant_charges.py).
    grant_budget_item_id: Optional[str] = None
    _check_charge_target = field_validator("grant_budget_item_id")(_one_charge_target)
    # A department budget line that covers what the grant line cannot pay
    # (docs/superpowers/specs/2026-12-20-grant-overrun-cover-design.md).
    cover_budget_id: Optional[str] = None
    _check_cover = field_validator("cover_budget_id")(_cover_needs_grant_line)
    # Cash advanced to the requester ahead of an expense; charges no budget
    # line or fund (app/services/cash_advances.py). Fixed at creation.
    is_advance: bool = False
    # A finance.manage holder raising a cash advance on a member's behalf:
    # the member who will hold it. Omitted, or the caller's own id: the
    # caller holds it.
    advance_holder_id: Optional[str] = Field(None, max_length=36)
    payee_name: str = Field(..., min_length=1, max_length=300)
    payee_address: Optional[str] = None
    amount: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    memo: Optional[str] = Field(None, max_length=500)
    purpose: Optional[str] = None
    notes: Optional[str] = None


class CheckRequestUpdate(BaseModel):
    """Update a check request"""

    model_config = _REQUEST_CONFIG

    budget_id: Optional[str] = None
    # A restricted fund (a fundraising campaign marked restricted) this
    # payment spends; app/services/restricted_funds.py.
    fund_campaign_id: Optional[str] = None
    # A grant budget line this payment spends, in place of a budget line or
    # fund (app/services/grant_charges.py).
    grant_budget_item_id: Optional[str] = None
    _check_charge_target = field_validator("grant_budget_item_id")(_one_charge_target)
    # A department budget line that covers what the grant line cannot pay
    # (docs/superpowers/specs/2026-12-20-grant-overrun-cover-design.md).
    cover_budget_id: Optional[str] = None
    _check_cover = field_validator("cover_budget_id")(_cover_beside_no_other_target)
    payee_name: Optional[str] = Field(None, min_length=1, max_length=300)
    payee_address: Optional[str] = None
    amount: Optional[Decimal] = Field(None, gt=0, max_digits=12, decimal_places=2)
    memo: Optional[str] = Field(None, max_length=500)
    purpose: Optional[str] = None
    notes: Optional[str] = None
    check_number: Optional[str] = Field(None, max_length=50)
    check_date: Optional[UTCDateTime] = None


class CheckRequestResponse(UTCResponseBase):
    """Check request response"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    request_number: str
    requested_by: str
    fiscal_year_id: str
    budget_id: Optional[str] = None
    # This payment's own classification, and the one it takes once its budget
    # category's is applied (detail responses; app/services/functional_expenses.py).
    functional_class: Optional[str] = None
    effective_functional_class: Optional[str] = None
    # The restricted fund this payment spends, and its name (detail
    # responses; app/services/restricted_funds.py).
    fund_campaign_id: Optional[str] = None
    fund_name: Optional[str] = None
    # The grant line this payment spends, the grant's name and the line's
    # (detail responses; app/services/grant_charges.py).
    grant_budget_item_id: Optional[str] = None
    grant_title: Optional[str] = None
    grant_line_name: Optional[str] = None
    # How far this payment would take its restricted funds past what they
    # have left, while it is not yet approved; null when it fits or charges
    # no fund (detail responses), and for a viewer who may not read a fund's
    # figures, who reads ``fund_overspent`` alone.
    fund_shortfall: Optional[Decimal] = None
    # Whether there is a shortfall, for every viewer (detail responses).
    fund_overspent: bool = False
    # Grant overspend warnings while it is undecided or awaiting payment, and
    # after a payment writes the spend; never a refusal (GF-7,
    # app/services/grant_charges.py). Empty when it fits or charges no grant.
    grant_warnings: list[str] = Field(default_factory=list)
    # The department line covering the grant shortfall and its name, the split
    # fixed at final approval, and the cover owner's decision (detail
    # responses). Portions are for viewers who may see grant figures only.
    cover_budget_id: Optional[str] = None
    cover_budget_name: Optional[str] = None
    grant_portion: Optional[Decimal] = None
    cover_portion: Optional[Decimal] = None
    cover_approval: Optional["CoverApprovalResponse"] = None
    is_advance: bool = False
    # The finance officer who raised this advance on behalf of the member in
    # requested_by; null when the member raised it.
    raised_by: Optional[str] = None
    # Detail responses, for an advance raised on a member's behalf: the
    # officer's and the member's names, for "Raised by ... for ...".
    raised_by_name: Optional[str] = None
    advance_holder_name: Optional[str] = None
    # Detail responses: whether the viewer may issue the check now -- holds
    # finance.manage, it is approved, and FinanceService.assert_may_issue (the
    # requester and raiser rule issue_check enforces) does not refuse them.
    # The receipt rule is reported separately, as receipt_required.
    can_issue: bool = False
    payee_name: str
    payee_address: Optional[str] = None
    # Null, with ``amounts_withheld``, for a reader who sees the request only
    # as its cover line's owner (detail responses;
    # FinanceService.reads_only_as_cover_owner).
    amount: Optional[Decimal] = None
    memo: Optional[str] = None
    purpose: Optional[str] = None
    status: str
    approved_by: Optional[str] = None
    approved_at: Optional[datetime] = None
    # A first approval held for a second approver by the dual-approval
    # threshold, and whether the request is waiting on that second approval
    # (set on detail responses, from FinanceService.is_awaiting_second_approval).
    first_approved_by: Optional[str] = None
    first_approved_at: Optional[datetime] = None
    awaiting_second_approval: bool = False
    # Detail responses: why approving would refuse the viewer on separation
    # of duties, or null (FinanceService.approve_refusal).
    approve_refusal: Optional[str] = None
    denial_reason: Optional[str] = None
    check_number: Optional[str] = None
    check_date: Optional[datetime] = None
    voided_at: Optional[datetime] = None
    qb_exported_at: Optional[datetime] = None
    # When the reversing entry for a void went to QuickBooks.
    qb_void_exported_at: Optional[datetime] = None
    # The expense report this check reimburses the member for; the number is
    # set on detail responses (app/services/finance_reimbursement.py).
    expense_report_id: Optional[str] = None
    expense_report_number: Optional[str] = None
    notes: Optional[str] = None
    # The invoice or bill the check pays, uploaded to Finance > Receipts.
    receipt_document_id: Optional[str] = None
    receipt_file_url: Optional[str] = None
    # Whether issuing the check waits on a receipt of its own
    # (check_request_needs_receipt, the rule issue_check enforces).
    receipt_required: bool = True
    created_at: datetime
    updated_at: datetime
    approval_steps: list[ApprovalStepRecordResponse] = []
    amounts_withheld: bool = False

    @model_validator(mode="after")
    def _set_receipt_fields(self):
        if self.receipt_document_id:
            self.receipt_file_url = f"/api/v1/finance/check-requests/{self.id}/receipt"
        self.receipt_required = check_request_needs_receipt(
            self.is_advance, self.expense_report_id
        )
        return self


class ReimbursementReportCreate(BaseModel):
    """Claim back an approved purchase the requester paid for themselves.

    Each field defaults to the purchase request's own: its actual amount
    (else its estimate), the day it was received or ordered, its vendor.
    """

    model_config = _REQUEST_CONFIG

    amount: Optional[Decimal] = Field(None, gt=0, max_digits=12, decimal_places=2)
    date_incurred: Optional[UTCDateTime] = None
    merchant: Optional[str] = Field(None, max_length=300)


class ReimbursementCheckCreate(BaseModel):
    """Pay an approved expense report by check, to the member who filed it."""

    model_config = _REQUEST_CONFIG

    payee_address: Optional[str] = Field(None, max_length=1000)
    memo: Optional[str] = Field(None, max_length=500)


# ============================================
# Dues Schemas
# ============================================


class DuesScheduleCreate(BaseModel):
    """Create a dues schedule"""

    model_config = _REQUEST_CONFIG

    _check_frequency = field_validator("frequency")(
        _enum_check(_DUES_FREQUENCIES, "frequency")
    )

    name: str = Field(..., min_length=1, max_length=200)
    amount: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    frequency: str
    due_date: UTCDateTime
    grace_period_days: int = Field(30, ge=0, le=INT32_MAX)
    late_fee_amount: Optional[Decimal] = Field(
        None, ge=0, max_digits=12, decimal_places=2
    )
    fiscal_year_id: Optional[str] = None
    applies_to_membership_types: Optional[list[str]] = None
    notes: Optional[str] = None
    # QuickBooks accounts for this schedule's payments; blank takes the
    # department's default.
    qb_income_account: Optional[str] = Field(None, max_length=200)
    qb_deposit_account: Optional[str] = Field(None, max_length=200)

    _blank_accounts = field_validator(
        "qb_income_account", "qb_deposit_account", mode="before"
    )(_strip_or_none)


class DuesScheduleUpdate(BaseModel):
    """Update a dues schedule"""

    model_config = _REQUEST_CONFIG

    _check_frequency = field_validator("frequency")(
        _enum_check(_DUES_FREQUENCIES, "frequency")
    )

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    amount: Optional[Decimal] = Field(None, gt=0, max_digits=12, decimal_places=2)
    frequency: Optional[str] = None
    due_date: Optional[UTCDateTime] = None
    grace_period_days: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    late_fee_amount: Optional[Decimal] = Field(
        None, ge=0, max_digits=12, decimal_places=2
    )
    fiscal_year_id: Optional[str] = None
    applies_to_membership_types: Optional[list[str]] = None
    is_active: Optional[bool] = None
    notes: Optional[str] = None
    # QuickBooks accounts for this schedule's payments; blank takes the
    # department's default.
    qb_income_account: Optional[str] = Field(None, max_length=200)
    qb_deposit_account: Optional[str] = Field(None, max_length=200)

    _blank_accounts = field_validator(
        "qb_income_account", "qb_deposit_account", mode="before"
    )(_strip_or_none)


class DuesScheduleResponse(UTCResponseBase):
    """Dues schedule response"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    name: str
    amount: Decimal
    frequency: str
    due_date: datetime
    grace_period_days: int
    late_fee_amount: Optional[Decimal] = Field(None, decimal_places=2)
    fiscal_year_id: Optional[str] = None
    applies_to_membership_types: Optional[list[str]] = None
    # Null on a schedule saved before 2026-11-01: its grace period, late fee,
    # fiscal year and membership types are stored but not applied until it is
    # next saved (app/services/dues_terms.py).
    terms_effective_at: Optional[datetime] = None
    is_active: bool
    notes: Optional[str] = None
    qb_income_account: Optional[str] = None
    qb_deposit_account: Optional[str] = None
    created_by: str
    created_at: datetime
    updated_at: datetime


class DuesPeriodResponse(UTCResponseBase):
    """A period a dues schedule can bill now"""

    model_config = _RESPONSE_CONFIG

    key: str
    label: str
    due_date: datetime
    members_billed: int
    # The one the billing dialog opens on.
    suggested: bool


class GenerateDuesRequest(BaseModel):
    """Which period to bill; the last one billed, or the first, when omitted"""

    model_config = _REQUEST_CONFIG

    period: Optional[str] = Field(None, max_length=10)


class GenerateDuesResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    generated: int
    # How many of those start exempt, carried over from the period before.
    exempt: int


class MemberDuesResponse(UTCResponseBase):
    """Member dues response"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    dues_schedule_id: str
    user_id: str
    billing_period: str
    amount_due: Decimal
    amount_paid: Decimal
    status: str
    due_date: datetime
    paid_date: Optional[datetime] = None
    payment_method: Optional[str] = None
    transaction_reference: Optional[str] = None
    late_fee_applied: Optional[Decimal] = None
    waived_by: Optional[str] = None
    waived_at: Optional[datetime] = None
    waive_reason: Optional[str] = None
    notes: Optional[str] = None
    # Set by the list endpoint only; a single-record write response omits it.
    member_name: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class DuesPaymentResponse(UTCResponseBase):
    """One payment in a member's dues ledger"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    member_dues_id: str
    amount: Decimal
    payment_method: Optional[str] = None
    transaction_reference: Optional[str] = None
    notes: Optional[str] = None
    # When a complete QuickBooks export carried this payment.
    qb_exported_at: Optional[datetime] = None
    received_at: datetime
    recorded_by: Optional[str] = None
    # Who recorded it, by name (owner decision 2026-11-01); null when their
    # account is gone. Set by the payment-history endpoint.
    recorded_by_name: Optional[str] = None
    # Set when the payment was taken back off the dues; it then counts toward
    # nothing.
    reversed_at: Optional[datetime] = None
    reversed_by_name: Optional[str] = None
    reversal_reason: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class MyDuesPaymentResponse(UTCResponseBase):
    """One payment on the member's own dues, as Finance › My Dues lists it."""

    model_config = _RESPONSE_CONFIG

    id: str
    amount: Decimal
    payment_method: Optional[str] = None
    received_at: datetime
    # A returned or refunded payment, and why; not in ``amount_paid``.
    reversed_at: Optional[datetime] = None
    reversal_reason: Optional[str] = None


class MyDuesResponse(UTCResponseBase):
    """One of the caller's own dues records (``GET /finance/my-dues``)."""

    model_config = _RESPONSE_CONFIG

    id: str
    schedule_name: str
    # Includes any late fee already charged (``late_fee_applied``).
    amount_due: Decimal
    amount_paid: Decimal
    # What is still owed; zero for paid, waived and exempt dues.
    balance: Decimal
    status: str
    due_date: datetime
    paid_date: Optional[datetime] = None
    late_fee_applied: Optional[Decimal] = None
    # A late fee not yet charged and the instant after which it will be, while
    # the schedule charges one and these dues still owe money.
    late_fee_amount: Optional[Decimal] = None
    late_fee_after: Optional[datetime] = None
    waive_reason: Optional[str] = None
    payments: list[MyDuesPaymentResponse] = []


class MemberDuesPayment(BaseModel):
    """Record a dues payment"""

    model_config = _REQUEST_CONFIG

    amount_paid: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    payment_method: Optional[str] = Field(None, max_length=50)
    transaction_reference: Optional[str] = Field(None, max_length=200)
    notes: Optional[str] = None
    # W66-3: the officer confirmed that what exceeds the balance is a donation.
    # Without it an overpayment is refused.
    excess_as_donation: bool = False


class DuesPaymentReverse(BaseModel):
    """Take a returned or refunded payment back off a member's dues"""

    model_config = ConfigDict(**_REQUEST_CONFIG, str_strip_whitespace=True)

    # Kept on the payment and shown to the member on My Dues.
    reason: str = Field(..., min_length=1, max_length=500)


class MemberDuesWaive(BaseModel):
    """Waive a member's dues"""

    model_config = _REQUEST_CONFIG

    reason: str = Field(..., min_length=1)


class MemberDuesUnwaive(BaseModel):
    """Reverse a waiver on a member's dues"""

    model_config = _REQUEST_CONFIG

    # Keep an explicit explanation in the request so reversals are deliberate.
    # It is handled transiently and must not be copied into the immutable audit
    # log because free text may contain sensitive personal information.
    reason: str = Field(..., min_length=1)


class MemberDuesExempt(BaseModel):
    """Mark a member's dues exempt"""

    model_config = ConfigDict(**_REQUEST_CONFIG, str_strip_whitespace=True)

    reason: str = Field(..., min_length=1)


class MemberDuesUnexempt(BaseModel):
    """Remove an exemption from a member's dues"""

    model_config = ConfigDict(**_REQUEST_CONFIG, str_strip_whitespace=True)

    # Handled as MemberDuesUnwaive.reason is: asked for, never stored.
    reason: str = Field(..., min_length=1)


class DuesSummaryResponse(BaseModel):
    """Aggregated dues collection summary"""

    model_config = _RESPONSE_CONFIG

    total_expected: Decimal
    total_collected: Decimal
    total_outstanding: Decimal
    total_waived: Decimal
    collection_rate: float
    members_paid: int
    members_overdue: int
    members_waived: int


# ============================================
# Export Schemas
# ============================================


class ExportMappingCreate(BaseModel):
    """Create an export mapping"""

    model_config = _REQUEST_CONFIG

    _check_mapping_type = field_validator("mapping_type")(
        _enum_check(_MAPPING_TYPES, "mapping_type")
    )

    internal_category: str = Field(..., min_length=1, max_length=200)
    qb_account_name: str = Field(..., min_length=1, max_length=200)
    qb_account_number: Optional[str] = Field(None, max_length=50)
    qb_offset_account_name: Optional[str] = Field(None, max_length=200)
    mapping_type: str


class ExportMappingUpdate(BaseModel):
    """Update an export mapping"""

    model_config = _REQUEST_CONFIG

    _check_mapping_type = field_validator("mapping_type")(
        _enum_check(_MAPPING_TYPES, "mapping_type")
    )

    internal_category: Optional[str] = Field(None, min_length=1, max_length=200)
    qb_account_name: Optional[str] = Field(None, min_length=1, max_length=200)
    qb_account_number: Optional[str] = Field(None, max_length=50)
    qb_offset_account_name: Optional[str] = Field(None, max_length=200)
    mapping_type: Optional[str] = None


class ExportMappingResponse(UTCResponseBase):
    """Export mapping response"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    internal_category: str
    qb_account_name: str
    qb_account_number: Optional[str] = None
    qb_offset_account_name: Optional[str] = None
    mapping_type: str
    created_at: datetime
    updated_at: datetime


class ExportReadinessCategoryResponse(UTCResponseBase):
    """What an export would post one budget category to."""

    model_config = _RESPONSE_CONFIG

    category_id: str
    category_name: str
    is_active: bool
    # ready, no_account, no_offset, duplicate_mappings, payable_receivable,
    # unsafe_account_name (starts with =, +, - or @) or not_in_chart
    status: str
    account_name: Optional[str] = None
    # category (its own qb_account_name), mapping, or parent (inherited)
    account_source: Optional[str] = None
    offset_account_name: Optional[str] = None
    # The ancestor category each account came from, when this one has none of
    # its own.
    account_inherited_from: Optional[str] = None
    offset_inherited_from: Optional[str] = None
    # With not_in_chart: which of the two the uploaded chart lacks.
    accounts_not_in_chart: list[str] = []
    mapping_ids: list[str]


class DuesScheduleExportResponse(UTCResponseBase):
    """What an export would post one dues schedule's payments to."""

    model_config = _RESPONSE_CONFIG

    schedule_id: str
    name: str
    is_active: bool
    # ready, no_income, no_deposit, payable_receivable, unsafe_account_name
    # or not_in_chart
    status: str
    income_account: Optional[str] = None
    # schedule (its own) or default (the department's)
    income_source: Optional[str] = None
    deposit_account: Optional[str] = None
    deposit_source: Optional[str] = None
    accounts_not_in_chart: list[str] = []


class DuesExportReadinessResponse(UTCResponseBase):
    model_config = _RESPONSE_CONFIG

    # False until the department names a dues account anywhere; until then
    # dues payments are left out of the export.
    enabled: bool = False
    default_income_account: Optional[str] = None
    default_deposit_account: Optional[str] = None
    schedules: list[DuesScheduleExportResponse] = []


class AdvanceExportReadinessResponse(UTCResponseBase):
    """Where cash advances post, and whether they can be exported."""

    model_config = _RESPONSE_CONFIG

    # ready, no_advances_account, no_cash_account, payable_receivable,
    # unsafe_account_name or not_in_chart
    status: str = "no_advances_account"
    # The asset account an advance is owed on, and the bank account it is
    # paid from and returned to.
    advances_account: Optional[str] = None
    cash_account: Optional[str] = None
    accounts_not_in_chart: list[str] = []


class ExportReadinessResponse(UTCResponseBase):
    """Export readiness for every budget category in the organization."""

    model_config = _RESPONSE_CONFIG

    categories: list[ExportReadinessCategoryResponse]
    unmatched_mapping_ids: list[str]
    dues: DuesExportReadinessResponse = DuesExportReadinessResponse()
    advances: AdvanceExportReadinessResponse = AdvanceExportReadinessResponse()
    # Whether account names are being checked against an uploaded chart.
    chart_uploaded: bool = False


class QuickBooksChartAccountResponse(UTCResponseBase):
    model_config = _RESPONSE_CONFIG

    name: str
    account_type: Optional[str] = None


class QuickBooksChartResponse(UTCResponseBase):
    """The QuickBooks chart of accounts the export checks names against."""

    model_config = _RESPONSE_CONFIG

    # None while no chart is on file, when names are not checked.
    uploaded_at: Optional[datetime] = None
    uploaded_by_name: Optional[str] = None
    accounts: list[QuickBooksChartAccountResponse] = []


class DuesDefaultAccountsUpdate(BaseModel):
    """The department's default QuickBooks accounts for dues payments; null or
    blank clears one."""

    model_config = _REQUEST_CONFIG

    income_account: Optional[str] = Field(..., max_length=200)
    deposit_account: Optional[str] = Field(..., max_length=200)


class AdvanceAccountsUpdate(BaseModel):
    """The QuickBooks accounts cash advances post to; null or blank clears
    one."""

    model_config = _REQUEST_CONFIG

    advances_account: Optional[str] = Field(..., max_length=200)
    cash_account: Optional[str] = Field(..., max_length=200)


# ============================================
# Cash Advance Schemas
# ============================================


class AdvanceSummaryResponse(UTCResponseBase):
    """An issued cash advance and what is left of it."""

    model_config = _RESPONSE_CONFIG

    id: str
    request_number: str
    member_id: str
    member_name: str
    amount: Decimal
    purpose: Optional[str] = None
    check_number: Optional[str] = None
    issued_at: Optional[datetime] = None
    # The last moment to account for or return it: 120 days after the check
    # (fixed_date), or through the 120th day after the first quarterly
    # statement (periodic_statement); app/services/cash_advances.py.
    due_at: Optional[datetime] = None
    return_method: str = "fixed_date"
    # The periodic method's first statement, a department-calendar date.
    first_statement_date: Optional[date] = None
    # The finance officer who raised it on the member's behalf, if one did.
    raised_by: Optional[str] = None
    # Covered by the member's submitted expense reports, and handed back.
    accounted: Decimal
    returned: Decimal
    outstanding: Decimal
    overdue: bool


class AdvancesReportResponse(UTCResponseBase):
    """Every cash advance not yet fully accounted for, oldest first."""

    model_config = _RESPONSE_CONFIG

    advances: list[AdvanceSummaryResponse]
    outstanding: Decimal
    overdue_outstanding: Decimal


class AdvanceReportResponse(UTCResponseBase):
    model_config = _RESPONSE_CONFIG

    id: str
    report_number: str
    title: str
    status: str
    total_amount: Decimal
    # How much of the report the advance covers; null until submitted.
    advance_applied: Optional[Decimal] = None
    submitted_at: Optional[datetime] = None


class AdvanceReturnResponse(UTCResponseBase):
    model_config = _RESPONSE_CONFIG

    id: str
    amount: Decimal
    returned_at: datetime
    payment_method: Optional[str] = None
    reference: Optional[str] = None
    notes: Optional[str] = None
    recorded_by: Optional[str] = None
    qb_exported_at: Optional[datetime] = None
    created_at: datetime


class AdvanceStatementResponse(UTCResponseBase):
    """One quarterly statement under the periodic method."""

    model_config = _RESPONSE_CONFIG

    statement_date: date
    # The last day to account for or return what it lists.
    due_date: date
    # What it listed and when it was emailed; null until it has been.
    outstanding: Optional[Decimal] = None
    emailed_at: Optional[datetime] = None
    # Dated after today on the department's calendar.
    upcoming: bool = False


class AdvanceDetailResponse(AdvanceSummaryResponse):
    raised_by_name: Optional[str] = None
    statements: list[AdvanceStatementResponse] = []
    reports: list[AdvanceReportResponse] = []
    returns: list[AdvanceReturnResponse] = []


class AdvanceHolderResponse(UTCResponseBase):
    """A member a cash advance can be raised for."""

    model_config = _RESPONSE_CONFIG

    id: str
    name: str
    # The name of record a check is made out to.
    legal_name: str


class AdvanceReturnCreate(BaseModel):
    """Unspent cash a member handed back against an advance."""

    model_config = _REQUEST_CONFIG

    amount: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    # Defaults to now.
    returned_at: Optional[UTCDateTime] = None
    payment_method: Optional[str] = Field(None, max_length=50)
    reference: Optional[str] = Field(None, max_length=200)
    notes: Optional[str] = Field(None, max_length=5000)

    @field_validator("payment_method", "reference", "notes")
    @classmethod
    def _blank_is_none(cls, value: Optional[str]) -> Optional[str]:
        return _strip_or_none(value)


MAX_SYNCHRONOUS_EXPORT_DAYS = 366
MAX_SYNCHRONOUS_EXPORT_RECORDS = 10_000


class ExportRequest(BaseModel):
    """Request to generate an export"""

    model_config = _REQUEST_CONFIG

    date_range_start: datetime
    date_range_end: datetime
    file_format: str = "csv"
    # Send again payments an earlier export already carried. Off, the export
    # leaves them out so overlapping periods do not import twice.
    include_exported: bool = False
    # Files confirmed as imported whose entries the Treasurer has since deleted
    # in QuickBooks. Resending payments any other imported file holds is
    # refused (409), naming the files to put here.
    deleted_export_ids: list[Annotated[str, Field(max_length=36)]] = Field(
        default_factory=list, max_length=1000
    )

    @field_validator("date_range_start", "date_range_end")
    @classmethod
    def _normalize_datetime(cls, v: datetime) -> datetime:
        # Pydantic v2 accepts both naive and timezone-aware ISO datetimes, but
        # comparing/subtracting the two forms raises TypeError -- a bare
        # Python exception the model validator below does not turn into a
        # 422 -- so a payload mixing them 500'd. Treat naive as UTC (the
        # project-wide wire convention), matching schemas/election.py's
        # _as_utc.
        if v.tzinfo is None:
            return v.replace(tzinfo=timezone.utc)
        return v

    @model_validator(mode="after")
    def validate_date_range(self):
        if self.date_range_end < self.date_range_start:
            raise ValueError("date_range_end must be on or after date_range_start")
        if (self.date_range_end - self.date_range_start).total_seconds() > (
            MAX_SYNCHRONOUS_EXPORT_DAYS * 24 * 60 * 60
        ):
            raise ValueError(
                "Synchronous exports support a maximum date span of "
                f"{MAX_SYNCHRONOUS_EXPORT_DAYS} days; narrow the date range"
            )
        if self.file_format != "csv":
            raise ValueError("Only csv synchronous exports are supported")
        return self


class ExportLogResponse(UTCResponseBase):
    """Export log response"""

    model_config = _RESPONSE_CONFIG

    id: str
    organization_id: str
    export_type: str
    date_range_start: datetime
    date_range_end: datetime
    record_count: int
    file_format: str
    exported_by: str
    exported_at: datetime
    exported_by_name: Optional[str] = None
    status: str
    error_message: Optional[str] = None
    completed_at: Optional[datetime] = None
    # When the Treasurer confirmed the file was imported into QuickBooks.
    imported_at: Optional[datetime] = None
    imported_by: Optional[str] = None
    imported_by_name: Optional[str] = None


# ============================================
# Dashboard Schemas
# ============================================


class FinanceDashboardResponse(BaseModel):
    """Finance dashboard overview"""

    model_config = _RESPONSE_CONFIG

    budget_health: BudgetSummaryResponse
    pending_approvals_count: int
    pending_purchase_requests: int
    pending_expense_reports: int
    pending_check_requests: int
    pending_reimbursement_requests: int = 0
    dues_collection_rate: float


# ============================================
# QuickBooks Online connection
# ============================================


class QuickBooksPostingCountsResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    queued: int = 0
    retrying: int = 0
    posted: int = 0
    failed: int = 0
    superseded: int = 0


class QuickBooksConnectionResponse(UTCResponseBase):
    """The department's QuickBooks Online connection, as the settings page
    shows it."""

    model_config = _RESPONSE_CONFIG

    # False while QBO_CLIENT_ID, QBO_CLIENT_SECRET or QBO_REDIRECT_URI is
    # blank on the server: nothing can connect and the CSV export is the way.
    configured: bool
    # The server's QBO_ENVIRONMENT (sandbox or production), when configured.
    environment: Optional[str] = None
    # disconnected, connected or reconnect_required.
    status: str
    connected_environment: Optional[str] = None
    environment_mismatch: bool = False
    realm_id: Optional[str] = None
    connected_at: Optional[datetime] = None
    connected_by_name: Optional[str] = None
    post_from: Optional[datetime] = None
    last_sync_at: Optional[datetime] = None
    last_error: Optional[str] = None
    counts: QuickBooksPostingCountsResponse


class QuickBooksConnectStartResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    authorization_url: str


class QuickBooksDisconnectResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    # False when Intuit did not confirm the revocation; the tokens are gone
    # here either way, and the app can be removed from QuickBooks' Apps page.
    revoked: bool


class QuickBooksPostFromUpdate(BaseModel):
    """The first day payments post live; earlier ones stay on the CSV export."""

    model_config = _REQUEST_CONFIG

    post_from: datetime


class QuickBooksSyncResponse(BaseModel):
    model_config = _RESPONSE_CONFIG

    queued: int = 0
    posted: int = 0
    failed: int = 0
    retrying: int = 0
    skipped: Optional[str] = None


class QuickBooksPostingResponse(UTCResponseBase):
    """One payment's posting to QuickBooks Online."""

    model_config = _RESPONSE_CONFIG

    id: str
    payment_type: str
    payment_id: str
    document_number: str
    # queued, retrying, posted, failed or superseded.
    status: str
    vendor_name: Optional[str] = None
    amount: Optional[Decimal] = None
    qb_purchase_id: Optional[str] = None
    attempts: int
    next_attempt_at: Optional[datetime] = None
    last_error: Optional[str] = None
    posted_at: Optional[datetime] = None
    created_at: datetime
