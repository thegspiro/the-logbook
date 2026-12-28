"""Public finance approval endpoints (external approver, token-authenticated).

External approvers configured on an approval step (approver_type "email") act on
a purchase/expense/check request from an emailed link, without a Logbook login.
The unguessable per-step token (256 bits, 7-day expiry) is the authentication;
these routes are otherwise unauthenticated, so they are rate-limited and expose
only the minimal detail the approver needs to decide: the step, the request's
title, amount and requester's name.

Wraps the pre-existing FinanceService.approve_by_token / deny_by_token, which
enforce token validity, single-use (status must be PENDING), and expiry.
"""

from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Path, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.security_middleware import get_client_ip, public_rate_limit
from app.core.utils import safe_error_detail
from app.models.finance import (
    ApprovalEntityType,
    ApprovalStepRecord,
    ApprovalStepStatus,
    ApprovalStepType,
    ApproverType,
)
from app.services.finance_approval_notifications import send_approval_notices
from app.services.finance_service import (
    ApprovalTokenNotValidError,
    BudgetLimitExceededError,
    FinanceService,
)
from app.utils.link_tokens import link_token_hash

router = APIRouter(
    prefix="/public/v1/finance/approvals", tags=["public-finance-approvals"]
)


class ApprovalActionRequest(BaseModel):
    notes: Optional[str] = Field(None, max_length=2000)
    # Approving an expense report with lines submitted after the department's
    # substantiation deadline needs this set: the approver has reviewed them.
    acknowledge_late_substantiation: bool = False


class ApprovalDetailResponse(BaseModel):
    step_name: str
    entity_type: str
    status: str
    actionable: bool
    expired: bool
    # What the approver is deciding on (owner decision 2026-11-01): the
    # request's title, amount and requester, and nothing more -- the
    # description, vendor and lines stay behind the login, since this link is
    # a bearer token that may be forwarded. Filled only while the link can
    # still be acted on; a used or expired link describes nothing.
    title: Optional[str] = None
    amount: Optional[Decimal] = None
    requester_name: Optional[str] = None
    # Expense reports: lines submitted after the substantiation deadline. A
    # count only; the page shows no amounts or names.
    late_line_count: int = 0


class ApprovalActionResponse(BaseModel):
    status: str
    message: str


# Declared, not just enforced: the published schema described `token` as any
# string, so a generated client (and the contract fuzzer) treated "0" as a
# legal request and the resulting rejection as a protocol violation. The
# bounds mirror _load_record below — emailed approval tokens are 20-255 chars.
#
# The alphabet is declared for the same reason the bounds are, and bounds
# alone were not enough: these are secrets.token_urlsafe values, so base64url
# is the truth about them, and a length-only schema lets the fuzzer generate
# non-ASCII strings that satisfy min_length as Python characters but arrive
# shorter, percent-encoding being byte-oriented and lossy for anything that
# will not round-trip through UTF-8. ASCII cannot lose characters in transit.
APPROVAL_TOKEN = Path(
    ...,
    min_length=20,
    max_length=255,
    pattern=r"^[A-Za-z0-9_-]+$",
    description="Single-use approval token from the notification email.",
)


async def _rate_limit(request: Request) -> None:
    """Per-IP rate limit for the token endpoints (token brute-force guard)."""
    client_ip = get_client_ip(request)
    is_limited, _ = await public_rate_limit(
        key=f"finance_approval:{client_ip}", max_requests=30, window_seconds=60
    )
    if is_limited:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
        )


async def _load_record(db: AsyncSession, token: str) -> ApprovalStepRecord:
    if not token or len(token) < 20 or len(token) > 255:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Approval not found"
        )
    result = await db.execute(
        select(ApprovalStepRecord)
        .where(ApprovalStepRecord.approval_token_hash == link_token_hash(token))
        .options(
            selectinload(ApprovalStepRecord.step),
            selectinload(ApprovalStepRecord.chain),
        )
    )
    record: ApprovalStepRecord | None = result.scalar_one_or_none()
    # A token whose step has since been reassigned away from an email
    # approver no longer authorizes anything, so it reads as unknown — the
    # service refuses it the same way (ApprovalTokenNotValidError).
    if (
        not record
        or record.step is None
        or record.step.step_type != ApprovalStepType.APPROVAL
        or record.step.approver_type != ApproverType.EMAIL
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Approval not found"
        )
    return record


