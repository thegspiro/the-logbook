"""What a member owes back when they leave a service commitment early.

Owner decisions (2026-12-16, thread "Add pre-approved reimbursement requests
to finance"; and 2026-12-24):

* **Leaving** is the member's status moving to dropped (voluntary or
  involuntary), retired or archived. Leave and suspension trigger nothing.
  The day they left is the day of that status change on the department's
  calendar.
* **Before the commitment starts** (the event its months count from has not
  happened, or happens after they left) they owe everything paid so far.
* **During it** they owe, of what was paid, by the type's rule: all of it
  (``full``); the share for the whole months left (``prorated``); or the
  percent of the tier they left in (``tiers``).
* **After it ends** they owe nothing.
* **The request closes** (``member_left``) when its commitment had not
  ended: unpaid stages are dropped, and what was still held for them is
  released, as a lapse does (``reimbursement_request_expiry.lapse``). One
  whose commitment had ended keeps its status and stages. A request with a submitted payment under way, or held in
  a locked year, is left for the next day's check, for the reasons
  ``lapse`` gives.
* **Settling.** The finance office records what is repaid, or waives the
  rest with a reason; once nothing is owed, the repayment is settled.
  Repayments are money in, not a reversal of the spend.

The daily check (``run_for_org``) records each departure once
(``member_left_on``), so a second run finds nothing to do (CLAUDE.md pitfall
#36), and emails the finance managers after the change commits.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import TYPE_CHECKING, Optional
from zoneinfo import ZoneInfo

from dateutil.relativedelta import relativedelta
from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.reimbursement_request import (
    ReimbursementRequest,
    ReimbursementRequestRepayment,
    ReimbursementRequestStatus,
    RepaymentKind,
)
from app.models.user import Organization, User, UserStatus
from app.services.reimbursement_request_commitment import (
    commitment_ends_on,
    commitment_starts_on,
)
from app.services.reimbursement_request_expiry import (
    _payment_under_way,
    _year_is_locked,
)
from app.services.reimbursement_request_payouts import (
    lock_stages,
    outstanding_hold,
    paid_total,
)
from app.utils.org_timezone import local_date, scheduling_timezone

if TYPE_CHECKING:
    from app.services.finance_service import FinanceService

LEAVING_STATUSES = (
    UserStatus.DROPPED_VOLUNTARY,
    UserStatus.DROPPED_INVOLUNTARY,
    UserStatus.DECEASED,
    UserStatus.ARCHIVED,
)

# Requests whose commitment can still be running when the member leaves.
_WATCHED = (ReimbursementRequestStatus.APPROVED, ReimbursementRequestStatus.PAID)

CENT = Decimal("0.01")


def _months_served(start: date, left_on: date) -> int:
    served = relativedelta(left_on, start)
    return max(served.years * 12 + served.months, 0)


def amount_owed(request: ReimbursementRequest, left_on: date, tz: ZoneInfo) -> Decimal:
    """What the member owes back for leaving on ``left_on``, from what was
    paid by then. Read before ``record_departure`` changes the request, as
    the start of the months depends on it being approved or paid."""
    terms = request.commitment
    paid = paid_total(request)
    if not terms or paid <= 0:
        return Decimal("0.00")
    start = commitment_starts_on(request, tz)
    if start is None or left_on < start:
        return paid.quantize(CENT, rounding=ROUND_HALF_UP)
    end = commitment_ends_on(request, tz)
    if end is not None and left_on >= end:
        return Decimal("0.00")
    months = int(terms["months"])
    served = _months_served(start, left_on)
    rule = terms.get("repayment") or "full"
    if rule == "prorated":
        share = Decimal(max(months - served, 0)) / Decimal(months)
    elif rule == "tiers":
        share = Decimal("0")
        for tier in terms.get("tiers") or []:
            if served < int(tier["through_month"]):
                share = Decimal(str(tier["percent"])) / Decimal("100")
                break
    else:
        share = Decimal("1")
    return (paid * share).quantize(CENT, rounding=ROUND_HALF_UP)


def commitment_completed(
    request: ReimbursementRequest, left_on: date, tz: ZoneInfo
) -> bool:
    end = commitment_ends_on(request, tz)
    return end is not None and left_on >= end


@dataclass
class Departure:
    owed: Decimal
    dropped_stages: bool


async def record_departure(
    finance: "FinanceService",
    request: ReimbursementRequest,
    left_on: date,
    tz: ZoneInfo,
) -> Optional[Departure]:
    """Record that the member left on ``left_on``, for a request locked by
    the caller with its payouts loaded. Returns None when the request must
    be left for the next run, unchanged."""
    org_id = str(request.organization_id)
    # The committed stages, locked, as ``lapse`` reads them: the loaded rows
    # can predate a payment or a void that committed while this waited.
    stages = await lock_stages(finance.db, org_id, request)
    completed = commitment_completed(request, left_on, tz)
    unpaid = [str(p.id) for p in stages if p.paid_at is None]
    # A request closes when its member leaves before the commitment ends:
    # what was not yet paid is not paid. One whose commitment had already
    # ended keeps its stages, which were earned. A paid request closes too,
    # so a void of one of its stages cannot reopen it for another payment.
    drop = not completed
    if drop and unpaid and await _payment_under_way(finance.db, org_id, unpaid):
        logger.info(
            "Reimbursement request {} has a payment under way; its member's "
            "departure is recorded once it settles",
            request.id,
        )
        return None
    if (
        drop
        and unpaid
        and request.budget_held_at is not None
        and await _year_is_locked(finance.db, org_id, request.fiscal_year_id)
    ):
        logger.warning(
            "Reimbursement request {} is held in a locked year; its member's "
            "departure is left as the year's sign-off fixed it",
            request.id,
        )
        return None
    owed = Decimal("0.00") if completed else amount_owed(request, left_on, tz)
    if drop:
        # Cleared even when nothing is left held, so a later void of a paid
        # stage on the closed request does not hold its amount again.
        if request.budget_held_at is not None:
            held = outstanding_hold(request)
            if held > Decimal("0") and request.budget_id:
                await finance._release_encumbrance(request.budget_id, held, org_id)
            request.budget_held_at = None
        request.status = ReimbursementRequestStatus.MEMBER_LEFT
    request.member_left_on = left_on
    request.repayment_due = owed if owed > 0 else None
    return Departure(owed=owed, dropped_stages=drop and bool(unpaid))


def repayment_outstanding(request: ReimbursementRequest) -> Optional[Decimal]:
    """What is still owed: the amount due less every repayment and waiver;
    None when nothing was ever owed."""
    if request.repayment_due is None:
        return None
    settled = sum((Decimal(r.amount) for r in request.repayments), Decimal("0"))
    return max(Decimal(request.repayment_due) - settled, Decimal("0.00")).quantize(CENT)


def record_repayment(
    request: ReimbursementRequest,
    *,
    kind: str,
    amount: Optional[Decimal],
    received_on: Optional[date],
    method: Optional[str],
    reference: Optional[str],
    note: Optional[str],
    expected_outstanding: Decimal,
    recorded_by: str,
) -> ReimbursementRequestRepayment:
    """Add a repayment or waive the rest, for a request locked by the caller
    with its repayments loaded. A finance manager does not record one on
    their own request."""
    outstanding = repayment_outstanding(request)
    if outstanding is None or outstanding <= 0:
        raise ValueError("Nothing is owed on this request")
    if str(request.requested_by) == str(recorded_by):
        raise ValueError("Someone else must record repayments on your own request")
    if Decimal(expected_outstanding).quantize(CENT) != outstanding:
        raise ValueError(
            "What is owed has changed since you opened this request; "
            "reload it and check before recording"
        )
    if kind == RepaymentKind.REPAID.value:
        if amount is None or amount <= 0:
            raise ValueError("Enter the amount repaid")
        if amount > outstanding:
            raise ValueError(f"Only {outstanding} is owed; record no more than that")
        value = Decimal(amount).quantize(CENT)
    else:
        value = outstanding
    row = ReimbursementRequestRepayment(
        organization_id=str(request.organization_id),
        request_id=str(request.id),
        kind=RepaymentKind(kind),
        amount=value,
        received_on=received_on if kind == RepaymentKind.REPAID.value else None,
        method=method if kind == RepaymentKind.REPAID.value else None,
        reference=reference if kind == RepaymentKind.REPAID.value else None,
        note=note,
        recorded_by=str(recorded_by),
    )
    request.repayments.append(row)
    if outstanding - value <= 0:
        request.repayment_settled_at = datetime.now(timezone.utc)
    return row


async def _locked(
    db: AsyncSession, org_id: str, request_id: str
) -> Optional[ReimbursementRequest]:
    return (
        await db.execute(
            select(ReimbursementRequest)
            .where(
                ReimbursementRequest.id == request_id,
                ReimbursementRequest.organization_id == org_id,
            )
            .options(
                selectinload(ReimbursementRequest.payouts),
                selectinload(ReimbursementRequest.repayments),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()


async def _left_on(
    db: AsyncSession, org_id: str, user_id: str, tz: ZoneInfo
) -> Optional[date]:
    """The day the member left, read from their committed row: None when
    they are no longer in a leaving status (they rejoined meanwhile)."""
    row = (
        await db.execute(
            select(User.status, User.status_changed_at)
            .where(User.id == user_id, User.organization_id == org_id)
            .with_for_update(read=True)
        )
    ).one_or_none()
    if (
        row is None
        or row.status not in LEAVING_STATUSES
        or row.status_changed_at is None
    ):
        return None
    return local_date(row.status_changed_at, tz)


async def run_for_org(db: AsyncSession, org: Organization) -> int:
    """The daily check for one organization: record each member who left
    during a commitment. Returns how many departures it recorded.

    Safe to run twice: a recorded departure sets ``member_left_on``, which
    the query excludes. Each departure commits on its own, in a savepoint so
    a failure undoes that request alone, before its email, so the notice
    never announces a change that did not happen (at most once).
    """
    from app.services.finance_service import FinanceService
    from app.services.reimbursement_repayment_notifications import (
        send_departure_notice,
    )

    org_id = str(org.id)
    tz = scheduling_timezone(org)
    finance = FinanceService(db)
    rows = (
        await db.execute(
            select(ReimbursementRequest.id, ReimbursementRequest.requested_by)
            .join(User, User.id == ReimbursementRequest.requested_by)
            .where(
                ReimbursementRequest.organization_id == org_id,
                ReimbursementRequest.commitment.is_not(None),
                ReimbursementRequest.status.in_(_WATCHED),
                ReimbursementRequest.member_left_on.is_(None),
                User.organization_id == org_id,
                User.status.in_(LEAVING_STATUSES),
                User.status_changed_at.is_not(None),
            )
            .order_by(ReimbursementRequest.request_number)
        )
    ).all()
    recorded = 0
    for request_id, user_id in rows:
        departure: Optional[Departure] = None
        request: Optional[ReimbursementRequest] = None
        try:
            async with db.begin_nested():
                request = await _locked(db, org_id, request_id)
                left_on = await _left_on(db, org_id, str(user_id), tz)
                if (
                    request is not None
                    and left_on is not None
                    and request.status in _WATCHED
                    and request.member_left_on is None
                ):
                    departure = await record_departure(finance, request, left_on, tz)
        except Exception as exc:
            logger.error(
                "Recording the departure on reimbursement request {} failed: {}",
                request_id,
                exc,
            )
            await db.commit()
            continue
        await db.commit()
        if departure is None or request is None:
            continue
        recorded += 1
        if departure.owed > 0 or departure.dropped_stages:
            await send_departure_notice(db, request, departure.owed)
    return recorded


__all__ = [
    "LEAVING_STATUSES",
    "Departure",
    "amount_owed",
    "commitment_completed",
    "record_departure",
    "record_repayment",
    "repayment_outstanding",
    "run_for_org",
]
