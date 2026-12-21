"""The one owner of Finance-driven writes to grant budget lines.

A purchase request, check request or expense line charged to a grant line
reserves its amount on approval (``amount_committed``), becomes a read-only
``GrantExpenditure`` when the treasurer pays it, and is undone by cancel, deny
or void. Everything that changes a grant line because of Finance goes through
here, in the caller's transaction, so the arithmetic lives in one place.

Overspending warns and never blocks (GF-7): nothing here raises because a line
or a grant is over.
"""

from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Iterable, NamedTuple, Optional

from loguru import logger
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit_event
from app.models.finance import (
    CheckRequest,
    ExpenseLineItem,
    ExpenseReport,
    PurchaseRequest,
)
from app.models.grant import (
    ApplicationStatus,
    BudgetItemCategory,
    FinanceEntityType,
    GrantApplication,
    GrantBudgetItem,
    GrantExpenditure,
    GrantExpenditureSource,
)
from app.schemas.finance import (
    GrantAccountsGrantResponse,
    GrantAccountsLineResponse,
    GrantChargeLineOptionResponse,
    GrantChargeOptionResponse,
)
from app.utils.grant_spending import charge_warnings

OPEN_GRANT_STATUSES: frozenset[ApplicationStatus] = frozenset(
    {
        ApplicationStatus.AWARDED,
        ApplicationStatus.ACTIVE,
        ApplicationStatus.REPORTING,
    }
)

# grant_expenditures.description is String(500); Finance's check purpose is Text.
_DESCRIPTION_WIDTH = 500


class GrantLineChargedError(ValueError):
    """A grant line, or a grant, that Finance documents still charge.

    ``ondelete="RESTRICT"`` would refuse the delete anyway, as an
    IntegrityError the caller can only report as a 500; this says why. A
    cancelled, denied or withdrawn document keeps its line and cannot be
    edited, so the message does not suggest cancelling: that frees nothing.
    """

    def __init__(self) -> None:
        super().__init__(
            "Finance documents, including closed ones, are charged to this "
            "grant line, so it cannot be deleted."
        )


class FinanceExpenditureReadOnlyError(ValueError):
    """A grant expenditure that Finance recorded; it changes in Finance only.

    The row mirrors a paid document. Editing or deleting it on the grant would
    leave the grant and the books disagreeing about what was paid.
    """

    def __init__(self, document: Optional["FinanceDocumentRef"]) -> None:
        recorded_by = f"{document.label} {document.number}" if document else "Finance"
        super().__init__(
            f"This spending was recorded by {recorded_by}; change it there."
        )


class FinanceDocumentRef(NamedTuple):
    """The Finance document an expenditure was recorded from."""

    label: str
    number: str
    id: str


def _title(application: GrantApplication) -> str:
    return application.grant_program_name or "This grant"


def _line_name(line: GrantBudgetItem) -> str:
    """The line's description, else its category as the grant page labels it."""
    if line.description and line.description.strip():
        return line.description.strip()
    return _status_value(line.category).replace("_", " ").capitalize()


def line_label(application: GrantApplication, line: GrantBudgetItem) -> tuple[str, str]:
    """(grant title, line name), as every screen and message names a line."""
    return _title(application), _line_name(line)


def _status_value(status: ApplicationStatus | BudgetItemCategory) -> str:
    return str(status.value if hasattr(status, "value") else status)


async def get_line_in_org(
    db: AsyncSession, org_id: str, line_id: str, *, for_update: bool = False
) -> Optional[GrantBudgetItem]:
    query = (
        select(GrantBudgetItem)
        .join(GrantApplication, GrantBudgetItem.application_id == GrantApplication.id)
        .where(
            GrantBudgetItem.id == str(line_id),
            GrantApplication.organization_id == org_id,
        )
    )
    if for_update:
        # The grant's row before its line: every line lock is taken under it
        # (``lock_lines``), so the award's headroom is serialized.
        await lock_grants_of_lines(db, org_id, [line_id])
        # populate_existing: a session that already holds this line in its
        # identity map would otherwise get that instance back with the
        # attributes it loaded before the lock, and a recompute would write
        # remaining from a reservation another transaction has since moved.
        query = query.with_for_update(of=GrantBudgetItem).execution_options(
            populate_existing=True
        )
    result = await db.execute(query)
    return result.scalar_one_or_none()


