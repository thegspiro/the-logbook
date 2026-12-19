"""How an approved reimbursement request is paid, stage by stage.

Owner decisions (2026-12-16): payout is flexible, one payment or several
stages, to the member or to the school, and each payout goes through the
path Finance already has, so it appears in the payments register and the
QuickBooks export with no new rules.

* **The plan.** A type's ``payout_stages`` are shares of the total, each
  payable once the request is approved (a deposit to the school at
  enrolment) or once its completion claim is verified, to the member, the
  vendor or either. A type with no plan pays the whole once the claim is
  verified. The stages are set out on the request
  (``ReimbursementRequestPayout``) when it is approved, so a later change to
  the type does not rewrite what was approved; a request approved before
  this existed has its stages set out the first time one is asked for.
* **Paying the member.** The member raises an expense report for the stage
  (``ExpenseReport.reimbursement_payout_id``), with one line on the
  request's budget line, and it is approved and paid by check as any report
  is.
* **Paying the vendor.** The finance office raises a check request to the
  request's vendor for the stage (``CheckRequest.reimbursement_payout_id``),
  charged to the request's line, approved and issued as any check is.

**Counted once.** The request's hold stays on its line until a stage is
paid. Paying the report or issuing the check then spends its own amount and
releases the stage's whole amount from the hold, in one budget change, so
the line never counts both and a full line is not refused for briefly doing
so. A stage paid for less than its amount gives the rest back to the line;
the report or check cannot ask for more than the stage holds. When every
stage is paid the request is ``paid``. Voiding the check (or the report's
check) reverses it: the stage is unpaid again and its amount held again.

**Lock order.** Request, then stage, then report, then check: the order the
purchase-request path takes for purchase, report and check. Every path here
locks the request first through ``lock_payout``.
"""

from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Optional

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.finance import (
    CheckRequest,
    CheckRequestStatus,
    ExpenseReport,
    ExpenseReportStatus,
)
from app.models.reimbursement_request import (
    CompletionState,
    PayoutAfter,
    PayoutPayee,
    ReimbursementRequest,
    ReimbursementRequestPayout,
    ReimbursementRequestStatus,
    ReimbursementRequestType,
)
from app.services.finance_reimbursement import (
    LIVE_CHECK_STATUSES,
    LIVE_REPORT_STATUSES,
    ReimbursementLinkError,
)

CENT = Decimal("0.01")
DEFAULT_STAGE = {
    "label": "Payment",
    "share": "100.00",
    "after": PayoutAfter.COMPLETION.value,
    "payee": PayoutPayee.EITHER.value,
}

# What a stage's ``state`` in the detail response means, for the page.
STATE_PAID = "paid"
STATE_IN_PROGRESS = "in_progress"
STATE_READY = "ready"
STATE_AWAITING_COMPLETION = "awaiting_completion"
STATE_AWAITING_BUDGET = "awaiting_budget"
STATE_CLOSED = "closed"


def plan_for(request_type: Optional[ReimbursementRequestType]) -> list[dict]:
    """The type's stages, or the one default stage when it sets none."""
    stages = list((request_type.payout_stages if request_type else None) or [])
    return stages or [dict(DEFAULT_STAGE)]


def stage_amounts(total: Decimal, shares: list[Decimal]) -> list[Decimal]:
    """Each stage's share of ``total`` to the cent. The last stage takes what
    rounding leaves, so the stages always add up to the total exactly."""
    total = Decimal(total)
    amounts = [
        (total * share / Decimal("100")).quantize(CENT, rounding=ROUND_HALF_UP)
        for share in shares[:-1]
    ]
    amounts.append(total - sum(amounts, Decimal("0")))
    return amounts


