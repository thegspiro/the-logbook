"""
Reimbursement request endpoints (Finance).

A member asks to be paid back before they spend -- EMT school, a conference
-- and the department approves it through its approval chains. Mounted under
``/finance`` with the Finance module gate.

Who sees what follows the other Finance requests: ``finance.request`` (every
member) files and reads their own; ``finance.view`` and ``finance.manage``
read everyone's; only ``finance.manage`` edits, submits or cancels someone
else's and sets up request types. A member an approval step names reads the
request it asks them to decide (``FinanceService.reviews_entity``).

After approval the member claims the course is done
(``reimbursement_request_completion``), and ``finance.manage`` verifies the
claim or sends it back; nobody verifies their own.
"""

from datetime import date
from decimal import Decimal
from typing import Optional

from fastapi import (
    APIRouter,
    Body,
    Depends,
    File,
    Form,
    HTTPException,
    Path,
    Query,
    UploadFile,
)
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    PaginationParams,
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.finance import (
    ApprovalEntityType,
    CheckRequestStatus,
    ExpenseReportStatus,
    FiscalYearStatus,
)
from app.models.reimbursement_request import (
    CLOSED_PART_PAID,
    ReimbursementRequest,
    ReimbursementRequestDocument,
    ReimbursementRequestStatus,
    ReimbursementRequestType,
)
from app.models.user import User
from app.schemas.finance import ApprovalRoutePreviewResponse, ApprovalStepRecordResponse
from app.schemas.reimbursement_request import (
    MAX_PAYOUT_STAGES,
    CompletionClaim,
    CompletionDeadlineExtension,
    CompletionDecision,
    CompletionReturn,
    GateResultResponse,
    MemberYearRequestResponse,
    PayoutPaymentResponse,
    PayoutStageResponse,
    ReimbursementAttachmentResponse,
    ReimbursementRequestCreate,
    ReimbursementRequestResponse,
    ReimbursementRequestUpdate,
    ReimbursementTypeCreate,
    ReimbursementTypeResponse,
    ReimbursementTypeUpdate,
    RepaymentRecord,
    RepaymentResponse,
    SubmitRequest,
)
from app.services import module_documents
from app.services.clearance_policy import ClearanceActivity
from app.services.documents_service import DocumentsService
from app.services.finance_approval_notifications import send_approval_notices
from app.services.finance_service import (
    BudgetLimitExceededError,
    FinanceEntityNotFoundError,
)
from app.services.reimbursement_completion_notifications import (
    CLAIMED,
    RETURNED,
    VERIFIED,
    send_completion_notice,
)
from app.services.reimbursement_request_commitment import (
    commitment_ends_on,
    commitment_starts_on,
)
from app.services.reimbursement_request_completion import (
    awaiting_verification,
    may_review_claim,
    missing_proof,
    open_to_claim,
)
from app.services.reimbursement_request_expiry import held_to_deadline, is_past_due
from app.services.reimbursement_request_payouts import (
    STATE_READY,
    any_paid_or_paying,
    outstanding_hold,
    payments_by_stage,
    pays_member,
    pays_vendor,
    planned_stages,
    stage_state,
    year_has_started,
)
from app.services.reimbursement_request_repayment import repayment_outstanding
from app.services.reimbursement_request_service import (
    OPEN_STATUSES,
    ReimbursementRequestService,
    ReimbursementTypeInUseError,
    missing_cost_lines,
    missing_documents,
    retired_cost_lines,
    vendor_is_preferred_now,
)
from app.services.staffing_clearance_service import StaffingClearanceService
from app.services.suspension_policy import is_suspended
from app.utils import download_names
from app.utils.org_timezone import resolve_scheduling_timezone

router = APIRouter()

ENTITY = ApprovalEntityType.REIMBURSEMENT_REQUEST
NOT_FOUND = "Reimbursement request not found"

# A request a file may still be added to: by its member, while it is being
# filed or decided (an approver may ask for something more), and after
# approval as proof for a claim not yet sent; by the finance office, until
# it is closed.
_ATTACH_OPEN_TO_REQUESTER = (
    ReimbursementRequestStatus.DRAFT,
    ReimbursementRequestStatus.PENDING_APPROVAL,
)


def _claim_still_open(request: ReimbursementRequest, today: date) -> bool:
    """Approved with no claim sent and its deadline not passed. Past the
    deadline the claim is gone (ReimbursementRequestService.claim_completion
    refuses it), so proof for it is no longer added or taken away either."""
    return open_to_claim(request) and not is_past_due(request, today)


def _takes_files(
    request: ReimbursementRequest, *, requester: bool, today: date
) -> bool:
    if not requester:
        return request.status in OPEN_STATUSES
    return request.status in _ATTACH_OPEN_TO_REQUESTER or _claim_still_open(
        request, today
    )


def _file_removable(
    request: ReimbursementRequest,
    attachment: ReimbursementRequestDocument,
    today: date,
) -> bool:
    """Any file of a draft; once submitted its files are what it was decided
    on, apart from completion proof not yet sent with a claim."""
    return request.status == ReimbursementRequestStatus.DRAFT or (
        attachment.for_completion and _claim_still_open(request, today)
    )