async def _application(
    db: AsyncSession, org_id: str, application_id: str, *, for_update: bool = False
):
    query = select(GrantApplication).where(
        GrantApplication.id == application_id,
        GrantApplication.organization_id == org_id,
    )
    if for_update:
        # A caller holding the row reads the award as committed, not as its
        # snapshot had it.
        query = query.with_for_update().execution_options(populate_existing=True)
    result = await db.execute(query)
    return result.scalar_one()


async def assert_grant_line_chargeable(
    db: AsyncSession, org_id: str, line_id: str
) -> GrantBudgetItem:
    """The line, if it is in this org and its grant still takes new charges.

    Closing a grant stops new charges, not the settling of old ones, so the
    payment path does not call this.
    """
    line = await get_line_in_org(db, org_id, line_id)
    if line is None:
        raise ValueError("Grant line not found")
    application = await _application(db, org_id, line.application_id)
    if application.application_status not in OPEN_GRANT_STATUSES:
        raise ValueError(
            f"{_title(application)} is "
            f"{_status_value(application.application_status)} "
            "and cannot take new charges"
        )
    return line


async def lock_grants_of_lines(
    db: AsyncSession, org_id: str, line_ids: Iterable[str]
) -> None:
    """Lock the rows of the grants these lines belong to, in sorted id order.

    The one lock order for grant money is budget rows, then the grant row,
    then its lines. A line is only ever locked under its grant's row (from
    ``lock_lines`` and ``get_line_in_org``), so anything that reads the
    award's whole spent-and-reserved total under that row sees every other
    document's reservation on any of its lines committed, and none can move
    one while it decides (Pitfall #27). Taking the grant first also keeps the
    shared lock an expenditure's foreign key takes on it, after the line, from
    reversing the order. The lines themselves are read by a subquery, which a
    locking read does not lock.
    """
    ids = sorted({str(i) for i in line_ids})
    if not ids:
        return
    await db.execute(
        select(GrantApplication.id)
        .where(
            GrantApplication.organization_id == org_id,
            GrantApplication.id.in_(
                select(GrantBudgetItem.application_id).where(
                    GrantBudgetItem.id.in_(ids)
                )
            ),
        )
        .order_by(GrantApplication.id)
        .with_for_update(of=GrantApplication)
    )


async def lock_lines(db: AsyncSession, org_id: str, line_ids: Iterable[str]) -> None:
    """Lock the lines in sorted id order, so two settlements touching the same
    lines in different orders cannot each hold one the other is waiting for.
    Their grants' rows are locked first (``lock_grants_of_lines``)."""
    ids = sorted({str(i) for i in line_ids})
    if not ids:
        return
    await lock_grants_of_lines(db, org_id, ids)
    await db.execute(
        select(GrantBudgetItem.id)
        .join(GrantApplication, GrantBudgetItem.application_id == GrantApplication.id)
        .where(
            GrantBudgetItem.id.in_(ids),
            GrantApplication.organization_id == org_id,
        )
        .order_by(GrantBudgetItem.id)
        .with_for_update(of=GrantBudgetItem)
    )


def expenditure_description(text: Optional[str], fallback: str) -> str:
    value = (text or "").strip() or fallback
    if len(value) > _DESCRIPTION_WIDTH:
        return value[: _DESCRIPTION_WIDTH - 1] + "…"
    return value


async def recompute_line_totals(
    db: AsyncSession, org_id: str, line_id: str
) -> Optional[GrantBudgetItem]:
    """Recalculate spent and remaining for a line from its expenditures.

    Read-then-write aggregate (Pitfall #27): lock the line, and make the SUM a
    locking read too, since under REPEATABLE READ a plain SELECT answers from
    the transaction's first-read snapshot even after the lock is taken.
    """
    item = await get_line_in_org(db, org_id, line_id, for_update=True)
    if item is None:
        return None
    result = await db.execute(
        select(func.coalesce(func.sum(GrantExpenditure.amount), 0))
        .where(GrantExpenditure.budget_item_id == str(line_id))
        .with_for_update()
    )
    item.amount_spent = result.scalar() or Decimal(0)
    item.amount_remaining = (
        item.amount_budgeted - item.amount_spent - (item.amount_committed or 0)
    )
    return item


