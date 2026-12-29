"""
Finance API Endpoints

Handles fiscal years, budgets, purchase requests, expense reports,
check requests, dues, approval chains, and QuickBooks export.
"""

import io
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Optional

from fastapi import (
    APIRouter,
    Depends,
    File,
    HTTPException,
    Query,
    Request,
    UploadFile,
)
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    PaginationParams,
    get_current_user,
    require_all_permissions,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.core.security_middleware import check_rate_limit
from app.core.utils import safe_error_detail
from app.models.document import DocumentFolder
from app.models.finance import (
    ApprovalEntityType,
    CheckRequest,
    CheckRequestStatus,
    ExpenseLineItem,
    ExpenseReportStatus,
    FiscalYearStatus,
    FunctionalClass,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.models.user import User
from app.schemas.finance import (
    AdvanceAccountsUpdate,
    AdvanceDetailResponse,
    AdvanceExportReadinessResponse,
    AdvanceHolderResponse,
    AdvanceReturnCreate,
    AdvanceReturnResponse,
    AdvancesReportResponse,
    AdvanceSummaryResponse,
    AmendmentLogReportResponse,
    ApprovalActionRequest,
    ApprovalChainCreate,
    ApprovalChainResponse,
    ApprovalChainStepCreate,
    ApprovalChainStepOrder,
    ApprovalChainStepResponse,
    ApprovalChainStepUpdate,
    ApprovalChainUpdate,
    ApprovalEmailResendRequest,
    ApprovalEmailResendResponse,
    ApprovalRoutePreviewResponse,
    ApprovalStepRecordResponse,
    ApproverCoverageResponse,
    BudgetAmendmentCreate,
    BudgetAmendmentCreatedResponse,
    BudgetAmendmentReject,
    BudgetAmendmentResponse,
    BudgetAmendmentReverse,
    BudgetCategoryChargeAccessUpdate,
    BudgetCategoryCreate,
    BudgetCategoryResponse,
    BudgetCategoryUpdate,
    BudgetCreate,
    BudgetOptionResponse,
    BudgetRequestCreate,
    BudgetRequestDecision,
    BudgetRequestProposalOptionsResponse,
    BudgetRequestReminderSettingsResponse,
    BudgetRequestReminderSettingsUpdate,
    BudgetRequestResponse,
    BudgetRequestReview,
    BudgetRequestUpdate,
    BudgetResponse,
    BudgetSummaryResponse,
    BudgetTransactionPageResponse,
    BudgetUpdate,
    BudgetVsActualReportResponse,
    ChargeAccessSettingsResponse,
    CheckRequestCreate,
    CheckRequestResponse,
    CheckRequestUpdate,
    CoverApprovalActionRequest,
    CoverApprovalResponse,
    CoverLineOptionResponse,
    DualApprovalTypeThresholdResponse,
    DuesDefaultAccountsUpdate,
    DuesDelinquencyReportResponse,
    DuesExportReadinessResponse,
    DuesPaymentResponse,
    DuesPaymentReverse,
    DuesPeriodResponse,
    DuesScheduleCreate,
    DuesScheduleResponse,
    DuesScheduleUpdate,
    DuesSummaryResponse,
    ExpenseLineItemCreate,
    ExpenseLineItemResponse,
    ExpenseLineItemUpdate,
    ExpenseReportCreate,
    ExpenseReportResponse,
    ExpenseReportUpdate,
    ExpenseSummaryByMemberReportResponse,
    ExportLogResponse,
    ExportMappingCreate,
    ExportMappingResponse,
    ExportMappingUpdate,
    ExportReadinessResponse,
    ExportRequest,
    FinanceDashboardResponse,
    FinanceNamedOptionResponse,
    FinanceSettingsResponse,
    FiscalYearAdoption,
    FiscalYearCreate,
    FiscalYearLock,
    FiscalYearOpenItemResponse,
    FiscalYearOptionResponse,
    FiscalYearResponse,
    FiscalYearStageChange,
    FiscalYearUpdate,
    FunctionalClassUpdate,
    FunctionalExpensesReportResponse,
    FundBalancesReportResponse,
    FundOptionResponse,
    GenerateDuesRequest,
    GenerateDuesResponse,
    GrantAccountsGrantResponse,
    GrantAccountsLineResponse,
    GrantChargeOptionResponse,
    LateSubstantiationReportResponse,
    ManualDenyRequest,
    MemberDuesExempt,
    MemberDuesPayment,
    MemberDuesResponse,
    MemberDuesUnexempt,
    MemberDuesUnwaive,
    MemberDuesWaive,
    MyBudgetRequestLinesResponse,
    MyBudgetResponse,
    MyBudgetsSummaryResponse,
    MyDuesResponse,
    PaymentsRegisterReportResponse,
    PendingApprovalResponse,
    PendingBudgetAmendmentResponse,
    PurchaseRequestCreate,
    PurchaseRequestResponse,
    PurchaseRequestUpdate,
    PurchasesByVendorReportResponse,
    QuickBooksChartResponse,
    ReimbursementCheckCreate,
    ReimbursementReportCreate,
    ScreeningCostForecastResponse,
    ScreeningCostSettingsResponse,
    ScreeningCostSettingsUpdate,
    ScreeningInvoiceChargesUpdate,
    ScreeningInvoiceCreate,
    ScreeningInvoiceDetailResponse,
    ScreeningInvoiceResponse,
    ScreeningInvoiceUpdate,
    ScreeningVisitChargeResponse,
    ShareLineReceiptRequest,
    ShortfallCheckRequest,
    ShortfallCheckResponse,
    StartFromLastYearResponse,
    UnroutedApprovalResponse,
)
from app.schemas.grant import GrantBudgetItemPostingUpdate
from app.services import module_documents
from app.services.documents_service import DocumentsService
from app.services.dues_terms import membership_type_options
from app.services.expense_mileage import load_mileage_rate
from app.services.expense_substantiation import incurred_day
from app.services.file_storage_service import PreparedUpload
from app.services.finance_approval_notifications import send_approval_notices
from app.services.finance_approver_matching import (
    ApproverDirectory,
    ApproverMismatchError,
    normalize_approver_type,
)
from app.services.finance_budget_change_notifications import (
    notify_amendment_pending,
    notify_leadership_change,
)
from app.services.finance_budget_ownership import (
    user_owns_any_budget,
    user_owns_budget,
)
from app.services.finance_budget_request_notifications import (
    notify_budget_adopted,
    notify_request_decided,
    notify_request_submitted,
    notify_requests_open,
    reminder_settings,
    set_reminder_settings,
)
from app.services.finance_budget_request_service import (
    BudgetRequestConflictError,
    BudgetRequestForbiddenError,
    BudgetRequestIncompleteError,
    FinanceBudgetRequestService,
)
from app.services.finance_report_service import (
    FinanceReportService,
    ReportNotFoundError,
)
from app.services.finance_service import (
    AmendmentAlreadyReversedError,
    AmendmentDecidedError,
    BudgetLimitExceededError,
    CoverReasonRequiredError,
    ExportInProgressError,
    FinanceEntityNotFoundError,
    FinanceService,
    ManualApprovalConflictError,
    ReimportConfirmationRequired,
    approval_email_delivery,
)
from app.services.functional_expenses import FunctionalClassifier
from app.services.grant_charges import (
    available_for,
    chargeable_grant_lines,
    get_line_in_org,
    grant_accounts,
    grant_line_names,
    line_posting,
)
from app.services.medical_screening_service import MedicalScreeningService
from app.services.my_dues import list_my_dues, recorder_names
from app.services.reimbursement_request_budget import (
    lines_for as reimbursement_lines_for,
)
from app.services.reimbursement_request_service import ReimbursementRequestService
from app.services.restricted_funds import (
    KIND_CHECK,
    KIND_EXPENSE,
    KIND_PURCHASE,
    charges_of,
    fund_balances,
    fund_names,
    shortfalls,
    viewer_sees_fund_figures,
)
from app.services.screening_cost_forecast import (
    chosen_category,
    screening_cost_forecast,
    set_chosen_category,
)
from app.services.screening_invoice_service import ScreeningInvoiceService
from app.services.separation_of_duties import SeparationOfDutiesError
from app.services.upload_scanning import reject_if_malicious
from app.utils import download_names
from app.utils.csv_export import SafeCsvWriter, for_excel
from app.utils.delete_outcome import set_delete_outcome
from app.utils.finance_settings import DUAL_APPROVAL_TYPES, load_finance_settings
from app.utils.grant_spending import viewer_sees_grant_figures, warnings_for_viewer
from app.utils.org_timezone import resolve_org_today, resolve_scheduling_timezone
from app.utils.quickbooks_chart import MAX_CHART_FILE_BYTES, parse_chart_of_accounts
from app.utils.upload_limits import read_upload_limited

router = APIRouter()

_SHORTFALL_CHECKS_PER_DAY = 10


# ============================================
# Who sees and acts on which requests
# ============================================
# ``finance.request`` is held by every member. It opens the requester's side of
# purchase requests, expense reports and check requests — raise, edit while
# editable, submit, withdraw a draft, and read — and only for records the
# caller raised. The OR-gates below therefore admit a baseline grant beside
# the officer ones on purpose; the ownership scoping in each handler is what
# keeps a member out of everybody else's requests (404, as if absent).


def _sees_all_requests(user: User) -> bool:
    """Org-wide read of purchase and check requests, as before finance.request."""
    return user_has_permission(user, "finance.view") or user_has_permission(
        user, "finance.manage"
    )


def _read_scope(user: User) -> Optional[str]:
    """``None`` for an org-wide reader, else the caller's id to confine reads."""
    return None if _sees_all_requests(user) else str(user.id)


def _requester_scope(user: User) -> Optional[str]:
    """``None`` when the caller may act on any request; else their own id.

    Only ``finance.manage`` acts on other members' requests. A
    ``finance.view`` holder reads the queue but, like any member, edits and
    submits only what they raised themselves.
    """
    return None if user_has_permission(user, "finance.manage") else str(user.id)


async def _authorize_budget_view(db: AsyncSession, user: User, budget_id: str) -> None:
    """Admit ``finance.view``, or the member who owns this budget line.

    A line's owner (the holder of its effective owner position, CLAUDE.md
    pitfall #29: ``user_owns_budget`` is the rule) reads that line — its
    detail, amendments and transactions — without the org-wide view grant.
    Anyone else is told the line does not exist (404), as #2991 does for
    another member's request, so the route is no oracle for which ids are
    real. Ownership opens reads only: every write stays behind
    ``finance.manage``.

    A body check rather than a dependency because it needs the line id, in
    the manner of the scheduling module's ``_authorize_shift_management``.
    """
    if user_has_permission(user, "finance.view"):
        return
    if await user_owns_budget(
        db, str(user.organization_id), str(user.id), str(budget_id)
    ):
        return
    raise HTTPException(status_code=404, detail="Budget not found")


# ============================================
# Fiscal Years
# ============================================


@router.get("/fiscal-years", response_model=list[FiscalYearResponse])
async def list_fiscal_years(
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    years = await service.list_fiscal_years(org_id, pagination)
    return await FinanceBudgetRequestService(db).fiscal_year_rows(years, org_id)


@router.get("/fiscal-years/options", response_model=list[FiscalYearOptionResponse])
async def list_fiscal_year_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.view", "finance.manage")
    ),
):
    """Draft, active and closing fiscal years (every year not yet locked),
    for the request forms' picker.

    **Requires permission: finance.request, finance.view or finance.manage**

    Id, name and status only. The full fiscal-year list stays behind
    the view grant, which is what the settings and budget pages use.
    """
    # Registered before `/fiscal-years/{fy_id}`: Starlette matches in
    # registration order, and the by-id route would otherwise capture
    # "options" as an id.
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    years = await service.list_fiscal_year_options(org_id)
    return await FinanceBudgetRequestService(db).fiscal_year_rows(years, org_id)


