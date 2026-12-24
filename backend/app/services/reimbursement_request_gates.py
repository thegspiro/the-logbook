"""Eligibility gates on a reimbursement request type.

A department can put limits on who may ask for a type of reimbursement and
how much (owner decision, 2026-12-16): which membership statuses may file,
how long someone must have been a member, the most one request may ask for,
the most one member may ask for in a budget year, and how many requests one
member may file in a year. Each gate is either ``block`` -- the request cannot
be submitted -- or ``warn`` -- it can, and its approvers see why it would
otherwise have been held (``ReimbursementRequest.gate_warnings``).

This module is the one definition of what each gate checks. The form, the
detail page and submission all ask ``evaluate_gates``, so the screen cannot
promise a submit that is then refused (CLAUDE.md pitfall #29).

Length of membership is the member's credited service as the roster computes
it (``MemberServiceHistoryService.service_since_for``), not ``hire_date``
read directly, so time away between stints is not counted here either.

The per-year limits count the member's other requests of the same type in
the same budget year that are waiting for approval or approved; a draft, a
denied and a cancelled request ask for nothing.
"""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any, Mapping, Optional

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.finance import (
    CheckRequest,
    CheckRequestStatus,
    ExpenseReport,
    ExpenseReportStatus,
)
from app.models.reimbursement_request import (
    CLOSED_PART_PAID,
    ReimbursementRequest,
    ReimbursementRequestPayout,
    ReimbursementRequestStatus,
)
from app.models.user import User, UserStatus
from app.services.member_service_history_service import MemberServiceHistoryService
from app.utils.org_timezone import resolve_org_today

GATE_BLOCK = "block"
GATE_WARN = "warn"
GATE_MODES = (GATE_BLOCK, GATE_WARN)

GATE_ALLOWED_STATUSES = "allowed_statuses"
GATE_MIN_MEMBERSHIP_MONTHS = "min_membership_months"
GATE_MAX_PER_REQUEST = "max_per_request"
GATE_MAX_PER_MEMBER_PER_YEAR = "max_per_member_per_year"
GATE_MAX_REQUESTS_PER_YEAR = "max_requests_per_year"

GATE_NAMES = (
    GATE_ALLOWED_STATUSES,
    GATE_MIN_MEMBERSHIP_MONTHS,
    GATE_MAX_PER_REQUEST,
    GATE_MAX_PER_MEMBER_PER_YEAR,
    GATE_MAX_REQUESTS_PER_YEAR,
)

# A request that is asking for money, or was paid it: counted against the
# per-year limits.
COUNTED_STATUSES = (
    ReimbursementRequestStatus.PENDING_APPROVAL,
    ReimbursementRequestStatus.APPROVED,
    ReimbursementRequestStatus.PAID,
)

_STATUS_LABELS = {
    UserStatus.ACTIVE.value: "active",
    UserStatus.PROBATIONARY.value: "probationary",
    UserStatus.LEAVE.value: "on leave",
    UserStatus.INACTIVE.value: "inactive",
    UserStatus.SUSPENDED.value: "suspended",
}
# The statuses a gate may admit: a member who can sign in to file. A dropped,
# retired or archived member is no longer a member to pay back.
GATEABLE_STATUSES = tuple(_STATUS_LABELS)


@dataclass(frozen=True)
class GateResult:
    gate: str
    mode: str
    message: str

    def as_dict(self) -> dict[str, str]:
        return {"gate": self.gate, "mode": self.mode, "message": self.message}


def format_currency(amount: Decimal) -> str:
    return f"${amount:,.2f}"


def whole_months(start: date, today: date) -> int:
    """Whole calendar months from ``start`` to ``today`` (0 before a month)."""
    months = (today.year - start.year) * 12 + (today.month - start.month)
    if today.day < start.day:
        months -= 1
    return max(months, 0)