async def _grant_totals(
    db: AsyncSession, application_id: str, *, for_update: bool = False
) -> tuple[Decimal, dict[str, Decimal]]:
    """Spent + committed for a grant and for each of its lines.

    The grant total is summed from every expenditure, not from the lines: a
    hand-entered expenditure may carry no budget line, and it still spends
    the award. ``for_update`` makes both reads locking reads, for a caller
    holding the grant's row (``lock_grants_of_lines``) that decides on the total:
    they then see what other transactions committed since this one's first
    read, not that read's snapshot (Pitfall #27).
    """
    lines_query = select(
        GrantBudgetItem.id,
        GrantBudgetItem.amount_spent,
        GrantBudgetItem.amount_committed,
    ).where(GrantBudgetItem.application_id == application_id)
    spent_query = select(func.coalesce(func.sum(GrantExpenditure.amount), 0)).where(
        GrantExpenditure.application_id == application_id
    )
    if for_update:
        lines_query = lines_query.with_for_update()
        spent_query = spent_query.with_for_update()
    result = await db.execute(lines_query)
    per_line: dict[str, Decimal] = {}
    committed = Decimal("0")
    for row in result:
        line_committed = Decimal(row.amount_committed or 0)
        per_line[row.id] = Decimal(row.amount_spent or 0) + line_committed
        committed += line_committed
    spent = (await db.execute(spent_query)).scalar()
    return Decimal(spent or 0) + committed, per_line


async def available_for(
    db: AsyncSession, org_id: str, line_id: str, *, for_update: bool = False
) -> Decimal:
    """What a grant line can still pay: the lesser of its own remaining and
    what is left of the award, never below zero.

    An award of None means the line alone decides. Reads without locking, for
    a form's shortfall check. Final approval passes ``for_update``: the grant
    row and the line are then locked (grant first, ``lock_grants_of_lines``) and
    the line and the award's totals read by locking reads, which see the
    latest committed figures rather than the transaction's first-read
    snapshot (Pitfall #27). The split is made against the headroom it then
    reserves against, and no other document on any line of the grant can
    move that headroom until this one commits.
    """
    line = await get_line_in_org(db, org_id, line_id, for_update=for_update)
    if line is None:
        raise ValueError("Grant line not found")
    available = Decimal(line.amount_remaining or 0)
    application = await _application(
        db, org_id, line.application_id, for_update=for_update
    )
    if application.amount_awarded is not None:
        grant_total, _ = await _grant_totals(
            db, line.application_id, for_update=for_update
        )
        available = min(available, Decimal(application.amount_awarded) - grant_total)
    return max(Decimal(0), available)


async def adjust_reserved(
    db: AsyncSession, org_id: str, line_id: str, delta: Decimal
) -> list[str]:
    """Move a line's reservation by ``delta`` and return overspend warnings."""
    line = await get_line_in_org(db, org_id, line_id, for_update=True)
    if line is None:
        raise ValueError("Grant line not found")
    new_committed = Decimal(line.amount_committed or 0) + Decimal(delta)
    if new_committed < 0:
        logger.warning(
            "grant line {} reservation would go below zero by {}",
            line_id,
            -new_committed,
        )
        new_committed = Decimal(0)
    line.amount_committed = new_committed
    line.amount_remaining = (
        Decimal(line.amount_budgeted) - Decimal(line.amount_spent or 0) - new_committed
    )
    await db.flush()
    application = await _application(db, org_id, line.application_id)
    grant_total, per_line = await _grant_totals(db, line.application_id)
    return charge_warnings(
        grant_title=_title(application),
        amount_awarded=application.amount_awarded,
        grant_total=grant_total,
        line_description=line.description,
        line_budgeted=line.amount_budgeted,
        line_total=per_line.get(line.id, Decimal(0)),
    )