def _manages(user: User) -> bool:
    return user_has_permission(user, "finance.manage")


def _sees_all(user: User) -> bool:
    return _manages(user) or user_has_permission(user, "finance.view")


def _read_scope(user: User) -> Optional[str]:
    return None if _sees_all(user) else str(user.id)


def _requester_scope(user: User) -> Optional[str]:
    return None if _manages(user) else str(user.id)


def _service_error(e: Exception) -> HTTPException:
    if isinstance(e, HTTPException):
        return e
    if isinstance(e, FinanceEntityNotFoundError):
        return HTTPException(status_code=404, detail=str(e))
    if isinstance(e, (ReimbursementTypeInUseError, BudgetLimitExceededError)):
        return HTTPException(status_code=409, detail=str(e))
    if isinstance(e, ValueError):
        return HTTPException(status_code=400, detail=safe_error_detail(e))
    return HTTPException(status_code=500, detail=safe_error_detail(e))


async def _commit_and_send_notices(
    db: AsyncSession, service: ReimbursementRequestService
) -> None:
    """Commit, then send the approval emails the change queued, so none
    announces a step a later failure rolled back."""
    notices = service.finance.take_approval_notices()
    if not notices:
        return
    await db.commit()
    await send_approval_notices(db, notices)


def _type_response(
    request_type: ReimbursementRequestType, counts: Optional[dict] = None
) -> ReimbursementTypeResponse:
    payload = ReimbursementTypeResponse.model_validate(request_type)
    payload.budget_category_name = (
        request_type.budget_category.name if request_type.budget_category else None
    )
    payload.approval_chain_name = (
        request_type.approval_chain.name if request_type.approval_chain else None
    )
    payload.training_course_name = (
        request_type.training_course.name if request_type.training_course else None
    )
    payload.request_count = (counts or {}).get(request_type.id, 0)
    return payload


def _budget_hold(request: ReimbursementRequest) -> Optional[str]:
    """How an approved request stands on its line (reimbursement_request_budget)."""
    if request.status != ReimbursementRequestStatus.APPROVED or not request.budget_id:
        return None
    if request.budget_held_at is not None:
        return "held"
    if request.fiscal_year and request.fiscal_year.status == FiscalYearStatus.DRAFT:
        return "planned"
    return None


def _summary(request: ReimbursementRequest) -> ReimbursementRequestResponse:
    return ReimbursementRequestResponse(
        id=request.id,
        organization_id=request.organization_id,
        request_number=request.request_number,
        request_type_id=request.request_type_id,
        request_type_name=request.request_type.name if request.request_type else None,
        fiscal_year_id=request.fiscal_year_id,
        fiscal_year_name=request.fiscal_year.name if request.fiscal_year else None,
        requested_by=request.requested_by,
        requester_name=ReimbursementRequestService.requester_name(request.requester),
        title=request.title,
        description=request.description,
        vendor=request.vendor,
        vendor_is_preferred=(
            vendor_is_preferred_now(request.request_type, request)
            if request.request_type
            else request.vendor_is_preferred
        ),
        start_date=request.start_date,
        end_date=request.end_date,
        cost_lines=list(request.cost_lines or []),
        total_amount=Decimal(request.total_amount),
        budget_id=request.budget_id,
        budget_hold=_budget_hold(request),
        budget_held_at=request.budget_held_at,
        status=request.status.value,
        gate_warnings=list(request.gate_warnings or []),
        submitted_at=request.submitted_at,
        approved_by=request.approved_by,
        approved_at=request.approved_at,
        first_approved_by=request.first_approved_by,
        first_approved_at=request.first_approved_at,
        denial_reason=request.denial_reason,
        completion_state=(
            request.completion_state.value if request.completion_state else None
        ),
        completion_answers=list(request.completion_answers or []),
        completion_claimed_at=request.completion_claimed_at,
        completion_claimed_by=request.completion_claimed_by,
        completion_claim_number=request.completion_claim_number or 0,
        completion_verified_at=request.completion_verified_at,
        completion_verified_by=request.completion_verified_by,
        completion_return_reason=request.completion_return_reason,
        completion_due_on=request.completion_due_on,
        completion_due_extended_at=request.completion_due_extended_at,
        completion_due_extension_reason=request.completion_due_extension_reason,
        expired_at=request.expired_at,
        commitment=dict(request.commitment) if request.commitment else None,
        commitment_accepted_at=request.commitment_accepted_at,
        member_left_on=request.member_left_on,
        repayment_due=(
            Decimal(request.repayment_due)
            if request.repayment_due is not None
            else None
        ),
        repayment_settled_at=request.repayment_settled_at,
        training_record_id=request.training_record_id,
        created_at=request.created_at,
        updated_at=request.updated_at,
    )


def _training_course_name(request: ReimbursementRequest) -> Optional[str]:
    """The course of the record approval started; before a decision, the
    course the type will start, so the member knows what approval adds."""
    if request.training_record is not None:
        return request.training_record.course_name
    awaiting = request.status in (
        ReimbursementRequestStatus.DRAFT,
        ReimbursementRequestStatus.PENDING_APPROVAL,
    )
    course = request.request_type.training_course if request.request_type else None
    if awaiting and course is not None and course.active:
        return course.name
    return None