@router.get(
    "/{token}",
    response_model=ApprovalDetailResponse,
    dependencies=[Depends(_rate_limit)],
)
async def get_approval_detail(
    token: str = APPROVAL_TOKEN,
    db: AsyncSession = Depends(get_db),
):
    """Return the minimal detail an external approver needs to decide."""
    from datetime import datetime, timezone

    record = await _load_record(db, token)
    expires_at = record.token_expires_at
    if expires_at and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    expired = bool(expires_at and expires_at < datetime.now(timezone.utc))
    actionable = record.status == ApprovalStepStatus.PENDING and not expired
    service = FinanceService(db)
    subject = (
        await service.approval_subject(
            record.entity_type,
            record.entity_id,
            str(record.chain.organization_id),
        )
        if actionable and record.chain is not None
        else None
    ) or {}
    return ApprovalDetailResponse(
        step_name=record.step.name if record.step else "Approval",
        entity_type=record.entity_type.value,
        status=record.status.value,
        actionable=actionable,
        expired=expired,
        title=subject.get("title"),
        amount=subject.get("amount"),
        requester_name=subject.get("requester_name"),
        late_line_count=(
            await service.late_line_count(record.entity_id)
            if record.entity_type == ApprovalEntityType.EXPENSE_REPORT
            else 0
        ),
    )


@router.post(
    "/{token}/approve",
    response_model=ApprovalActionResponse,
    dependencies=[Depends(_rate_limit)],
)
async def approve_via_token(
    body: ApprovalActionRequest,
    token: str = APPROVAL_TOKEN,
    db: AsyncSession = Depends(get_db),
):
    """Approve the step this token belongs to."""
    # Resolve first so an unknown token answers 404, matching GET /{token}.
    # Without this the same condition returned 404 on the detail route and 400
    # here, because the service raises ValueError for "no such token" and for
    # genuine state errors alike. State errors (already acted on, expired)
    # remain 400 below — those are bad requests against a token that exists.
    await _load_record(db, token)

    service = FinanceService(db)
    try:
        record = await service.approve_by_token(
            token,
            body.notes or None,
            acknowledge_late=body.acknowledge_late_substantiation,
        )
        await log_audit_event(
            db=db,
            event_type="finance.approval_step_approved",
            event_category="finance",
            severity="info",
            event_data={
                "step_record_id": str(record.id),
                "entity_type": record.entity_type.value,
                "via": "email_token",
            },
            organization_id=str(record.chain.organization_id),
        )
        await db.commit()
        # After the commit: the requester's decision email, and the next
        # step's approvers (finance_approval_notifications). Never raises.
        await send_approval_notices(db, service.take_approval_notices())
    except ApprovalTokenNotValidError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Approval not found"
        )
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    return ApprovalActionResponse(
        status=record.status.value, message="Approval recorded. Thank you."
    )


@router.post(
    "/{token}/deny",
    response_model=ApprovalActionResponse,
    dependencies=[Depends(_rate_limit)],
)
async def deny_via_token(
    body: ApprovalActionRequest,
    token: str = APPROVAL_TOKEN,
    db: AsyncSession = Depends(get_db),
):
    """Deny the step this token belongs to."""
    # Resolve first so an unknown token answers 404, matching GET /{token}.
    # Without this the same condition returned 404 on the detail route and 400
    # here, because the service raises ValueError for "no such token" and for
    # genuine state errors alike. State errors (already acted on, expired)
    # remain 400 below — those are bad requests against a token that exists.
    await _load_record(db, token)

    service = FinanceService(db)
    try:
        record = await service.deny_by_token(token, body.notes or None)
        await log_audit_event(
            db=db,
            event_type="finance.approval_step_denied",
            event_category="finance",
            severity="warning",
            event_data={
                "step_record_id": str(record.id),
                "entity_type": record.entity_type.value,
                "via": "email_token",
            },
            organization_id=str(record.chain.organization_id),
        )
        await db.commit()
        # After the commit: the requester's decision email, and the next
        # step's approvers (finance_approval_notifications). Never raises.
        await send_approval_notices(db, service.take_approval_notices())
    except ApprovalTokenNotValidError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Approval not found"
        )
    except BudgetLimitExceededError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    return ApprovalActionResponse(
        status=record.status.value, message="Denial recorded. Thank you."
    )