async def preview_warnings(
    db: AsyncSession, org_id: str, charges: dict[str, Decimal]
) -> list[str]:
    """Warnings as if every charge in ``charges`` were added at once.

    No lock and no write. Each line is checked against its own sum; each
    grant's award against its total plus every charge to that grant's lines.
    """
    amounts = {str(k): Decimal(v) for k, v in charges.items()}
    by_application: dict[str, list[GrantBudgetItem]] = defaultdict(list)
    for line_id in amounts:
        line = await get_line_in_org(db, org_id, line_id)
        if line is not None:
            by_application[line.application_id].append(line)

    warnings: list[str] = []
    for application_id, lines in by_application.items():
        application = await _application(db, org_id, application_id)
        grant_total, per_line = await _grant_totals(db, application_id)
        added = sum((amounts[line.id] for line in lines), Decimal("0"))
        grant_warning_done = False
        for line in lines:
            found = charge_warnings(
                grant_title=_title(application),
                amount_awarded=application.amount_awarded,
                grant_total=grant_total + added,
                line_description=line.description,
                line_budgeted=line.amount_budgeted,
                line_total=per_line.get(line.id, Decimal(0)) + amounts[line.id],
            )
            for message in found:
                if "on this grant" in message:
                    if grant_warning_done:
                        continue
                    grant_warning_done = True
                warnings.append(message)
    return warnings


async def record_finance_spend(
    db: AsyncSession,
    org_id: str,
    *,
    line_id: str,
    entity_type: FinanceEntityType,
    entity_id: str,
    amount: Decimal,
    description: str,
    expenditure_date: date,
    vendor: Optional[str],
    invoice_number: Optional[str],
    payment_method: Optional[str],
    paid_by: Optional[str],
) -> GrantExpenditure:
    """Write the expenditure a payment produces; a repeat returns the first.

    The line is locked before the insert: an insert takes a shared FK lock on
    it, and two concurrent inserts each upgrading to the exclusive lock in the
    recompute would deadlock. The unique (entity_type, entity_id) pair is what
    catches a retry that raced past the lookup. The lookup is a locking read:
    a plain one answers from the transaction's first-read snapshot, so a retry
    that waited on the line lock would still see no row (Pitfall #27).
    """
    line = await get_line_in_org(db, org_id, line_id, for_update=True)
    if line is None:
        raise ValueError("Grant line not found")
    existing = await db.execute(
        select(GrantExpenditure)
        .where(
            GrantExpenditure.finance_entity_type == entity_type,
            GrantExpenditure.finance_entity_id == str(entity_id),
        )
        .with_for_update()
    )
    row = existing.scalar_one_or_none()
    if row is not None:
        return row
    row = GrantExpenditure(
        application_id=line.application_id,
        budget_item_id=line.id,
        description=description,
        amount=amount,
        expenditure_date=expenditure_date,
        vendor=vendor,
        invoice_number=invoice_number,
        payment_method=payment_method,
        source=GrantExpenditureSource.FINANCE,
        finance_entity_type=entity_type,
        finance_entity_id=str(entity_id),
        created_by=paid_by,
    )
    db.add(row)
    await db.flush()
    await recompute_line_totals(db, org_id, line.id)
    await log_audit_event(
        db,
        "grant_expenditure_recorded_from_finance",
        "finance",
        "info",
        {
            "expenditure_id": row.id,
            "grant_line_id": line.id,
            "application_id": line.application_id,
            "entity_type": entity_type.value,
            "entity_id": str(entity_id),
            "amount": str(amount),
        },
        organization_id=org_id,
    )
    return row


async def remove_finance_spend(
    db: AsyncSession,
    org_id: str,
    entity_type: FinanceEntityType,
    entity_id: str,
) -> bool:
    """Delete the expenditure a voided payment had written; True if one existed."""
    found = await db.execute(
        select(GrantExpenditure.budget_item_id)
        .join(GrantApplication, GrantExpenditure.application_id == GrantApplication.id)
        .where(
            GrantExpenditure.finance_entity_type == entity_type,
            GrantExpenditure.finance_entity_id == str(entity_id),
            GrantApplication.organization_id == org_id,
        )
    )
    located = found.first()
    if located is None:
        return False
    line_id = located[0]
    if line_id is not None:
        await get_line_in_org(db, org_id, line_id, for_update=True)
    # Re-read under the line lock, as a locking read: the lookup above answered
    # from the transaction's snapshot (Pitfall #27).
    result = await db.execute(
        select(GrantExpenditure)
        .join(GrantApplication, GrantExpenditure.application_id == GrantApplication.id)
        .where(
            GrantExpenditure.finance_entity_type == entity_type,
            GrantExpenditure.finance_entity_id == str(entity_id),
            GrantApplication.organization_id == org_id,
        )
        .with_for_update(of=GrantExpenditure)
    )
    row = result.scalar_one_or_none()
    if row is None:
        return False
    expenditure_id = row.id
    amount = row.amount
    await db.delete(row)
    await db.flush()
    if line_id is not None:
        await recompute_line_totals(db, org_id, line_id)
    await log_audit_event(
        db,
        "grant_expenditure_removed_by_void",
        "finance",
        "info",
        {
            "expenditure_id": expenditure_id,
            "grant_line_id": line_id,
            "entity_type": entity_type.value,
            "entity_id": str(entity_id),
            "amount": str(amount),
        },
        organization_id=org_id,
    )
    return True