@router.post("/fiscal-years", response_model=FiscalYearResponse, status_code=201)
async def create_fiscal_year(
    data: FiscalYearCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        fy = await service.create_fiscal_year(
            org_id=str(current_user.organization_id),
            created_by=str(current_user.id),
            **data.model_dump(),
        )
        await log_audit_event(
            db=db,
            event_type="finance.fiscal_year_created",
            event_category="finance",
            severity="info",
            event_data={"name": data.name},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return await FinanceBudgetRequestService(db).fiscal_year_row(
            fy, str(current_user.organization_id)
        )
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/fiscal-years/{fy_id}", response_model=FiscalYearResponse)
async def get_fiscal_year(
    fy_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    fy = await service.get_fiscal_year(fy_id, org_id)
    if not fy:
        raise HTTPException(status_code=404, detail="Fiscal year not found")
    return await FinanceBudgetRequestService(db).fiscal_year_row(fy, org_id)


@router.put("/fiscal-years/{fy_id}", response_model=FiscalYearResponse)
async def update_fiscal_year(
    fy_id: str,
    data: FiscalYearUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Rename a fiscal year, move its dates, or set its request deadline.

    **Requires permission: finance.manage**

    ``requestDeadline`` (a date, or null to clear it) is accepted only while
    the year is a draft; owners' budget requests close after that day on the
    department's calendar. Setting or moving a deadline while requests are
    open emails the year's line owners; clearing one sends nothing.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    updates = data.model_dump(exclude_unset=True)
    try:
        before = await service.get_fiscal_year(fy_id, org_id)
        previous_deadline = before.request_deadline if before else None
        fy = await service.update_fiscal_year(fy_id, org_id, **updates)
        row = await FinanceBudgetRequestService(db).fiscal_year_row(fy, org_id)
        if "request_deadline" in updates:
            deadline = updates["request_deadline"]
            await log_audit_event(
                db=db,
                event_type="finance.fiscal_year_request_deadline_set",
                event_category="finance",
                severity="info",
                event_data={
                    "fiscal_year_id": fy_id,
                    "request_deadline": deadline.isoformat() if deadline else None,
                },
                user_id=str(current_user.id),
                username=current_user.username,
                organization_id=org_id,
            )
            if deadline is not None and deadline != previous_deadline:
                if row["requests_open"]:
                    await notify_requests_open(
                        db, org_id, fy_id, changed=previous_deadline is not None
                    )
        return row
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post("/fiscal-years/{fy_id}/adopt", response_model=FiscalYearResponse)
async def adopt_fiscal_year(
    fy_id: str,
    data: FiscalYearAdoption,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Record the board's adoption of a draft year's budget.

    **Requires permission: finance.manage**

    The year must be a draft in board review. The body carries the board's
    vote — ``adoptedOn`` (not in the future) and ``adoptionReference`` (the
    motion or minutes), with optional ``adoptionNotes``. The year stays a
    draft, in the ``adopted`` stage, until it is started with
    ``POST /fiscal-years/{id}/activate``. A year in another department is 404.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        fy = await service.adopt_fiscal_year(
            fy_id, org_id, recorded_by=str(current_user.id), **data.model_dump()
        )
        await log_audit_event(
            db=db,
            event_type="finance.budget_adopted",
            event_category="finance",
            severity="info",
            event_data={
                "fiscal_year_id": fy_id,
                # Always set by adopt_fiscal_year; the guard is for the type.
                "adopted_on": fy.adopted_on.isoformat() if fy.adopted_on else None,
                "adoption_reference": fy.adoption_reference,
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
        return await FinanceBudgetRequestService(db).fiscal_year_row(fy, org_id)
    except Exception as e:
        raise _budget_request_error(e)


@router.post("/fiscal-years/{fy_id}/activate", response_model=FiscalYearResponse)
async def activate_fiscal_year(
    fy_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Start a fiscal year: make it the active one.

    **Requires permission: finance.manage**

    A draft must have been adopted (``POST /fiscal-years/{id}/adopt``) and
    have reached its start date on the department's calendar; starting it
    emails each line owner their adopted lines. A year in its year-end close
    may be reopened; a locked year may not. Refused while another year is
    active — begin that year's close first. A year in another department is
    404.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        before = await service.get_fiscal_year(fy_id, org_id)
        starting = before is not None and before.status == FiscalYearStatus.DRAFT
        fy = await service.activate_fiscal_year(fy_id, org_id)
        await log_audit_event(
            db=db,
            event_type=(
                "finance.fiscal_year_started"
                if starting
                else "finance.fiscal_year_reopened"
            ),
            event_category="finance",
            severity="info",
            event_data={"fiscal_year_id": fy_id},
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
        if starting:
            await notify_budget_adopted(db, org_id, fy.id)
        return await FinanceBudgetRequestService(db).fiscal_year_row(fy, org_id)
    except Exception as e:
        raise _budget_request_error(e)


@router.post("/fiscal-years/{fy_id}/begin-close", response_model=FiscalYearResponse)
async def begin_fiscal_year_close(
    fy_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Begin the active year's year-end close.

    **Requires permission: finance.manage**

    Late requests are still taken against a closing year (owner decision
    2026-12-18), and each draws on the budget only once approved; what was
    already submitted can still be approved, paid, issued or cancelled, and
    amendments are still allowed. Lock it once nothing is open. A year in
    another department is 404.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        fy = await service.begin_year_end_close(fy_id, org_id)
        await log_audit_event(
            db=db,
            event_type="finance.fiscal_year_close_begun",
            event_category="finance",
            severity="info",
            event_data={"fiscal_year_id": fy_id},
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
        return await FinanceBudgetRequestService(db).fiscal_year_row(fy, org_id)
    except Exception as e:
        raise _budget_request_error(e)


@router.get(
    "/fiscal-years/{fy_id}/open-items",
    response_model=list[FiscalYearOpenItemResponse],
)
async def list_fiscal_year_open_items(
    fy_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """What still stops a year from locking.

    **Requires permission: finance.manage**

    Purchase requests, expense reports and check requests submitted but not
    yet decided, and approved ones not yet paid or issued (purchases also
    while ordered or received); reimbursement requests awaiting a decision;
    and pending budget amendments. Outstanding cash advances are listed too,
    with ``blocks_lock`` false. A year in another department is 404.
    """
    service = FinanceService(db)
    try:
        return await service.list_open_items(fy_id, str(current_user.organization_id))
    except Exception as e:
        raise _budget_request_error(e)


@router.post("/fiscal-years/{fy_id}/planning-stage", response_model=FiscalYearResponse)
async def set_fiscal_year_planning_stage(
    fy_id: str,
    data: FiscalYearStageChange,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Move a draft year's budget one planning stage forward or back.

    **Requires permission: finance.manage**

    ``requests`` (owners propose amounts) -> ``leadership_review`` (closed to
    owners; senior leadership adjusts decided amounts) -> ``board_review``
    (nothing changes; the board considers it). Adoption is activation. A
    year in another department is 404.
    """
    service = FinanceBudgetRequestService(db)
    org_id = str(current_user.organization_id)
    try:
        fy, previous = await service.set_planning_stage(fy_id, org_id, data.stage)
        await log_audit_event(
            db=db,
            event_type="finance.fiscal_year_stage_changed",
            event_category="finance",
            severity="info",
            event_data={
                "fiscal_year_id": fy_id,
                "from_stage": previous.value,
                "to_stage": data.stage,
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
        return await service.fiscal_year_row(fy, org_id)
    except Exception as e:
        raise _budget_request_error(e)


@router.post("/fiscal-years/{fy_id}/lock", response_model=FiscalYearResponse)
async def lock_fiscal_year(
    fy_id: str,
    data: FiscalYearLock,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Lock a reconciled year, with the Treasurer's sign-off.

    **Requires permission: finance.manage**

    Only a year in its year-end close, and only once nothing is open (see
    ``GET /fiscal-years/{id}/open-items``). ``notes`` — the reconciliation
    notes — are required and kept with the year, with who locked it and when.
    A locked year's records no longer change. A year in another department is
    404.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        fy = await service.lock_fiscal_year(
            fy_id, org_id, locked_by=str(current_user.id), notes=data.notes
        )
        await log_audit_event(
            db=db,
            event_type="finance.fiscal_year_locked",
            event_category="finance",
            severity="info",
            event_data={"fiscal_year_id": fy_id},
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
        return await FinanceBudgetRequestService(db).fiscal_year_row(fy, org_id)
    except Exception as e:
        raise _budget_request_error(e)


@router.post(
    "/fiscal-years/{draft_id}/start-from/{source_id}",
    response_model=StartFromLastYearResponse,
)
async def start_fiscal_year_from(
    draft_id: str,
    source_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Copy another fiscal year's budget lines into a draft year.

    **Requires permission: finance.manage**

    Each copied line keeps its category, station, its own owner position and
    notes, and starts at the source line's current budget, which the
    Treasurer then edits. Spent and committed start at zero; amendments are
    not copied. A category and station that already have a line in the draft
    are skipped, so a second run copies nothing. A line whose category has
    been retired is not copied. Only into a draft year that is not locked;
    either year in another department is 404.
    """
    service = FinanceBudgetRequestService(db)
    org_id = str(current_user.organization_id)
    try:
        result = await service.start_from(
            draft_id, source_id, org_id, str(current_user.id)
        )
        await log_audit_event(
            db=db,
            event_type="finance.fiscal_year_started_from",
            event_category="finance",
            severity="info",
            event_data={
                "fiscal_year_id": draft_id,
                "source_fiscal_year_id": source_id,
                "created": result["created"],
                "skipped": result["skipped"],
                "retired": result["retired"],
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
        return {
            "created": result["created"],
            "skipped": result["skipped"],
            "retired": result["retired"],
        }
    except FinanceEntityNotFoundError:
        raise HTTPException(status_code=404, detail="Fiscal year not found")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


# ============================================
# Budget Categories
# ============================================


@router.get("/budget-categories", response_model=list[BudgetCategoryResponse])
async def list_budget_categories(
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    service = FinanceService(db)
    return await service.list_budget_category_details(
        str(current_user.organization_id), pagination
    )


@router.post(
    "/budget-categories",
    response_model=BudgetCategoryResponse,
    status_code=201,
)
async def create_budget_category(
    data: BudgetCategoryCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        category = await service.create_budget_category(org_id, **data.model_dump())
        await _audit(
            db,
            current_user,
            "budget_category_created",
            category_id=category.id,
            name=category.name,
        )
        return await service.get_budget_category_detail(category.id, org_id)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.put("/budget-categories/{cat_id}", response_model=BudgetCategoryResponse)
async def update_budget_category(
    cat_id: str,
    data: BudgetCategoryUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        category = await service.update_budget_category(
            cat_id, org_id, **data.model_dump(exclude_unset=True)
        )
        await _audit(
            db,
            current_user,
            "budget_category_updated",
            category_id=category.id,
            fields=sorted(data.model_fields_set),
        )
        return await service.get_budget_category_detail(category.id, org_id)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.delete("/budget-categories/{cat_id}", status_code=204)
async def delete_budget_category(
    cat_id: str,
    response: Response,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Delete a budget category, or deactivate it while anything uses it.

    A category with budget lines (in any fiscal year), approval chains or
    budget requests is deactivated instead, so that history keeps it. The
    response stays 204 either way; ``X-Delete-Outcome`` says which happened.
    """
    service = FinanceService(db)
    try:
        deleted = await service.delete_budget_category(
            cat_id, str(current_user.organization_id)
        )
        await _audit(
            db,
            current_user,
            "budget_category_deleted" if deleted else "budget_category_deactivated",
            category_id=cat_id,
        )
        set_delete_outcome(response, deleted)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/charge-access", response_model=ChargeAccessSettingsResponse)
async def get_charge_access_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The categories the caller owns, for setting who may charge them.

    **Authentication required** — no permission: the categories are confined
    to those the caller owns or that sit beneath one they own
    (``app/services/finance_budget_access.py``), for the owner's own "My
    budgets" page. ``finance.manage`` sets every category's rule from the
    category settings instead, so it is not widened here. A member who owns
    none gets two empty lists rather than a 403, and no position names.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    categories = await service.list_charge_access_categories(
        org_id, str(current_user.id)
    )
    positions = await service.list_position_options(org_id) if categories else []
    return {"categories": categories, "positions": positions}


@router.put(
    "/budget-categories/{cat_id}/charge-access",
    response_model=BudgetCategoryResponse,
)
async def update_budget_category_charge_access(
    cat_id: str,
    data: BudgetCategoryChargeAccessUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Set who may charge a category's lines.

    **Authentication required** — ``finance.manage``, or a holder of an owner
    position on the category or on one above it (the Quartermaster sets up
    their own lines). Any other caller, and a category in another department,
    gets 404.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        category = await service.set_category_charge_access(
            cat_id,
            org_id,
            _requester_scope(current_user),
            data.charge_access,
            data.charge_position_ids,
        )
        await log_audit_event(
            db=db,
            event_type="finance.budget_category_charge_access_updated",
            event_category="finance",
            severity="info",
            event_data={
                "category_id": cat_id,
                "charge_access": (
                    data.charge_access.value if data.charge_access else None
                ),
                "charge_position_ids": data.charge_position_ids,
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
        return await service.get_budget_category_detail(category.id, org_id)
    except FinanceEntityNotFoundError:
        raise HTTPException(status_code=404, detail="Budget category not found")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


# ============================================
# Budget form options
# ============================================


@router.get("/position-options", response_model=list[FinanceNamedOptionResponse])
async def list_position_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """The department's positions, as the budget owner pickers offer them.

    **Requires permission: finance.manage**

    An id and a name and nothing else — not the position's permissions or
    members — because the Treasurer assigning an owner may not hold the
    position-administration grants ``/roles`` asks for.
    """
    service = FinanceService(db)
    return await service.list_position_options(str(current_user.organization_id))


@router.get("/station-options", response_model=list[FinanceNamedOptionResponse])
async def list_station_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """The department's facilities that are not archived, for the station picker.

    **Requires permission: finance.manage**

    An id and the name budget lines are labelled with, nothing more.
    """
    service = FinanceService(db)
    return await service.list_station_options(str(current_user.organization_id))


# ============================================
# Budgets
# ============================================


@router.get("/budgets", response_model=list[BudgetResponse])
async def list_budgets(
    fiscal_year_id: Optional[str] = Query(None),
    category_id: Optional[str] = Query(None),
    station_id: Optional[str] = Query(None),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    service = FinanceService(db)
    return await service.list_budget_details(
        str(current_user.organization_id),
        pagination,
        fiscal_year_id,
        category_id,
        station_id,
    )


@router.post("/budgets", response_model=BudgetResponse, status_code=201)
async def create_budget(
    data: BudgetCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        budget = await service.create_budget(
            org_id, str(current_user.id), **data.model_dump()
        )
        await _audit(
            db,
            current_user,
            "budget_created",
            budget_id=budget.id,
            amount=str(budget.amount_budgeted),
        )
        return await service.get_budget_detail(budget.id, org_id)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/budgets/summary", response_model=BudgetSummaryResponse)
async def get_budget_summary(
    fiscal_year_id: str = Query(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    # Registered before `/budgets/{budget_id}` on purpose: Starlette matches
    # routes in registration order, so a fixed-path route sharing a dynamic
    # route's prefix and segment count must come first or it is permanently
    # shadowed -- a GET here previously always matched
    # get_budget(budget_id="summary") instead and 404'd.
    service = FinanceService(db)
    try:
        return await service.get_budget_summary(
            str(current_user.organization_id), fiscal_year_id
        )
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/budgets/options", response_model=list[BudgetOptionResponse])
async def list_budget_options(
    fiscal_year_id: str = Query(...),
    reimbursement_type_id: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.view", "finance.manage")
    ),
):
    """The budget lines of one fiscal year, as the request forms offer them.

    **Requires permission: finance.request, finance.view or finance.manage**

    Each line is a label (its category, plus its station when it has one).
    The amount remaining is added only for ``finance.view`` / ``finance.manage``
    holders and for the owner of that line; every other member gets the label
    alone. The budget pages themselves stay behind the view grant.

    ``reimbursement_type_id`` keeps only the lines a request of that type
    may come out of: its budget category and the categories below it
    (``reimbursement_request_budget.lines_for``, which the request writes
    enforce too). A line under an inactive category stays in the list,
    flagged, as it does without the filter.
    """
    # Registered before `/budgets/{budget_id}` for the reason
    # get_budget_summary gives.
    org_id = str(current_user.organization_id)
    service = FinanceService(db)
    options = await service.list_budget_options(
        org_id,
        fiscal_year_id,
        charger_id=_requester_scope(current_user),
        amounts_for=str(current_user.id),
        sees_all_amounts=user_has_permission(current_user, "finance.view")
        or user_has_permission(current_user, "finance.manage"),
    )
    if not reimbursement_type_id:
        return options
    request_type = await ReimbursementRequestService(db).get_type(
        reimbursement_type_id, org_id
    )
    if request_type is None:
        raise HTTPException(status_code=404, detail="Request type not found")
    allowed = set(
        await reimbursement_lines_for(
            db,
            org_id,
            fiscal_year_id,
            request_type,
            charger_id=_requester_scope(current_user),
            include_inactive=True,
        )
    )
    return [option for option in options if str(option["id"]) in allowed]


@router.get("/my-budgets", response_model=list[MyBudgetResponse])
async def list_my_budgets(
    fiscal_year_id: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The budget lines the caller owns, in every fiscal year, newest first.

    **Authentication required** — no permission: the rows are confined to
    the lines whose effective owner position the caller holds
    (``owned_budgets_query``), so a member who owns nothing gets an empty
    list, not a 403. ``fiscal_year_id`` narrows it to one year.
    """
    service = FinanceService(db)
    return await service.list_my_budgets(
        str(current_user.organization_id), str(current_user.id), fiscal_year_id
    )


@router.get("/my-budgets/summary", response_model=MyBudgetsSummaryResponse)
async def get_my_budgets_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Whether the caller owns any budget line, for the Finance navigation.

    **Authentication required** — no permission; it answers only about the
    caller. ``LIMIT 1`` probes, so the navigation can ask it once per
    session instead of loading the lines. ``plansNextYear`` is whether the
    caller owns a line in a draft fiscal year or has a request for one — the
    "Next year's budget" entry's signal.
    """
    org_id = str(current_user.organization_id)
    user_id = str(current_user.id)
    return {
        "owns_any": await user_owns_any_budget(db, org_id, user_id),
        "plans_next_year": await FinanceBudgetRequestService(db).plans_next_year(
            org_id, user_id
        ),
    }


@router.get("/budgets/{budget_id}", response_model=BudgetResponse)
async def get_budget(
    budget_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """One budget line, with its station, owner and amendment totals.

    **Requires permission: finance.view** — or ownership of this line.

    The line's owner reads it without the view grant (``_authorize_budget_view``);
    anyone else, and a line in another department, is 404.
    """
    await _authorize_budget_view(db, current_user, budget_id)
    service = FinanceService(db)
    budget = await service.get_budget_detail(
        budget_id, str(current_user.organization_id)
    )
    if not budget:
        raise HTTPException(status_code=404, detail="Budget not found")
    return budget


@router.put("/budgets/{budget_id}", response_model=BudgetResponse)
async def update_budget(
    budget_id: str,
    data: BudgetUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        budget = await service.update_budget(
            budget_id, org_id, **data.model_dump(exclude_unset=True)
        )
        await _audit(
            db,
            current_user,
            "budget_updated",
            budget_id=budget.id,
            fields=sorted(data.model_fields_set),
        )
        return await service.get_budget_detail(budget.id, org_id)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


# ============================================
# Budget Amendments
# ============================================


@router.post(
    "/budgets/{budget_id}/amendments",
    response_model=BudgetAmendmentCreatedResponse,
    status_code=201,
)
async def add_budget_amendment(
    budget_id: str,
    data: BudgetAmendmentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Record extra money leadership approved for a budget line.

    **Requires permission: finance.manage**

    Entered ``pending``: the line's budget rises by ``amount`` only when
    another officer confirms it (``…/amendments/{id}/confirm``). Logs who
    approved it, when and why. Refused in a locked fiscal year; allowed in a
    draft, active or closed one. A line in another department is 404.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        amendment = await service.add_budget_amendment(
            budget_id, org_id, str(current_user.id), **data.model_dump()
        )
        await log_audit_event(
            db=db,
            event_type="finance.budget_amended",
            event_category="finance",
            severity="info",
            event_data={
                "budget_id": budget_id,
                "amendment_id": amendment.id,
                "amount": str(amendment.amount),
                "approved_by": amendment.approved_by,
                "approved_on": amendment.approved_on.isoformat(),
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
        await notify_amendment_pending(db, org_id, amendment.id, str(current_user.id))
        return {
            "amendment": service.amendment_detail(amendment, current_user),
            "budget": await service.get_budget_detail(budget_id, org_id),
        }
    except FinanceEntityNotFoundError:
        raise HTTPException(status_code=404, detail="Budget not found")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/budgets/{budget_id}/amendments/{amendment_id}/reverse",
    response_model=BudgetAmendmentCreatedResponse,
    status_code=201,
)
async def reverse_budget_amendment(
    budget_id: str,
    amendment_id: str,
    data: BudgetAmendmentReverse,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Correct a mistaken amendment with a reversing entry.

    **Requires permission: finance.manage**

    Records a new amendment for ``amount`` -- any part of the amendment, up
    to the whole; left out, the whole -- negated, with its own reason and
    approval, entered ``pending``: the line's budget drops by it only when
    another officer confirms it, and the officers who may confirm it are
    emailed. The original stays on record and the original budget is
    unchanged. Refused: an amount past the amendment's (400), an amendment
    already reversed
    or with a reversal pending (409), the reversal itself or an amendment not
    yet confirmed (400), a locked
    fiscal year (400), a future approval date (400), and a budget that would
    no longer cover what is spent and committed (409 "Insufficient available
    budget"). A line in another department, or an amendment not on this
    line, is 404.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        reversal = await service.reverse_budget_amendment(
            budget_id, amendment_id, org_id, str(current_user.id), **data.model_dump()
        )
        await log_audit_event(
            db=db,
            event_type="finance.budget_amendment_reversed",
            event_category="finance",
            severity="info",
            event_data={
                "budget_id": budget_id,
                "amendment_id": reversal.id,
                "reversed_amendment_id": amendment_id,
                "amount": str(reversal.amount),
                "approved_by": reversal.approved_by,
                "approved_on": reversal.approved_on.isoformat(),
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
        await notify_amendment_pending(db, org_id, reversal.id, str(current_user.id))
        return {
            "amendment": service.amendment_detail(reversal, current_user),
            "budget": await service.get_budget_detail(budget_id, org_id),
        }
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except (AmendmentAlreadyReversedError, BudgetLimitExceededError) as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


def _amendment_decision_error(e: Exception) -> HTTPException:
    if isinstance(e, FinanceEntityNotFoundError):
        return HTTPException(status_code=404, detail=str(e))
    if isinstance(e, (AmendmentDecidedError, BudgetLimitExceededError)):
        return HTTPException(status_code=409, detail=str(e))
    if isinstance(e, ValueError):
        return HTTPException(status_code=400, detail=safe_error_detail(e))
    return HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/budgets/{budget_id}/amendments/{amendment_id}/confirm",
    response_model=BudgetAmendmentCreatedResponse,
)
async def confirm_budget_amendment(
    budget_id: str,
    amendment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.budget_review", "finance.manage")
    ),
):
    """Confirm a pending amendment or reversal, which applies it to the line.

    **Requires permission: finance.budget_review or finance.manage**

    The second officer: never the member who entered it (400). Refused in a
    locked year (400); a reversal that would leave the line short of what is
    spent and committed, or an amendment already decided, is 409. A line in
    another department, or an amendment not on this line, is 404.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        amendment = await service.confirm_budget_amendment(
            budget_id, amendment_id, org_id, str(current_user.id)
        )
        await log_audit_event(
            db=db,
            event_type="finance.budget_amendment_confirmed",
            event_category="finance",
            severity="info",
            event_data={
                "budget_id": budget_id,
                "amendment_id": amendment.id,
                "amount": str(amendment.amount),
                "entered_by": amendment.created_by,
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
        rows = await service.list_budget_amendments(budget_id, org_id)
        return {
            "amendment": next(r for r in rows if r["id"] == amendment.id),
            "budget": await service.get_budget_detail(budget_id, org_id),
        }
    except Exception as e:
        raise _amendment_decision_error(e)


@router.post(
    "/budgets/{budget_id}/amendments/{amendment_id}/reject",
    response_model=BudgetAmendmentCreatedResponse,
)
async def reject_budget_amendment(
    budget_id: str,
    amendment_id: str,
    data: BudgetAmendmentReject,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.budget_review", "finance.manage")
    ),
):
    """Reject a pending amendment or reversal; the line does not move.

    **Requires permission: finance.budget_review or finance.manage**

    ``note`` (required) says why, and stays with the amendment. The member who
    entered it may reject it too -- that is withdrawing it. A rejected
    reversal frees its amendment to be reversed again. An amendment already
    decided is 409; a line in another department, or an amendment not on this
    line, is 404.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        amendment = await service.reject_budget_amendment(
            budget_id, amendment_id, org_id, str(current_user.id), note=data.note
        )
        await log_audit_event(
            db=db,
            event_type="finance.budget_amendment_rejected",
            event_category="finance",
            severity="info",
            event_data={
                "budget_id": budget_id,
                "amendment_id": amendment.id,
                "amount": str(amendment.amount),
                "entered_by": amendment.created_by,
                # The link is cleared on the row so the amendment can be
                # reversed again; the display reference keeps which it was.
                "reversed_amendment_id": amendment.reverses_amendment_ref,
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
        rows = await service.list_budget_amendments(budget_id, org_id)
        return {
            "amendment": next(r for r in rows if r["id"] == amendment.id),
            "budget": await service.get_budget_detail(budget_id, org_id),
        }
    except Exception as e:
        raise _amendment_decision_error(e)


@router.get(
    "/budget-amendments/pending",
    response_model=list[PendingBudgetAmendmentResponse],
)
async def list_pending_budget_amendments(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.budget_review", "finance.manage")
    ),
):
    """Every amendment and reversal awaiting confirmation, oldest first.

    **Requires permission: finance.budget_review or finance.manage** -- the
    confirm endpoint's gate, since this is the confirmer's queue (owner
    decision, 2026-11-01). Each row names its line and fiscal year, so a
    reviewer who cannot open the line still sees what they confirm. The
    caller's own entries are listed too: they may withdraw them.
    """
    return await FinanceService(db).list_pending_amendments(
        str(current_user.organization_id)
    )


@router.get(
    "/budgets/{budget_id}/amendments",
    response_model=list[BudgetAmendmentResponse],
)
async def list_budget_amendments(
    budget_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """A budget line's amendments, newest first, with who entered each.

    **Requires permission: finance.view** — or ownership of this line.

    The same gate as the line itself (``_authorize_budget_view``). A line in
    another department, or one the caller neither views nor owns, is 404.
    """
    await _authorize_budget_view(db, current_user, budget_id)
    service = FinanceService(db)
    try:
        return await service.list_budget_amendments(
            budget_id, str(current_user.organization_id)
        )
    except FinanceEntityNotFoundError:
        raise HTTPException(status_code=404, detail="Budget not found")


@router.get(
    "/budgets/{budget_id}/transactions",
    response_model=BudgetTransactionPageResponse,
)
async def list_budget_transactions(
    budget_id: str,
    limit: int = Query(25, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """What moved a budget line's spent and committed totals, newest first.

    **Requires permission: finance.view** — or ownership of this line.

    Approved, ordered, received and paid purchase requests, issued and voided
    check requests, expense-report line items charged to the line once their
    report is approved, and approved reimbursement requests still holding
    money, each with its requester's name and its effect (spent, encumbered,
    or none for a voided check); the service method lists the exact rules. Paginated with ``limit``/``offset``; ``total`` counts
    every row. Same gate as the line (``_authorize_budget_view``).
    """
    await _authorize_budget_view(db, current_user, budget_id)
    service = FinanceService(db)
    try:
        return await service.list_budget_transactions(
            budget_id, str(current_user.organization_id), limit, offset
        )
    except FinanceEntityNotFoundError:
        raise HTTPException(status_code=404, detail="Budget not found")


# ============================================
# Budget Requests (next year's amounts)
# ============================================
# Any signed-in member may call these; what they reach is decided by
# ownership (finance_budget_ownership, CLAUDE.md pitfall #29): the lines whose
# owner position they hold, and proposals for positions they hold.
# finance.manage sees and acts on every request and alone decides them. A
# request the caller may not see is 404, as #2991 does for another member's
# purchase request.


def _is_finance_manager(user: User) -> bool:
    return user_has_permission(user, "finance.manage")


def _sees_every_budget_request(user: User) -> bool:
    # Senior leadership reviews the whole draft budget, so it reads every
    # request; it changes them only through the review endpoint.
    return _is_finance_manager(user) or user_has_permission(
        user, "finance.budget_review"
    )


def _budget_request_error(e: Exception) -> HTTPException:
    if isinstance(e, FinanceEntityNotFoundError):
        return HTTPException(status_code=404, detail=str(e))
    if isinstance(e, BudgetRequestForbiddenError):
        return HTTPException(status_code=403, detail=str(e))
    if isinstance(e, BudgetRequestConflictError):
        return HTTPException(status_code=409, detail=str(e))
    if isinstance(e, BudgetRequestIncompleteError):
        # The validation handler's shape (main.py), so the form puts each
        # message on its field rather than in a toast.
        return HTTPException(
            status_code=422,
            detail=[
                {"field": field, "message": message}
                for field, message in e.fields.items()
            ],
        )
    if isinstance(e, BudgetLimitExceededError):
        return HTTPException(status_code=409, detail=str(e))
    if isinstance(e, ValueError):
        return HTTPException(status_code=400, detail=safe_error_detail(e))
    return HTTPException(status_code=500, detail=safe_error_detail(e))


def _amount_or_none(amount) -> Optional[str]:
    # A draft may have no amount yet; the audit records none rather than "None".
    return str(amount) if amount is not None else None


async def _audit_budget_request(
    db: AsyncSession, user: User, event_type: str, request, **extra
) -> None:
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="finance",
        severity="info",
        event_data={
            "budget_request_id": request.id,
            "fiscal_year_id": request.fiscal_year_id,
            "budget_id": request.budget_id,
            "status": getattr(request.status, "value", request.status),
            **extra,
        },
        user_id=str(user.id),
        username=user.username,
        organization_id=str(user.organization_id),
    )


@router.get("/budget-requests", response_model=list[BudgetRequestResponse])
async def list_budget_requests(
    fiscal_year_id: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Budget requests, newest first, optionally for one year or status.

    **Authentication required** — no permission: ``finance.manage`` and
    ``finance.budget_review`` see every request; anyone else sees requests
    for lines they own, proposals for positions they hold, and requests they
    submitted.
    """
    service = FinanceBudgetRequestService(db)
    try:
        return await service.list_requests(
            str(current_user.organization_id),
            str(current_user.id),
            _sees_every_budget_request(current_user),
            fiscal_year_id,
            status,
        )
    except Exception as e:
        raise _budget_request_error(e)


@router.get("/budget-requests/my-lines", response_model=MyBudgetRequestLinesResponse)
async def list_my_budget_request_lines(
    fiscal_year_id: str = Query(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The caller's budget lines in one fiscal year, each with its request.

    **Authentication required** — no permission: the lines are the ones whose
    effective owner position the caller holds. Also returns the year's
    deadline and whether requests are open, so the owner's screen needs one
    call. A year in another department is 404.
    """
    # Registered before `/budget-requests/{request_id}`, which would
    # otherwise capture "my-lines" as an id.
    service = FinanceBudgetRequestService(db)
    try:
        return await service.my_lines(
            fiscal_year_id, str(current_user.organization_id), str(current_user.id)
        )
    except FinanceEntityNotFoundError:
        raise HTTPException(status_code=404, detail="Fiscal year not found")


@router.get(
    "/budget-requests/proposal-options",
    response_model=BudgetRequestProposalOptionsResponse,
)
async def list_budget_request_proposal_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The choices for proposing a new budget line: positions, categories, stations.

    **Authentication required** — no permission: the positions are only the
    ones the caller holds (a proposal is made for one of them, and the API
    refuses any other), and a caller who holds no position gets three empty
    lists. Ids and names only.
    """
    # Registered before `/budget-requests/{request_id}` for the reason
    # list_my_budget_request_lines gives.
    return await FinanceBudgetRequestService(db).proposal_options(
        str(current_user.organization_id), str(current_user.id)
    )


@router.post("/budget-requests", response_model=BudgetRequestResponse, status_code=201)
async def create_budget_request(
    data: BudgetRequestCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Propose next year's amount for a budget line, as a draft.

    **Authentication required** — no permission: the caller must hold the
    line's owner position (``budgetId``), or the position a new line is
    proposed for (``categoryId``/``stationId`` with ``ownerPositionId``).
    ``finance.manage`` may create one on anyone's behalf. Only for a draft
    fiscal year, and for owners only until its request deadline. A second
    live request for the same line is 409.
    """
    service = FinanceBudgetRequestService(db)
    try:
        request = await service.create_request(
            str(current_user.organization_id),
            str(current_user.id),
            _is_finance_manager(current_user),
            **data.model_dump(),
        )
        await _audit_budget_request(
            db,
            current_user,
            "finance.budget_request_created",
            request,
            requested_amount=_amount_or_none(request.requested_amount),
        )
        return (await service.describe([request], str(current_user.organization_id)))[0]
    except Exception as e:
        raise _budget_request_error(e)


@router.get("/budget-requests/{request_id}", response_model=BudgetRequestResponse)
async def get_budget_request(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """One budget request.

    **Authentication required** — no permission: visible on the same terms as
    the list; any other request, and one in another department, is 404.
    """
    service = FinanceBudgetRequestService(db)
    try:
        return await service.get_request(
            request_id,
            str(current_user.organization_id),
            str(current_user.id),
            _sees_every_budget_request(current_user),
        )
    except Exception as e:
        raise _budget_request_error(e)


@router.put("/budget-requests/{request_id}", response_model=BudgetRequestResponse)
async def update_budget_request(
    request_id: str,
    data: BudgetRequestUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Change a draft or submitted request's amount or justification.

    **Authentication required** — no permission: the line's owner, while
    requests are open, or ``finance.manage`` while the year is a draft.
    """
    service = FinanceBudgetRequestService(db)
    org_id = str(current_user.organization_id)
    try:
        request = await service.update_request(
            request_id,
            org_id,
            str(current_user.id),
            _is_finance_manager(current_user),
            **data.model_dump(exclude_unset=True),
        )
        return (await service.describe([request], org_id))[0]
    except Exception as e:
        raise _budget_request_error(e)


@router.post(
    "/budget-requests/{request_id}/submit", response_model=BudgetRequestResponse
)
async def submit_budget_request(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Send a draft request to the Treasurer.

    **Authentication required** — no permission: the line's owner, while
    requests are open, or ``finance.manage``.
    """
    service = FinanceBudgetRequestService(db)
    org_id = str(current_user.organization_id)
    try:
        request = await service.submit_request(
            request_id, org_id, str(current_user.id), _is_finance_manager(current_user)
        )
        await _audit_budget_request(
            db,
            current_user,
            "finance.budget_request_submitted",
            request,
            requested_amount=_amount_or_none(request.requested_amount),
        )
        await notify_request_submitted(db, org_id, request.id, str(current_user.id))
        return (await service.describe([request], org_id))[0]
    except Exception as e:
        raise _budget_request_error(e)


@router.post(
    "/budget-requests/{request_id}/withdraw", response_model=BudgetRequestResponse
)
async def withdraw_budget_request(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Take a submitted request back to draft.

    **Authentication required** — no permission: the line's owner, while
    requests are open, or ``finance.manage``.
    """
    service = FinanceBudgetRequestService(db)
    org_id = str(current_user.organization_id)
    try:
        request = await service.withdraw_request(
            request_id, org_id, str(current_user.id), _is_finance_manager(current_user)
        )
        return (await service.describe([request], org_id))[0]
    except Exception as e:
        raise _budget_request_error(e)


@router.delete("/budget-requests/{request_id}", status_code=204)
async def delete_budget_request(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Delete a draft request.

    **Authentication required** — no permission: the line's owner, while
    requests are open, or ``finance.manage``. A submitted request is
    withdrawn first; a decided one stays as the record.
    """
    service = FinanceBudgetRequestService(db)
    try:
        await service.delete_request(
            request_id,
            str(current_user.organization_id),
            str(current_user.id),
            _is_finance_manager(current_user),
        )
    except Exception as e:
        raise _budget_request_error(e)


@router.post(
    "/budget-requests/{request_id}/decide", response_model=BudgetRequestResponse
)
async def decide_budget_request(
    request_id: str,
    data: BudgetRequestDecision,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Approve, adjust (with a note) or decline a submitted budget request.

    **Requires permission: finance.manage**

    Approving or adjusting writes the approved amount into the draft-year
    line, creating it first for a proposed new line. A decision can be
    changed while the year is still a draft and is final once it is active
    or locked. An amount below what the line has already spent or committed
    is 409.
    """
    service = FinanceBudgetRequestService(db)
    org_id = str(current_user.organization_id)
    try:
        request = await service.decide_request(
            request_id, org_id, str(current_user.id), **data.model_dump()
        )
        await _audit_budget_request(
            db,
            current_user,
            "finance.budget_request_decided",
            request,
            decision=data.decision,
            requested_amount=_amount_or_none(request.requested_amount),
            approved_amount=(
                str(request.approved_amount)
                if request.approved_amount is not None
                else None
            ),
        )
        await notify_request_decided(db, org_id, request.id, str(current_user.id))
        return (await service.describe([request], org_id))[0]
    except Exception as e:
        raise _budget_request_error(e)


@router.post(
    "/budget-requests/{request_id}/review", response_model=BudgetRequestResponse
)
async def review_budget_request(
    request_id: str,
    data: BudgetRequestReview,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.budget_review")),
):
    """Senior leadership changes a decided request's amount, with a note.

    **Requires permission: finance.budget_review**

    Only while the draft year is in leadership review, and only on a request
    the Treasurer approved or adjusted. The amount is written into the line
    and kept beside the Treasurer's decision. A reviewer may not review a
    request for a line they own or one they submitted (403). An amount below
    what the line has already spent or committed is 409.
    """
    service = FinanceBudgetRequestService(db)
    org_id = str(current_user.organization_id)
    try:
        # What the owner had before: an earlier review's amount, else the
        # Treasurer's. Read before the review overwrites it, so the email
        # goes out only when the owner's amount actually changes.
        previous = await service.owner_amount(request_id, org_id)
        request = await service.review_request(
            request_id,
            org_id,
            str(current_user.id),
            amount=data.amount,
            note=data.note,
        )
        await _audit_budget_request(
            db,
            current_user,
            "finance.budget_request_reviewed",
            request,
            approved_amount=(
                str(request.approved_amount)
                if request.approved_amount is not None
                else None
            ),
            review_amount=str(request.review_amount),
        )
        await notify_leadership_change(
            db,
            org_id,
            request.id,
            str(current_user.id),
            previous_amount=previous,
        )
        return (await service.describe([request], org_id))[0]
    except Exception as e:
        raise _budget_request_error(e)


# ============================================
# Approval Chains
# ============================================


@router.get("/approval-chains", response_model=list[ApprovalChainResponse])
async def list_approval_chains(
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    service = FinanceService(db)
    return await service.list_approval_chains(
        str(current_user.organization_id), pagination
    )


@router.post(
    "/approval-chains",
    response_model=ApprovalChainResponse,
    status_code=201,
)
async def create_approval_chain(
    data: ApprovalChainCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.configure_approvals")),
):
    service = FinanceService(db)
    try:
        steps_data = None
        if data.steps:
            steps_data = [s.model_dump() for s in data.steps]
        chain_data = data.model_dump(exclude={"steps"})
        chain = await service.create_approval_chain(
            org_id=str(current_user.organization_id),
            created_by=str(current_user.id),
            steps=steps_data,
            **chain_data,
        )
        await log_audit_event(
            db=db,
            event_type="finance.approval_chain_created",
            event_category="finance",
            severity="info",
            event_data={"name": data.name},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return chain
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/approval-chains/preview", response_model=ApprovalChainResponse)
async def preview_approval_chain(
    entity_type: str = Query(...),
    amount: Decimal = Query(..., decimal_places=2),
    category_id: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    # Registered before `/approval-chains/{chain_id}` on purpose: Starlette
    # matches routes in registration order, so a fixed-path route sharing a
    # dynamic route's prefix and segment count must come first or it is
    # permanently shadowed -- a GET here previously always matched
    # get_approval_chain(chain_id="preview") instead and 404'd.
    service = FinanceService(db)
    try:
        chain = await service.preview_approval_chain(
            str(current_user.organization_id),
            entity_type,
            amount,
            category_id,
        )
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))
    if not chain:
        raise HTTPException(
            status_code=404,
            detail="No matching approval chain found",
        )
    return chain


@router.get(
    "/approval-chains/route-preview", response_model=ApprovalRoutePreviewResponse
)
async def preview_request_route(
    entity_type: str = Query(...),
    amount: Decimal = Query(..., ge=0, max_digits=12, decimal_places=2),
    budget_id: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.view", "finance.manage")
    ),
):
    """
    Who a request would wait on if it were submitted now

    For the member raising a purchase request, expense report or check
    request: the chain it would go to, each step's approver as the request's
    own timeline would name them, which steps the amount auto-approves, and
    whether the dual-approval threshold applies. With no chain, a finance
    approver decides by hand. Unlike ``/approval-chains/preview`` it returns
    no approver configuration. Registered before ``/approval-chains/{chain_id}``
    for the reason given on that route.

    **Authentication required**
    **Requires permission: finance.request, finance.view or finance.manage**
    """
    service = FinanceService(db)
    try:
        return await service.preview_request_route(
            str(current_user.organization_id), entity_type, amount, budget_id
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get(
    "/approval-chains/approver-coverage",
    response_model=list[ApproverCoverageResponse],
)
async def get_approver_coverage(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.configure_approvals")),
):
    """
    Report every approval step and whether anybody can act on it

    Approve and deny are limited to a step's named approver, so a step naming
    a missing position, a departed member, an unknown permission or nobody
    active leaves its requests waiting. One row per approval step in the
    organization's chains, with the number of active members who match it,
    a ``problem`` code when nobody can, and how many requests are waiting on
    it now. Registered before ``/approval-chains/{chain_id}`` for the reason
    given on the preview route.

    **Authentication required**
    **Requires permission: finance.configure_approvals**
    """
    service = FinanceService(db)
    return await service.get_approver_coverage(str(current_user.organization_id))


@router.get("/approval-chains/{chain_id}", response_model=ApprovalChainResponse)
async def get_approval_chain(
    chain_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    service = FinanceService(db)
    chain = await service.get_approval_chain(
        chain_id, str(current_user.organization_id)
    )
    if not chain:
        raise HTTPException(status_code=404, detail="Approval chain not found")
    return chain


@router.put("/approval-chains/{chain_id}", response_model=ApprovalChainResponse)
async def update_approval_chain(
    chain_id: str,
    data: ApprovalChainUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.configure_approvals")),
):
    service = FinanceService(db)
    try:
        updates = data.model_dump(exclude_unset=True)
        chain = await service.update_approval_chain(
            chain_id,
            str(current_user.organization_id),
            **updates,
        )
        await log_audit_event(
            db=db,
            event_type="finance.approval_chain_updated",
            event_category="finance",
            severity="info",
            event_data={
                "chain_id": chain_id,
                "name": chain.name,
                "fields": sorted(updates),
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=str(current_user.organization_id),
        )
        return chain
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.delete("/approval-chains/{chain_id}", status_code=204)
async def delete_approval_chain(
    chain_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.configure_approvals")),
):
    service = FinanceService(db)
    try:
        name = await service.delete_approval_chain(
            chain_id, str(current_user.organization_id)
        )
        await log_audit_event(
            db=db,
            event_type="finance.approval_chain_deleted",
            event_category="finance",
            severity="info",
            event_data={"chain_id": chain_id, "name": name},
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=str(current_user.organization_id),
        )
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/approval-chains/{chain_id}/steps",
    response_model=ApprovalChainStepResponse,
    status_code=201,
)
async def add_chain_step(
    chain_id: str,
    data: ApprovalChainStepCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.configure_approvals")),
):
    service = FinanceService(db)
    try:
        step = await service.add_chain_step(
            chain_id,
            str(current_user.organization_id),
            **data.model_dump(),
        )
        await log_audit_event(
            db=db,
            event_type="finance.approval_chain_step_added",
            event_category="finance",
            severity="info",
            event_data={
                "chain_id": chain_id,
                "step_id": str(step.id),
                "name": step.name,
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=str(current_user.organization_id),
        )
        return step
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.put(
    "/approval-chains/{chain_id}/step-order",
    response_model=ApprovalChainResponse,
)
async def reorder_chain_steps(
    chain_id: str,
    data: ApprovalChainStepOrder,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.configure_approvals")),
):
    """Put a chain's approval steps in the order given, in one transaction.

    **Requires permission: finance.configure_approvals**

    ``step_ids`` names every step of the chain once; a list that no longer
    matches the chain is refused (400).
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        chain = await service.reorder_chain_steps(chain_id, org_id, data.step_ids)
        await log_audit_event(
            db=db,
            event_type="finance.approval_chain_steps_reordered",
            event_category="finance",
            severity="info",
            event_data={"chain_id": chain_id, "step_ids": data.step_ids},
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
        return chain
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.put(
    "/approval-chains/{chain_id}/steps/{step_id}",
    response_model=ApprovalChainStepResponse,
)
async def update_chain_step(
    chain_id: str,
    step_id: str,
    data: ApprovalChainStepUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.configure_approvals")),
):
    service = FinanceService(db)
    try:
        updates = data.model_dump(exclude_unset=True)
        step = await service.update_chain_step(
            step_id,
            chain_id,
            str(current_user.organization_id),
            **updates,
        )
        await log_audit_event(
            db=db,
            event_type="finance.approval_chain_step_updated",
            event_category="finance",
            severity="info",
            event_data={
                "chain_id": chain_id,
                "step_id": step_id,
                "name": step.name,
                "fields": sorted(updates),
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=str(current_user.organization_id),
        )
        return step
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.delete("/approval-chains/{chain_id}/steps/{step_id}", status_code=204)
async def delete_chain_step(
    chain_id: str,
    step_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.configure_approvals")),
):
    service = FinanceService(db)
    try:
        name = await service.delete_chain_step(
            step_id, chain_id, str(current_user.organization_id)
        )
        await log_audit_event(
            db=db,
            event_type="finance.approval_chain_step_deleted",
            event_category="finance",
            severity="info",
            event_data={"chain_id": chain_id, "step_id": step_id, "name": name},
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=str(current_user.organization_id),
        )
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


# ============================================
# Approvals
# ============================================


@router.get("/approvals/pending", response_model=list[PendingApprovalResponse])
async def get_pending_approvals(
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.approve")),
):
    service = FinanceService(db)
    return await service.get_pending_approvals(
        current_user,
        str(current_user.organization_id),
        skip=pagination.skip,
        limit=pagination.limit,
    )


# ============================================
# Board reports
# ============================================

_REPORT_FORMAT = Query("json", pattern="^(json|csv)$")


def _csv_download(rows: list[list], filename: str) -> Response:
    output = io.StringIO()
    SafeCsvWriter(output).writerows(rows)
    return Response(
        content=for_excel(output.getvalue()),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _report_error(e: Exception) -> HTTPException:
    if isinstance(e, ReportNotFoundError):
        return HTTPException(status_code=404, detail=str(e))
    if isinstance(e, ValueError):
        return HTTPException(status_code=400, detail=safe_error_detail(e))
    return HTTPException(status_code=500, detail=safe_error_detail(e))


def _amount_cell(value) -> Decimal | str:
    # A Decimal, not a formatted string: SafeCsvWriter escapes a string that
    # starts with "-", which would turn a void or an overspent line into text a
    # spreadsheet will not total. A number cannot carry a formula.
    if value is None:
        return ""
    return Decimal(value).quantize(Decimal("0.01"))


@router.get("/reports/budget-vs-actual", response_model=BudgetVsActualReportResponse)
async def budget_vs_actual_report(
    fiscal_year_id: str = Query(...),
    as_of: Optional[date] = Query(None),
    format: str = _REPORT_FORMAT,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    """Every budget line in a fiscal year, through a date.

    **Requires permission: finance.view**

    ``as_of`` is a calendar date on the department's calendar, today when
    omitted. The budget is the original plus the amendments confirmed by
    then; spent is the payments dated through it. Open commitments, and each
    line's running total, are reported only for today. ``format=csv``
    downloads the same rows. Another department's fiscal year is 404.
    """
    service = FinanceReportService(db)
    try:
        report = await service.budget_vs_actual(
            str(current_user.organization_id), fiscal_year_id, as_of
        )
    except Exception as e:
        raise _report_error(e)
    if format != "csv":
        return report
    header = [
        "Budget line",
        "Station",
        "Original budget",
        "Amendments",
        "Budget",
        "Spent",
        "Committed",
        "Remaining",
        "Percent used",
    ]
    rows: list[list[Any]] = [header]
    for row in report["rows"]:
        rows.append(
            [
                row["category_name"],
                row["station_name"] or "",
                _amount_cell(row["original_budget"]),
                _amount_cell(row["amendments"]),
                _amount_cell(row["budget"]),
                _amount_cell(row["spent"]),
                _amount_cell(row["committed"]),
                _amount_cell(row["remaining"]),
                (
                    ""
                    if row["percent_used"] is None
                    else Decimal(row["percent_used"]).quantize(Decimal("0.1"))
                ),
            ]
        )
    totals = report["totals"]
    rows.append(
        [
            "Total",
            "",
            _amount_cell(totals["original_budget"]),
            _amount_cell(totals["amendments"]),
            _amount_cell(totals["budget"]),
            _amount_cell(totals["spent"]),
            _amount_cell(totals["committed"]),
            _amount_cell(totals["remaining"]),
            "",
        ]
    )
    return _csv_download(
        rows,
        download_names.descriptive_filename(
            "budget-vs-actual",
            report["fiscal_year_name"],
            report["as_of"],
            extension=".csv",
        ),
    )


@router.get("/reports/amendment-log", response_model=AmendmentLogReportResponse)
async def amendment_log_report(
    fiscal_year_id: str = Query(...),
    format: str = _REPORT_FORMAT,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    """Every amendment entered against a fiscal year's budget lines.

    **Requires permission: finance.view**

    Oldest first, with pending and rejected ones, who approved, entered and
    decided each, and ``confirmedNet`` — what the confirmed ones moved the
    year's budget by. ``format=csv`` downloads the same rows. Another
    department's fiscal year is 404.
    """
    service = FinanceReportService(db)
    try:
        report = await service.amendment_log(
            str(current_user.organization_id), fiscal_year_id
        )
    except Exception as e:
        raise _report_error(e)
    if format != "csv":
        return report
    tz = await resolve_scheduling_timezone(db, str(current_user.organization_id))
    rows: list[list[Any]] = [
        [
            "Entered",
            "Budget line",
            "Station",
            "Amount",
            "Reversal",
            "Reason",
            "Approved by",
            "Approved on",
            "Entered by",
            "Status",
            "Decided by",
            "Decided",
            "Decision note",
        ]
    ]
    for row in report["rows"]:
        rows.append(
            [
                download_names.local_day(row["entered_at"], tz),
                row["category_name"],
                row["station_name"] or "",
                _amount_cell(row["amount"]),
                "yes" if row["is_reversal"] else "",
                row["reason"],
                row["approved_by"],
                row["approved_on"],
                row["entered_by_name"] or "",
                row["status"],
                row["decided_by_name"] or "",
                download_names.local_day(row["decided_at"], tz) or "",
                row["decision_note"] or "",
            ]
        )
    return _csv_download(
        rows,
        download_names.descriptive_filename(
            "amendment-log", report["fiscal_year_name"], extension=".csv"
        ),
    )


_REGISTER_KINDS = {
    "purchase_request": "Purchase request",
    "check_request": "Check",
    "check_void": "Check voided",
    "expense_report": "Expense report",
    "cash_advance": "Cash advance",
    "advance_return": "Advance returned",
}


@router.get("/reports/payments-register", response_model=PaymentsRegisterReportResponse)
async def payments_register_report(
    start: date = Query(...),
    end: date = Query(...),
    format: str = _REPORT_FORMAT,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    """Every payment made between two dates, inclusive.

    **Requires permission: finance.view**

    Paid purchase requests, issued checks, paid expense reports, and a
    negative row for each check voided in the period. Dates are on the
    department's calendar; a period longer than 366 days is 400. ``format=csv``
    downloads the same rows.
    """
    service = FinanceReportService(db)
    try:
        report = await service.payments_register(
            str(current_user.organization_id), start, end
        )
    except Exception as e:
        raise _report_error(e)
    if format != "csv":
        return report
    rows: list[list[Any]] = [
        [
            "Date",
            "Type",
            "Number",
            "Payee",
            "Description",
            "Budget line",
            "Check number",
            "Amount",
        ]
    ]
    for row in report["rows"]:
        rows.append(
            [
                row["paid_on"],
                _REGISTER_KINDS.get(row["kind"], row["kind"]),
                row["number"],
                row["payee"],
                row["description"],
                row["budget_line"] or "",
                row["check_number"] or "",
                _amount_cell(row["amount"]),
            ]
        )
    rows.append(["", "", "", "", "", "", "Total", _amount_cell(report["total"])])
    return _csv_download(
        rows,
        download_names.descriptive_filename(
            "payments-register", report["start"], report["end"], extension=".csv"
        ),
    )


@router.get(
    "/reports/late-substantiation", response_model=LateSubstantiationReportResponse
)
async def late_substantiation_report(
    start: date = Query(...),
    end: date = Query(...),
    format: str = _REPORT_FORMAT,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    """Expense lines paid in a period that were submitted too late.

    **Requires permission: finance.view**

    Every line on an expense report paid between the two dates (inclusive, on
    the department's calendar) that was submitted after the department's
    substantiation deadline: reimbursed outside the accountable plan. A period
    longer than 366 days is 400. ``format=csv`` downloads the same rows.
    """
    service = FinanceReportService(db)
    try:
        report = await service.late_substantiation(
            str(current_user.organization_id), start, end
        )
    except Exception as e:
        raise _report_error(e)
    if format != "csv":
        return report
    rows: list[list[Any]] = [
        [
            "Paid",
            "Report",
            "Member",
            "Description",
            "Budget line",
            "Incurred",
            "Submitted",
            "Days to submit",
            "Acknowledged by",
            "Amount",
        ]
    ]
    for row in report["rows"]:
        rows.append(
            [
                row["paid_on"],
                row["report_number"],
                row["member_name"],
                row["description"],
                row["budget_line"] or "",
                row["incurred_on"],
                row["submitted_on"] or "",
                "" if row["days_to_submit"] is None else row["days_to_submit"],
                row["acknowledged_by_name"] or "",
                _amount_cell(row["amount"]),
            ]
        )
    rows.append(
        ["", "", "", "", "", "", "", "", "Total", _amount_cell(report["total"])]
    )
    return _csv_download(
        rows,
        download_names.descriptive_filename(
            "outside-accountable-plan",
            report["start"],
            report["end"],
            extension=".csv",
        ),
    )


@router.get(
    "/reports/expense-summary-by-member",
    response_model=ExpenseSummaryByMemberReportResponse,
)
async def expense_summary_by_member_report(
    start: date = Query(...),
    end: date = Query(...),
    format: str = _REPORT_FORMAT,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    """What each member was reimbursed between two dates, inclusive.

    **Requires permission: finance.view**

    The payments register's reimbursements for the same period, totalled by
    the member who submitted each report, less reimbursement checks voided in
    it. A period longer than 366 days is 400. ``format=csv`` downloads the
    same rows.
    """
    service = FinanceReportService(db)
    try:
        report = await service.expense_summary_by_member(
            str(current_user.organization_id), start, end
        )
    except Exception as e:
        raise _report_error(e)
    if format != "csv":
        return report
    rows: list[list[Any]] = [["Member", "Reports paid", "Checks voided", "Reimbursed"]]
    for row in report["rows"]:
        rows.append(
            [
                row["member_name"],
                row["report_count"],
                row["voided_checks"],
                _amount_cell(row["amount"]),
            ]
        )
    rows.append(["Total", "", "", _amount_cell(report["total"])])
    return _csv_download(
        rows,
        download_names.descriptive_filename(
            "expenses-by-member", report["start"], report["end"], extension=".csv"
        ),
    )


@router.get("/reports/dues-delinquency", response_model=DuesDelinquencyReportResponse)
async def dues_delinquency_report(
    start: date = Query(...),
    end: date = Query(...),
    format: str = _REPORT_FORMAT,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    """Dues falling due between two dates, and the members behind on them.

    **Requires permission: finance.view**

    Collection totals for the dues due in the period, and each member with a
    record there that is overdue today, by the dues screen's own rule. A
    period longer than 366 days is 400. ``format=csv`` downloads the members.
    """
    service = FinanceReportService(db)
    try:
        report = await service.dues_delinquency(
            str(current_user.organization_id), start, end
        )
    except Exception as e:
        raise _report_error(e)
    if format != "csv":
        return report
    rows: list[list[Any]] = [
        [
            "Member",
            "Overdue records",
            "Oldest due",
            "Days overdue",
            "Late fees",
            "Amount overdue",
        ]
    ]
    for row in report["rows"]:
        rows.append(
            [
                row["member_name"],
                row["overdue_records"],
                row["oldest_due"],
                row["days_overdue"],
                _amount_cell(row["late_fees"]),
                _amount_cell(row["amount_overdue"]),
            ]
        )
    rows.append(["Total", "", "", "", "", _amount_cell(report["total_overdue"])])
    return _csv_download(
        rows,
        download_names.descriptive_filename(
            "dues-delinquency", report["start"], report["end"], extension=".csv"
        ),
    )


@router.get(
    "/reports/purchases-by-vendor", response_model=PurchasesByVendorReportResponse
)
async def purchases_by_vendor_report(
    fiscal_year_id: str = Query(...),
    format: str = _REPORT_FORMAT,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    """A fiscal year's approved and paid purchase requests, by vendor.

    **Requires permission: finance.view**

    Open (approved, ordered, received) at their estimate and paid at what
    was paid; vendors grouped ignoring case and spacing. ``format=csv``
    downloads the same rows. Another department's fiscal year is 404.
    """
    service = FinanceReportService(db)
    try:
        report = await service.purchases_by_vendor(
            str(current_user.organization_id), fiscal_year_id
        )
    except Exception as e:
        raise _report_error(e)
    if format != "csv":
        return report
    rows: list[list[Any]] = [["Vendor", "Requests", "Open", "Paid", "Total"]]
    for row in report["rows"]:
        rows.append(
            [
                row["vendor"] or "No vendor named",
                row["orders"],
                _amount_cell(row["open"]),
                _amount_cell(row["paid"]),
                _amount_cell(row["total"]),
            ]
        )
    rows.append(
        [
            "Total",
            "",
            _amount_cell(report["total_open"]),
            _amount_cell(report["total_paid"]),
            _amount_cell(report["total"]),
        ]
    )
    return _csv_download(
        rows,
        download_names.descriptive_filename(
            "purchases-by-vendor", report["fiscal_year_name"], extension=".csv"
        ),
    )


_FUNCTIONAL_CLASS_LABELS = {
    "program": "Program services",
    "management_general": "Management & general",
    "fundraising": "Fundraising",
    None: "Unclassified",
}


@router.get(
    "/reports/functional-expenses", response_model=FunctionalExpensesReportResponse
)
async def functional_expenses_report(
    start: date = Query(...),
    end: date = Query(...),
    format: str = _REPORT_FORMAT,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    """Payments between two dates by function, then by budget category.

    **Requires permission: finance.view**

    Program services, management & general and fundraising, as IRS Form 990
    Part IX reports expenses, plus anything not yet classified. The payments
    register's payments for the period less cash advances, which are not an
    expense until accounted for. A period longer than 366 days is 400. ``format=csv`` downloads the same rows.
    """
    service = FinanceReportService(db)
    try:
        report = await service.functional_expenses(
            str(current_user.organization_id), start, end
        )
    except Exception as e:
        raise _report_error(e)
    if format != "csv":
        return report
    rows: list[list[Any]] = [["Function", "Budget category", "Amount"]]
    for group in report["classes"]:
        label = _FUNCTIONAL_CLASS_LABELS.get(group["functional_class"], "")
        for category in group["categories"]:
            rows.append(
                [
                    label,
                    category["category_name"] or "No budget line",
                    _amount_cell(category["amount"]),
                ]
            )
        rows.append([label, "Subtotal", _amount_cell(group["total"])])
    rows.append(["Total", "", _amount_cell(report["total"])])
    return _csv_download(
        rows,
        download_names.descriptive_filename(
            "functional-expenses", report["start"], report["end"], extension=".csv"
        ),
    )


@router.get("/reports/fund-balances", response_model=FundBalancesReportResponse)
async def fund_balances_report(
    format: str = _REPORT_FORMAT,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    """Each restricted fund's balance today.

    **Requires permission: finance.view**

    A restricted fund is a fundraising campaign marked restricted. Received is
    its completed donations; spent and committed are the payments charged to
    it that are paid, and approved but not yet paid; available is received
    less both. Awaiting approval is shown and not subtracted. ``format=csv``
    downloads the same rows.
    """
    try:
        report = await FinanceReportService(db).fund_balances(
            str(current_user.organization_id)
        )
    except Exception as e:
        raise _report_error(e)
    if format != "csv":
        return report
    rows: list[list[Any]] = [
        [
            "Fund",
            "Purpose",
            "Received",
            "Spent",
            "Committed",
            "Available",
            "Awaiting approval",
        ]
    ]
    for fund in [*report["funds"], {"name": "Total", "purpose": "", **report}]:
        rows.append(
            [
                fund["name"],
                fund["purpose"] or "",
                _amount_cell(fund["received"]),
                _amount_cell(fund["spent"]),
                _amount_cell(fund["committed"]),
                _amount_cell(fund["available"]),
                _amount_cell(fund["awaiting_approval"]),
            ]
        )
    return _csv_download(
        rows,
        download_names.descriptive_filename(
            "fund-balances",
            await resolve_org_today(db, str(current_user.organization_id)),
            extension=".csv",
        ),
    )


@router.get("/reports/advances", response_model=AdvancesReportResponse)
async def advances_report(
    format: str = _REPORT_FORMAT,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    """Every cash advance not yet fully accounted for, oldest first.

    **Requires permission: finance.view**

    Outstanding is the advance less what the member's submitted expense
    reports cover and what they returned. One still outstanding 120 days after
    its check is overdue: past the IRS safe harbor, so the department may have
    to report it as the member's wages. ``format=csv`` downloads the same rows.
    """
    org_id = str(current_user.organization_id)
    try:
        advances = await FinanceService(db).list_advances(org_id, outstanding_only=True)
    except Exception as e:
        raise _report_error(e)
    zero = Decimal("0.00")
    report = {
        "advances": advances,
        "outstanding": sum((a["outstanding"] for a in advances), zero),
        "overdue_outstanding": sum(
            (a["outstanding"] for a in advances if a["overdue"]), zero
        ),
    }
    if format != "csv":
        return report
    tz = await resolve_scheduling_timezone(db, org_id)

    def day(value: Optional[datetime]) -> str:
        if value is None:
            return ""
        aware = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return aware.astimezone(tz).date().isoformat()

    rows: list[list[Any]] = [
        [
            "Advance",
            "Member",
            "Purpose",
            "Issued",
            "Due",
            "Amount",
            "Accounted for",
            "Returned",
            "Outstanding",
            "Overdue",
        ]
    ]
    for advance in advances:
        rows.append(
            [
                advance["request_number"],
                advance["member_name"],
                advance["purpose"] or "",
                day(advance["issued_at"]),
                day(advance["due_at"]),
                _amount_cell(advance["amount"]),
                _amount_cell(advance["accounted"]),
                _amount_cell(advance["returned"]),
                _amount_cell(advance["outstanding"]),
                "yes" if advance["overdue"] else "no",
            ]
        )
    return _csv_download(
        rows,
        download_names.descriptive_filename(
            "cash-advances", await resolve_org_today(db, org_id), extension=".csv"
        ),
    )


@router.get("/funds", response_model=list[FundOptionResponse])
async def list_restricted_funds(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "finance.request",
            "finance.view",
            "finance.approve",
            "finance.manage",
        )
    ),
):
    """The active restricted funds a payment may be charged to, with what each
    has left, for the request forms.

    **Requires permission: finance.request, finance.view, finance.approve or
    finance.manage**

    What a fund has left is sent only to a holder of fundraising.view,
    finance.view, finance.approve or finance.manage; for anyone else it is
    null, and the form asks ``/funds/{campaign_id}/shortfall-check``.
    """
    org_id = str(current_user.organization_id)
    balances = await fund_balances(db, org_id)
    figures = viewer_sees_fund_figures(current_user)
    return sorted(
        (
            FundOptionResponse(
                campaign_id=f.campaign_id,
                name=f.name,
                purpose=f.purpose,
                available=f.available if figures else None,
            )
            for f in balances.values()
            if f.active
        ),
        key=lambda f: f.name.lower(),
    )


@router.post(
    "/funds/{campaign_id}/shortfall-check",
    response_model=ShortfallCheckResponse,
)
async def check_fund_shortfall(
    campaign_id: str,
    data: ShortfallCheckRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Whether an amount is more than a restricted fund has left, so a request
    form can warn before it is saved.

    **Requires permission: finance.request or finance.manage**

    Answers with a flag and no figures. Only an active restricted fund of the
    caller's department is found. A member without a fund-figure permission
    gets ten checks per fund in any 24 hours, then 429; every check is
    audit-logged.
    """
    org_id = str(current_user.organization_id)
    fund = next(iter((await fund_balances(db, org_id, [campaign_id])).values()), None)
    if fund is None or not fund.active:
        raise HTTPException(status_code=404, detail="Fund not found")
    # SEC: keyed on the stored id, never the path's spelling of it; MySQL
    # matches ids case-insensitively, so a variant spelling would otherwise
    # bring a fresh allowance with it.
    campaign_id = str(fund.campaign_id)
    # SEC (owner decision of 2026-12-28, as for a grant line on 2026-12-21):
    # asking amount after amount narrows down the fund's balance, so a member
    # who may not read it gets ten checks a fund a day. The limit is taken only
    # once the fund is found in the caller's department, so guessing ids
    # spends no allowance.
    if not viewer_sees_fund_figures(current_user):
        try:
            await check_rate_limit(
                request,
                max_requests=_SHORTFALL_CHECKS_PER_DAY,
                window_seconds=86400,
                lockout_seconds=0,
                scope="fund_shortfall_check",
                account=f"{org_id}:{current_user.id}:{campaign_id}",
                across_addresses=True,
            )
        except HTTPException as exc:
            if exc.status_code != 429:
                raise
            raise HTTPException(
                status_code=429,
                detail=(
                    "Too many checks on this fund today. Save the request and "
                    "Finance will review the amount."
                ),
                headers=exc.headers,
            )
    short = data.amount > fund.available
    await log_audit_event(
        db=db,
        event_type="finance.fund_shortfall_checked",
        event_category="finance",
        severity="info",
        event_data={
            "fund_campaign_id": campaign_id,
            "amount": f"{data.amount:.2f}",
            "short": short,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return ShortfallCheckResponse(short=short)


@router.get("/grant-lines", response_model=list[GrantChargeOptionResponse])
async def list_chargeable_grant_lines(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "finance.request",
            "finance.view",
            "finance.approve",
            "finance.manage",
        )
    ),
):
    """The open grants' budget lines a payment may be charged to, by name
    only, for the request forms' "Paid from grant" picker.

    **Requires permission: finance.request, finance.view, finance.approve or
    finance.manage**

    A requester holds no grant permission, so no amounts or funder are sent.
    """
    return await chargeable_grant_lines(db, str(current_user.organization_id))


@router.post(
    "/grant-lines/{line_id}/shortfall-check",
    response_model=ShortfallCheckResponse,
)
async def check_grant_line_shortfall(
    line_id: str,
    data: ShortfallCheckRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Whether an amount is more than a grant line has left, so a request form
    can offer a second account to cover the difference.

    **Requires permission: finance.request or finance.manage**

    Answers with a flag and no figures: a requester holds no grant
    permission, and the line's remaining and the award's balance stay
    behind the grant screens. The line is found only through a grant in the
    caller's department. A member without a grant-figure permission gets ten
    checks per line in any 24 hours, then 429; every check is audit-logged.
    """
    org_id = str(current_user.organization_id)
    line = await get_line_in_org(db, org_id, line_id)
    if line is None:
        raise HTTPException(status_code=404, detail="Grant line not found")
    # SEC: the stored id, never the path's spelling of it. MySQL's collation
    # matches ids case-insensitively and ignores trailing spaces, so keying
    # the allowance on what was typed would give every variant spelling of
    # one line a fresh ten checks.
    line_id = str(line.id)
    try:
        available = await available_for(db, org_id, line_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Grant line not found")
    # SEC (owner decision of 2026-12-21): a yes/no answer is still a
    # comparison, so a member asking amount after amount could narrow down a
    # line's balance. Ten checks per member per line a day is far more than a
    # form needs; a viewer who already sees the grant's figures learns nothing
    # by asking and is not counted. The limit is taken only after the line is
    # found in the caller's department, so guessing ids spends no allowance.
    if not viewer_sees_grant_figures(current_user):
        try:
            await check_rate_limit(
                request,
                max_requests=_SHORTFALL_CHECKS_PER_DAY,
                window_seconds=86400,
                lockout_seconds=0,
                scope="grant_shortfall_check",
                account=f"{org_id}:{current_user.id}:{line_id}",
                across_addresses=True,
            )
        except HTTPException as exc:
            if exc.status_code != 429:
                raise
            raise HTTPException(
                status_code=429,
                detail=(
                    "Too many checks on this grant line today. Save the request "
                    "and Finance will review the amount."
                ),
                headers=exc.headers,
            )
    short = data.amount > available
    await log_audit_event(
        db=db,
        event_type="finance.grant_line_shortfall_checked",
        event_category="finance",
        severity="info",
        event_data={
            "grant_line_id": line_id,
            "amount": f"{data.amount:.2f}",
            "short": short,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return ShortfallCheckResponse(short=short)


@router.get("/cover-lines", response_model=list[CoverLineOptionResponse])
async def list_cover_lines(
    fiscal_year_id: str = Query(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """The department budget lines that could cover a grant overrun, for the
    request forms' second-account picker.

    **Requires permission: finance.request or finance.manage**

    Lines come by name only, from one fiscal year. A line with no owner to
    approve it, one a position the caller holds owns, and a restricted line
    the caller may not charge are left out, so every line offered passes the
    checks the request write makes.
    """
    return await FinanceService(db).list_cover_lines(
        str(current_user.organization_id),
        str(current_user.id),
        fiscal_year_id,
        charger_id=_requester_scope(current_user),
    )


@router.get("/grant-accounts", response_model=list[GrantAccountsGrantResponse])
async def list_grant_accounts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Each awarded, active, reporting or closed grant's lines with the
    QuickBooks accounts and functional class Finance posts their payments
    with, for the Grant accounts section of Finance's QuickBooks settings.

    **Requires permission: finance.manage**

    A treasurer may hold finance.manage and no fundraising permission, so no
    amounts, funder or application details are sent. A closed grant is
    listed because its earlier payments can still be exported.
    """
    return await grant_accounts(db, str(current_user.organization_id))


@router.put("/grant-lines/{line_id}/posting", response_model=GrantAccountsLineResponse)
async def set_grant_line_posting(
    line_id: str,
    data: GrantBudgetItemPostingUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Set a grant line's QuickBooks account, offset account and functional
    class, which payments charged to it are exported and reported with.

    **Requires permission: finance.manage**

    Omitted fields are left alone; an explicit null clears one. The line is
    found only through a grant in the caller's department. The response is
    the line as the grant-accounts list shows it: a treasurer may hold no
    fundraising permission, so no amounts, notes or funder are sent.
    """
    org_id = str(current_user.organization_id)
    updates = data.model_dump(exclude_unset=True)
    try:
        line = await FinanceService(db).update_grant_line_posting(
            org_id, line_id, updates
        )
    except FinanceEntityNotFoundError:
        raise HTTPException(status_code=404, detail="Grant line not found")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await log_audit_event(
        db=db,
        event_type="finance.grant_line_posting_set",
        event_category="finance",
        severity="info",
        event_data={
            "grant_line_id": line.id,
            "fields": sorted(updates),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return line_posting(line)


async def _set_functional_class(db, entity, value, current_user, kind: str):
    entity.functional_class = value
    await log_audit_event(
        db=db,
        event_type="finance.functional_class_set",
        event_category="finance",
        severity="info",
        event_data={
            "entity_type": kind,
            "entity_id": str(entity.id),
            "functional_class": value.value if value else None,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.flush()


@router.put("/purchase-requests/{pr_id}/functional-class", status_code=204)
async def set_purchase_request_functional_class(
    pr_id: str,
    data: FunctionalClassUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Classify one purchase request, overriding its budget category's class.

    **Requires permission: finance.manage**

    ``functionalClass`` null clears the override. Allowed in any status: it is
    bookkeeping, not part of the request the member made.
    """
    pr = await FinanceService(db).get_purchase_request(
        pr_id, str(current_user.organization_id), for_update=True
    )
    if pr is None:
        raise HTTPException(status_code=404, detail="Purchase request not found")
    await _set_functional_class(
        db, pr, data.functional_class, current_user, "purchase_request"
    )


@router.put("/check-requests/{cr_id}/functional-class", status_code=204)
async def set_check_request_functional_class(
    cr_id: str,
    data: FunctionalClassUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Classify one check request, overriding its budget category's class.

    **Requires permission: finance.manage**

    ``functionalClass`` null clears the override. Allowed in any status.
    """
    cr = await FinanceService(db).get_check_request(
        cr_id, str(current_user.organization_id), for_update=True
    )
    if cr is None:
        raise HTTPException(status_code=404, detail="Check request not found")
    if cr.is_advance:
        raise HTTPException(
            status_code=400,
            detail=(
                "A cash advance is classified by the expense report that "
                "accounts for it"
            ),
        )
    if cr.expense_report_id:
        raise HTTPException(
            status_code=400,
            detail=(
                "A reimbursement check is classified by the expense report it pays"
            ),
        )
    await _set_functional_class(
        db, cr, data.functional_class, current_user, "check_request"
    )


@router.put(
    "/expense-reports/{er_id}/items/{item_id}/functional-class", status_code=204
)
async def set_expense_line_item_functional_class(
    er_id: str,
    item_id: str,
    data: FunctionalClassUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Classify one expense line, overriding its budget category's class.

    **Requires permission: finance.manage**

    The line is found through its report, which is org-scoped.
    ``functionalClass`` null clears the override. Allowed in any status.
    """
    er = await FinanceService(db).get_expense_report(
        er_id, str(current_user.organization_id)
    )
    if er is None:
        raise HTTPException(status_code=404, detail="Expense report not found")
    item = await _expense_line_item(er, item_id)
    await _set_functional_class(
        db, item, data.functional_class, current_user, "expense_line_item"
    )


@router.get("/settings", response_model=FinanceSettingsResponse)
async def get_finance_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "finance.request",
            "finance.view",
            "finance.approve",
            "finance.manage",
            "finance.configure_approvals",
        )
    ),
):
    """The department's finance rules, as the approval path reads them.

    **Requires permission: finance.request, finance.view, finance.approve,
    finance.manage or finance.configure_approvals**

    ``dualApprovalThreshold`` is null when off; ``dualApprovalThresholds``
    is the figure each request type uses, and whether it follows that one.
    ``secondApproverPosition`` is the office one of the two approvers must
    hold (null: anyone), with its name, null when it no longer exists. ``substantiationMode`` and
    ``substantiationDays`` are the accountable-plan deadline for expense
    reports; ``finance.request`` reads them so the expense form can warn a
    member before they submit a late line. ``fundOverspendMode`` is what
    happens to a payment charged to a restricted fund for more than it has
    left. ``advanceReturnMethod`` is the IRS method a cash advance issued now
    takes for its return deadline. ``mileageRate`` prices a mileage line's
    trip log, null until set; the expense form reads it to show the amount.
    All are changed through
    ``PATCH /organization/settings`` (``settings.manage``), never here: they
    bind the finance officers themselves.
    """
    org_id = str(current_user.organization_id)
    resolved = await load_finance_settings(db, org_id)
    office = resolved.second_approver_position
    office_position = (
        await ApproverDirectory(db, org_id).position(office) if office else None
    )
    return FinanceSettingsResponse(
        dual_approval_threshold=resolved.dual_approval_threshold,
        dual_approval_thresholds=[
            DualApprovalTypeThresholdResponse(
                entity_type=entity_type,
                threshold=resolved.threshold_for(entity_type),
                follows_default=entity_type not in resolved.dual_approval_type_overrides
                or resolved.dual_approval_type_overrides[entity_type] is None,
            )
            for entity_type in DUAL_APPROVAL_TYPES
        ],
        second_approver_position=office,
        second_approver_position_name=(
            office_position.name if office_position is not None else None
        ),
        substantiation_mode=resolved.substantiation_mode,
        substantiation_days=resolved.substantiation_days,
        fund_overspend_mode=resolved.fund_overspend_mode,
        mileage_rate=await load_mileage_rate(db, org_id),
        advance_return_method=resolved.advance_return_method,
    )


def _reminder_settings_response(resolved) -> BudgetRequestReminderSettingsResponse:
    return BudgetRequestReminderSettingsResponse(
        offsets_days=list(resolved.offsets_days),
        bell_notices=resolved.bell_notices,
        is_default=resolved.is_default,
    )


@router.get(
    "/settings/budget-request-reminders",
    response_model=BudgetRequestReminderSettingsResponse,
)
async def get_budget_request_reminder_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view", "finance.manage")),
):
    """The days before a draft year's request deadline that line owners are
    reminded on, and whether a bell entry goes with each email.

    **Requires permission: finance.view or finance.manage**

    As the scheduled reminder reads them: 7 and 1, without bell entries,
    until the department chooses otherwise.
    """
    resolved = await reminder_settings(db, str(current_user.organization_id))
    return _reminder_settings_response(resolved)


@router.put(
    "/settings/budget-request-reminders",
    response_model=BudgetRequestReminderSettingsResponse,
)
async def set_budget_request_reminder_settings(
    data: BudgetRequestReminderSettingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Choose the budget-request reminder schedule and bell entries.

    **Requires permission: finance.manage**

    ``offsetsDays``: up to five whole days, 0 (the deadline day) to 60; an
    empty list turns the reminder off. ``bellNotices``: also put each
    reminder in the owner's notification bell. The email still goes out
    either way. Bookkeeping, not a control on the finance officers, so the
    finance office sets it here rather than through the organization
    settings.
    """
    org_id = str(current_user.organization_id)
    try:
        resolved = await set_reminder_settings(
            db, org_id, data.offsets_days, data.bell_notices
        )
        await log_audit_event(
            db=db,
            event_type="finance.budget_request_reminders_set",
            event_category="finance",
            severity="info",
            event_data={
                "offsets_days": list(resolved.offsets_days),
                "bell_notices": resolved.bell_notices,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return _reminder_settings_response(resolved)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))


@router.get("/settings/screening-costs", response_model=ScreeningCostSettingsResponse)
async def get_screening_cost_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view", "finance.manage")),
):
    """The budget category medical screening costs are charged to.

    **Requires permission: finance.view or finance.manage**

    Both fields are null until one is chosen, or once the chosen category has
    been deleted. The screening-cost forecast reads the same choice.
    """
    category = await chosen_category(db, str(current_user.organization_id))
    return ScreeningCostSettingsResponse(
        budget_category_id=str(category.id) if category else None,
        budget_category_name=category.name if category else None,
    )


@router.put("/settings/screening-costs", response_model=ScreeningCostSettingsResponse)
async def set_screening_cost_settings(
    data: ScreeningCostSettingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Choose the budget category medical screening costs are charged to.

    **Requires permission: finance.manage**

    ``budgetCategoryId``: one of the department's active categories, or null
    to clear the choice. Bookkeeping, so the finance office sets it here, as
    it does the budget-request reminders (owner decision 2026-12-16).
    """
    org_id = str(current_user.organization_id)
    try:
        category = await set_chosen_category(db, org_id, data.budget_category_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await log_audit_event(
        db=db,
        event_type="finance.screening_cost_category_set",
        event_category="finance",
        severity="info",
        event_data={"budget_category_id": str(category.id) if category else None},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return ScreeningCostSettingsResponse(
        budget_category_id=str(category.id) if category else None,
        budget_category_name=category.name if category else None,
    )


@router.get("/reports/screening-costs", response_model=ScreeningCostForecastResponse)
async def screening_cost_report(
    fiscal_year_id: str = Query(...),
    format: str = _REPORT_FORMAT,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    """What medical screenings will cost from today to the year's end.

    **Requires permission: finance.view**

    Booked screenings and every current member's renewal, priced from the
    screening requirements and placed in the month the clinic bills them.
    The totals count bills paid within the year; a bill after it ends is
    listed and totalled apart. Totals by month and by requirement only: no member, result or record
    (owner decision 2026-12-16). ``format=csv`` downloads the months.
    """
    org_id = str(current_user.organization_id)
    try:
        report = await screening_cost_forecast(db, org_id, fiscal_year_id)
    except Exception as e:
        raise _report_error(e)
    if format != "csv":
        return report
    rows: list[list[Any]] = [
        [
            "Month",
            "After year end",
            "Booked visits",
            "Booked",
            "Due visits",
            "Due",
            "Total",
        ]
    ]
    for month in report["months"]:
        rows.append(
            [
                month["month"],
                "Yes" if month["after_year_end"] else "No",
                month["booked_count"],
                _amount_cell(month["booked_amount"]),
                month["due_count"],
                _amount_cell(month["due_amount"]),
                _amount_cell(month["total"]),
            ]
        )
    rows.append(
        [
            "Total",
            "",
            "",
            _amount_cell(report["booked_total"]),
            "",
            _amount_cell(report["due_total"]),
            _amount_cell(report["total"]),
        ]
    )
    if report["after_year_end_total"]:
        # Kept apart from the year's total, which next year's report repeats.
        rows.append(
            [
                "Billed after year end",
                "",
                "",
                "",
                "",
                "",
                _amount_cell(report["after_year_end_total"]),
            ]
        )
    return _csv_download(
        rows,
        download_names.descriptive_filename(
            "screening-costs",
            await resolve_org_today(db, org_id),
            extension=".csv",
        ),
    )


# --- Screening invoices ---
#
# Owner decision 2026-12-18: the treasurer or the physicals coordinator records
# a clinic's invoice and marks the visits it covers, so each route takes either
# permission. Finance sees a visit's member, date and cost only: see
# app/services/screening_invoice_service.py.


async def _audit_invoice(
    db: AsyncSession,
    current_user: User,
    event: str,
    event_data: dict[str, Any],
    severity: str = "info",
) -> None:
    await log_audit_event(
        db=db,
        event_type=f"finance.screening_invoice_{event}",
        event_category="finance",
        severity=severity,
        event_data=event_data,
        user_id=str(current_user.id),
        username=current_user.username,
    )


def _visit_subjects(visits: list[dict[str, Any]]) -> dict[str, list[str]]:
    """The members and prospects a response names, for its audit entry.

    Named at the time of the read: which visits an invoice covers can change
    later, so the invoice's id alone does not say whose visits were shown.
    """
    return {
        "subject_user_ids": sorted({v["member_id"] for v in visits if v["member_id"]}),
        "subject_prospect_ids": sorted(
            {v["prospect_id"] for v in visits if v.get("prospect_id")}
        ),
    }


def _invoice_error(e: Exception) -> HTTPException:
    if isinstance(e, HTTPException):
        return e
    if isinstance(e, LookupError):
        return HTTPException(status_code=404, detail="Invoice not found")
    if isinstance(e, ValueError):
        return HTTPException(status_code=400, detail=safe_error_detail(e))
    return HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/screening-visits", response_model=list[ScreeningVisitChargeResponse])
async def list_screening_visits(
    start: Optional[date] = Query(None),
    end: Optional[date] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.manage", "medical_screening.manage")
    ),
):
    """Screening visits held, newest first: member, date and cost only.

    **Requires permission: finance.manage or medical_screening.manage**

    Only the visits a clinic invoice could still cover: on no invoice, and
    paid by the department. A treasurer may hold finance.manage alone, so
    the route lists nothing an invoice cannot use: no member-paid visit and
    none already invoiced (an invoice's own visits come with the invoice).
    At most 1,000 rows; narrow with ``start`` and ``end`` (visit dates,
    inclusive). The read is audited, since it names who had a screening and
    when.
    """
    org_id = str(current_user.organization_id)
    try:
        # A visit saved ahead of its date is charged once the day comes.
        await MedicalScreeningService(db).charge_held_visits(org_id)
        rows = await ScreeningInvoiceService(db).list_visits(
            org_id, unbilled_only=True, start=start, end=end
        )
        await _audit_invoice(
            db,
            current_user,
            "visits_viewed",
            {
                "start": start.isoformat() if start else None,
                "end": end.isoformat() if end else None,
                "count": len(rows),
                **_visit_subjects(rows),
            },
        )
        await db.commit()
        return rows
    except Exception as e:
        raise _invoice_error(e)


@router.get("/screening-invoices", response_model=list[ScreeningInvoiceResponse])
async def list_screening_invoices(
    paid_year: Optional[int] = Query(None, ge=1900, le=9999),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.manage", "medical_screening.manage")
    ),
):
    """Clinic invoices for screening visits, open ones first.

    **Requires permission: finance.manage or medical_screening.manage**

    Each carries the billed amount beside the total of the visits marked as
    covered, and the difference between them. At most 500; ``paid_year``
    keeps only the paid invoices dated in that year, beside every open one.
    """
    try:
        return await ScreeningInvoiceService(db).list_invoices(
            str(current_user.organization_id), paid_year=paid_year
        )
    except Exception as e:
        raise _invoice_error(e)


@router.post(
    "/screening-invoices",
    response_model=ScreeningInvoiceDetailResponse,
    status_code=201,
)
async def create_screening_invoice(
    data: ScreeningInvoiceCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.manage", "medical_screening.manage")
    ),
):
    """Record a clinic's invoice. It starts open, covering no visits.

    **Requires permission: finance.manage or medical_screening.manage**

    The same clinic's invoice number twice is refused with 400.
    """
    try:
        invoice = await ScreeningInvoiceService(db).create_invoice(
            str(current_user.organization_id), data, str(current_user.id)
        )
        await _audit_invoice(db, current_user, "created", {"invoice_id": invoice["id"]})
        await db.commit()
        return invoice
    except Exception as e:
        raise _invoice_error(e)


@router.get(
    "/screening-invoices/{invoice_id}",
    response_model=ScreeningInvoiceDetailResponse,
)
async def get_screening_invoice(
    invoice_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.manage", "medical_screening.manage")
    ),
):
    """One invoice and the visits it covers: member, date and cost.

    **Requires permission: finance.manage or medical_screening.manage**

    Audited, since the visits name who had a screening and when.
    """
    try:
        invoice = await ScreeningInvoiceService(db).get_invoice(
            invoice_id, str(current_user.organization_id)
        )
        if invoice is None:
            raise LookupError("Invoice not found")
        await _audit_invoice(
            db,
            current_user,
            "viewed",
            {"invoice_id": invoice_id, **_visit_subjects(invoice["visits"])},
        )
        await db.commit()
        return invoice
    except Exception as e:
        raise _invoice_error(e)


@router.patch(
    "/screening-invoices/{invoice_id}",
    response_model=ScreeningInvoiceDetailResponse,
)
async def update_screening_invoice(
    invoice_id: str,
    data: ScreeningInvoiceUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.manage", "medical_screening.manage")
    ),
):
    """Change an invoice, or mark it paid (with the day) or open again.

    **Requires permission: finance.manage or medical_screening.manage**

    Once paid, the visits it covers are frozen: the screening side can no
    longer change their date, cost or payer, or delete them.
    """
    try:
        invoice = await ScreeningInvoiceService(db).update_invoice(
            invoice_id, str(current_user.organization_id), data
        )
        await _audit_invoice(
            db,
            current_user,
            "updated",
            {
                "invoice_id": invoice_id,
                "fields": sorted(data.model_dump(exclude_unset=True)),
                "changes": invoice.pop("audit_changes"),
                **_visit_subjects(invoice["visits"]),
            },
        )
        await db.commit()
        return invoice
    except Exception as e:
        raise _invoice_error(e)


@router.put(
    "/screening-invoices/{invoice_id}/visits",
    response_model=ScreeningInvoiceDetailResponse,
)
async def set_screening_invoice_visits(
    invoice_id: str,
    data: ScreeningInvoiceChargesUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.manage", "medical_screening.manage")
    ),
):
    """Set exactly which visits an open invoice covers.

    **Requires permission: finance.manage or medical_screening.manage**

    Each visit must be paid by the department and on no other invoice.
    """
    try:
        invoice = await ScreeningInvoiceService(db).set_charges(
            invoice_id, str(current_user.organization_id), data.charge_ids
        )
        await _audit_invoice(
            db,
            current_user,
            "visits_set",
            {
                "invoice_id": invoice_id,
                "visit_count": invoice["visit_count"],
                **_visit_subjects(invoice["visits"]),
            },
        )
        await db.commit()
        return invoice
    except Exception as e:
        raise _invoice_error(e)


@router.delete("/screening-invoices/{invoice_id}", status_code=204)
async def delete_screening_invoice(
    invoice_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.manage", "medical_screening.manage")
    ),
):
    """Delete an open invoice; the visits it covered become unbilled again.

    **Requires permission: finance.manage or medical_screening.manage**

    A paid invoice is refused with 400.
    """
    try:
        deleted = await ScreeningInvoiceService(db).delete_invoice(
            invoice_id, str(current_user.organization_id)
        )
        await _audit_invoice(
            db,
            current_user,
            "deleted",
            {"invoice_id": invoice_id, **deleted},
            "warning",
        )
        await db.commit()
    except Exception as e:
        raise _invoice_error(e)


@router.get("/approvals/unrouted", response_model=list[UnroutedApprovalResponse])
async def get_unrouted_approvals(
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.approve")),
):
    """
    List requests waiting for approval that no approval chain applies to

    These have no approval steps, so they can only be decided through the
    manual approve and deny endpoints below. The caller's own requests, and
    cash advances they raised for a member, are left out: they may not approve
    them.

    **Authentication required**
    **Requires permission: finance.approve**
    """
    service = FinanceService(db)
    return await service.get_unrouted_approvals(
        str(current_user.organization_id),
        viewer_id=str(current_user.id),
        skip=pagination.skip,
        limit=pagination.limit,
    )


def _manual_decision_error(e: Exception) -> HTTPException:
    if isinstance(e, FinanceEntityNotFoundError):
        return HTTPException(status_code=404, detail=safe_error_detail(e))
    if isinstance(e, BudgetLimitExceededError):
        return HTTPException(status_code=409, detail=str(e))
    if isinstance(e, ManualApprovalConflictError):
        return HTTPException(status_code=409, detail=safe_error_detail(e))
    if isinstance(e, ValueError):
        return HTTPException(status_code=400, detail=safe_error_detail(e))
    return HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/approvals/manual/{entity_type}/{entity_id}/approve",
    status_code=204,
)
async def manual_approve(
    entity_type: ApprovalEntityType,
    entity_id: str,
    data: ApprovalActionRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.approve")),
):
    """
    Approve a request that has no approval steps

    Only a request waiting for approval with no approval step still pending
    can be approved here: one no approval chain applies to, or one held for a
    second approver by the department's dual-approval threshold. A request
    whose chain is still running is approved through its steps. The requester
    cannot approve their own request, nor can someone who has already approved
    a held request. Under the threshold, the first approval leaves the request
    waiting for approval (``first_approved_by``) until a second person
    approves it.

    **Authentication required**
    **Requires permission: finance.approve**
    """
    service = FinanceService(db)
    try:
        entity = await service.manual_approve(
            entity_type,
            entity_id,
            str(current_user.id),
            org_id=str(current_user.organization_id),
            acknowledge_late=data.acknowledge_late_substantiation,
        )
        await log_audit_event(
            db=db,
            event_type="finance.manual_approval_approved",
            event_category="finance",
            severity="info",
            event_data={
                "entity_type": entity_type.value,
                "entity_id": entity_id,
                "notes": data.notes,
                # False when the threshold holds it for a second approver.
                "completed": entity.status.value != "pending_approval",
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await _commit_and_send_notices(db, service)
    except Exception as e:
        raise _manual_decision_error(e)


@router.post(
    "/approvals/manual/{entity_type}/{entity_id}/deny",
    status_code=204,
)
async def manual_deny(
    entity_type: ApprovalEntityType,
    entity_id: str,
    data: ManualDenyRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.approve")),
):
    """
    Deny a request that has no approval steps

    Only a request waiting for approval with no approval step still pending
    can be denied here, as for approval. A reason is required and is shown to
    the requester.

    **Authentication required**
    **Requires permission: finance.approve**
    """
    service = FinanceService(db)
    try:
        await service.manual_deny(
            entity_type,
            entity_id,
            str(current_user.id),
            data.reason,
            org_id=str(current_user.organization_id),
        )
        await log_audit_event(
            db=db,
            event_type="finance.manual_approval_denied",
            event_category="finance",
            severity="warning",
            event_data={"entity_type": entity_type.value, "entity_id": entity_id},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await _commit_and_send_notices(db, service)
    except Exception as e:
        raise _manual_decision_error(e)


# ============================================
# Cover approvals (a grant overrun covered by a department line)
# ============================================


def _cover_decision_error(e: Exception) -> HTTPException:
    if isinstance(e, ApproverMismatchError):
        return HTTPException(status_code=403, detail=str(e))
    if isinstance(e, CoverReasonRequiredError):
        # Marked, because every other refusal of a cover decision (a closed
        # year, a grant line no longer chargeable) is a 400 too, and only
        # this one should make the page ask for an override reason.
        return HTTPException(
            status_code=400,
            detail={"error_type": "cover_reason_required", "message": str(e)},
        )
    return _manual_decision_error(e)


@router.get("/cover-approvals/pending", response_model=list[CoverApprovalResponse])
async def get_pending_cover_approvals(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.approve")
    ),
):
    """
    List the cover approvals waiting on the caller

    A cover approval asks the owner of a department budget line to let it
    cover what a grant line cannot pay for a request. The list holds those
    whose line resolves to a position the caller holds, and every pending one
    for an approvals administrator, except those for the caller's own
    requests. Each says what it asks to fund: the request's title, number and
    requester, and its amount only to a caller with a grant-figure permission
    (the amount less the cover share the owner's line later shows is what the
    grant had left). Never the grant/cover split.

    **Authentication required**
    **Requires permission: finance.request or finance.approve**
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    approvals = await service.pending_cover_approvals(org_id, current_user)
    subjects = await service.cover_approval_subjects(org_id, approvals)
    rows = []
    for approval in approvals:
        row = CoverApprovalResponse.model_validate(approval)
        for field, value in subjects.get(str(approval.id), {}).items():
            setattr(row, field, value)
        # SEC (owner decision of 2026-12-28): see reads_only_as_cover_owner.
        if not viewer_sees_grant_figures(current_user):
            row.entity_amount = None
        rows.append(row)
    return rows


@router.post(
    "/cover-approvals/{approval_id}/approve",
    response_model=CoverApprovalResponse,
)
async def approve_cover(
    approval_id: str,
    data: CoverApprovalActionRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.approve")
    ),
):
    """
    Agree to cover a request's grant overrun from a budget line

    Only a holder of the position that owns the cover line may approve, never
    the requester. An approvals administrator who is not that owner may act
    by giving ``reason``. The request then goes into its approval chain as an
    uncovered one would have.

    **Authentication required**
    **Requires permission: finance.request or finance.approve**
    """
    service = FinanceService(db)
    try:
        approval = await service.approve_cover(
            approval_id,
            str(current_user.organization_id),
            current_user,
            data.reason,
        )
        await log_audit_event(
            db=db,
            event_type="finance_cover_approved",
            event_category="finance",
            severity="info",
            event_data={
                "approval_id": approval_id,
                "entity_type": approval.entity_type.value,
                "entity_id": approval.entity_id,
                "overridden": approval.overridden,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await _commit_and_send_notices(db, service)
        return approval
    except Exception as e:
        raise _cover_decision_error(e)


@router.post(
    "/cover-approvals/{approval_id}/deny",
    response_model=CoverApprovalResponse,
)
async def deny_cover(
    approval_id: str,
    data: ManualDenyRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.approve")
    ),
):
    """
    Refuse to cover a request's grant overrun

    Decided by the same people as approving. A reason is required and is
    shown to the requester; the request is denied.

    **Authentication required**
    **Requires permission: finance.request or finance.approve**
    """
    service = FinanceService(db)
    try:
        approval = await service.deny_cover(
            approval_id,
            str(current_user.organization_id),
            current_user,
            data.reason,
        )
        await log_audit_event(
            db=db,
            event_type="finance_cover_denied",
            event_category="finance",
            severity="warning",
            event_data={
                "approval_id": approval_id,
                "entity_type": approval.entity_type.value,
                "entity_id": approval.entity_id,
                "overridden": approval.overridden,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await _commit_and_send_notices(db, service)
        return approval
    except Exception as e:
        raise _cover_decision_error(e)


async def _audit(
    db: AsyncSession, user: User, event_type: str, **event_data: Any
) -> None:
    """Record a finance change under the member who made it."""
    await log_audit_event(
        db=db,
        event_type=f"finance.{event_type}",
        event_category="finance",
        severity="info",
        event_data=event_data,
        user_id=str(user.id),
        username=user.username,
    )


async def _commit_and_send_notices(db: AsyncSession, service: FinanceService) -> None:
    """Commit the change, then email whoever it concerns.

    The approval emails a request's change queued (a step reaching its
    approvers, a decision reaching the requester) go out only once it is
    committed, so none announces a step or a decision a later failure rolled
    back (finance_approval_notifications). Sending never raises.
    """
    notices = service.take_approval_notices()
    if not notices:
        return
    await db.commit()
    await send_approval_notices(db, notices)


def _approval_audit_data(service: FinanceService, step_record_id: str) -> dict:
    """Audit fields saying how the caller was allowed to act on the step."""
    decision = service.last_approver_decision
    data: dict = {"step_record_id": step_record_id}
    if decision is None:
        return data
    data.update(
        {
            "override": decision.override,
            "approver_type": decision.approver_type,
            "approver_value": decision.approver_value,
        }
    )
    if decision.override:
        data["override_reason"] = decision.override_reason
    return data


def _approval_audit_severity(service: FinanceService, default: str) -> str:
    """An override is raised to warning, as scheduling's check override is."""
    decision = service.last_approver_decision
    if decision is not None and decision.override:
        return "warning"
    return default


@router.post(
    "/approvals/{step_record_id}/approve",
    response_model=ApprovalStepRecordResponse,
)
async def approve_step(
    step_record_id: str,
    data: ApprovalActionRequest,
    db: AsyncSession = Depends(get_db),
    # Not require_permission("finance.approve"): a member a step names may act
    # on that step without it (owner decision 2026-11-01). The service refuses
    # anyone else — a member without the permission on any step that does not
    # name them — before reading the step's order or its request.
    current_user: User = Depends(get_current_user),
):
    """
    Approve the approval step a request is currently waiting on

    Only the step's named approver may approve it; being named is enough,
    with or without ``finance.approve``. A step that names nobody takes any
    ``finance.approve`` holder. An approvals administrator
    (``finance.configure_approvals`` and ``finance.approve``) who is not the
    named approver may do so by giving ``overrideReason``; it is recorded in
    the audit log. The requester can never approve their own request. Anyone
    else gets 403.

    **Authentication required**
    **Requires: finance.approve, or being named on this step**
    """
    service = FinanceService(db)
    try:
        record = await service.approve_step(
            step_record_id,
            current_user,
            data.notes,
            org_id=str(current_user.organization_id),
            override_reason=data.override_reason,
            acknowledge_late=data.acknowledge_late_substantiation,
        )
        await log_audit_event(
            db=db,
            event_type="finance.approval_step_approved",
            event_category="finance",
            severity=_approval_audit_severity(service, "info"),
            event_data=_approval_audit_data(service, step_record_id),
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await _commit_and_send_notices(db, service)
        return record
    except ApproverMismatchError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/approvals/{step_record_id}/deny",
    response_model=ApprovalStepRecordResponse,
)
async def deny_step(
    step_record_id: str,
    data: ApprovalActionRequest,
    db: AsyncSession = Depends(get_db),
    # As approve_step: being named on the step is the grant.
    current_user: User = Depends(get_current_user),
):
    """
    Deny the approval step a request is currently waiting on

    The same approver rule as approving, including the override; a
    requester may deny (withdraw) their own request.

    **Authentication required**
    **Requires: finance.approve, or being named on this step**
    """
    service = FinanceService(db)
    try:
        record = await service.deny_step(
            step_record_id,
            current_user,
            data.notes,
            org_id=str(current_user.organization_id),
            override_reason=data.override_reason,
        )
        await log_audit_event(
            db=db,
            event_type="finance.approval_step_denied",
            event_category="finance",
            severity=_approval_audit_severity(service, "warning"),
            event_data=_approval_audit_data(service, step_record_id),
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await _commit_and_send_notices(db, service)
        return record
    except ApproverMismatchError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/approvals/{step_record_id}/resend-email",
    response_model=ApprovalEmailResendResponse,
)
async def resend_approval_email(
    step_record_id: str,
    data: ApprovalEmailResendRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_all_permissions("finance.approve", "finance.configure_approvals")
    ),
):
    """
    Email an external approver a fresh link for the step a request waits on

    Mints a new link, which stops the old one working, emails it, and records
    whether the send went out. The link itself is never returned: it is a
    bearer token for someone else's approval. ``linkVersion`` names the link
    the caller saw; when the step has already moved past it the call sends
    nothing and reports ``resent: false``, so a double click mints one link.

    **Authentication required**
    **Requires permission: finance.approve, finance.configure_approvals**
    """
    org_id = str(current_user.organization_id)
    service = FinanceService(db)
    try:
        record, resent = await service.resend_approval_email(
            step_record_id, org_id, data.link_version
        )
    except FinanceEntityNotFoundError:
        raise HTTPException(status_code=404, detail="Approval step not found")
    except ValueError as e:
        raise HTTPException(status_code=409, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))

    step = record.step
    delivery = approval_email_delivery(
        step_type=step.step_type if step else None,
        approver_type=normalize_approver_type(step.approver_type) if step else None,
        has_link=record.approval_token is not None,
        expires_at=record.token_expires_at,
        email_status=record.email_status,
    )
    if resent:
        await log_audit_event(
            db=db,
            event_type="finance.approval_link_resent",
            event_category="finance",
            severity="info",
            event_data={
                "step_record_id": str(record.id),
                "entity_type": record.entity_type.value,
                "entity_id": str(record.entity_id),
                "link_version": record.email_link_version,
                "email_status": record.email_status,
            },
            user_id=str(current_user.id),
            username=current_user.username,
            organization_id=org_id,
        )
    return ApprovalEmailResendResponse(
        step_record_id=str(record.id),
        resent=resent,
        email_delivery=delivery,
        email_status_at=record.email_status_at,
        email_link_version=record.email_link_version or 0,
    )


async def _with_reimbursement_links(
    service: FinanceService, payload, kind: str, entity, org_id: str
):
    """The response, with the other records on its reimbursement path
    (app/services/finance_reimbursement.py)."""
    for field, value in (
        await service.reimbursement_links(kind, entity, org_id)
    ).items():
        setattr(payload, field, value)
    return payload


# ============================================
# Purchase Requests
# ============================================


@router.get("/purchase-requests", response_model=list[PurchaseRequestResponse])
async def list_purchase_requests(
    status: Optional[str] = Query(None),
    fiscal_year_id: Optional[str] = Query(None),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.view", "finance.manage")
    ),
):
    """List purchase requests.

    **Requires permission: finance.request, finance.view or finance.manage**

    A caller without the view or manage grant sees only the requests they
    raised themselves.
    """
    service = FinanceService(db)
    rows = await service.list_purchase_requests(
        str(current_user.organization_id),
        pagination,
        status,
        fiscal_year_id,
        restrict_to_user=_read_scope(current_user),
    )
    return [_as_viewer(PurchaseRequestResponse, r, current_user) for r in rows]


@router.post(
    "/purchase-requests",
    response_model=PurchaseRequestResponse,
    status_code=201,
)
async def create_purchase_request(
    data: PurchaseRequestCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Raise a purchase request, as the caller.

    **Requires permission: finance.request or finance.manage**
    """
    service = FinanceService(db)
    try:
        pr = await service.create_purchase_request(
            str(current_user.organization_id),
            str(current_user.id),
            charger_id=_requester_scope(current_user),
            **data.model_dump(),
        )
        await log_audit_event(
            db=db,
            event_type="finance.purchase_request_created",
            event_category="finance",
            severity="info",
            event_data={
                "request_number": pr.request_number,
                "title": data.title,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return _as_viewer(PurchaseRequestResponse, pr, current_user)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


# A payment not yet approved: its charge to a restricted fund is not yet part
# of what the fund has committed.
_UNDECIDED_STATUSES = frozenset({"draft", "submitted", "pending_approval"})


def redact_grant_figures(viewer: User, payload):
    """``payload`` as ``viewer`` may read it: for anyone without a grant-figure
    permission, the warnings carry no dollar amounts and the grant/cover split
    (which reveals what the grant has left) is withheld. One place, so a field
    added to the split cannot be missed by one endpoint."""
    if viewer_sees_grant_figures(viewer):
        return payload
    payload.grant_warnings = warnings_for_viewer(viewer, payload.grant_warnings)
    for field in ("grant_portion", "cover_portion"):
        if field in type(payload).model_fields:
            setattr(payload, field, None)
    return payload


def _as_viewer(schema, row, viewer: User):
    """A stored row as the response ``viewer`` may read, redacted on a copy so
    the ORM row (and its split) is never changed."""
    return redact_grant_figures(viewer, schema.model_validate(row))


def _with_payment_warnings(schema, paid, viewer: User):
    """The payment's response, carrying the grant overspend warnings the
    service left on the row it paid (``_grant_warnings``): a transient
    attribute, so it is copied across rather than read by the schema."""
    payload = schema.model_validate(paid)
    payload.grant_warnings = list(getattr(paid, "_grant_warnings", []))
    return redact_grant_figures(viewer, payload)


async def _with_check_viewer_fields(
    service, payload: CheckRequestResponse, org_id: str, viewer: User
) -> None:
    """Whether the viewer may issue the check, and who raised an advance for
    whom. Issuing is decided by the rule issue_check enforces
    (``assert_may_issue``), not re-derived on the page (pitfall #29)."""
    try:
        service.assert_may_issue(
            str(viewer.id), payload.requested_by, payload.raised_by
        )
        refused = False
    except SeparationOfDutiesError:
        refused = True
    payload.can_issue = (
        user_has_permission(viewer, "finance.manage")
        and payload.status == CheckRequestStatus.APPROVED
        and not refused
    )
    if payload.raised_by:
        names = await service.member_labels(
            org_id, [payload.raised_by, payload.requested_by]
        )
        payload.raised_by_name = names.get(str(payload.raised_by))
        payload.advance_holder_name = names.get(str(payload.requested_by))


async def _with_approval_steps(
    service, payload, entity_type, entity_id, org_id, viewer: User
):
    """Attach the approval records for a finance document.

    `ApprovalStepRecord` is polymorphic — it keys on (entity_type, entity_id)
    and there is no ORM relationship from the document to it — so the schema's
    `approval_steps` field has nothing to read from and every detail response
    served an empty list. The records were being written correctly; the pages
    just said "No approval steps configured for this request".
    """
    steps = []
    records = await service.get_approval_records(entity_type, entity_id, org_id)
    # Who each step waits on, and whether the viewer can act on it, comes
    # from the rule approve/deny enforce (CLAUDE.md pitfall #29).
    flags = await service.step_actor_flags(viewer, records, org_id)
    for record in records:
        step = ApprovalStepRecordResponse.model_validate(record)
        for field, value in flags.get(str(record.id), {}).items():
            setattr(step, field, value)
        # `step_name` and `step_order` describe the chain step, not the record,
        # so they have to be copied across from the eager-loaded relationship —
        # otherwise every entry renders as the fallback "Step 1".
        if record.step is not None:
            step.step_name = record.step.name
            step.step_order = record.step.step_order
        steps.append(step)
    payload.approval_steps = steps
    payload.awaiting_second_approval = service.is_awaiting_second_approval(
        entity_type, payload, records
    )
    payload.approve_refusal = await service.approve_refusal(
        viewer, entity_type, entity_id, org_id
    )
    if entity_type == ApprovalEntityType.CHECK_REQUEST:
        await _with_check_viewer_fields(service, payload, org_id, viewer)
    classifier = await FunctionalClassifier.load(service.db, org_id)

    def effective(
        override: Optional[str],
        budget_id: Optional[str],
        grant_line_id: Optional[str],
    ):
        fc = classifier.resolve(
            FunctionalClass(override) if override else None, budget_id, grant_line_id
        )
        return fc.value if fc else None

    if entity_type == ApprovalEntityType.EXPENSE_REPORT:
        for item in payload.line_items:
            item.effective_functional_class = effective(
                item.functional_class, item.budget_id, item.grant_budget_item_id
            )
    else:
        payload.effective_functional_class = effective(
            payload.functional_class,
            payload.budget_id,
            payload.grant_budget_item_id,
        )
    charged = (
        list(payload.line_items)
        if entity_type == ApprovalEntityType.EXPENSE_REPORT
        else [payload]
    )
    names = await fund_names(service.db, org_id, [c.fund_campaign_id for c in charged])
    grant_lines = await grant_line_names(
        service.db, org_id, [c.grant_budget_item_id for c in charged]
    )
    for c in charged:
        c.fund_name = names.get(c.fund_campaign_id) if c.fund_campaign_id else None
        c.grant_title, c.grant_line_name = grant_lines.get(
            c.grant_budget_item_id or "", (None, None)
        )
    if getattr(payload, "cover_budget_id", None):
        # Neither the line's name nor the owner's decision is a grant figure,
        # so redaction leaves both: the requester needs them to see what the
        # request waits on, and why a refused one was refused.
        labels = await service.budget_line_labels(
            org_id, payload.fiscal_year_id, [payload.cover_budget_id]
        )
        payload.cover_budget_name = labels.get(str(payload.cover_budget_id))
        approval = await service.get_cover_approval(entity_type, entity_id, org_id)
        payload.cover_approval = (
            CoverApprovalResponse.model_validate(approval) if approval else None
        )
    # Once approved, the charge is part of what the fund has committed; the
    # shortfall is the question an approver answers, so it is reported until
    # then.
    if payload.status in _UNDECIDED_STATUSES:
        kind = entity_type.value
        over = await shortfalls(
            service.db,
            org_id,
            charges_of(kind, payload),
            exclude=(kind, str(payload.id)),
        )
        payload.fund_shortfall = sum(over.values(), Decimal("0")) if over else None
        payload.fund_overspent = bool(over)
        # SEC (owner decision of 2026-12-28): the shortfall is the fund's
        # balance read backwards, so only a viewer of the fund's figures gets
        # the amount; anyone else is told only that it is over.
        if not viewer_sees_fund_figures(viewer):
            payload.fund_shortfall = None
    # Undecided, the approver's question; approved, the treasurer's before
    # paying it. The service decides which statuses ask (pitfall #29).
    payload.grant_warnings = await service.grant_warnings(
        entity_type.value, payload, org_id
    )
    redact_grant_figures(viewer, payload)
    if entity_type == ApprovalEntityType.EXPENSE_REPORT:
        payload.awaiting_late_acknowledgement = (
            service.is_awaiting_late_acknowledgement(payload, records)
        )
        # The acknowledgement is the first thing a held report waits for.
        if payload.awaiting_late_acknowledgement:
            payload.awaiting_second_approval = False
    return payload


async def _readable_purchase_request(
    service: FinanceService, user: User, pr_id: str, org_id: str
) -> Optional[PurchaseRequest]:
    """The request if ``user`` may read it: an org-wide reader, its requester,
    or one of its approvers (``reviews_entity``), the cover line's owner
    included. The detail and its receipt are read by the same people."""
    pr = await service.get_purchase_request(
        pr_id, org_id, restrict_to_user=_read_scope(user)
    )
    if pr is None and _read_scope(user) is not None:
        other = await service.get_purchase_request(pr_id, org_id)
        if other is not None and await service.reviews_entity(
            user,
            ApprovalEntityType.PURCHASE_REQUEST,
            other.id,
            org_id,
            submitted=other.submitted_at is not None,
        ):
            pr = other
    return pr


async def _readable_check_request(
    service: FinanceService, user: User, cr_id: str, org_id: str
) -> Optional[CheckRequest]:
    """The check request twin of ``_readable_purchase_request``."""
    cr = await service.get_check_request(
        cr_id, org_id, restrict_to_user=_read_scope(user)
    )
    if cr is None and _read_scope(user) is not None:
        other = await service.get_check_request(cr_id, org_id)
        if other is not None and await service.reviews_entity(
            user,
            ApprovalEntityType.CHECK_REQUEST,
            other.id,
            org_id,
            submitted=other.submitted_at is not None,
        ):
            cr = other
    return cr


# Every figure a purchase or check request response carries. Withheld whole
# from a reader who sees the document only as its cover line's owner.
_DOCUMENT_AMOUNT_FIELDS = (
    "estimated_amount",
    "actual_amount",
    "reapproval_from_amount",
    "paid_difference",
    "amount",
    "fund_shortfall",
    "grant_portion",
    "cover_portion",
)


def _withhold_document_amounts(payload):
    """``payload`` with no dollar figure on it, for a cover-only reader
    (``FinanceService.reads_only_as_cover_owner``). The receipt goes too: it
    shows what was paid. A field added to these responses that carries money
    belongs in ``_DOCUMENT_AMOUNT_FIELDS``."""
    for field in _DOCUMENT_AMOUNT_FIELDS + (
        "receipt_url",
        "receipt_document_id",
        "receipt_file_url",
    ):
        if field in type(payload).model_fields:
            setattr(payload, field, None)
    payload.amounts_withheld = True
    return payload


@router.get("/purchase-requests/{pr_id}", response_model=PurchaseRequestResponse)
async def get_purchase_request(
    pr_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "finance.request", "finance.view", "finance.manage", "finance.approve"
        )
    ),
):
    """A purchase request, with its approval steps.

    **Requires permission: finance.request, finance.view, finance.manage or finance.approve**

    Another member's request is a 404 to a caller without the view or
    manage grant, unless they are one of its approvers (``reviews_entity``):
    the approval email sends a named approver here to decide on it. The
    owner of the line named to cover a grant overrun counts as one, so they
    can read what they are asked to fund. ``finance.approve`` opens the route
    to an approver who raises no requests (an approvals administrator sent
    here from a cover approval); which request they may read is still
    ``reviews_entity``'s answer. A reader who sees it only as the cover
    line's owner, without a grant-figure permission, gets no amounts and no
    receipt (``amountsWithheld``).
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    pr = await _readable_purchase_request(service, current_user, pr_id, org_id)
    if not pr:
        raise HTTPException(status_code=404, detail="Purchase request not found")
    payload = await _with_approval_steps(
        service,
        PurchaseRequestResponse.model_validate(pr),
        ApprovalEntityType.PURCHASE_REQUEST,
        pr.id,
        str(current_user.organization_id),
        current_user,
    )
    payload = await _with_reimbursement_links(
        service, payload, KIND_PURCHASE, pr, str(current_user.organization_id)
    )
    if await service.reads_only_as_cover_owner(
        current_user, ApprovalEntityType.PURCHASE_REQUEST, pr, org_id
    ):
        _withhold_document_amounts(payload)
    return payload


@router.put("/purchase-requests/{pr_id}", response_model=PurchaseRequestResponse)
async def update_purchase_request(
    pr_id: str,
    data: PurchaseRequestUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Edit a purchase request while it is still a draft or just submitted.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only the caller's own request.
    """
    service = FinanceService(db)
    try:
        row = await service.update_purchase_request(
            pr_id,
            str(current_user.organization_id),
            requester_id=_requester_scope(current_user),
            **data.model_dump(exclude_unset=True),
        )
        return _as_viewer(PurchaseRequestResponse, row, current_user)
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/purchase-requests/{pr_id}/submit",
    response_model=PurchaseRequestResponse,
)
async def submit_purchase_request(
    pr_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Submit a draft purchase request for approval.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only the caller's own request.
    """
    service = FinanceService(db)
    try:
        pr = await service.submit_purchase_request(
            pr_id,
            str(current_user.organization_id),
            requester_id=_requester_scope(current_user),
        )
        await log_audit_event(
            db=db,
            event_type="finance.purchase_request_submitted",
            event_category="finance",
            severity="info",
            event_data={"request_number": pr.request_number},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        # With its steps, as the detail endpoint returns it: the screen shows
        # this response as the request, and without them its Approval Timeline
        # read "This request has no approval steps" until a reload.
        payload = await _with_approval_steps(
            service,
            PurchaseRequestResponse.model_validate(pr),
            ApprovalEntityType.PURCHASE_REQUEST,
            pr.id,
            str(current_user.organization_id),
            current_user,
        )
        response = await _with_reimbursement_links(
            service, payload, KIND_PURCHASE, pr, str(current_user.organization_id)
        )
        await _commit_and_send_notices(db, service)
        return response
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/purchase-requests/{pr_id}/mark-ordered",
    response_model=PurchaseRequestResponse,
)
async def mark_pr_ordered(
    pr_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        row = await service.mark_pr_ordered(pr_id, str(current_user.organization_id))
        await _audit(
            db,
            current_user,
            "purchase_request_ordered",
            request_number=row.request_number,
        )
        return _as_viewer(PurchaseRequestResponse, row, current_user)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/purchase-requests/{pr_id}/mark-received",
    response_model=PurchaseRequestResponse,
)
async def mark_pr_received(
    pr_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        row = await service.mark_pr_received(pr_id, str(current_user.organization_id))
        await _audit(
            db,
            current_user,
            "purchase_request_received",
            request_number=row.request_number,
        )
        return _as_viewer(PurchaseRequestResponse, row, current_user)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/purchase-requests/{pr_id}/mark-paid",
    response_model=PurchaseRequestResponse,
)
async def mark_pr_paid(
    pr_id: str,
    actual_amount: Optional[Decimal] = Query(
        None, gt=0, max_digits=12, decimal_places=2
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Record a purchase request as paid, and what was actually paid.

    **Requires permission: finance.manage**

    ``actual_amount`` is what was paid (owner decision 2026-11-01): the
    screen always asks for it, the request shows any difference from the
    approved amount, and the budget line spends what was paid. Left out, the
    approved estimate is recorded, so an API client written before the
    amount was asked for keeps working. Refused with a 400 while the request
    has no uploaded receipt.

    An amount more than 10% over the approved one records no payment: the
    request goes back for approval at that amount and is returned with the
    status ``pending_approval`` (owner decision 2026-12-16).
    """
    service = FinanceService(db)
    try:
        pr = await service.mark_pr_paid(
            pr_id,
            str(current_user.organization_id),
            actual_amount,
            acted_by=str(current_user.id),
        )
        if pr.status == PurchaseRequestStatus.PENDING_APPROVAL:
            await log_audit_event(
                db=db,
                event_type="finance.purchase_request_returned_for_approval",
                event_category="finance",
                severity="warning",
                event_data={
                    "request_number": pr.request_number,
                    "approved_amount": str(pr.reapproval_from_amount),
                    "amount": str(pr.estimated_amount),
                },
                user_id=str(current_user.id),
                username=current_user.username,
            )
            payload = await _with_approval_steps(
                service,
                PurchaseRequestResponse.model_validate(pr),
                ApprovalEntityType.PURCHASE_REQUEST,
                pr.id,
                str(current_user.organization_id),
                current_user,
            )
            response = await _with_reimbursement_links(
                service, payload, KIND_PURCHASE, pr, str(current_user.organization_id)
            )
            await _commit_and_send_notices(db, service)
            return response
        await log_audit_event(
            db=db,
            event_type="finance.purchase_request_paid",
            event_category="finance",
            severity="info",
            event_data={
                "request_number": pr.request_number,
                "amount": str(pr.actual_amount),
                "approved_amount": str(pr.estimated_amount),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return _with_payment_warnings(PurchaseRequestResponse, pr, current_user)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/purchase-requests/{pr_id}/cancel",
    response_model=PurchaseRequestResponse,
)
async def cancel_purchase_request(
    pr_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Cancel a purchase request.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant this is the requester withdrawing their own
    draft; anything further along is the finance office's to cancel.
    """
    service = FinanceService(db)
    try:
        row = await service.cancel_purchase_request(
            pr_id,
            str(current_user.organization_id),
            requester_id=_requester_scope(current_user),
        )
        await _audit(
            db,
            current_user,
            "purchase_request_cancelled",
            request_number=row.request_number,
        )
        return _as_viewer(PurchaseRequestResponse, row, current_user)
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/purchase-requests/{pr_id}/reimbursement-report",
    response_model=ExpenseReportResponse,
    status_code=201,
)
async def create_reimbursement_report(
    pr_id: str,
    data: ReimbursementReportCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Claim back an approved purchase the requester paid for themselves.

    **Requires permission: finance.request or finance.manage**

    Raises a draft expense report linked to the request, with one line copied
    from it, for the requester to attach a receipt to and submit. Only the
    member who raised the request may; another member's request is a 404 to a
    caller without the manage grant.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        er = await service.create_reimbursement_report(
            pr_id,
            org_id,
            str(current_user.id),
            requester_scope=_requester_scope(current_user),
            **data.model_dump(exclude_unset=True),
        )
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_report_created",
            event_category="finance",
            severity="info",
            event_data={
                "report_number": er.report_number,
                "purchase_request_id": pr_id,
                "amount": str(er.total_amount),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return await _with_reimbursement_links(
            service, ExpenseReportResponse.model_validate(er), KIND_EXPENSE, er, org_id
        )
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


# ============================================
# Expense Reports
# ============================================


@router.get("/expense-reports", response_model=list[ExpenseReportResponse])
async def list_expense_reports(
    status: Optional[str] = Query(None),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.view", "finance.manage")
    ),
):
    """List expense reports.

    **Requires permission: finance.request, finance.view or finance.manage**

    Everyone but a finance manager sees only their own.
    """
    service = FinanceService(db)
    # A plain finance.view holder sees only their own reimbursement submissions;
    # finance managers see the whole queue (FIN-5). A finance.request holder
    # gets the same own-only view.
    restrict = (
        None
        if user_has_permission(current_user, "finance.manage")
        else str(current_user.id)
    )
    return await service.list_expense_reports(
        str(current_user.organization_id),
        pagination,
        status,
        restrict_to_user=restrict,
    )


@router.post(
    "/expense-reports",
    response_model=ExpenseReportResponse,
    status_code=201,
)
async def create_expense_report(
    data: ExpenseReportCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Raise an expense report, as the caller.

    **Requires permission: finance.request or finance.manage**
    """
    service = FinanceService(db)
    try:
        line_items_data = None
        if data.line_items:
            line_items_data = [li.model_dump() for li in data.line_items]
        er_data = data.model_dump(exclude={"line_items"})
        er = await service.create_expense_report(
            str(current_user.organization_id),
            str(current_user.id),
            line_items=line_items_data,
            charger_id=_requester_scope(current_user),
            **er_data,
        )
        return er
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


async def _readable_expense_report(service: FinanceService, er_id: str, user: User):
    """An expense report the caller may read, or 404.

    Its submitter, a finance manager, and its approvers (``reviews_entity``)
    — the approvals queue links an approver here to decide on it. Anyone else
    is told it does not exist, so the route is no oracle for which ids are
    real.
    """
    org_id = str(user.organization_id)
    er = await service.get_expense_report(er_id, org_id)
    if er is not None and not (
        user_has_permission(user, "finance.manage")
        or str(er.submitted_by) == str(user.id)
        or await service.reviews_entity(
            user,
            ApprovalEntityType.EXPENSE_REPORT,
            er.id,
            org_id,
            submitted=er.submitted_at is not None,
        )
    ):
        er = None
    if er is None:
        raise HTTPException(status_code=404, detail="Expense report not found")
    return er


@router.get("/expense-reports/{er_id}", response_model=ExpenseReportResponse)
async def get_expense_report(
    er_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "finance.request", "finance.view", "finance.manage", "finance.approve"
        )
    ),
):
    """An expense report, with its approval steps.

    **Requires permission: finance.request, finance.view, finance.manage or finance.approve**

    Read by its submitter, a finance manager, or one of its approvers;
    anyone else gets a 404.
    """
    service = FinanceService(db)
    er = await _readable_expense_report(service, er_id, current_user)
    payload = await _with_approval_steps(
        service,
        ExpenseReportResponse.model_validate(er),
        ApprovalEntityType.EXPENSE_REPORT,
        er.id,
        str(current_user.organization_id),
        current_user,
    )
    # Each line names the budget line it charges, labelled as the picker the
    # member chose it from labels it, so an approver sees where approval
    # commits the money without the budget pages' grant.
    labels = await service.budget_line_labels(
        str(current_user.organization_id),
        er.fiscal_year_id,
        [item.budget_id for item in payload.line_items],
    )
    for item in payload.line_items:
        item.budget_label = labels.get(item.budget_id) if item.budget_id else None
    return await _with_reimbursement_links(
        service, payload, KIND_EXPENSE, er, str(current_user.organization_id)
    )


@router.put("/expense-reports/{er_id}", response_model=ExpenseReportResponse)
async def update_expense_report(
    er_id: str,
    data: ExpenseReportUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Edit an expense report while it is still a draft or just submitted.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only the caller's own report.
    """
    service = FinanceService(db)
    try:
        return await service.update_expense_report(
            er_id,
            str(current_user.organization_id),
            requester_id=_requester_scope(current_user),
            **data.model_dump(exclude_unset=True),
        )
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/expense-reports/{er_id}/items",
    response_model=ExpenseLineItemResponse,
    status_code=201,
)
async def add_expense_line_item(
    er_id: str,
    data: ExpenseLineItemCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Add a line item to a draft expense report.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only to the caller's own report.
    """
    service = FinanceService(db)
    try:
        return await service.add_expense_line_item(
            er_id,
            str(current_user.organization_id),
            requester_id=_requester_scope(current_user),
            **data.model_dump(),
        )
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.put(
    "/expense-reports/{er_id}/items/{item_id}",
    response_model=ExpenseLineItemResponse,
)
async def update_expense_line_item(
    er_id: str,
    item_id: str,
    data: ExpenseLineItemUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Edit a line on a draft expense report.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only on the caller's own report. The line is
    found through its report, which is org-scoped.
    """
    service = FinanceService(db)
    try:
        return await service.update_expense_line_item(
            er_id,
            item_id,
            str(current_user.organization_id),
            requester_id=_requester_scope(current_user),
            **data.model_dump(exclude_unset=True),
        )
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.delete("/expense-reports/{er_id}/items/{item_id}", status_code=204)
async def delete_expense_line_item(
    er_id: str,
    item_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Remove a line from a draft expense report.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only from the caller's own report.
    """
    service = FinanceService(db)
    try:
        await service.delete_expense_line_item(
            er_id,
            item_id,
            str(current_user.organization_id),
            requester_id=_requester_scope(current_user),
        )
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/expense-reports/{er_id}/cancel",
    response_model=ExpenseReportResponse,
)
async def cancel_expense_report(
    er_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Withdraw or cancel an expense report.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant this is the member withdrawing their own draft;
    anything further along is the finance office's to cancel.
    """
    service = FinanceService(db)
    try:
        er = await service.cancel_expense_report(
            er_id,
            str(current_user.organization_id),
            requester_id=_requester_scope(current_user),
        )
        await log_audit_event(
            db=db,
            event_type="finance.expense_report_cancelled",
            event_category="finance",
            severity="info",
            event_data={"report_number": er.report_number},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return er
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/expense-reports/{er_id}/submit",
    response_model=ExpenseReportResponse,
)
async def submit_expense_report(
    er_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Submit a draft expense report for approval.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only the caller's own report.
    """
    service = FinanceService(db)
    try:
        er = await service.submit_expense_report(
            er_id,
            str(current_user.organization_id),
            requester_id=_requester_scope(current_user),
        )
        # With its steps, for the reason given in submit_purchase_request.
        payload = await _with_approval_steps(
            service,
            ExpenseReportResponse.model_validate(er),
            ApprovalEntityType.EXPENSE_REPORT,
            er.id,
            str(current_user.organization_id),
            current_user,
        )
        await _audit(
            db,
            current_user,
            "expense_report_submitted",
            report_number=er.report_number,
        )
        response = await _with_reimbursement_links(
            service, payload, KIND_EXPENSE, er, str(current_user.organization_id)
        )
        await _commit_and_send_notices(db, service)
        return response
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/expense-reports/{er_id}/mark-paid",
    response_model=ExpenseReportResponse,
)
async def mark_expense_paid(
    er_id: str,
    # 50: the column's width; a longer value failed in MySQL as a 500.
    payment_method: Optional[str] = Query(None, max_length=50),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        er = await service.mark_expense_paid(
            er_id,
            str(current_user.organization_id),
            payment_method,
            acted_by=str(current_user.id),
        )
        await log_audit_event(
            db=db,
            event_type="finance.expense_report_paid",
            event_category="finance",
            severity="info",
            event_data={
                "report_number": er.report_number,
                "amount": str(er.total_amount),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return _with_payment_warnings(ExpenseReportResponse, er, current_user)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/expense-reports/{er_id}/reimbursement-check",
    response_model=CheckRequestResponse,
    status_code=201,
)
async def request_reimbursement_check(
    er_id: str,
    data: ReimbursementCheckCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Pay an approved expense report by check.

    **Requires permission: finance.manage**

    Raises a check request payable to the member for what the report still
    owes them, in the member's name, and submits it through the check-request
    approval chain. Issuing that check marks the report paid.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        cr = await service.request_reimbursement_check(
            er_id, org_id, **data.model_dump(exclude_unset=True)
        )
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_check_requested",
            event_category="finance",
            severity="info",
            event_data={
                "request_number": cr.request_number,
                "expense_report_id": er_id,
                "amount": str(cr.amount),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        payload = await _with_approval_steps(
            service,
            CheckRequestResponse.model_validate(cr),
            ApprovalEntityType.CHECK_REQUEST,
            cr.id,
            org_id,
            current_user,
        )
        response = await _with_reimbursement_links(
            service, payload, KIND_CHECK, cr, org_id
        )
        await _commit_and_send_notices(db, service)
        return response
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


# ============================================
# Check Requests
# ============================================


@router.get("/check-requests", response_model=list[CheckRequestResponse])
async def list_check_requests(
    status: Optional[str] = Query(None),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.view", "finance.manage")
    ),
):
    """List check requests.

    **Requires permission: finance.request, finance.view or finance.manage**

    A caller without the view or manage grant sees only the requests they
    raised themselves.
    """
    service = FinanceService(db)
    rows = await service.list_check_requests(
        str(current_user.organization_id),
        pagination,
        status,
        restrict_to_user=_read_scope(current_user),
    )
    return [_as_viewer(CheckRequestResponse, r, current_user) for r in rows]


@router.post(
    "/check-requests",
    response_model=CheckRequestResponse,
    status_code=201,
)
async def create_check_request(
    data: CheckRequestCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Raise a check request, as the caller.

    **Requires permission: finance.request or finance.manage**

    ``advanceHolderId`` raises a cash advance on another member's behalf
    (owner decision 2026-11-01) and needs ``finance.manage``: the member,
    who must be a current member of the department, holds the advance, and
    the caller is recorded as ``raisedBy``, who may then neither approve it
    nor issue its check.
    """
    service = FinanceService(db)
    fields = data.model_dump()
    holder_id = fields.pop("advance_holder_id", None)
    on_behalf = bool(holder_id) and holder_id != str(current_user.id)
    if on_behalf and not user_has_permission(current_user, "finance.manage"):
        raise HTTPException(
            status_code=403,
            detail="Only the finance office can raise an advance for another member.",
        )
    try:
        cr = await service.create_check_request(
            str(current_user.organization_id),
            holder_id if on_behalf else str(current_user.id),
            charger_id=_requester_scope(current_user),
            raised_by=str(current_user.id) if on_behalf else None,
            **fields,
        )
        if on_behalf:
            await log_audit_event(
                db=db,
                event_type="finance.advance_raised_on_behalf",
                event_category="finance",
                severity="info",
                event_data={
                    "check_request_id": cr.id,
                    "request_number": cr.request_number,
                    "holder_id": holder_id,
                    "amount": str(cr.amount),
                },
                user_id=str(current_user.id),
                username=current_user.username,
                organization_id=str(current_user.organization_id),
            )
        return _as_viewer(CheckRequestResponse, cr, current_user)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/check-requests/{cr_id}", response_model=CheckRequestResponse)
async def get_check_request(
    cr_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "finance.request", "finance.view", "finance.manage", "finance.approve"
        )
    ),
):
    """A check request, with its approval steps.

    **Requires permission: finance.request, finance.view, finance.manage or finance.approve**

    Another member's request is a 404 to a caller without the view or
    manage grant, unless they are one of its approvers (``reviews_entity``):
    the approval email sends a named approver here to decide on it. The
    owner of the line named to cover a grant overrun counts as one, so they
    can read what they are asked to fund. ``finance.approve`` opens the route
    to an approver who raises no requests (an approvals administrator sent
    here from a cover approval); which request they may read is still
    ``reviews_entity``'s answer. A reader who sees it only as the cover
    line's owner, without a grant-figure permission, gets no amounts and no
    receipt (``amountsWithheld``).
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    cr = await _readable_check_request(service, current_user, cr_id, org_id)
    if not cr:
        raise HTTPException(status_code=404, detail="Check request not found")
    payload = await _with_approval_steps(
        service,
        CheckRequestResponse.model_validate(cr),
        ApprovalEntityType.CHECK_REQUEST,
        cr.id,
        str(current_user.organization_id),
        current_user,
    )
    payload = await _with_reimbursement_links(
        service, payload, KIND_CHECK, cr, str(current_user.organization_id)
    )
    if await service.reads_only_as_cover_owner(
        current_user, ApprovalEntityType.CHECK_REQUEST, cr, org_id
    ):
        _withhold_document_amounts(payload)
    return payload


@router.put("/check-requests/{cr_id}", response_model=CheckRequestResponse)
async def update_check_request(
    cr_id: str,
    data: CheckRequestUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Edit a check request while it is still a draft or just submitted.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only the caller's own request.
    """
    service = FinanceService(db)
    try:
        row = await service.update_check_request(
            cr_id,
            str(current_user.organization_id),
            requester_id=_requester_scope(current_user),
            **data.model_dump(exclude_unset=True),
        )
        return _as_viewer(CheckRequestResponse, row, current_user)
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/check-requests/{cr_id}/submit",
    response_model=CheckRequestResponse,
)
async def submit_check_request(
    cr_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Submit a draft check request for approval.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only the caller's own request.
    """
    service = FinanceService(db)
    try:
        cr = await service.submit_check_request(
            cr_id,
            str(current_user.organization_id),
            requester_id=_requester_scope(current_user),
        )
        # With its steps, for the reason given in submit_purchase_request.
        payload = await _with_approval_steps(
            service,
            CheckRequestResponse.model_validate(cr),
            ApprovalEntityType.CHECK_REQUEST,
            cr.id,
            str(current_user.organization_id),
            current_user,
        )
        await _audit(
            db,
            current_user,
            "check_request_submitted",
            request_number=cr.request_number,
        )
        response = await _with_reimbursement_links(
            service, payload, KIND_CHECK, cr, str(current_user.organization_id)
        )
        await _commit_and_send_notices(db, service)
        return response
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/check-requests/{cr_id}/cancel",
    response_model=CheckRequestResponse,
)
async def cancel_check_request(
    cr_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Withdraw or cancel a check request that has not been issued.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant this is the member withdrawing their own draft;
    anything further along is the finance office's to cancel. An issued
    check is voided instead.
    """
    service = FinanceService(db)
    try:
        cr = await service.cancel_check_request(
            cr_id,
            str(current_user.organization_id),
            requester_id=_requester_scope(current_user),
        )
        await log_audit_event(
            db=db,
            event_type="finance.check_request_cancelled",
            event_category="finance",
            severity="info",
            event_data={"request_number": cr.request_number},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return _as_viewer(CheckRequestResponse, cr, current_user)
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/check-requests/{cr_id}/issue",
    response_model=CheckRequestResponse,
)
async def issue_check(
    cr_id: str,
    # 1 to 50: the column's width (a longer one was a 500), and a check is
    # not issued without a number on it, spaces alone included.
    check_number: str = Query(..., min_length=1, max_length=50, pattern=r"\S"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        cr = await service.issue_check(
            cr_id,
            str(current_user.organization_id),
            check_number,
            acted_by=str(current_user.id),
        )
        await log_audit_event(
            db=db,
            event_type="finance.check_issued",
            event_category="finance",
            severity="info",
            event_data={
                "request_number": cr.request_number,
                "check_number": cr.check_number,
                "amount": str(cr.amount),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return _with_payment_warnings(CheckRequestResponse, cr, current_user)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/check-requests/{cr_id}/void",
    response_model=CheckRequestResponse,
)
async def void_check(
    cr_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        cr = await service.void_check(cr_id, str(current_user.organization_id))
        await log_audit_event(
            db=db,
            event_type="finance.check_voided",
            event_category="finance",
            severity="warning",
            event_data={
                "request_number": cr.request_number,
                "check_number": cr.check_number,
                "amount": str(cr.amount),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return _as_viewer(CheckRequestResponse, cr, current_user)
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


# ============================================
# Cash Advances
# ============================================


@router.get("/advances", response_model=list[AdvanceSummaryResponse])
async def list_advances(
    mine: bool = Query(False),
    outstanding_only: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.view", "finance.manage")
    ),
):
    """Issued cash advances with what each has left to account for, oldest
    first.

    **Requires permission: finance.request, finance.view or finance.manage**

    A caller without the view or manage grant sees only their own; ``mine``
    narrows anyone to their own, as the expense report form does.
    ``outstanding_only`` leaves out the advances fully accounted for.
    """
    scope = str(current_user.id) if mine else _read_scope(current_user)
    return await FinanceService(db).list_advances(
        str(current_user.organization_id),
        restrict_to_user=scope,
        outstanding_only=outstanding_only,
    )


@router.get("/advances/holders", response_model=list[AdvanceHolderResponse])
async def list_advance_holders(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """The members the finance office can raise a cash advance for: every
    current member of the department, by name.

    **Requires permission: finance.manage**

    The same rule creating one on a member's behalf enforces
    (``assert_holder_eligible``), so the picker offers no one it would refuse.
    """
    return await FinanceService(db).list_advance_holders(
        str(current_user.organization_id)
    )


@router.get("/advances/{advance_id}", response_model=AdvanceDetailResponse)
async def get_advance(
    advance_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.view", "finance.manage")
    ),
):
    """An issued cash advance, the reports accounting for it and the cash
    returned against it.

    **Requires permission: finance.request, finance.view or finance.manage**

    Another member's advance is a 404 to a caller without the view or manage
    grant.
    """
    try:
        return await FinanceService(db).get_advance(
            str(current_user.organization_id),
            advance_id,
            restrict_to_user=_read_scope(current_user),
        )
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post(
    "/advances/{advance_id}/returns",
    response_model=AdvanceReturnResponse,
    status_code=201,
)
async def record_advance_return(
    advance_id: str,
    data: AdvanceReturnCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Record unspent cash a member handed back against an advance.

    **Requires permission: finance.manage**

    Refused (400) for more than the advance has outstanding, a date in the
    future or before the advance, and for the member who owes it.
    """
    service = FinanceService(db)
    try:
        entry = await service.record_advance_return(
            str(current_user.organization_id),
            advance_id,
            str(current_user.id),
            data.amount,
            returned_at=data.returned_at,
            payment_method=data.payment_method,
            reference=data.reference,
            notes=data.notes,
        )
        await log_audit_event(
            db=db,
            event_type="finance.advance_return_recorded",
            event_category="finance",
            severity="info",
            event_data={
                "advance_id": advance_id,
                "return_id": entry.id,
                "amount": str(entry.amount),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return entry
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.delete("/advances/{advance_id}/returns/{return_id}", status_code=204)
async def delete_advance_return(
    advance_id: str,
    return_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Remove a return recorded by mistake.

    **Requires permission: finance.manage**

    Refused (400) once a QuickBooks export has carried it, and (409) while one
    is being prepared.
    """
    service = FinanceService(db)
    try:
        entry = await service.delete_advance_return(
            str(current_user.organization_id), advance_id, return_id
        )
        await log_audit_event(
            db=db,
            event_type="finance.advance_return_deleted",
            event_category="finance",
            severity="warning",
            event_data={
                "advance_id": advance_id,
                "return_id": return_id,
                "amount": str(entry.amount),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ExportInProgressError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


# ============================================
# Dues
# ============================================


@router.get("/dues-schedules", response_model=list[DuesScheduleResponse])
async def list_dues_schedules(
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    service = FinanceService(db)
    return await service.list_dues_schedules(
        str(current_user.organization_id), pagination
    )


@router.post(
    "/dues-schedules",
    response_model=DuesScheduleResponse,
    status_code=201,
)
async def create_dues_schedule(
    data: DuesScheduleCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        schedule = await service.create_dues_schedule(
            str(current_user.organization_id),
            str(current_user.id),
            **data.model_dump(),
        )
        await _audit(
            db,
            current_user,
            "dues_schedule_created",
            schedule_id=schedule.id,
            amount=str(schedule.amount),
        )
        return schedule
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.put("/dues-schedules/{schedule_id}", response_model=DuesScheduleResponse)
async def update_dues_schedule(
    schedule_id: str,
    data: DuesScheduleUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        schedule = await service.update_dues_schedule(
            schedule_id,
            str(current_user.organization_id),
            **data.model_dump(exclude_unset=True),
        )
        await _audit(
            db,
            current_user,
            "dues_schedule_updated",
            schedule_id=schedule.id,
            fields=sorted(data.model_fields_set),
        )
        return schedule
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/dues-schedules/{schedule_id}/generate",
    response_model=GenerateDuesResponse,
)
async def generate_member_dues(
    schedule_id: str,
    data: Optional[GenerateDuesRequest] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        count = await service.generate_member_dues(
            schedule_id,
            str(current_user.organization_id),
            data.period if data else None,
        )
        await _audit(
            db,
            current_user,
            "dues_generated",
            schedule_id=schedule_id,
            generated=count,
        )
        return {"generated": count, "exempt": service.dues_generated_exempt}
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get(
    "/dues-schedules/{schedule_id}/periods",
    response_model=list[DuesPeriodResponse],
)
async def list_dues_periods(
    schedule_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """The periods this dues schedule can bill now, oldest first.

    **Requires permission: finance.manage** — the gate on generating dues.
    """
    try:
        return await FinanceService(db).dues_periods(
            schedule_id, str(current_user.organization_id)
        )
    except ValueError as e:
        raise HTTPException(status_code=404, detail=safe_error_detail(e))


@router.get(
    "/dues-schedules/membership-type-options",
    response_model=list[FinanceNamedOptionResponse],
)
async def list_dues_membership_type_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """The membership types a dues schedule may be limited to.

    **Requires permission: finance.manage** — the schedule form's gate. The
    department's membership tiers, an id and a name each.
    """
    return await membership_type_options(db, str(current_user.organization_id))


@router.get("/dues", response_model=list[MemberDuesResponse])
async def list_member_dues(
    schedule_id: Optional[str] = Query(None),
    user_id: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view", "finance.manage")),
):
    # Member dues balances are individual financial records. `finance.view`
    # (roster-level read) must not expose one member's dues to another; only a
    # dues manager (`finance.manage`, the permission that records/waives
    # payments) may query across members. Everyone else is confined to their
    # own dues regardless of the requested user_id.
    if not user_has_permission(current_user, "finance.manage"):
        user_id = str(current_user.id)
    service = FinanceService(db)
    return await service.list_member_dues(
        str(current_user.organization_id), pagination, schedule_id, user_id, status
    )


@router.put("/dues/{dues_id}", response_model=MemberDuesResponse)
async def record_dues_payment(
    dues_id: str,
    data: MemberDuesPayment,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        dues = await service.record_dues_payment(
            dues_id,
            str(current_user.organization_id),
            recorded_by=str(current_user.id),
            **data.model_dump(),
        )
        # A resubmitted reference recorded nothing, so the audit trail must
        # not show a second payment (app-review FIN6-8).
        if service.dues_payment_was_duplicate:
            return dues
        await log_audit_event(
            db=db,
            event_type="finance.dues_payment_recorded",
            event_category="finance",
            severity="info",
            event_data={
                "dues_id": dues_id,
                "amount_paid": str(data.amount_paid),
                "excess_as_donation": data.excess_as_donation,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return dues
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/dues/{dues_id}/payments", response_model=list[DuesPaymentResponse])
async def list_dues_payments(
    dues_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view", "finance.manage")),
):
    """
    List every payment recorded against one member's dues, oldest first.

    The dues record itself carries only the derived total and the most recent
    payment's detail; this is the underlying ledger those are computed from,
    and the only place earlier payments can be read back.
    """
    service = FinanceService(db)
    try:
        viewer_user_id = None
        if not user_has_permission(current_user, "finance.manage"):
            viewer_user_id = str(current_user.id)
        payments = await service.list_dues_payments(
            dues_id,
            str(current_user.organization_id),
            viewer_user_id=viewer_user_id,
        )
        # Who recorded each payment, by name (owner decision 2026-11-01).
        names = await recorder_names(db, str(current_user.organization_id), payments)
        return [
            DuesPaymentResponse.model_validate(payment).model_copy(
                update={
                    "recorded_by_name": names.get(str(payment.recorded_by or "")),
                    "reversed_by_name": names.get(str(payment.reversed_by or "")),
                }
            )
            for payment in payments
        ]
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=404, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post(
    "/dues/{dues_id}/payments/{payment_id}/reverse",
    response_model=MemberDuesResponse,
)
async def reverse_dues_payment(
    dues_id: str,
    payment_id: str,
    data: DuesPaymentReverse,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """
    Take a returned or refunded payment back off a member's dues.

    The payment stays in the ledger, marked reversed with ``reason``, and the
    dues are owed again. Returns the dues as they now stand. A payment already
    reversed is refused with 400, and nobody may reverse one on their own dues.

    **Authentication required**
    **Requires permission: finance.manage**
    """
    service = FinanceService(db)
    try:
        dues = await service.reverse_dues_payment(
            dues_id,
            payment_id,
            str(current_user.organization_id),
            reversed_by=str(current_user.id),
            reason=data.reason,
        )
        # The reason stays on the payment: free text does not go into the
        # immutable audit log.
        await log_audit_event(
            db=db,
            event_type="finance.dues_payment_reversed",
            event_category="finance",
            severity="warning",
            event_data={
                "dues_id": dues_id,
                "payment_id": payment_id,
                "restored_status": dues.status.value,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return dues
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=safe_error_detail(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/my-dues", response_model=list[MyDuesResponse])
async def list_my_dues_endpoint(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The caller's own dues: owed, paid, due dates, late fees and payments.

    **Authentication required** — no permission (owner decision 2026-11-01,
    "My dues view"): the rows are confined to the caller's own dues, so a
    member with none gets an empty list, not a 403. ``GET /dues`` stays the
    Treasurer's list.
    """
    return await list_my_dues(
        db, str(current_user.organization_id), str(current_user.id)
    )


@router.post("/dues/{dues_id}/waive", response_model=MemberDuesResponse)
async def waive_dues(
    dues_id: str,
    data: MemberDuesWaive,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        dues = await service.waive_dues(
            dues_id,
            str(current_user.organization_id),
            str(current_user.id),
            data.reason,
        )
        await log_audit_event(
            db=db,
            event_type="finance.dues_waived",
            event_category="finance",
            severity="warning",
            event_data={"dues_id": dues_id},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return dues
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post("/dues/{dues_id}/unwaive", response_model=MemberDuesResponse)
async def unwaive_dues(
    dues_id: str,
    data: MemberDuesUnwaive,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """
    Reverse a waiver, returning the dues to whatever the payment ledger says.

    Payments against waived dues are refused, so this is the only way back —
    the case being "waived by mistake, then the member paid".
    """
    service = FinanceService(db)
    try:
        dues = await service.unwaive_dues(
            dues_id,
            str(current_user.organization_id),
            data.reason,
        )
        await log_audit_event(
            db=db,
            event_type="finance.dues_waiver_reversed",
            event_category="finance",
            severity="warning",
            event_data={
                "dues_id": dues_id,
                "restored_status": dues.status.value,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return dues
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post("/dues/{dues_id}/exempt", response_model=MemberDuesResponse)
async def exempt_dues(
    dues_id: str,
    data: MemberDuesExempt,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """
    Mark one member's dues exempt, with a reason: they owe nothing more on
    them and get no reminders or late fee.
    """
    service = FinanceService(db)
    try:
        dues = await service.exempt_dues(
            dues_id,
            str(current_user.organization_id),
            str(current_user.id),
            data.reason,
        )
        await log_audit_event(
            db=db,
            event_type="finance.dues_exempted",
            event_category="finance",
            severity="warning",
            event_data={"dues_id": dues_id},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return dues
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post("/dues/{dues_id}/unexempt", response_model=MemberDuesResponse)
async def unexempt_dues(
    dues_id: str,
    data: MemberDuesUnexempt,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Remove an exemption, returning the dues to what the payment ledger says."""
    service = FinanceService(db)
    try:
        dues = await service.unexempt_dues(dues_id, str(current_user.organization_id))
        await log_audit_event(
            db=db,
            event_type="finance.dues_exemption_removed",
            event_category="finance",
            severity="warning",
            event_data={
                "dues_id": dues_id,
                "restored_status": dues.status.value,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return dues
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/dues/summary", response_model=DuesSummaryResponse)
async def get_dues_summary(
    schedule_id: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view", "finance.manage")),
):
    # The same confinement as the list above, so the totals add up to the rows
    # beside them.
    user_id = (
        None
        if user_has_permission(current_user, "finance.manage")
        else str(current_user.id)
    )
    service = FinanceService(db)
    return await service.get_dues_summary(
        str(current_user.organization_id), schedule_id, user_id
    )


# ============================================
# Export
# ============================================


@router.get("/export/mappings", response_model=list[ExportMappingResponse])
async def list_export_mappings(
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    return await service.list_export_mappings(
        str(current_user.organization_id), pagination
    )


@router.post(
    "/export/mappings",
    response_model=ExportMappingResponse,
    status_code=201,
)
async def create_export_mapping(
    data: ExportMappingCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        mapping = await service.create_export_mapping(
            str(current_user.organization_id),
            **data.model_dump(),
        )
        await _audit(
            db,
            current_user,
            "export_mapping_created",
            mapping_id=mapping.id,
            internal_category=mapping.internal_category,
        )
        return mapping
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.put("/export/mappings/{mapping_id}", response_model=ExportMappingResponse)
async def update_export_mapping(
    mapping_id: str,
    data: ExportMappingUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        mapping = await service.update_export_mapping(
            mapping_id,
            str(current_user.organization_id),
            **data.model_dump(exclude_unset=True),
        )
        await _audit(
            db,
            current_user,
            "export_mapping_updated",
            mapping_id=mapping.id,
            fields=sorted(data.model_fields_set),
        )
        return mapping
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.delete("/export/mappings/{mapping_id}", status_code=204)
async def delete_export_mapping(
    mapping_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    try:
        await service.delete_export_mapping(
            mapping_id, str(current_user.organization_id)
        )
        await _audit(db, current_user, "export_mapping_deleted", mapping_id=mapping_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/export/readiness", response_model=ExportReadinessResponse)
async def get_export_readiness(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    return await service.get_export_readiness(str(current_user.organization_id))


@router.put("/export/dues-accounts", response_model=DuesExportReadinessResponse)
async def set_dues_default_accounts(
    data: DuesDefaultAccountsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Set the QuickBooks accounts a dues payment posts to when its schedule
    names none.

    **Requires permission: finance.manage**

    ``incomeAccount`` is credited and ``depositAccount`` (the bank account) is
    debited; null or blank clears one. Accounts Payable and Receivable are
    refused (400), as everywhere in the export. Answers with every schedule's
    resolved accounts.
    """
    org_id = str(current_user.organization_id)
    service = FinanceService(db)
    try:
        income, deposit = await service.set_dues_default_accounts(
            org_id, data.income_account, data.deposit_account
        )
        await log_audit_event(
            db=db,
            event_type="finance.dues_export_accounts_set",
            event_category="finance",
            severity="info",
            event_data={
                "income_account": income or None,
                "deposit_account": deposit or None,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return (await service.get_export_readiness(org_id))["dues"]
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.put("/export/advance-accounts", response_model=AdvanceExportReadinessResponse)
async def set_advance_accounts(
    data: AdvanceAccountsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Set the QuickBooks accounts cash advances post to.

    **Requires permission: finance.manage**

    ``advancesAccount`` is the asset account an advance is owed on until it is
    accounted for; ``cashAccount`` the bank account it is paid from and
    returned to. Null or blank clears one. Accounts Payable and Receivable are
    refused (400), as everywhere in the export.
    """
    org_id = str(current_user.organization_id)
    service = FinanceService(db)
    try:
        advances, cash = await service.set_advance_accounts(
            org_id, data.advances_account, data.cash_account
        )
        await log_audit_event(
            db=db,
            event_type="finance.advance_export_accounts_set",
            event_category="finance",
            severity="info",
            event_data={
                "advances_account": advances or None,
                "cash_account": cash or None,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return (await service.get_export_readiness(org_id))["advances"]
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.post("/export/transactions")
async def generate_export(
    data: ExportRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Stream the period's payments as a QuickBooks journal-entry import.

    **Requires permission: finance.manage**

    Payments an earlier complete export carried are left out unless
    ``includeExported`` is true, and a check voided after it was exported gets
    a reversing entry dated the day it was voided. Payments are recorded as
    exported only once the whole file has been produced. A second export while
    one is still running is 409.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    try:
        csv_stream = await service.generate_export(
            org_id,
            str(current_user.id),
            data.date_range_start,
            data.date_range_end,
            data.file_format,
            include_exported=data.include_exported,
            deleted_export_ids=data.deleted_export_ids,
        )
        # Named for the department's calendar days it covers, so a month's
        # file does not overwrite the last one in the treasurer's downloads.
        tz = await resolve_scheduling_timezone(db, org_id)
        filename = download_names.descriptive_filename(
            "quickbooks-journal",
            data.date_range_start.astimezone(tz).date(),
            data.date_range_end.astimezone(tz).date(),
            extension=".csv",
        )
        return StreamingResponse(
            content=csv_stream,
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    except ReimportConfirmationRequired as e:
        raise CodedHTTPException(
            status_code=409,
            detail={"message": str(e), "exportIds": e.export_ids},
            error_code=ErrorCode.FIN_REIMPORT_CONFIRMATION_REQUIRED,
        )
    except (BudgetLimitExceededError, ExportInProgressError) as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/export/logs", response_model=list[ExportLogResponse])
async def list_export_logs(
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    service = FinanceService(db)
    return await service.list_export_logs(str(current_user.organization_id), pagination)


@router.post("/export/logs/{log_id}/imported", response_model=ExportLogResponse)
async def confirm_export_imported(
    log_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Record that an export's file was imported into QuickBooks.

    **Requires permission: finance.manage**

    Only a complete export can be confirmed (400 otherwise). Once confirmed,
    sending its payments again is refused (409, ``LB-FIN-001``) unless the
    request names it in ``deletedExportIds``.
    """
    org_id = str(current_user.organization_id)
    service = FinanceService(db)
    try:
        await service.confirm_export_imported(org_id, log_id, str(current_user.id))
        await log_audit_event(
            db=db,
            event_type="finance.export_import_confirmed",
            event_category="finance",
            severity="info",
            event_data={"export_log_id": log_id},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return await service.get_export_log_row(org_id, log_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.delete("/export/logs/{log_id}/imported", response_model=ExportLogResponse)
async def withdraw_export_imported(
    log_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Undo a confirmation that an export was imported into QuickBooks.

    **Requires permission: finance.manage**
    """
    org_id = str(current_user.organization_id)
    service = FinanceService(db)
    try:
        await service.withdraw_export_imported(org_id, log_id)
        await log_audit_event(
            db=db,
            event_type="finance.export_import_withdrawn",
            event_category="finance",
            severity="info",
            event_data={"export_log_id": log_id},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return await service.get_export_log_row(org_id, log_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/export/chart-of-accounts", response_model=QuickBooksChartResponse)
async def get_chart_of_accounts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """The QuickBooks chart of accounts the export checks names against.

    **Requires permission: finance.manage**
    """
    service = FinanceService(db)
    return await service.get_chart_of_accounts(str(current_user.organization_id))


@router.post("/export/chart-of-accounts", response_model=QuickBooksChartResponse)
async def upload_chart_of_accounts(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Replace the chart of accounts with QuickBooks' Account List report.

    **Requires permission: finance.manage**

    Takes the report as exported from QuickBooks Online (.xlsx or .csv).
    Once a chart is on file, an export posting to an account it does not
    list is refused, and readiness reports the account as ``not_in_chart``.
    """
    org_id = str(current_user.organization_id)
    try:
        raw = await read_upload_limited(file, MAX_CHART_FILE_BYTES)
    except ValueError:
        raise HTTPException(
            status_code=413,
            detail="The file is larger than an Account List report can be (5 MB).",
        )
    # Before parsing, as for every upload (app/services/upload_scanning.py).
    await reject_if_malicious(
        db,
        raw,
        upload_kind="finance_chart_of_accounts",
        detected_mime=None,
        user=current_user,
    )
    try:
        accounts = parse_chart_of_accounts(raw, file.filename or "")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    service = FinanceService(db)
    try:
        await service.replace_chart_of_accounts(org_id, str(current_user.id), accounts)
        await log_audit_event(
            db=db,
            event_type="finance.chart_of_accounts_uploaded",
            event_category="finance",
            severity="info",
            event_data={"account_count": len(accounts)},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return await service.get_chart_of_accounts(org_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.delete("/export/chart-of-accounts", status_code=204)
async def clear_chart_of_accounts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Remove the uploaded chart of accounts, which stops the name check.

    **Requires permission: finance.manage**
    """
    service = FinanceService(db)
    try:
        await service.clear_chart_of_accounts(str(current_user.organization_id))
        await log_audit_event(
            db=db,
            event_type="finance.chart_of_accounts_cleared",
            event_category="finance",
            severity="info",
            event_data={},
            user_id=str(current_user.id),
            username=current_user.username,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


# ============================================
# Dashboard
# ============================================


@router.get("/dashboard", response_model=FinanceDashboardResponse)
async def get_dashboard(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.view")),
):
    service = FinanceService(db)
    try:
        return await service.get_dashboard(str(current_user.organization_id))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


# ============================================
# Receipts
# ============================================
# An uploaded receipt is a Document under Finance > Receipts
# (docs/FILE_STORAGE_HARDENING.md decision 13). The finance record's own rules
# decide who attaches and who opens it: the member who raised the request, or
# a finance officer. The Finance folder itself opens only to finance rights,
# so the member reaches their own receipt here and not by browsing Documents.
#
# Replacing a receipt links the new file and leaves the old one in the folder:
# a receipt is evidence for an approval, and swapping it should not erase what
# was there when the approver looked.

# A requester may still attach while the purchase has not been settled; a
# finance manager may until the request is closed out.
_PR_RECEIPT_CLOSED = {PurchaseRequestStatus.DENIED, PurchaseRequestStatus.CANCELLED}
_PR_RECEIPT_CLOSED_TO_REQUESTER = _PR_RECEIPT_CLOSED | {
    PurchaseRequestStatus.PAID,
    PurchaseRequestStatus.REIMBURSED,
}
# A check request's receipt follows the purchase request's rule: its
# requester until the check goes out, the finance office until it is closed.
_CR_RECEIPT_CLOSED = {
    CheckRequestStatus.DENIED,
    CheckRequestStatus.CANCELLED,
    CheckRequestStatus.VOIDED,
}
_CR_RECEIPT_CLOSED_TO_REQUESTER = _CR_RECEIPT_CLOSED | {CheckRequestStatus.ISSUED}
# Line-item receipts are the evidence an approver reviews, so a requester may
# change them only while the report itself is still editable.
_ER_RECEIPT_CLOSED = {ExpenseReportStatus.DENIED, ExpenseReportStatus.CANCELLED}
_ER_RECEIPT_OPEN_TO_REQUESTER = {
    ExpenseReportStatus.DRAFT,
    ExpenseReportStatus.SUBMITTED,
}


async def _require_year_open(
    service: FinanceService, fiscal_year_id: Optional[str], org_id: str
) -> None:
    """A locked year takes nothing at all; a closing year still takes receipts,
    from members and the finance office alike."""
    try:
        await service.require_year_accepts(fiscal_year_id, org_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))


async def _lock_receipts_folder(db: AsyncSession, user: User) -> DocumentFolder:
    """Finance > Receipts, share-locked before the request or report is.

    The folder comes before the finance record in the cross-feature lock
    order (DOC-31; the canonical lock order in documents_service), so it is
    taken first here, ahead of the record's row lock.
    """
    return await DocumentsService(db).lock_finance_receipts_folder(user.organization_id)


async def _prepare_receipt(
    db: AsyncSession, file: UploadFile, user: User
) -> PreparedUpload:
    """The receipt read, scanned and its photo converted or stripped, before
    the receipts folder and the finance record are locked."""
    return await module_documents.prepare_document_upload(
        db,
        file,
        rules=module_documents.RECEIPT_FILE_RULES,
        upload_kind="finance_receipt",
        user=user,
    )


async def _store_receipt(
    db: AsyncSession,
    file: PreparedUpload,
    user: User,
    folder: DocumentFolder,
    name: str,
    source_id: str,
):
    return await module_documents.store_as_document(
        db,
        file,
        user=user,
        folder=folder,
        name=name,
        source_type="finance_receipt",
        source_id=source_id,
    )


async def _audit_receipt(db: AsyncSession, user: User, record: str, document, previous):
    await log_audit_event(
        db=db,
        event_type="finance.receipt_attached",
        event_category="finance",
        severity="info",
        event_data={
            "record": record,
            "document_id": str(document.id),
            "replaced_document_id": previous,
            "file_type": document.file_type,
            "file_size": document.file_size,
        },
        user_id=str(user.id),
        username=user.username,
    )


@router.post(
    "/purchase-requests/{pr_id}/receipt", response_model=PurchaseRequestResponse
)
async def upload_purchase_request_receipt(
    pr_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Attach a receipt (PDF or image) to a purchase request.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only to the caller's own request, and not once
    it is paid.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    requester = _requester_scope(current_user)
    # Before any lock: a HEIC receipt's conversion can take 25 seconds.
    receipt = await _prepare_receipt(db, file, current_user)
    folder = await _lock_receipts_folder(db, current_user)
    pr = await service.get_purchase_request(
        pr_id, org_id, for_update=True, restrict_to_user=requester
    )
    if not pr:
        raise HTTPException(status_code=404, detail="Purchase request not found")
    closed = _PR_RECEIPT_CLOSED_TO_REQUESTER if requester else _PR_RECEIPT_CLOSED
    if pr.status in closed:
        raise HTTPException(
            status_code=400,
            detail="A receipt can't be attached to a request in this status",
        )
    await _require_year_open(service, pr.fiscal_year_id, org_id)

    document = await _store_receipt(
        db, receipt, current_user, folder, f"Receipt {pr.request_number}", str(pr.id)
    )
    previous = pr.receipt_document_id
    try:
        pr.receipt_document_id = str(document.id)
        await db.flush()
        await db.refresh(pr, ["updated_at"])
        await _audit_receipt(db, current_user, pr.request_number, document, previous)
    except Exception:
        await module_documents.discard_file(document)
        raise
    payload = await _with_approval_steps(
        service,
        PurchaseRequestResponse.model_validate(pr),
        ApprovalEntityType.PURCHASE_REQUEST,
        pr.id,
        org_id,
        current_user,
    )
    return await _with_reimbursement_links(service, payload, KIND_PURCHASE, pr, org_id)


@router.get("/purchase-requests/{pr_id}/receipt")
async def download_purchase_request_receipt(
    pr_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "finance.request", "finance.view", "finance.manage", "finance.approve"
        )
    ),
):
    """The receipt uploaded to a purchase request.

    **Requires permission: finance.request, finance.view, finance.manage or finance.approve**

    Readable by whoever may read the request itself, except a reader who
    sees it only as its cover line's owner: a receipt shows what was paid.
    """
    org_id = str(current_user.organization_id)
    service = FinanceService(db)
    pr = await _readable_purchase_request(service, current_user, pr_id, org_id)
    if (
        not pr
        or not pr.receipt_document_id
        or await service.reads_only_as_cover_owner(
            current_user, ApprovalEntityType.PURCHASE_REQUEST, pr, org_id
        )
    ):
        raise HTTPException(status_code=404, detail="Receipt not found")
    tz = await resolve_scheduling_timezone(db, org_id)
    return await module_documents.serve_document(
        db,
        pr.receipt_document_id,
        current_user,
        name_parts=(pr.request_number, pr.vendor, "Receipt"),
        fallback="receipt",
        day=download_names.local_day(pr.created_at, tz),
        folder_rights=False,
    )


@router.post("/check-requests/{cr_id}/receipt", response_model=CheckRequestResponse)
async def upload_check_request_receipt(
    cr_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Attach the receipt or invoice (PDF or image) a check request pays.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only to the caller's own request, and not once
    the check is issued. Issuing the check needs one (owner decision
    2026-11-01), an advance's and a reimbursement check's aside.
    """
    service = FinanceService(db)
    org_id = str(current_user.organization_id)
    requester = _requester_scope(current_user)
    # Before any lock: a HEIC receipt's conversion can take 25 seconds.
    receipt = await _prepare_receipt(db, file, current_user)
    folder = await _lock_receipts_folder(db, current_user)
    cr = await service.get_check_request(
        cr_id, org_id, for_update=True, restrict_to_user=requester
    )
    if not cr:
        raise HTTPException(status_code=404, detail="Check request not found")
    closed = _CR_RECEIPT_CLOSED_TO_REQUESTER if requester else _CR_RECEIPT_CLOSED
    if cr.status in closed:
        raise HTTPException(
            status_code=400,
            detail="A receipt can't be attached to a request in this status",
        )
    await _require_year_open(service, cr.fiscal_year_id, org_id)

    document = await _store_receipt(
        db, receipt, current_user, folder, f"Receipt {cr.request_number}", str(cr.id)
    )
    previous = cr.receipt_document_id
    try:
        cr.receipt_document_id = str(document.id)
        await db.flush()
        await db.refresh(cr, ["updated_at"])
        await _audit_receipt(db, current_user, cr.request_number, document, previous)
    except Exception:
        await module_documents.discard_file(document)
        raise
    payload = await _with_approval_steps(
        service,
        CheckRequestResponse.model_validate(cr),
        ApprovalEntityType.CHECK_REQUEST,
        cr.id,
        org_id,
        current_user,
    )
    return await _with_reimbursement_links(service, payload, KIND_CHECK, cr, org_id)


@router.get("/check-requests/{cr_id}/receipt")
async def download_check_request_receipt(
    cr_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "finance.request", "finance.view", "finance.manage", "finance.approve"
        )
    ),
):
    """The receipt uploaded to a check request.

    **Requires permission: finance.request, finance.view, finance.manage or finance.approve**

    Readable by whoever may read the request itself, except a reader who
    sees it only as its cover line's owner: a receipt shows what was paid.
    """
    org_id = str(current_user.organization_id)
    service = FinanceService(db)
    cr = await _readable_check_request(service, current_user, cr_id, org_id)
    if (
        not cr
        or not cr.receipt_document_id
        or await service.reads_only_as_cover_owner(
            current_user, ApprovalEntityType.CHECK_REQUEST, cr, org_id
        )
    ):
        raise HTTPException(status_code=404, detail="Receipt not found")
    tz = await resolve_scheduling_timezone(db, org_id)
    return await module_documents.serve_document(
        db,
        cr.receipt_document_id,
        current_user,
        name_parts=(cr.request_number, cr.payee_name, "Receipt"),
        fallback="receipt",
        day=download_names.local_day(cr.created_at, tz),
        folder_rights=False,
    )


async def _expense_line_item(er, item_id: str):
    item = next((i for i in er.line_items if str(i.id) == str(item_id)), None)
    if item is None:
        raise HTTPException(status_code=404, detail="Expense line item not found")
    return item


async def _locked_expense_line_item(db: AsyncSession, er, item_id: str):
    """The line as last committed, locked; call after the report's row lock.

    ``er.line_items`` comes from a separate, non-locking SELECT, which under
    REPEATABLE READ answers from the snapshot the request opened with. The
    receipt upload prepares its file before taking any lock, so a line deleted
    in that window is still in the collection, and writing the receipt onto
    it raises StaleDataError at flush. A locking read sees the delete and
    ``populate_existing`` refreshes the stale instance in the identity map.
    """
    item = (
        await db.execute(
            select(ExpenseLineItem)
            .where(
                ExpenseLineItem.id == str(item_id),
                ExpenseLineItem.expense_report_id == str(er.id),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if item is None:
        raise HTTPException(status_code=404, detail="Expense line item not found")
    return item


@router.post(
    "/expense-reports/{er_id}/items/{item_id}/receipt",
    response_model=ExpenseLineItemResponse,
)
async def upload_expense_line_item_receipt(
    er_id: str,
    item_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Attach a receipt (PDF or image) to an expense line item.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only on the caller's own report, while it is a
    draft or just submitted.
    """
    org_id = str(current_user.organization_id)
    requester = _requester_scope(current_user)
    # Before any lock: a HEIC receipt's conversion can take 25 seconds.
    receipt = await _prepare_receipt(db, file, current_user)
    folder = await _lock_receipts_folder(db, current_user)
    er = await FinanceService(db).get_expense_report(
        er_id, org_id, restrict_to_user=requester, for_update=True
    )
    if not er:
        raise HTTPException(status_code=404, detail="Expense report not found")
    if (
        er.status not in _ER_RECEIPT_OPEN_TO_REQUESTER
        if requester
        else er.status in _ER_RECEIPT_CLOSED
    ):
        raise HTTPException(
            status_code=400,
            detail="A receipt can't be attached to a report in this status",
        )
    await _require_year_open(FinanceService(db), er.fiscal_year_id, org_id)
    item = await _locked_expense_line_item(db, er, item_id)

    document = await _store_receipt(
        db, receipt, current_user, folder, f"Receipt {er.report_number}", str(item.id)
    )
    previous = item.receipt_document_id
    try:
        item.receipt_document_id = str(document.id)
        await db.flush()
        await _audit_receipt(db, current_user, er.report_number, document, previous)
    except Exception:
        await module_documents.discard_file(document)
        raise
    return ExpenseLineItemResponse.model_validate(item)


async def _audit_line_receipt(
    db: AsyncSession, user: User, event_type: str, er_id: str, item_id: str, document_id
):
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="finance",
        severity="info",
        event_data={
            "expense_report_id": er_id,
            "line_item_id": item_id,
            "document_id": document_id,
        },
        user_id=str(user.id),
        username=user.username,
    )


@router.post(
    "/expense-reports/{er_id}/items/{item_id}/receipt/share",
    response_model=ExpenseLineItemResponse,
)
async def share_expense_line_item_receipt(
    er_id: str,
    item_id: str,
    data: ShareLineReceiptRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Use the receipt already on another line of the same report.

    **Requires permission: finance.request or finance.manage**

    One upload covering several lines (owner decision 2026-11-01): a hotel
    folio for the room and the parking. Without the manage grant, only on the
    caller's own report, while it is a draft or just submitted, as an upload.
    The document cannot be deleted while a submitted line refers to it.
    """
    org_id = str(current_user.organization_id)
    try:
        item, document_id = await FinanceService(db).share_line_receipt(
            er_id,
            item_id,
            data.from_item_id,
            org_id,
            requester_id=_requester_scope(current_user),
        )
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await _audit_line_receipt(
        db, current_user, "finance.receipt_shared", er_id, item_id, document_id
    )
    return ExpenseLineItemResponse.model_validate(item)


@router.delete(
    "/expense-reports/{er_id}/items/{item_id}/receipt",
    response_model=ExpenseLineItemResponse,
)
async def detach_expense_line_item_receipt(
    er_id: str,
    item_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Take the receipt off one line of a draft report.

    **Requires permission: finance.request or finance.manage**

    Other lines sharing it keep it, and the document stays under Finance >
    Receipts. Without the manage grant, only on the caller's own report.
    """
    org_id = str(current_user.organization_id)
    try:
        item, document_id = await FinanceService(db).detach_line_receipt(
            er_id, item_id, org_id, requester_id=_requester_scope(current_user)
        )
    except FinanceEntityNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await _audit_line_receipt(
        db, current_user, "finance.receipt_detached", er_id, item_id, document_id
    )
    return ExpenseLineItemResponse.model_validate(item)


@router.get("/expense-reports/{er_id}/items/{item_id}/receipt")
async def download_expense_line_item_receipt(
    er_id: str,
    item_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "finance.request", "finance.view", "finance.manage", "finance.approve"
        )
    ),
):
    """The receipt uploaded to an expense line item.

    **Requires permission: finance.request, finance.view, finance.manage or finance.approve**

    Readable by whoever may read the report itself: its submitter, a finance
    manager, or one of its approvers.
    """
    er = await _readable_expense_report(FinanceService(db), er_id, current_user)
    item = await _expense_line_item(er, item_id)
    if not item.receipt_document_id:
        raise HTTPException(status_code=404, detail="Receipt not found")
    return await module_documents.serve_document(
        db,
        item.receipt_document_id,
        current_user,
        name_parts=(er.report_number, item.merchant or item.description, "Receipt"),
        fallback="receipt",
        day=incurred_day(item.date_incurred),
        folder_rights=False,
    )
