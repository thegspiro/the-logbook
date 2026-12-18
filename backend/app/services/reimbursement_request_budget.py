"""What an approved reimbursement request holds on the budget.

Owner decisions (2026-12-16, 2026-12-18): a request is charged to a budget
line in its type's category, in the fiscal year it is filed for, and the
money moves only when it is approved.

* **Active or closing year.** Approval holds the total on the line
  (``amount_encumbered``), as an approved purchase request does, under the
  same hard ceiling: a line without room refuses the approval.
* **Draft year.** A draft line is often still being planned at zero, so
  approval holds nothing yet. The request is a planned cost, listed on that
  year's budget beside its line, and is held when the year starts
  (``hold_planned``); a line too small for what was promised then stops the
  year from starting, naming the line.
* **Cancelled after approval.** The hold is released.

``reimbursement_requests.budget_held_at`` records that the hold was placed,
so each of these runs at most once per request whatever retries it.

The line is settled at submission (``settle_line``): the member's choice, or
the one line of the type's category in that year. A year with several such
lines (one per station) asks the member to choose; a year with none leaves
the request without a line, holding nothing, as a purchase request with no
budget line does.

``FinanceService`` calls in here from its approval and year-start paths, so
this module takes the service as an argument rather than importing it.
"""

from datetime import datetime, timezone
from decimal import Decimal
from typing import TYPE_CHECKING, Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import list_within_detail_limit
from app.models.finance import Budget, FiscalYear, FiscalYearStatus
from app.models.reimbursement_request import (
    ReimbursementRequest,
    ReimbursementRequestStatus,
    ReimbursementRequestType,
)
from app.services.finance_budget_access import held_position_ids, load_category_tree

if TYPE_CHECKING:
    from app.services.finance_service import FinanceService


async def type_category_ids(
    db: AsyncSession, org_id: str, request_type: ReimbursementRequestType
) -> Optional[set[str]]:
    """The categories a type's requests may be charged to: its own and every
    category below it. None when the type names no category, so any line of
    the year may be chosen."""
    if not request_type.budget_category_id:
        return None
    category_id = str(request_type.budget_category_id)
    tree = await load_category_tree(db, org_id)
    return {category_id} | tree.descendant_ids(category_id)


async def lines_for(
    db: AsyncSession,
    org_id: str,
    fiscal_year_id: str,
    request_type: ReimbursementRequestType,
    *,
    charger_id: Optional[str],
    include_inactive: bool = False,
) -> list[str]:
    """The ids of the lines a request of this type in this year may come out
    of, in a stable order: in the type's category or below it, under an
    active category, and open to ``charger_id`` (None for ``finance.manage``,
    who may charge any line). ``settle_line`` counts exactly these, so a
    line the member is never offered can neither be chosen for them nor stop
    their submission.

    The picker asks with ``include_inactive``: it also needs the lines under
    an inactive category, which the options list flags, so a draft already
    on one keeps it through a save instead of being moved to another line
    without the member choosing (submitting on it is still refused).
    """
    tree = await load_category_tree(db, org_id)
    categories = await type_category_ids(db, org_id, request_type)
    query = select(Budget.id, Budget.category_id, Budget.owner_position_id).where(
        Budget.organization_id == org_id,
        Budget.fiscal_year_id == fiscal_year_id,
    )
    if categories is not None:
        query = query.where(Budget.category_id.in_(sorted(categories)))
    rows = [
        row
        for row in (await db.execute(query.order_by(Budget.id))).all()
        if include_inactive or tree.is_effectively_active(str(row.category_id))
    ]
    if charger_id and rows:
        held = await held_position_ids(db, org_id, charger_id)
        rows = [
            row
            for row in rows
            if tree.rule(str(row.category_id)).allows(held, row.owner_position_id)
        ]
    return [str(row.id) for row in rows]


async def check_line(
    db: AsyncSession,
    org_id: str,
    fiscal_year_id: str,
    request_type: ReimbursementRequestType,
    budget_id: str,
) -> None:
    """Refuse a chosen line outside the request's year or its type's
    category. The line's org and the charge rules are checked by the caller
    with the finance helpers every request form uses."""
    budget = await db.scalar(
        select(Budget).where(Budget.id == budget_id, Budget.organization_id == org_id)
    )
    if budget is None:
        raise ValueError("Budget line not found")
    if str(budget.fiscal_year_id) != str(fiscal_year_id):
        raise ValueError("That budget line is not in this request's fiscal year")
    categories = await type_category_ids(db, org_id, request_type)
    if categories is not None and str(budget.category_id) not in categories:
        raise ValueError(
            f"{request_type.name} requests come out of their own budget "
            "category; choose one of its lines"
        )


async def settle_line(
    db: AsyncSession,
    org_id: str,
    request: ReimbursementRequest,
    request_type: ReimbursementRequestType,
    *,
    charger_id: Optional[str],
) -> None:
    """Fix the line a request being submitted comes out of.

    A chosen line is checked again, since the line or the type may have
    changed since the draft was saved. With none chosen, the year's one
    matching line is used; several make the member choose; none leaves the
    request without a line.
    """
    if request.budget_id:
        await check_line(
            db, org_id, request.fiscal_year_id, request_type, request.budget_id
        )
        return
    candidates = await lines_for(
        db, org_id, request.fiscal_year_id, request_type, charger_id=charger_id
    )
    if len(candidates) > 1:
        raise ValueError("Choose which budget line this request comes out of")
    if candidates:
        request.budget_id = candidates[0]