async def chargeable_grant_lines(
    db: AsyncSession, org_id: str
) -> list[GrantChargeOptionResponse]:
    """The open grants' lines a payment may be charged to, by name only.

    The request forms are used by members with no grant permission, so this
    carries no amounts and no funder.
    """
    result = await db.execute(
        select(GrantApplication, GrantBudgetItem)
        .join(GrantBudgetItem, GrantBudgetItem.application_id == GrantApplication.id)
        .where(
            GrantApplication.organization_id == org_id,
            GrantApplication.application_status.in_(OPEN_GRANT_STATUSES),
        )
    )
    grants: dict[str, GrantChargeOptionResponse] = {}
    lines: dict[str, list[GrantBudgetItem]] = defaultdict(list)
    for application, line in result.all():
        if application.id not in grants:
            grants[application.id] = GrantChargeOptionResponse(
                grant_id=application.id, grant_title=_title(application), lines=[]
            )
        lines[application.id].append(line)
    for application_id, option in grants.items():
        option.lines = [
            GrantChargeLineOptionResponse(
                id=line.id, name=_line_name(line), category=_status_value(line.category)
            )
            for line in sorted(
                lines[application_id], key=lambda item: (item.sort_order, item.id)
            )
        ]
    return sorted(
        grants.values(),
        key=lambda option: (option.grant_title.lower(), option.grant_id),
    )


def line_posting(line: GrantBudgetItem) -> GrantAccountsLineResponse:
    """A grant line's name and posting settings, and nothing else: what a
    treasurer with no fundraising permission may see of it."""
    return GrantAccountsLineResponse(
        id=line.id,
        name=_line_name(line),
        category=_status_value(line.category),
        qb_account_name=line.qb_account_name,
        qb_offset_account_name=line.qb_offset_account_name,
        functional_class=(
            line.functional_class.value if line.functional_class else None
        ),
    )


# A closed grant takes no new charges, but its earlier payments can still be
# in an export, so its lines' accounts are still set and shown.
EXPORTED_GRANT_STATUSES: frozenset[ApplicationStatus] = OPEN_GRANT_STATUSES | {
    ApplicationStatus.CLOSED
}


async def grant_accounts(
    db: AsyncSession, org_id: str
) -> list[GrantAccountsGrantResponse]:
    """Each grant Finance may post, with its lines' accounts and class.

    For Finance's QuickBooks settings: a treasurer may hold ``finance.manage``
    and no fundraising permission (owner decision 2026-12-16), so this
    carries no amounts, funder or application details.
    """
    result = await db.execute(
        select(GrantApplication, GrantBudgetItem)
        .join(GrantBudgetItem, GrantBudgetItem.application_id == GrantApplication.id)
        .where(
            GrantApplication.organization_id == org_id,
            GrantApplication.application_status.in_(EXPORTED_GRANT_STATUSES),
        )
    )
    grants: dict[str, GrantAccountsGrantResponse] = {}
    lines: dict[str, list[GrantBudgetItem]] = defaultdict(list)
    for application, line in result.all():
        if application.id not in grants:
            grants[application.id] = GrantAccountsGrantResponse(
                grant_id=application.id,
                grant_title=_title(application),
                status=_status_value(application.application_status),
                lines=[],
            )
        lines[application.id].append(line)
    for application_id, grant in grants.items():
        grant.lines = [
            line_posting(line)
            for line in sorted(
                lines[application_id], key=lambda item: (item.sort_order, item.id)
            )
        ]
    return sorted(
        grants.values(), key=lambda grant: (grant.grant_title.lower(), grant.grant_id)
    )