def set_out_payouts(db: AsyncSession, request: ReimbursementRequest) -> None:
    """Set out the request's stages from its type's plan, once. The caller
    holds the request's row lock and has its ``payouts`` loaded."""
    if request.payouts:
        return
    plan = plan_for(request.request_type)
    amounts = stage_amounts(
        Decimal(request.total_amount), [Decimal(str(s["share"])) for s in plan]
    )
    for position, (stage, amount) in enumerate(zip(plan, amounts), start=1):
        request.payouts.append(
            ReimbursementRequestPayout(
                organization_id=request.organization_id,
                position=position,
                label=str(stage["label"])[:200],
                amount=amount,
                after=PayoutAfter(stage["after"]),
                payee=PayoutPayee(stage["payee"]),
            )
        )


def paid_total(request: ReimbursementRequest) -> Decimal:
    return sum(
        (Decimal(p.amount) for p in request.payouts if p.paid_at is not None),
        Decimal("0"),
    )


def outstanding_hold(request: ReimbursementRequest) -> Decimal:
    """What the request still holds on its line: its total less the stages
    paid, each of which released its amount."""
    return Decimal(request.total_amount) - paid_total(request)


def stage_state(
    request: ReimbursementRequest,
    payout: ReimbursementRequestPayout,
    linked: bool,
) -> str:
    """Where one stage stands. ``linked`` says a live report or check is
    paying it."""
    if payout.paid_at is not None:
        return STATE_PAID
    if request.status != ReimbursementRequestStatus.APPROVED:
        return STATE_CLOSED
    if linked:
        return STATE_IN_PROGRESS
    if request.budget_id and request.budget_held_at is None:
        # Planned against a draft year: nothing is held to pay it from yet.
        return STATE_AWAITING_BUDGET
    if (
        payout.after == PayoutAfter.COMPLETION
        and request.completion_state != CompletionState.VERIFIED
    ):
        return STATE_AWAITING_COMPLETION
    return STATE_READY


def pays_member(payout: ReimbursementRequestPayout) -> bool:
    return payout.payee in (PayoutPayee.MEMBER, PayoutPayee.EITHER)


def pays_vendor(payout: ReimbursementRequestPayout) -> bool:
    return payout.payee in (PayoutPayee.VENDOR, PayoutPayee.EITHER)


async def linked_payout_ids(db: AsyncSession, org_id: str, request_id: str) -> set:
    """The request's stages a live report or check is paying."""
    stage_ids = select(ReimbursementRequestPayout.id).where(
        ReimbursementRequestPayout.request_id == request_id,
        ReimbursementRequestPayout.organization_id == org_id,
    )
    reports = await db.scalars(
        select(ExpenseReport.reimbursement_payout_id).where(
            ExpenseReport.organization_id == org_id,
            ExpenseReport.reimbursement_payout_id.in_(stage_ids),
            ExpenseReport.status.in_(LIVE_REPORT_STATUSES),
        )
    )
    checks = await db.scalars(
        select(CheckRequest.reimbursement_payout_id).where(
            CheckRequest.organization_id == org_id,
            CheckRequest.reimbursement_payout_id.in_(stage_ids),
            CheckRequest.status.in_(LIVE_CHECK_STATUSES),
        )
    )
    return {str(i) for i in [*reports.all(), *checks.all()] if i}


# A report or check that paid, or is paying, a stage: the live ones and the
# settled ones, newest first.
_SHOWN_REPORTS = LIVE_REPORT_STATUSES
_SHOWN_CHECKS = LIVE_CHECK_STATUSES