async def _year_status(
    db: AsyncSession, fiscal_year_id: str, org_id: str
) -> Optional[FiscalYearStatus]:
    status: Optional[FiscalYearStatus] = await db.scalar(
        select(FiscalYear.status).where(
            FiscalYear.id == fiscal_year_id, FiscalYear.organization_id == org_id
        )
    )
    return status


async def hold_on_approval(
    finance: "FinanceService", request: ReimbursementRequest
) -> None:
    """Hold an approved request's total on its line, unless its year is a
    draft, where it waits for ``hold_planned``. Raises
    ``BudgetLimitExceededError`` when the line has no room, which refuses
    the approval."""
    if not request.budget_id or request.budget_held_at is not None:
        return
    org_id = str(request.organization_id)
    status = await _year_status(finance.db, request.fiscal_year_id, org_id)
    if status is None or status == FiscalYearStatus.DRAFT:
        return
    await finance._encumber_budget(
        request.budget_id, Decimal(request.total_amount), org_id
    )
    request.budget_held_at = datetime.now(timezone.utc)


async def release_hold(
    finance: "FinanceService", request: ReimbursementRequest
) -> None:
    """Give back what ``hold_on_approval`` or ``hold_planned`` held, when an
    approved request is cancelled."""
    if not request.budget_id or request.budget_held_at is None:
        return
    await finance._release_encumbrance(
        request.budget_id, Decimal(request.total_amount), str(request.organization_id)
    )
    request.budget_held_at = None


async def hold_planned(
    finance: "FinanceService", fiscal_year_id: str, org_id: str, year_name: str
) -> None:
    """Hold every approved request planned against a draft year as it starts.

    A request filed before its line existed takes the year's one matching
    line now. One whose line cannot hold it stops the year from starting:
    the Treasurer raises the line (or the request is cancelled) first. The
    caller's transaction is rolled back on that refusal, so no hold is left
    half placed.
    """
    db = finance.db
    planned = list(
        (
            await db.execute(
                select(ReimbursementRequest)
                .where(
                    ReimbursementRequest.organization_id == org_id,
                    ReimbursementRequest.fiscal_year_id == fiscal_year_id,
                    ReimbursementRequest.status == ReimbursementRequestStatus.APPROVED,
                    ReimbursementRequest.budget_held_at.is_(None),
                )
                .order_by(ReimbursementRequest.request_number)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )
    if not planned:
        return
    # Settle each request's line first, then check every line's room for
    # the whole of what it is asked to hold before placing any of it, so the
    # refusal names every short line at once rather than the first.
    by_line: dict[str, list[ReimbursementRequest]] = {}
    for request in planned:
        if not request.budget_id:
            request_type = await db.scalar(
                select(ReimbursementRequestType).where(
                    ReimbursementRequestType.id == request.request_type_id,
                    ReimbursementRequestType.organization_id == org_id,
                )
            )
            if request_type is None:
                continue
            # The requester's charge rules, as if they had chosen it.
            candidates = await lines_for(
                db,
                org_id,
                fiscal_year_id,
                request_type,
                charger_id=str(request.requested_by),
            )
            if len(candidates) != 1:
                # No line, or several and nobody chose: like a purchase
                # request with no line, it holds nothing.
                continue
            request.budget_id = candidates[0]
        by_line.setdefault(str(request.budget_id), []).append(request)
    if not by_line:
        return
    lines = {
        str(line.id): line
        for line in (
            await db.scalars(
                select(Budget)
                .where(Budget.organization_id == org_id, Budget.id.in_(sorted(by_line)))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    }
    short: list[tuple[str, list[str]]] = []
    for budget_id, requests in by_line.items():
        line = lines.get(budget_id)
        if line is None:
            continue
        asked = sum((Decimal(r.total_amount) for r in requests), Decimal("0"))
        room = (
            Decimal(line.amount_budgeted)
            - Decimal(line.amount_spent)
            - Decimal(line.amount_encumbered)
        )
        if asked > room:
            short.append((budget_id, [r.request_number for r in requests]))
    if short:
        labels = await finance.budget_line_labels(
            org_id, fiscal_year_id, [budget_id for budget_id, _ in short]
        )
        named = [
            f"{labels.get(budget_id, 'a budget line')} ({', '.join(numbers)})"
            for budget_id, numbers in sorted(short, key=lambda item: item[1])
        ]
        raise ValueError(
            list_within_detail_limit(
                f"{year_name} cannot start: approved reimbursement requests "
                "need more than is left on ",
                named,
                ". Raise those lines or cancel the requests first.",
            )
        )
    now = datetime.now(timezone.utc)
    held = 0
    for budget_id, requests in by_line.items():
        if budget_id not in lines:
            continue
        for request in requests:
            await finance._encumber_budget(
                budget_id, Decimal(request.total_amount), org_id
            )
            request.budget_held_at = now
            held += 1
    await db.flush()
    logger.info(
        "Held {} planned reimbursement requests as fiscal year {} started",
        held,
        fiscal_year_id,
    )