async def _year_totals(
    db: AsyncSession, request: ReimbursementRequest
) -> tuple[Decimal, int]:
    """The amount and count of the member's other counted requests of this
    type in this budget year."""
    row = (
        await db.execute(
            select(
                func.coalesce(func.sum(ReimbursementRequest.total_amount), 0),
                func.count(ReimbursementRequest.id),
            ).where(
                ReimbursementRequest.organization_id == request.organization_id,
                ReimbursementRequest.requested_by == request.requested_by,
                ReimbursementRequest.request_type_id == request.request_type_id,
                ReimbursementRequest.fiscal_year_id == request.fiscal_year_id,
                ReimbursementRequest.status.in_(COUNTED_STATUSES),
                ReimbursementRequest.id != request.id,
            )
            # A locking read, not a snapshot one: submit locks the type row
            # first, but under REPEATABLE READ a plain SELECT would still
            # answer from the snapshot taken before that lock was granted and
            # miss a request submitted by the transaction that held it
            # (CLAUDE.md pitfall #27).
            .with_for_update()
        )
    ).one()
    # A lapsed request, or one closed when its member left, counts for what
    # it paid before it closed, and as one request if it paid anything: that
    # money left the department whatever became of the rest. What it paid is the paid reports and issued checks
    # raised for its stages, not the stages' amounts: a stage may be paid for
    # less than its share. A report's own reimbursement check names the
    # report, not the stage, so it is not counted a second time.
    lapsed_stages = (
        select(ReimbursementRequestPayout.id)
        .join(
            ReimbursementRequest,
            ReimbursementRequest.id == ReimbursementRequestPayout.request_id,
        )
        .where(
            ReimbursementRequest.organization_id == request.organization_id,
            ReimbursementRequest.requested_by == request.requested_by,
            ReimbursementRequest.request_type_id == request.request_type_id,
            ReimbursementRequest.fiscal_year_id == request.fiscal_year_id,
            ReimbursementRequest.status.in_(CLOSED_PART_PAID),
            ReimbursementRequest.id != request.id,
            ReimbursementRequestPayout.organization_id == request.organization_id,
        )
    )
    paid_by: dict[str, Decimal] = {}
    # Locking reads, as above: a void committing meanwhile is seen.
    reports = await db.execute(
        select(ExpenseReport.reimbursement_payout_id, ExpenseReport.total_amount)
        .where(
            ExpenseReport.organization_id == request.organization_id,
            ExpenseReport.status == ExpenseReportStatus.PAID,
            ExpenseReport.reimbursement_payout_id.in_(lapsed_stages),
        )
        .with_for_update()
    )
    checks = await db.execute(
        select(CheckRequest.reimbursement_payout_id, CheckRequest.amount)
        .where(
            CheckRequest.organization_id == request.organization_id,
            CheckRequest.status == CheckRequestStatus.ISSUED,
            CheckRequest.reimbursement_payout_id.in_(lapsed_stages),
        )
        .with_for_update()
    )
    payments: list[tuple[Optional[str], Decimal]] = [
        (payout_id, amount) for payout_id, amount in reports.all()
    ] + [(payout_id, amount) for payout_id, amount in checks.all()]
    for payout_id, amount in payments:
        if payout_id is None:
            continue
        paid_by[payout_id] = paid_by.get(payout_id, Decimal("0")) + Decimal(str(amount))
    paying_requests = set()
    if paid_by:
        paying_requests = set(
            (
                await db.scalars(
                    select(ReimbursementRequestPayout.request_id).where(
                        ReimbursementRequestPayout.organization_id
                        == request.organization_id,
                        ReimbursementRequestPayout.id.in_(sorted(paid_by)),
                    )
                )
            ).all()
        )
    lapsed = (sum(paid_by.values(), Decimal("0")), len(paying_requests))
    return (
        Decimal(str(row[0])) + Decimal(str(lapsed[0])),
        int(row[1]) + int(lapsed[1]),
    )


async def evaluate_gates(
    db: AsyncSession,
    gates: Mapping[str, Any],
    request: ReimbursementRequest,
    requester: Optional[User],
) -> list[GateResult]:
    """Every gate the request fails, in ``GATE_NAMES`` order."""
    failed: list[GateResult] = []
    if not gates:
        return failed

    def rule(name: str) -> Optional[Mapping[str, Any]]:
        value = gates.get(name)
        return value if isinstance(value, Mapping) else None

    statuses = rule(GATE_ALLOWED_STATUSES)
    if statuses is not None:
        allowed = [str(v) for v in statuses.get("value") or []]
        current = getattr(getattr(requester, "status", None), "value", None)
        if current not in allowed:
            names = ", ".join(_STATUS_LABELS.get(v, v) for v in allowed)
            failed.append(
                GateResult(
                    GATE_ALLOWED_STATUSES,
                    statuses["mode"],
                    f"This type is open to {names} members only.",
                )
            )

    months_rule = rule(GATE_MIN_MEMBERSHIP_MONTHS)
    if months_rule is not None and requester is not None:
        needed = int(months_rule["value"])
        since = await MemberServiceHistoryService(db).service_since_for(requester)
        if since is None:
            failed.append(
                GateResult(
                    GATE_MIN_MEMBERSHIP_MONTHS,
                    months_rule["mode"],
                    f"This type needs {needed} months of membership, and the "
                    "roster has no start date for this member.",
                )
            )
        else:
            today = await resolve_org_today(db, request.organization_id)
            served = whole_months(since, today)
            if served < needed:
                failed.append(
                    GateResult(
                        GATE_MIN_MEMBERSHIP_MONTHS,
                        months_rule["mode"],
                        f"This type needs {needed} months of membership; "
                        f"the member has {served}.",
                    )
                )

    total = Decimal(str(request.total_amount or 0))
    per_request = rule(GATE_MAX_PER_REQUEST)
    if per_request is not None:
        cap = Decimal(str(per_request["value"]))
        if total > cap:
            failed.append(
                GateResult(
                    GATE_MAX_PER_REQUEST,
                    per_request["mode"],
                    f"One request of this type may ask for up to "
                    f"{format_currency(cap)}; this one asks for "
                    f"{format_currency(total)}.",
                )
            )

    per_year = rule(GATE_MAX_PER_MEMBER_PER_YEAR)
    per_count = rule(GATE_MAX_REQUESTS_PER_YEAR)
    if per_year is not None or per_count is not None:
        others_amount, others_count = await _year_totals(db, request)
        if per_year is not None:
            cap = Decimal(str(per_year["value"]))
            if others_amount + total > cap:
                failed.append(
                    GateResult(
                        GATE_MAX_PER_MEMBER_PER_YEAR,
                        per_year["mode"],
                        f"A member may ask for up to {format_currency(cap)} of "
                        f"this type in a budget year; {format_currency(others_amount)}"
                        " is already requested or approved.",
                    )
                )
        if per_count is not None:
            cap_count = int(per_count["value"])
            if others_count + 1 > cap_count:
                failed.append(
                    GateResult(
                        GATE_MAX_REQUESTS_PER_YEAR,
                        per_count["mode"],
                        f"A member may file {cap_count} request"
                        f"{'s' if cap_count != 1 else ''} of this type in a budget "
                        f"year; {others_count} already "
                        f"{'is' if others_count == 1 else 'are'} requested or "
                        "approved.",
                    )
                )
    return failed