async def grant_line_names(
    db: AsyncSession, org_id: str, line_ids: Iterable[Optional[str]]
) -> dict[str, tuple[str, str]]:
    """(grant title, line name) for each line id, in this department."""
    wanted = sorted({str(i) for i in line_ids if i})
    if not wanted:
        return {}
    result = await db.execute(
        select(GrantApplication, GrantBudgetItem)
        .join(GrantBudgetItem, GrantBudgetItem.application_id == GrantApplication.id)
        .where(
            GrantApplication.organization_id == org_id,
            GrantBudgetItem.id.in_(wanted),
        )
    )
    return {
        line.id: line_label(application, line) for application, line in result.all()
    }


async def assert_lines_uncharged(db: AsyncSession, line_ids: Iterable[str]) -> None:
    """Raise ``GrantLineChargedError`` if any Finance document charges a line.

    Callers have resolved and locked the lines in their organization. The
    lookups are locking reads: a plain one answers from the transaction's
    first-read snapshot, so a document charged while the caller waited for
    the line lock would be missed and the delete would hit the RESTRICT key
    (Pitfall #27).
    """
    ids = sorted({str(i) for i in line_ids})
    if not ids:
        return
    for model in (PurchaseRequest, CheckRequest, ExpenseLineItem):
        found = await db.scalar(
            select(model.id)
            .where(model.grant_budget_item_id.in_(ids))
            .limit(1)
            .with_for_update()
        )
        if found is not None:
            raise GrantLineChargedError()


async def finance_document_refs(
    db: AsyncSession,
    organization_id: str,
    expenditures: Iterable[GrantExpenditure],
) -> dict[str, FinanceDocumentRef]:
    """Expenditure id -> its Finance document, one query per entity type.

    An expense line resolves to its report, since that is the document a
    person opens. Org-scoped, so a link id never reaches another department's
    document; an expenditure whose document cannot be found is left out.
    """
    wanted: dict[FinanceEntityType, dict[str, list[str]]] = defaultdict(
        lambda: defaultdict(list)
    )
    for row in expenditures:
        if row.finance_entity_type is not None and row.finance_entity_id:
            wanted[FinanceEntityType(row.finance_entity_type)][
                row.finance_entity_id
            ].append(row.id)

    found: dict[str, FinanceDocumentRef] = {}

    def _link(
        entity_type: FinanceEntityType,
        entity_id: str,
        label: str,
        number: str,
        document_id: str,
    ) -> None:
        for expenditure_id in wanted[entity_type].get(entity_id, []):
            found[expenditure_id] = FinanceDocumentRef(label, number, document_id)

    pr_ids = list(wanted.get(FinanceEntityType.PURCHASE_REQUEST, {}))
    if pr_ids:
        rows = await db.execute(
            select(PurchaseRequest.id, PurchaseRequest.request_number).where(
                PurchaseRequest.id.in_(pr_ids),
                PurchaseRequest.organization_id == organization_id,
            )
        )
        for doc_id, number in rows.all():
            _link(
                FinanceEntityType.PURCHASE_REQUEST,
                doc_id,
                "Purchase request",
                number,
                doc_id,
            )

    check_ids = list(wanted.get(FinanceEntityType.CHECK_REQUEST, {}))
    if check_ids:
        rows = await db.execute(
            select(CheckRequest.id, CheckRequest.request_number).where(
                CheckRequest.id.in_(check_ids),
                CheckRequest.organization_id == organization_id,
            )
        )
        for doc_id, number in rows.all():
            _link(
                FinanceEntityType.CHECK_REQUEST,
                doc_id,
                "Check request",
                number,
                doc_id,
            )

    line_ids = list(wanted.get(FinanceEntityType.EXPENSE_LINE, {}))
    if line_ids:
        rows = await db.execute(
            select(
                ExpenseLineItem.id.label("line_id"),
                ExpenseReport.id.label("report_id"),
                ExpenseReport.report_number.label("number"),
            )
            .join(ExpenseReport, ExpenseLineItem.expense_report_id == ExpenseReport.id)
            .where(
                ExpenseLineItem.id.in_(line_ids),
                ExpenseReport.organization_id == organization_id,
            )
        )
        for found_line in rows.all():
            _link(
                FinanceEntityType.EXPENSE_LINE,
                found_line.line_id,
                "Expense report",
                found_line.number,
                found_line.report_id,
            )
    return found