async def _detail(
    service: ReimbursementRequestService,
    request: ReimbursementRequest,
    viewer: User,
) -> ReimbursementRequestResponse:
    """The request with everything its page shows: files, what is still
    missing, the gates as they stand, the member's other requests this year
    and the approval steps."""
    org_id = str(viewer.organization_id)
    payload = _summary(request)
    if request.budget_id:
        labels = await service.finance.budget_line_labels(
            org_id, request.fiscal_year_id, [request.budget_id]
        )
        payload.budget_name = labels.get(str(request.budget_id))
    is_draft = request.status == ReimbursementRequestStatus.DRAFT
    if is_draft:
        payload.missing_documents = missing_documents(request.request_type, request)
        payload.retired_cost_lines = retired_cost_lines(
            request.request_type, list(request.cost_lines or [])
        )
        payload.missing_cost_lines = missing_cost_lines(
            request.request_type, list(request.cost_lines or [])
        )
        payload.gate_results = [
            GateResultResponse(**r.as_dict())
            for r in await service.gate_results(request)
        ]
    payload.other_requests_this_year = [
        MemberYearRequestResponse(
            id=o.id,
            request_number=o.request_number,
            request_type_name=o.request_type.name if o.request_type else None,
            title=o.title,
            total_amount=Decimal(o.total_amount),
            status=o.status.value,
            submitted_at=o.submitted_at,
        )
        for o in await service.other_requests_this_year(request)
    ]
    finance = service.finance
    records = await finance.get_approval_records(ENTITY, request.id, org_id)
    flags = await finance.step_actor_flags(viewer, records, org_id)
    steps = []
    for record in records:
        step = ApprovalStepRecordResponse.model_validate(record)
        for field, value in flags.get(str(record.id), {}).items():
            setattr(step, field, value)
        if record.step is not None:
            step.step_name = record.step.name
            step.step_order = record.step.step_order
        steps.append(step)
    payload.approval_steps = steps
    payload.awaiting_second_approval = finance.is_awaiting_second_approval(
        ENTITY, request, records
    )
    payload.approve_refusal = await finance.approve_refusal(
        viewer, ENTITY, request.id, org_id
    )
    # A suspended member reads their own requests but changes nothing:
    # get_current_user refuses every change they try (owner decision
    # 2026-12-18), so none is offered.
    may_change = not is_suspended(viewer) and (
        str(request.requested_by) == str(viewer.id) or _manages(viewer)
    )
    payload.can_edit = is_draft and may_change
    terms = request.request_type.service_commitment if request.request_type else None
    # Only the member can agree to stay (reimbursement_request_commitment), so
    # a finance manager editing a member's draft cannot submit it.
    payload.can_submit = payload.can_edit and (
        not terms or str(request.requested_by) == str(viewer.id)
    )
    if is_draft:
        payload.service_commitment = dict(terms) if terms else None
    payload.training_course_name = _training_course_name(request)
    if request.commitment:
        tz = await resolve_scheduling_timezone(service.db, org_id)
        payload.commitment_starts_on = commitment_starts_on(request, tz)
        payload.commitment_ends_on = commitment_ends_on(request, tz)
    today = await service.today_for(org_id)
    payload.can_attach = may_change and _takes_files(
        request, requester=not _manages(viewer), today=today
    )
    payload.attachments = [
        ReimbursementAttachmentResponse(
            id=a.id,
            label=a.label,
            for_completion=a.for_completion,
            document_id=a.document_id,
            file_name=a.document.file_name if a.document else None,
            file_url=(
                f"/api/v1/finance/reimbursement-requests/{request.id}"
                f"/documents/{a.id}"
            ),
            uploaded_by=a.uploaded_by,
            created_at=a.created_at,
            can_remove=may_change and _file_removable(request, a, today),
        )
        for a in request.attachments
    ]
    payload.completion_questions = list(
        (request.request_type.completion_questions if request.request_type else None)
        or []
    )
    # Past its deadline, a request waiting for the daily pass to lapse it (or
    # held open by a payment under way) takes no claim, so none is offered,
    # and the page says why rather than dropping the section.
    claimable = _claim_still_open(request, today)
    payload.completion_past_due = open_to_claim(request) and is_past_due(request, today)
    if claimable:
        payload.missing_proof = missing_proof(request.request_type, request)
    payload.can_claim = (
        claimable
        and may_change
        and await service.may_send_claim(request, str(viewer.id))
    )
    payload.can_verify = (
        awaiting_verification(request)
        and _manages(viewer)
        and not is_suspended(viewer)
        and may_review_claim(request, str(viewer.id))
    )
    payload.can_extend_deadline = (
        held_to_deadline(request)
        and _manages(viewer)
        and not is_suspended(viewer)
        and str(request.requested_by) != str(viewer.id)
    )
    # A held request in a locked year cannot be cancelled: releasing its
    # hold would change a figure the year's sign-off made final.
    held_in_locked_year = (
        request.budget_held_at is not None
        and request.fiscal_year is not None
        and request.fiscal_year.is_locked
    )
    payload.payouts = await _payout_views(service, request, viewer, may_change)
    if payload.budget_hold == "held":
        # Each paid stage released its amount from the hold, so what the line
        # still holds is the total less those (reimbursement_request_payouts);
        # once nothing is left, the request holds nothing.
        held = outstanding_hold(request)
        if held > 0:
            payload.budget_amount_held = held
        else:
            payload.budget_hold = None
    if request.repayment_due is not None:
        outstanding = repayment_outstanding(request)
        payload.repayment_outstanding = outstanding
        payload.repayments = [
            RepaymentResponse(
                id=r.id,
                kind=r.kind.value,
                amount=Decimal(r.amount),
                received_on=r.received_on,
                method=r.method,
                reference=r.reference,
                note=r.note,
                recorded_by=r.recorded_by,
                created_at=r.created_at,
            )
            for r in request.repayments
        ]
        # The finance office records what comes back; nobody records their
        # own (reimbursement_request_repayment.record_repayment).
        payload.can_record_repayment = (
            outstanding is not None
            and outstanding > 0
            and _manages(viewer)
            and not is_suspended(viewer)
            and str(request.requested_by) != str(viewer.id)
        )
    payload.can_cancel = (
        request.status in OPEN_STATUSES
        and may_change
        and not held_in_locked_year
        and not await any_paid_or_paying(
            service.db, str(request.organization_id), request.id
        )
    )
    return payload