async def payments_by_stage(
    db: AsyncSession, org_id: str, payout_ids: list[str]
) -> dict[str, dict]:
    """For each stage, the report or check paying it or that paid it:
    ``{"kind", "id", "number", "status"}``. A stage is paid by one record at
    a time, so the newest live one is the one to show."""
    if not payout_ids:
        return {}
    found: dict[str, dict] = {}
    reports = await db.execute(
        select(
            ExpenseReport.reimbursement_payout_id,
            ExpenseReport.id,
            ExpenseReport.report_number,
            ExpenseReport.status,
        )
        .where(
            ExpenseReport.organization_id == org_id,
            ExpenseReport.reimbursement_payout_id.in_(payout_ids),
            ExpenseReport.status.in_(_SHOWN_REPORTS),
        )
        .order_by(ExpenseReport.created_at.desc(), ExpenseReport.id)
    )
    for payout_id, record_id, number, status in reports.all():
        found.setdefault(
            str(payout_id),
            {
                "kind": "expense_report",
                "id": str(record_id),
                "number": number,
                "status": status.value,
            },
        )
    checks = await db.execute(
        select(
            CheckRequest.reimbursement_payout_id,
            CheckRequest.id,
            CheckRequest.request_number,
            CheckRequest.status,
        )
        .where(
            CheckRequest.organization_id == org_id,
            CheckRequest.reimbursement_payout_id.in_(payout_ids),
            CheckRequest.status.in_(_SHOWN_CHECKS),
        )
        .order_by(CheckRequest.created_at.desc(), CheckRequest.id)
    )
    for payout_id, record_id, number, check_status in checks.all():
        found.setdefault(
            str(payout_id),
            {
                "kind": "check_request",
                "id": str(record_id),
                "number": number,
                "status": check_status.value,
            },
        )
    return found


def planned_stages(request: ReimbursementRequest) -> list[ReimbursementRequestPayout]:
    """The request's stages, or for an approved request whose stages are
    not set out yet, the ones its type's plan would set out, unsaved."""
    if request.payouts:
        return list(request.payouts)
    plan = plan_for(request.request_type)
    amounts = stage_amounts(
        Decimal(request.total_amount), [Decimal(str(s["share"])) for s in plan]
    )
    return [
        ReimbursementRequestPayout(
            position=position,
            label=str(stage["label"])[:200],
            amount=amount,
            after=PayoutAfter(stage["after"]),
            payee=PayoutPayee(stage["payee"]),
        )
        for position, (stage, amount) in enumerate(zip(plan, amounts), start=1)
    ]


async def live_payment_for(
    db: AsyncSession, org_id: str, payout_id: str
) -> Optional[str]:
    """The number of the report or check paying this stage now, if any. A
    locking read: the caller holds the request's lock, which serializes two
    attempts to pay one stage (CLAUDE.md pitfall #27)."""
    report = await db.scalar(
        select(ExpenseReport.report_number)
        .where(
            ExpenseReport.organization_id == org_id,
            ExpenseReport.reimbursement_payout_id == payout_id,
            ExpenseReport.status.in_(LIVE_REPORT_STATUSES),
        )
        .limit(1)
        .with_for_update()
    )
    if report:
        return str(report)
    check = await db.scalar(
        select(CheckRequest.request_number)
        .where(
            CheckRequest.organization_id == org_id,
            CheckRequest.reimbursement_payout_id == payout_id,
            CheckRequest.status.in_(LIVE_CHECK_STATUSES),
        )
        .limit(1)
        .with_for_update()
    )
    return str(check) if check else None


