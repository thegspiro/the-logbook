"""When an approved reimbursement request lapses.

Owner decisions (2026-12-16): an approval lapses when the completion
documents are not filed within a set number of days after the course end
date; a finance manager may extend the deadline with a reason; the member is
emailed 14 days before it.

* **The deadline.** A type's ``completion_window_days`` added to the
  request's end date, fixed on the request at approval
  (``completion_due_on``), the way its payout stages are. A type with no
  window, or a request with no end date, has no deadline.
* **What meets it.** Sending the completion claim, which carries the
  completion documents. The member's payment requests for stages paid on
  completion can only follow the finance office's verification, which is not
  theirs to hurry, so they are not held to the date. A claim sent in time and
  then sent back for a correction still met it: ``completion_claim_number``
  counts every claim sent, and only a request that never sent one lapses.
* **Lapsing.** The day after the deadline, the request becomes ``expired``.
  What it still holds on its line (its total less the stages already paid,
  each of which released its own share) is released. Paid stages stay paid.
  A request with a payment under way is left until that payment settles,
  as cancelling is refused then: releasing the hold under a payment about
  to release its own share would release that share twice. One held in a
  locked year is left too, as a locked year's figures are final.
* **Reminder.** Emailed to the member once per deadline from 14 days before
  it, so an extension, which moves the deadline, arms a new one.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import TYPE_CHECKING, Optional

from loguru import logger
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.finance import (
    CheckRequest,
    CheckRequestStatus,
    ExpenseReport,
    ExpenseReportStatus,
    FiscalYear,
)
from app.models.reimbursement_request import (
    ReimbursementRequest,
    ReimbursementRequestStatus,
    ReimbursementRequestType,
)
from app.models.user import Organization
from app.schemas.reimbursement_request import MAX_WINDOW_DAYS
from app.services.finance_reimbursement import (
    LIVE_CHECK_STATUSES,
    LIVE_REPORT_STATUSES,
)
from app.services.reimbursement_request_payouts import lock_stages, outstanding_hold
from app.utils.org_timezone import org_today

if TYPE_CHECKING:
    from app.services.finance_service import FinanceService

# Days before the deadline the member is reminded (owner decision 2026-12-16).
REMINDER_DAYS = 14


def due_on_for(
    request: ReimbursementRequest, request_type: Optional[ReimbursementRequestType]
) -> Optional[date]:
    window = request_type.completion_window_days if request_type else None
    if not window or request.end_date is None:
        return None
    return request.end_date + timedelta(days=window)


def set_due_on(request: ReimbursementRequest) -> None:
    """Fix the deadline at approval; the caller has loaded the type."""
    request.completion_due_on = due_on_for(request, request.request_type)


def held_to_deadline(request: ReimbursementRequest) -> bool:
    """An approved request with a deadline and no claim sent yet."""
    return (
        request.status == ReimbursementRequestStatus.APPROVED
        and request.completion_due_on is not None
        and not request.completion_claim_number
    )


def _deadline(request: ReimbursementRequest) -> Optional[date]:
    """The deadline the request is held to now, or None."""
    return request.completion_due_on if held_to_deadline(request) else None


def is_past_due(request: ReimbursementRequest, today: date) -> bool:
    due = _deadline(request)
    return due is not None and today > due


def extension_refusal(
    request: ReimbursementRequest, new_due_on: date, today: date
) -> Optional[str]:
    """Why this extension cannot be given, or None."""
    due = _deadline(request)
    if due is None:
        return (
            "Only an approved request with a deadline and no completion claim "
            "sent yet can have its deadline extended"
        )
    if new_due_on <= due:
        return "The new deadline must be later than the current one"
    if new_due_on <= today:
        return "The new deadline must be after today"
    if new_due_on > today + timedelta(days=MAX_WINDOW_DAYS):
        return f"The new deadline must be within {MAX_WINDOW_DAYS} days of today"
    return None


def extend(
    request: ReimbursementRequest,
    new_due_on: date,
    reason: str,
    extender_id: str,
    now: datetime,
) -> None:
    request.completion_due_on = new_due_on
    request.completion_due_extended_at = now
    request.completion_due_extended_by = extender_id
    request.completion_due_extension_reason = reason


async def _year_is_locked(db: AsyncSession, org_id: str, fiscal_year_id: str) -> bool:
    # A share lock reads the committed row, so a lock that committed while
    # this transaction waited for the request is seen.
    locked = await db.scalar(
        select(FiscalYear.is_locked)
        .where(FiscalYear.id == fiscal_year_id, FiscalYear.organization_id == org_id)
        .with_for_update(read=True)
    )
    return bool(locked)


async def lapse(
    finance: "FinanceService",
    request: ReimbursementRequest,
    today: date,
) -> bool:
    """Lapse one request, locked by the caller with its payouts loaded.
    Returns whether it lapsed; a request it must leave for now is left
    unchanged, to be tried again on the next run."""
    if not is_past_due(request, today):
        return False
    org_id = str(request.organization_id)
    # The stages as committed, locked: the loaded ones come from this
    # transaction's snapshot, which can predate a void that unpaid a stage
    # (and held its amount again) while this waited for the request lock.
    # Releasing from the stale rows would leave that amount held for ever.
    stages = await lock_stages(finance.db, org_id, request)
    unpaid = [str(p.id) for p in stages if p.paid_at is None]
    if unpaid and await _payment_under_way(finance.db, org_id, unpaid):
        logger.info(
            "Reimbursement request {} is past its deadline with a payment "
            "under way; left until it settles",
            request.id,
        )
        return False
    if request.budget_held_at is not None:
        if await _year_is_locked(finance.db, org_id, request.fiscal_year_id):
            logger.warning(
                "Reimbursement request {} is past its deadline in a locked "
                "year; its hold is left as the year's sign-off fixed it",
                request.id,
            )
            return False
        held = outstanding_hold(request)
        if held > Decimal("0") and request.budget_id:
            await finance._release_encumbrance(request.budget_id, held, org_id)
        request.budget_held_at = None
    request.status = ReimbursementRequestStatus.EXPIRED
    request.expired_at = datetime.now(timezone.utc)
    return True


async def _payment_under_way(db: AsyncSession, org_id: str, stage_ids: list) -> bool:
    """Whether a submitted report or check is paying one of these stages. A
    draft is not under way, as a forgotten draft does not hold a
    cancellation back either (``any_paid_or_paying``). Locking reads, so a
    payment submitted while the caller waited for the request is seen."""
    report = await db.scalar(
        select(ExpenseReport.id)
        .where(
            ExpenseReport.organization_id == org_id,
            ExpenseReport.reimbursement_payout_id.in_(stage_ids),
            ExpenseReport.status.in_(LIVE_REPORT_STATUSES),
            ExpenseReport.status != ExpenseReportStatus.DRAFT,
        )
        .limit(1)
        .with_for_update()
    )
    if report:
        return True
    check = await db.scalar(
        select(CheckRequest.id)
        .where(
            CheckRequest.organization_id == org_id,
            CheckRequest.reimbursement_payout_id.in_(stage_ids),
            CheckRequest.status.in_(LIVE_CHECK_STATUSES),
            CheckRequest.status != CheckRequestStatus.DRAFT,
        )
        .limit(1)
        .with_for_update()
    )
    return check is not None


def reminder_due(request: ReimbursementRequest, today: date) -> bool:
    """From 14 days before the deadline through the deadline itself, once
    per deadline."""
    due = _deadline(request)
    if due is None:
        return False
    return (
        due - timedelta(days=REMINDER_DAYS) <= today <= due
        and request.completion_reminder_sent_for != due
    )


@dataclass
class ExpiryRun:
    reminded: int = 0
    expired: int = 0


async def run_for_org(db: AsyncSession, org: Organization) -> int:
    """The daily pass for one organization: lapse what is past its deadline,
    then remind what is nearing it. Returns how many requests it changed.

    Safe to run twice (CLAUDE.md pitfall #36). A lapsed request is no
    longer approved, so a second run does not find it; a reminded one
    records the deadline it was reminded of. Each lapse commits on its own
    before its email, so a failure on one request undoes only that one and
    its notice never announces a change that did not happen (at most
    once). Each reminder is emailed and then stamped and committed: a crash
    between the two sends it again the next day (at least once), the better
    failure for a reminder, which a member can ignore, than missing one.
    """
    from app.services.finance_service import FinanceService
    from app.services.reimbursement_expiry_notifications import (
        send_expired_notice,
        send_reminder,
    )

    org_id = str(org.id)
    today = org_today(org)
    run = ExpiryRun()
    finance = FinanceService(db)

    past_due_ids = list(
        (
            await db.scalars(
                select(ReimbursementRequest.id)
                .where(
                    ReimbursementRequest.organization_id == org_id,
                    ReimbursementRequest.status == ReimbursementRequestStatus.APPROVED,
                    ReimbursementRequest.completion_due_on.is_not(None),
                    ReimbursementRequest.completion_due_on < today,
                    ReimbursementRequest.completion_claim_number == 0,
                )
                .order_by(ReimbursementRequest.request_number)
            )
        ).all()
    )
    for request_id in past_due_ids:
        try:
            # A savepoint, so a failure undoes this request alone. A full
            # rollback would also expire the organization rows the caller's
            # loop goes on to read (_for_each_org).
            async with db.begin_nested():
                request = await _locked(db, org_id, request_id)
                lapsed = request is not None and await lapse(finance, request, today)
        except Exception as exc:
            logger.error("Lapsing reimbursement request {} failed: {}", request_id, exc)
            await db.commit()
            continue
        # Commits the lapse, or releases the lock on a request left for now.
        await db.commit()
        if lapsed and request is not None:
            run.expired += 1
            await send_expired_notice(db, request)

    window_start = today
    window_end = today + timedelta(days=REMINDER_DAYS)
    reminder_ids = list(
        (
            await db.scalars(
                select(ReimbursementRequest.id)
                .where(
                    ReimbursementRequest.organization_id == org_id,
                    ReimbursementRequest.status == ReimbursementRequestStatus.APPROVED,
                    ReimbursementRequest.completion_due_on >= window_start,
                    ReimbursementRequest.completion_due_on <= window_end,
                    ReimbursementRequest.completion_claim_number == 0,
                    or_(
                        ReimbursementRequest.completion_reminder_sent_for.is_(None),
                        ReimbursementRequest.completion_reminder_sent_for
                        != ReimbursementRequest.completion_due_on,
                    ),
                )
                .order_by(ReimbursementRequest.request_number)
            )
        ).all()
    )
    for request_id in reminder_ids:
        request = await _locked(db, org_id, request_id)
        if request is None or not reminder_due(request, today):
            await db.commit()
            continue
        await send_reminder(db, request)
        request.completion_reminder_sent_for = request.completion_due_on
        await db.commit()
        run.reminded += 1
    if run.expired or run.reminded:
        logger.info(
            "Reimbursement deadlines for org {}: {} lapsed, {} reminded",
            org_id,
            run.expired,
            run.reminded,
        )
    return run.expired + run.reminded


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
            .options(selectinload(ReimbursementRequest.payouts))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()


__all__ = [
    "REMINDER_DAYS",
    "due_on_for",
    "extend",
    "extension_refusal",
    "held_to_deadline",
    "is_past_due",
    "lapse",
    "reminder_due",
    "run_for_org",
    "set_due_on",
]