async def _payout_views(
    service: ReimbursementRequestService,
    request: ReimbursementRequest,
    viewer: User,
    may_change: bool,
) -> list[PayoutStageResponse]:
    """The request's payout stages as the page shows them, with who may pay
    each now: the member raises their own report for a stage paid to them,
    and the finance office raises the check for one paid to the vendor."""
    # A request closed part paid shows the stages it paid before it closed.
    if request.status not in (
        ReimbursementRequestStatus.APPROVED,
        ReimbursementRequestStatus.PAID,
        *CLOSED_PART_PAID,
    ):
        return []
    stages = planned_stages(request)
    org_id = str(request.organization_id)
    payments = await payments_by_stage(
        service.db, org_id, [str(p.id) for p in stages if p.id]
    )
    is_member = str(request.requested_by) == str(viewer.id)
    year_started = await year_has_started(service.db, org_id, request)
    views = []
    for payout in stages:
        payment = payments.get(str(payout.id)) if payout.id else None
        shown = (
            payment if payment and await _may_open(service, viewer, payment) else None
        )
        state = stage_state(
            request,
            payout,
            payment is not None and payout.paid_at is None,
            year_started,
        )
        ready = state == STATE_READY and may_change
        views.append(
            PayoutStageResponse(
                position=payout.position,
                label=payout.label,
                amount=Decimal(payout.amount),
                after=payout.after.value,
                payee=payout.payee.value,
                paid_at=payout.paid_at,
                state=state,
                payment_kind=shown["kind"] if shown else None,
                payment_id=shown["id"] if shown else None,
                payment_number=shown["number"] if shown else None,
                payment_status=shown["status"] if shown else None,
                can_pay_member=ready and is_member and pays_member(payout),
                can_pay_vendor=(
                    ready
                    and _manages(viewer)
                    and bool(request.vendor)
                    and pays_vendor(payout)
                ),
            )
        )
    return views


async def _may_open(
    service: ReimbursementRequestService, viewer: User, payment: dict
) -> bool:
    """Whether the page may name the report or check paying a stage: only
    to a viewer its own page would open for, by the same rule that page
    applies (``_readable_expense_report`` and ``get_check_request`` in
    endpoints/finance.py). A report: its submitter, a finance manager, or
    one of its approvers. A check: its requester, a finance-wide reader, or
    one of its approvers. Anyone else sees only that the stage is being
    paid."""
    if payment["owner"] == str(viewer.id):
        return True
    report = payment["kind"] == "expense_report"
    if _manages(viewer) if report else _sees_all(viewer):
        return True
    draft = (
        ExpenseReportStatus.DRAFT.value if report else CheckRequestStatus.DRAFT.value
    )
    return await service.finance.reviews_entity(
        viewer,
        (
            ApprovalEntityType.EXPENSE_REPORT
            if report
            else ApprovalEntityType.CHECK_REQUEST
        ),
        payment["id"],
        str(viewer.organization_id),
        submitted=payment["status"] != draft,
    )


async def _readable_request(
    service: ReimbursementRequestService,
    request_id: str,
    viewer: User,
) -> ReimbursementRequest:
    """The request if the viewer may read it: their own, anyone's with the
    view or manage grant, or one an approval step asks them to decide."""
    org_id = str(viewer.organization_id)
    scope = _read_scope(viewer)
    request = await service.get_request(request_id, org_id, restrict_to_user=scope)
    if request is None and scope is not None:
        other = await service.get_request(request_id, org_id)
        if other is not None and await service.finance.reviews_entity(
            viewer,
            ENTITY,
            other.id,
            org_id,
            submitted=other.submitted_at is not None,
        ):
            request = other
    if request is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return request


# ============================================
# Request types
# ============================================