async def lock_payout(
    db: AsyncSession, org_id: str, payout_id: str
) -> tuple[ReimbursementRequest, ReimbursementRequestPayout]:
    """The stage and its request, the request locked first and both
    refreshed. No loader options on the locked reads: refreshing the
    request's requester through them would reload the caller's own user
    row and drop its loaded positions."""
    request_id = await db.scalar(
        select(ReimbursementRequestPayout.request_id).where(
            ReimbursementRequestPayout.id == payout_id,
            ReimbursementRequestPayout.organization_id == org_id,
        )
    )
    if request_id is None:
        raise ReimbursementLinkError("That payout stage no longer exists.")
    request = (
        await db.execute(
            select(ReimbursementRequest)
            .where(
                ReimbursementRequest.id == request_id,
                ReimbursementRequest.organization_id == org_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    await db.refresh(request, ["payouts"])
    payout = (
        await db.execute(
            select(ReimbursementRequestPayout)
            .where(ReimbursementRequestPayout.id == payout_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    return request, payout


def assert_payable(
    request: ReimbursementRequest, payout: ReimbursementRequestPayout
) -> None:
    """Refuse paying a stage that is not ready (see ``stage_state``)."""
    if payout.paid_at is not None:
        raise ReimbursementLinkError("This payout stage is already paid.")
    if request.status != ReimbursementRequestStatus.APPROVED:
        raise ReimbursementLinkError(
            "Only an approved reimbursement request can be paid."
        )
    if request.budget_id and request.budget_held_at is None:
        raise ReimbursementLinkError(
            "This request is planned against a fiscal year that has not "
            "started, so nothing is held to pay it from yet."
        )
    if (
        payout.after == PayoutAfter.COMPLETION
        and request.completion_state != CompletionState.VERIFIED
    ):
        raise ReimbursementLinkError(
            f"'{payout.label}' is paid once the completion claim is verified."
        )


def assert_within_stage(
    payout: ReimbursementRequestPayout, amount: Decimal, what: str
) -> None:
    if Decimal(amount) > Decimal(payout.amount):
        raise ReimbursementLinkError(
            f"This {what} asks for more than '{payout.label}' holds "
            f"({Decimal(payout.amount):.2f})."
        )


def mark_paid(
    request: ReimbursementRequest,
    payout: ReimbursementRequestPayout,
    paid_at: datetime,
) -> None:
    """Record the stage paid; the last one closes the request as paid. The
    caller releases the stage's amount from the hold in the same budget
    change as the spend."""
    payout.paid_at = paid_at
    if all(p.paid_at is not None for p in request.payouts):
        request.status = ReimbursementRequestStatus.PAID


def mark_unpaid(
    request: ReimbursementRequest, payout: ReimbursementRequestPayout
) -> None:
    """Undo ``mark_paid`` for a voided check; the caller holds the stage's
    amount again."""
    payout.paid_at = None
    if request.status == ReimbursementRequestStatus.PAID:
        request.status = ReimbursementRequestStatus.APPROVED


async def any_paid_or_paying(db: AsyncSession, org_id: str, request_id: str) -> bool:
    """Whether a stage is paid, or a submitted report or check is paying one:
    the request can no longer be cancelled then. A draft report does not
    count, as a forgotten draft does not hold a purchase open."""
    paid = await db.scalar(
        select(func.count(ReimbursementRequestPayout.id)).where(
            ReimbursementRequestPayout.request_id == request_id,
            ReimbursementRequestPayout.organization_id == org_id,
            ReimbursementRequestPayout.paid_at.is_not(None),
        )
    )
    if paid:
        return True
    linked = await linked_payout_ids(db, org_id, request_id)
    if not linked:
        return False
    beyond_draft = await db.scalar(
        select(func.count(ExpenseReport.id)).where(
            ExpenseReport.organization_id == org_id,
            ExpenseReport.reimbursement_payout_id.in_(linked),
            ExpenseReport.status.in_(LIVE_REPORT_STATUSES),
            ExpenseReport.status != ExpenseReportStatus.DRAFT,
        )
    )
    checks = await db.scalar(
        select(func.count(CheckRequest.id)).where(
            CheckRequest.organization_id == org_id,
            CheckRequest.reimbursement_payout_id.in_(linked),
            CheckRequest.status.in_(LIVE_CHECK_STATUSES),
            CheckRequest.status != CheckRequestStatus.DRAFT,
        )
    )
    return bool(beyond_draft or checks)


__all__ = [
    "assert_payable",
    "assert_within_stage",
    "any_paid_or_paying",
    "linked_payout_ids",
    "live_payment_for",
    "lock_payout",
    "mark_paid",
    "mark_unpaid",
    "outstanding_hold",
    "payments_by_stage",
    "planned_stages",
    "paid_total",
    "pays_member",
    "pays_vendor",
    "plan_for",
    "set_out_payouts",
    "stage_amounts",
    "stage_state",
]