@router.get("/reimbursement-types", response_model=list[ReimbursementTypeResponse])
async def list_reimbursement_types(
    include_inactive: bool = Query(False, alias="includeInactive"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.view", "finance.manage")
    ),
):
    """The department's reimbursement request types.

    **Requires permission: finance.request, finance.view or finance.manage**

    Only active types, which the request form offers, unless a
    ``finance.manage`` holder asks for the inactive ones too.
    """
    service = ReimbursementRequestService(db)
    org_id = str(current_user.organization_id)
    types = await service.list_types(
        org_id, include_inactive=include_inactive and _manages(current_user)
    )
    counts = await service.request_counts(org_id) if _manages(current_user) else {}
    return [_type_response(t, counts) for t in types]


@router.post(
    "/reimbursement-types",
    response_model=ReimbursementTypeResponse,
    status_code=201,
)
async def create_reimbursement_type(
    data: ReimbursementTypeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Set up a reimbursement request type.

    **Requires permission: finance.manage**
    """
    service = ReimbursementRequestService(db)
    try:
        created = await service.create_type(
            str(current_user.organization_id), str(current_user.id), data
        )
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_type_created",
            event_category="finance",
            severity="info",
            event_data={"type_id": created.id},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return _type_response(created)
    except Exception as e:
        raise _service_error(e)


@router.put("/reimbursement-types/{type_id}", response_model=ReimbursementTypeResponse)
async def update_reimbursement_type(
    type_id: str,
    data: ReimbursementTypeUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Change a reimbursement request type's rules, or turn it off.

    **Requires permission: finance.manage**

    A change applies to requests filed from now on and to drafts when they
    are submitted; a request already submitted keeps the gates it was checked
    against.
    """
    service = ReimbursementRequestService(db)
    org_id = str(current_user.organization_id)
    try:
        updated = await service.update_type(type_id, org_id, data)
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_type_updated",
            event_category="finance",
            severity="info",
            event_data={
                "type_id": type_id,
                "fields": sorted(data.model_dump(exclude_unset=True)),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return _type_response(updated, await service.request_counts(org_id))
    except Exception as e:
        raise _service_error(e)


@router.delete("/reimbursement-types/{type_id}", status_code=204)
async def delete_reimbursement_type(
    type_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Delete a reimbursement request type nothing has been filed under.

    **Requires permission: finance.manage**

    A type with requests is refused with a 409; turn it off instead.
    """
    service = ReimbursementRequestService(db)
    try:
        name = await service.delete_type(type_id, str(current_user.organization_id))
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_type_deleted",
            event_category="finance",
            severity="warning",
            event_data={"type_id": type_id, "name": name},
            user_id=str(current_user.id),
            username=current_user.username,
        )
    except Exception as e:
        raise _service_error(e)


# ============================================
# Requests
# ============================================


@router.get(
    "/reimbursement-requests", response_model=list[ReimbursementRequestResponse]
)
async def list_reimbursement_requests(
    status: Optional[ReimbursementRequestStatus] = Query(None),
    fiscal_year_id: Optional[str] = Query(None, alias="fiscalYearId"),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.view", "finance.manage")
    ),
):
    """Reimbursement requests, newest first.

    **Requires permission: finance.request, finance.view or finance.manage**

    A caller without the view or manage grant sees only their own.
    """
    service = ReimbursementRequestService(db)
    requests = await service.list_requests(
        str(current_user.organization_id),
        pagination,
        status=status.value if status else None,
        fiscal_year_id=fiscal_year_id,
        restrict_to_user=_read_scope(current_user),
    )
    return [_summary(r) for r in requests]


async def _require_may_request(db: AsyncSession, user: User) -> None:
    """Refuse a member whose department stops requests while not cleared to
    staff. Raises ``ValueError``."""
    stopped = await StaffingClearanceService(db).refusal(
        str(user.organization_id), user, ClearanceActivity.REIMBURSEMENTS
    )
    if stopped:
        raise ValueError(stopped)


@router.post(
    "/reimbursement-requests",
    response_model=ReimbursementRequestResponse,
    status_code=201,
)
async def create_reimbursement_request(
    data: ReimbursementRequestCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Start a reimbursement request, as the caller, as a draft.

    **Requires permission: finance.request or finance.manage**
    """
    service = ReimbursementRequestService(db)
    try:
        await _require_may_request(db, current_user)
        created = await service.create_request(
            str(current_user.organization_id),
            str(current_user.id),
            data,
            charger=_requester_scope(current_user),
        )
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_request_created",
            event_category="finance",
            severity="info",
            event_data={"request_number": created.request_number},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return await _detail(service, created, current_user)
    except Exception as e:
        raise _service_error(e)


@router.get(
    "/reimbursement-requests/{request_id}",
    response_model=ReimbursementRequestResponse,
)
async def get_reimbursement_request(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """A reimbursement request, with its files, approval steps and the
    member's other requests in the same budget year.

    **Authentication required**

    Readable by its member, by ``finance.view`` and ``finance.manage``
    holders, and by anyone an approval step on it names; a 404 to everyone
    else.
    """
    service = ReimbursementRequestService(db)
    request = await _readable_request(service, request_id, current_user)
    return await _detail(service, request, current_user)


@router.get(
    "/reimbursement-requests/{request_id}/route-preview",
    response_model=ApprovalRoutePreviewResponse,
)
async def preview_reimbursement_route(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Who a draft would wait on if it were submitted now.

    **Requires permission: finance.request or finance.manage**

    The chain submission would choose, described as the request's own
    approval timeline describes it.
    """
    service = ReimbursementRequestService(db)
    org_id = str(current_user.organization_id)
    request = await service.get_request(
        request_id, org_id, restrict_to_user=_requester_scope(current_user)
    )
    if request is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return await service.preview_route(request, org_id)


@router.put(
    "/reimbursement-requests/{request_id}",
    response_model=ReimbursementRequestResponse,
)
async def update_reimbursement_request(
    request_id: str,
    data: ReimbursementRequestUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Edit a draft reimbursement request.

    **Requires permission: finance.request or finance.manage**

    Without the manage grant, only the caller's own. An omitted field is left
    as it is; a null clears it.
    """
    service = ReimbursementRequestService(db)
    try:
        changes = data.model_dump(exclude_unset=True)
        updated = await service.update_request(
            request_id,
            str(current_user.organization_id),
            changes,
            requester_scope=_requester_scope(current_user),
        )
        return await _detail(service, updated, current_user)
    except Exception as e:
        raise _service_error(e)


@router.post(
    "/reimbursement-requests/{request_id}/submit",
    response_model=ReimbursementRequestResponse,
)
async def submit_reimbursement_request(
    request_id: str,
    payload: Optional[SubmitRequest] = Body(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Submit a draft for approval.

    **Requires permission: finance.request or finance.manage**

    Refused while a required cost line or document is missing, or a gate the
    department set to block fails; a gate set to warn is recorded on the
    request for its approvers. A type with a service commitment is
    submitted by the member alone, who sends back the commitment's words as
    they read them (``acceptedCommitment``).
    """
    service = ReimbursementRequestService(db)
    try:
        await _require_may_request(db, current_user)
        submitted = await service.submit_request(
            request_id,
            str(current_user.organization_id),
            requester_scope=_requester_scope(current_user),
            submitted_by=str(current_user.id),
            accepted_commitment=payload.accepted_commitment if payload else None,
        )
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_request_submitted",
            event_category="finance",
            severity="info",
            event_data={
                "request_number": submitted.request_number,
                "gate_warnings": len(submitted.gate_warnings or []),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        response = await _detail(service, submitted, current_user)
        await _commit_and_send_notices(db, service)
        return response
    except Exception as e:
        raise _service_error(e)


@router.post(
    "/reimbursement-requests/{request_id}/cancel",
    response_model=ReimbursementRequestResponse,
)
async def cancel_reimbursement_request(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Withdraw a reimbursement request.

    **Requires permission: finance.request or finance.manage**

    A member may withdraw their own while it is a draft, waiting for approval
    or approved; the finance office may cancel anyone's.
    """
    service = ReimbursementRequestService(db)
    try:
        cancelled = await service.cancel_request(
            request_id,
            str(current_user.organization_id),
            requester_scope=_requester_scope(current_user),
        )
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_request_cancelled",
            event_category="finance",
            severity="info",
            event_data={"request_number": cancelled.request_number},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        return await _detail(service, cancelled, current_user)
    except Exception as e:
        raise _service_error(e)


# ============================================
# Completion claim
# ============================================


@router.post(
    "/reimbursement-requests/{request_id}/completion",
    response_model=ReimbursementRequestResponse,
)
async def claim_reimbursement_completion(
    request_id: str,
    payload: CompletionClaim,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Claim that the course an approved request covers is done.

    **Requires permission: finance.request or finance.manage**

    Carries the answers to the request type's completion questions. Refused
    while a required answer is blank, an answer is of the wrong kind, or a
    question that needs proof has no file attached. A member claims their
    own; the finance office may claim for anyone. The finance office is
    emailed to verify it.
    """
    service = ReimbursementRequestService(db)
    try:
        claimed = await service.claim_completion(
            request_id,
            str(current_user.organization_id),
            payload,
            str(current_user.id),
            requester_scope=_requester_scope(current_user),
        )
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_completion_claimed",
            event_category="finance",
            severity="info",
            event_data={"request_number": claimed.request_number},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        response = await _detail(service, claimed, current_user)
    except Exception as e:
        raise _service_error(e)
    await db.commit()
    await send_completion_notice(
        db,
        claimed,
        CLAIMED,
        ReimbursementRequestService.requester_name(claimed.requester),
    )
    return response


@router.post(
    "/reimbursement-requests/{request_id}/completion/verify",
    response_model=ReimbursementRequestResponse,
)
async def verify_reimbursement_completion(
    request_id: str,
    payload: CompletionDecision,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Accept a completion claim.

    **Requires permission: finance.manage**

    Not on a claim you made or one that pays you. Names the claim read
    (``claim_number``); refused if the member has claimed again since. The
    member is emailed.
    """
    service = ReimbursementRequestService(db)
    try:
        verified = await service.verify_completion(
            request_id,
            str(current_user.organization_id),
            str(current_user.id),
            payload.claim_number,
        )
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_completion_verified",
            event_category="finance",
            severity="info",
            event_data={"request_number": verified.request_number},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        response = await _detail(service, verified, current_user)
    except Exception as e:
        raise _service_error(e)
    await db.commit()
    await send_completion_notice(db, verified, VERIFIED)
    return response


@router.post(
    "/reimbursement-requests/{request_id}/completion/return",
    response_model=ReimbursementRequestResponse,
)
async def return_reimbursement_completion(
    request_id: str,
    payload: CompletionReturn,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Send a completion claim back to the member with a reason.

    **Requires permission: finance.manage**

    Not on a claim you made or one that pays you. Names the claim read
    (``claim_number``); refused if the member has claimed again since. The
    member is emailed the reason, and may fix their answers or proof and
    claim again.
    """
    service = ReimbursementRequestService(db)
    try:
        returned = await service.return_completion(
            request_id,
            str(current_user.organization_id),
            str(current_user.id),
            payload.reason,
            payload.claim_number,
        )
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_completion_returned",
            event_category="finance",
            severity="info",
            event_data={"request_number": returned.request_number},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        response = await _detail(service, returned, current_user)
    except Exception as e:
        raise _service_error(e)
    await db.commit()
    await send_completion_notice(db, returned, RETURNED)
    return response


@router.post(
    "/reimbursement-requests/{request_id}/completion/deadline",
    response_model=ReimbursementRequestResponse,
)
async def extend_reimbursement_completion_deadline(
    request_id: str,
    payload: CompletionDeadlineExtension,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Move the completion claim's deadline later, with a reason.

    **Requires permission: finance.manage**

    Only on an approved request with a deadline and no claim sent yet, and
    not on a request that pays you. The new date must be later than the
    current deadline and after today.
    """
    service = ReimbursementRequestService(db)
    try:
        extended = await service.extend_deadline(
            request_id,
            str(current_user.organization_id),
            str(current_user.id),
            payload,
        )
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_deadline_extended",
            event_category="finance",
            severity="info",
            event_data={
                "request_number": extended.request_number,
                "due_on": payload.due_on.isoformat(),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        response = await _detail(service, extended, current_user)
    except Exception as e:
        raise _service_error(e)
    await db.commit()
    return response


# ============================================
# Repayments
# ============================================


@router.post(
    "/reimbursement-requests/{request_id}/repayments",
    response_model=ReimbursementRequestResponse,
)
async def record_reimbursement_repayment(
    request_id: str,
    payload: RepaymentRecord,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Record money a member who left during a service commitment paid
    back, or waive the rest with a reason.

    **Requires permission: finance.manage**

    Only on a request with something still owed, and not on a request that
    paid you. ``expected_outstanding`` must equal what is owed now; an entry
    made against an older figure is refused. A repayment is no more than
    what is owed, and a waiver covers all of it.
    """
    service = ReimbursementRequestService(db)
    try:
        updated = await service.record_repayment(
            request_id,
            str(current_user.organization_id),
            str(current_user.id),
            payload,
        )
        await log_audit_event(
            db=db,
            event_type=(
                "finance.reimbursement_repayment_waived"
                if payload.kind == "waived"
                else "finance.reimbursement_repayment_recorded"
            ),
            event_category="finance",
            severity="info",
            event_data={
                "request_number": updated.request_number,
                # A waiver covers what was owed; record_repayment refused
                # any figure but the current one.
                "amount": str(
                    payload.expected_outstanding
                    if payload.kind == "waived"
                    else payload.amount
                ),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        response = await _detail(service, updated, current_user)
    except Exception as e:
        raise _service_error(e)
    await db.commit()
    return response


# ============================================
# Payouts
# ============================================


@router.post(
    "/reimbursement-requests/{request_id}/payouts/{position}/expense-report",
    response_model=PayoutPaymentResponse,
)
async def pay_reimbursement_stage_to_member(
    request_id: str,
    position: int = Path(..., ge=1, le=MAX_PAYOUT_STAGES),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Raise the member's draft expense report for a payout stage.

    **Requires permission: finance.request or finance.manage**

    Only the member the request pays, for a stage paid to the member that is
    ready: the request approved and held, and its completion claim verified
    when the stage waits for it. The report has one line on the request's
    budget line for the stage's amount; the member attaches the receipt and
    submits it, and it is approved and paid as any report is.
    """
    service = ReimbursementRequestService(db)
    try:
        report = await service.pay_stage_to_member(
            request_id,
            str(current_user.organization_id),
            position,
            str(current_user.id),
            requester_scope=_requester_scope(current_user),
        )
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_payout_report_created",
            event_category="finance",
            severity="info",
            event_data={"report_number": report.report_number, "stage": position},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        response = PayoutPaymentResponse(
            kind="expense_report", id=report.id, number=report.report_number
        )
    except Exception as e:
        raise _service_error(e)
    await db.commit()
    return response


@router.post(
    "/reimbursement-requests/{request_id}/payouts/{position}/check-request",
    response_model=PayoutPaymentResponse,
)
async def pay_reimbursement_stage_to_vendor(
    request_id: str,
    position: int = Path(..., ge=1, le=MAX_PAYOUT_STAGES),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """Raise a draft check request to the request's vendor for a payout stage.

    **Requires permission: finance.manage**

    For a stage paid to the vendor that is ready. The check is charged to
    the request's budget line for the stage's amount; attach the invoice and
    submit it, and someone other than whoever raised it issues it. Issuing
    it releases the stage from the request's hold.
    """
    service = ReimbursementRequestService(db)
    try:
        check = await service.pay_stage_to_vendor(
            request_id,
            str(current_user.organization_id),
            position,
            str(current_user.id),
        )
        await log_audit_event(
            db=db,
            event_type="finance.reimbursement_payout_check_created",
            event_category="finance",
            severity="info",
            event_data={"request_number": check.request_number, "stage": position},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        response = PayoutPaymentResponse(
            kind="check_request", id=check.id, number=check.request_number
        )
    except Exception as e:
        raise _service_error(e)
    await db.commit()
    return response


# ============================================
# Files
# ============================================


@router.post(
    "/reimbursement-requests/{request_id}/documents",
    response_model=ReimbursementRequestResponse,
)
async def upload_reimbursement_document(
    request_id: str,
    file: UploadFile = File(...),
    label: Optional[str] = Form(None, max_length=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Attach a file (PDF or image) to a reimbursement request.

    **Requires permission: finance.request or finance.manage**

    ``label`` names which of the type's documents it is, or, once the
    request is approved, which completion question the file is proof for.
    Without the manage grant, only to the caller's own request while it is a
    draft or waiting for approval, or approved with no claim sent yet.
    """
    service = ReimbursementRequestService(db)
    org_id = str(current_user.organization_id)
    requester = _requester_scope(current_user)
    # Before any lock: converting a phone photo can take seconds. Then the
    # receipts folder before the request (DOC-31, the lock order at the top
    # of documents_service).
    upload = await module_documents.prepare_document_upload(
        db,
        file,
        rules=module_documents.RECEIPT_FILE_RULES,
        upload_kind="finance_receipt",
        user=current_user,
    )
    folder = await DocumentsService(db).lock_finance_receipts_folder(
        current_user.organization_id
    )
    request = await service.get_request(
        request_id, org_id, for_update=True, restrict_to_user=requester
    )
    if request is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    if not _takes_files(
        request,
        requester=requester is not None,
        today=await service.today_for(org_id),
    ):
        raise HTTPException(
            status_code=400,
            detail="A file can't be attached to a request in this status",
        )
    clean_label = (label or "").strip() or None
    document = await module_documents.store_as_document(
        db,
        upload,
        user=current_user,
        folder=folder,
        name=f"{request.request_number} {clean_label or 'Attachment'}"[:255],
        source_type="finance_receipt",
        source_id=str(request.id),
    )
    try:
        await service.attach(
            request, str(document.id), clean_label, str(current_user.id)
        )
        await log_audit_event(
            db=db,
            event_type="finance.receipt_attached",
            event_category="finance",
            severity="info",
            event_data={
                "record": request.request_number,
                "document_id": str(document.id),
                "file_type": document.file_type,
                "file_size": document.file_size,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    except Exception:
        await module_documents.discard_file(document)
        raise
    refreshed = await service.get_request(request_id, org_id)
    if refreshed is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return await _detail(service, refreshed, current_user)


@router.delete(
    "/reimbursement-requests/{request_id}/documents/{attachment_id}",
    response_model=ReimbursementRequestResponse,
)
async def remove_reimbursement_document(
    request_id: str,
    attachment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("finance.request", "finance.manage")
    ),
):
    """Take a file off a reimbursement request.

    **Requires permission: finance.request or finance.manage**

    Any file while the request is a draft: once submitted, its files are
    what it was decided on. After approval, a proof file until the claim is
    sent. The file stays in Finance > Receipts.
    """
    service = ReimbursementRequestService(db)
    org_id = str(current_user.organization_id)
    request = await service.get_request(
        request_id,
        org_id,
        for_update=True,
        restrict_to_user=_requester_scope(current_user),
    )
    if request is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    attachment = await service.get_attachment(request, attachment_id)
    if attachment is None:
        raise HTTPException(status_code=404, detail="File not found")
    if not _file_removable(request, attachment, await service.today_for(org_id)):
        raise HTTPException(
            status_code=400,
            detail=(
                "Files can be removed only while the request is a draft, "
                "or proof before the claim is sent and its deadline passes"
            ),
        )
    await db.delete(attachment)
    await db.flush()
    refreshed = await service.get_request(request_id, org_id)
    if refreshed is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return await _detail(service, refreshed, current_user)


@router.get("/reimbursement-requests/{request_id}/documents/{attachment_id}")
async def download_reimbursement_document(
    request_id: str,
    attachment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    """A file attached to a reimbursement request.

    **Authentication required**

    Readable by whoever may read the request itself.
    """
    service = ReimbursementRequestService(db)
    request = await _readable_request(service, request_id, current_user)
    attachment = await service.get_attachment(request, attachment_id)
    if attachment is None:
        raise HTTPException(status_code=404, detail="File not found")
    tz = await resolve_scheduling_timezone(db, str(current_user.organization_id))
    return await module_documents.serve_document(
        db,
        attachment.document_id,
        current_user,
        name_parts=(request.request_number, attachment.label or "Attachment"),
        fallback="attachment",
        day=download_names.local_day(attachment.created_at, tz),
        folder_rights=False,
    )
