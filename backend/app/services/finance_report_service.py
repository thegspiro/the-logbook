"""
Board reports for the finance module.

Three reports a treasurer takes to a board meeting:

* **Budget vs actual** — every budget line in a fiscal year, through a chosen
  date: the budget as it stood then (the original plus the amendments
  confirmed by then), what was spent through that date, and what is left.
* **Amendment log** — every amendment entered against the year's lines, with
  who approved, entered and confirmed it, including pending and rejected ones.
* **Payments register** — every payment made in a period: paid purchase
  requests, issued checks (and the voiding of one) and paid expense reports.

"Spent through a date" is summed from the payments dated on or before it,
using the same amounts that move ``budgets.amount_spent`` when each is paid
(``mark_pr_paid``, ``issue_check``, ``mark_expense_paid``, ``void_check``),
so the budget-vs-actual figure for a period reconciles with the payments
register for the same period. A line's running total cannot answer "as of
September 30" once October's payments are in it. When the report is run for
today, each line also carries that running total and whether it agrees, so a
drift between the two is shown rather than hidden.

Dates are the department's calendar days (``resolve_scheduling_timezone``):
"through September 30" ends at midnight where the department is.
"""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from typing import Any, Optional
from zoneinfo import ZoneInfo

from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models.facilities import Facility
from app.models.finance import (
    AdvanceReturn,
    Budget,
    BudgetAmendment,
    BudgetAmendmentStatus,
    BudgetCategory,
    CheckRequest,
    CheckRequestStatus,
    ExpenseLineItem,
    ExpenseReport,
    ExpenseReportStatus,
    FiscalYear,
    FunctionalClass,
    MemberDues,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.models.user import User
from app.services.dues_terms import overdue_cutoff
from app.services.expense_substantiation import incurred_day
from app.services.finance_service import (
    budget_percent_used,
    charge_parts,
    claim_cover_paid_sql,
    cover_paid_sql,
    covered_claims,
    dues_overdue_clause,
    expected_portion,
    paid_amount,
    report_line_parts,
    waived_portion,
)
from app.services.functional_expenses import FunctionalClassifier
from app.services.restricted_funds import fund_balances
from app.utils.member_names import format_display_name
from app.utils.org_timezone import local_date, resolve_scheduling_timezone

ZERO = Decimal("0.00")

# The longest period the payments register covers in one run: a fiscal year
# and change. Longer is refused rather than paged, since a board report is
# read whole.
MAX_REGISTER_DAYS = 366


class ReportNotFoundError(Exception):
    """The fiscal year is not the department's (-> 404)."""


@dataclass(frozen=True)
class _Window:
    """A department-calendar date range as UTC instants, end exclusive."""

    start: datetime
    end: datetime


def _day_start(day: date, tz: ZoneInfo) -> datetime:
    return datetime.combine(day, time.min, tzinfo=tz).astimezone(timezone.utc)


def _money(value) -> Decimal:
    return Decimal(value or 0).quantize(Decimal("0.01"))


def _check_period(start: date, end: date) -> None:
    if end < start:
        raise ValueError("The period's end must be on or after its start.")
    if (end - start).days + 1 > MAX_REGISTER_DAYS:
        raise ValueError(
            f"This report covers at most {MAX_REGISTER_DAYS} days; "
            "choose a shorter period."
        )


def _name(first, last, preferred, username) -> str:
    return format_display_name(first, last, preferred) or username or "Unknown"


class FinanceReportService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def _year(self, fiscal_year_id: str, org_id: str) -> FiscalYear:
        year = (
            await self.db.execute(
                select(FiscalYear).where(
                    FiscalYear.id == fiscal_year_id,
                    FiscalYear.organization_id == org_id,
                )
            )
        ).scalar_one_or_none()
        if year is None:
            raise ReportNotFoundError("Fiscal year not found")
        return year

    async def _lines(self, fiscal_year_id: str, org_id: str) -> list:
        station = aliased(Facility)
        result = await self.db.execute(
            select(
                Budget.id,
                Budget.amount_budgeted,
                Budget.amount_spent,
                Budget.amount_encumbered,
                BudgetCategory.name.label("category_name"),
                station.name.label("station_name"),
            )
            .join(
                BudgetCategory,
                and_(
                    BudgetCategory.id == Budget.category_id,
                    BudgetCategory.organization_id == org_id,
                ),
            )
            .outerjoin(
                station,
                and_(
                    station.id == Budget.station_id, station.organization_id == org_id
                ),
            )
            .where(
                Budget.organization_id == org_id,
                Budget.fiscal_year_id == fiscal_year_id,
            )
            .order_by(BudgetCategory.name, station.name, Budget.id)
        )
        return list(result.all())

    # ------------------------------------------------------------------
    # Budget vs actual
    # ------------------------------------------------------------------

    async def budget_vs_actual(
        self, org_id: str, fiscal_year_id: str, as_of: Optional[date] = None
    ) -> dict:
        year = await self._year(fiscal_year_id, org_id)
        tz = await resolve_scheduling_timezone(self.db, org_id)
        today = datetime.now(tz).date()
        as_of = as_of or today
        through = _day_start(as_of + timedelta(days=1), tz)
        is_today = as_of == today

        lines = await self._lines(fiscal_year_id, org_id)
        ids = [line.id for line in lines]
        confirmed_total = await self._sum_by_line(
            select(BudgetAmendment.budget_id, func.sum(BudgetAmendment.amount))
            .where(
                BudgetAmendment.organization_id == org_id,
                BudgetAmendment.status == BudgetAmendmentStatus.CONFIRMED,
                BudgetAmendment.budget_id.in_(ids),
            )
            .group_by(BudgetAmendment.budget_id)
        )
        # An amendment confirmed before confirmation was recorded has no
        # decision time; it took effect when it was entered.
        effective = func.coalesce(
            BudgetAmendment.decided_at, BudgetAmendment.created_at
        )
        confirmed_by_then = await self._sum_by_line(
            select(BudgetAmendment.budget_id, func.sum(BudgetAmendment.amount))
            .where(
                BudgetAmendment.organization_id == org_id,
                BudgetAmendment.status == BudgetAmendmentStatus.CONFIRMED,
                BudgetAmendment.budget_id.in_(ids),
                effective < through,
            )
            .group_by(BudgetAmendment.budget_id)
        )
        spent = await self._spent_through(org_id, ids, through)

        rows = []
        totals = {
            "original_budget": ZERO,
            "amendments": ZERO,
            "budget": ZERO,
            "spent": ZERO,
            "committed": ZERO,
            "remaining": ZERO,
        }
        for line in lines:
            original = _money(line.amount_budgeted) - confirmed_total.get(line.id, ZERO)
            amendments = confirmed_by_then.get(line.id, ZERO)
            budget = original + amendments
            line_spent = spent.get(line.id, ZERO)
            # Open commitments are only known now: what was committed on a
            # past date is not recorded.
            committed = _money(line.amount_encumbered) if is_today else None
            remaining = budget - line_spent - (committed or ZERO)
            running = _money(line.amount_spent) if is_today else None
            rows.append(
                {
                    "budget_id": line.id,
                    "category_name": line.category_name,
                    "station_name": line.station_name,
                    "original_budget": original,
                    "amendments": amendments,
                    "budget": budget,
                    "spent": line_spent,
                    "committed": committed,
                    "remaining": remaining,
                    "percent_used": (
                        budget_percent_used(line_spent + (committed or ZERO), budget)
                        if budget > 0
                        else None
                    ),
                    "running_spent": running,
                    "running_spent_differs": (
                        running is not None and running != line_spent
                    ),
                }
            )
            totals["original_budget"] += original
            totals["amendments"] += amendments
            totals["budget"] += budget
            totals["spent"] += line_spent
            totals["committed"] += committed or ZERO
            totals["remaining"] += remaining

        return {
            "fiscal_year_id": year.id,
            "fiscal_year_name": year.name,
            "as_of": as_of,
            "includes_committed": is_today,
            "rows": rows,
            "totals": {
                **totals,
                "committed": totals["committed"] if is_today else None,
            },
        }

    async def _sum_by_line(self, statement) -> dict[str, Decimal]:
        return {
            budget_id: _money(total)
            for budget_id, total in (await self.db.execute(statement)).all()
            if budget_id is not None
        }

    async def _spent_through(
        self, org_id: str, budget_ids: list[str], through: datetime
    ) -> dict[str, Decimal]:
        """Payments dated before ``through``, per line, as they moved spent."""
        spent: dict[str, Decimal] = {}
        if not budget_ids:
            return spent

        def add(totals: dict[str, Decimal]) -> None:
            for budget_id, amount in totals.items():
                spent[budget_id] = spent.get(budget_id, ZERO) + amount

        add(
            await self._sum_by_line(
                select(
                    PurchaseRequest.budget_id,
                    func.sum(
                        func.coalesce(
                            PurchaseRequest.actual_amount,
                            PurchaseRequest.estimated_amount,
                        )
                    ),
                )
                .where(
                    PurchaseRequest.organization_id == org_id,
                    PurchaseRequest.status == PurchaseRequestStatus.PAID,
                    PurchaseRequest.budget_id.in_(budget_ids),
                    PurchaseRequest.paid_at < through,
                )
                .group_by(PurchaseRequest.budget_id)
            )
        )
        # A covered request spends only its cover part on the cover line; the
        # rest was the grant line's.
        add(
            await self._sum_by_line(
                select(
                    PurchaseRequest.cover_budget_id,
                    func.sum(
                        cover_paid_sql(
                            func.coalesce(
                                PurchaseRequest.actual_amount,
                                PurchaseRequest.estimated_amount,
                            ),
                            PurchaseRequest.grant_portion,
                            PurchaseRequest.cover_portion,
                        )
                    ),
                )
                .where(
                    PurchaseRequest.organization_id == org_id,
                    PurchaseRequest.status == PurchaseRequestStatus.PAID,
                    PurchaseRequest.cover_budget_id.in_(budget_ids),
                    PurchaseRequest.cover_portion.is_not(None),
                    PurchaseRequest.paid_at < through,
                )
                .group_by(PurchaseRequest.cover_budget_id)
            )
        )
        # A check counts from its date until it is voided.
        add(
            await self._sum_by_line(
                select(
                    CheckRequest.cover_budget_id,
                    func.sum(
                        cover_paid_sql(
                            CheckRequest.amount,
                            CheckRequest.grant_portion,
                            CheckRequest.cover_portion,
                        )
                    ),
                )
                .where(
                    CheckRequest.organization_id == org_id,
                    CheckRequest.cover_budget_id.in_(budget_ids),
                    CheckRequest.cover_portion.is_not(None),
                    CheckRequest.check_date < through,
                    or_(
                        CheckRequest.status == CheckRequestStatus.ISSUED,
                        and_(
                            CheckRequest.status == CheckRequestStatus.VOIDED,
                            CheckRequest.voided_at >= through,
                        ),
                    ),
                )
                .group_by(CheckRequest.cover_budget_id)
            )
        )
        add(
            await self._sum_by_line(
                select(CheckRequest.budget_id, func.sum(CheckRequest.amount))
                .where(
                    CheckRequest.organization_id == org_id,
                    CheckRequest.budget_id.in_(budget_ids),
                    CheckRequest.check_date < through,
                    or_(
                        CheckRequest.status == CheckRequestStatus.ISSUED,
                        and_(
                            CheckRequest.status == CheckRequestStatus.VOIDED,
                            CheckRequest.voided_at >= through,
                        ),
                    ),
                )
                .group_by(CheckRequest.budget_id)
            )
        )
        add(
            await self._sum_by_line(
                select(ExpenseLineItem.budget_id, func.sum(ExpenseLineItem.amount))
                .join(
                    ExpenseReport,
                    ExpenseReport.id == ExpenseLineItem.expense_report_id,
                )
                .where(
                    ExpenseReport.organization_id == org_id,
                    ExpenseReport.status == ExpenseReportStatus.PAID,
                    ExpenseLineItem.budget_id.in_(budget_ids),
                    ExpenseReport.paid_at < through,
                )
                .group_by(ExpenseLineItem.budget_id)
            )
        )
        # A report claiming back a covered purchase spends the cover line's
        # part of its claim there; its lines name only the grant line.
        claimed = (
            select(
                PurchaseRequest.cover_budget_id.label("budget_id"),
                claim_cover_paid_sql().label("amount"),
            )
            .select_from(ExpenseReport)
            .join(
                PurchaseRequest,
                and_(
                    PurchaseRequest.id == ExpenseReport.purchase_request_id,
                    PurchaseRequest.organization_id == org_id,
                ),
            )
            .where(
                ExpenseReport.organization_id == org_id,
                PurchaseRequest.cover_budget_id.in_(budget_ids),
                PurchaseRequest.cover_portion.is_not(None),
            )
        )
        for window in (
            [
                ExpenseReport.status == ExpenseReportStatus.PAID,
                ExpenseReport.paid_at < through,
            ],
            [
                exists().where(
                    CheckRequest.organization_id == org_id,
                    CheckRequest.expense_report_id == ExpenseReport.id,
                    CheckRequest.status == CheckRequestStatus.VOIDED,
                    CheckRequest.check_date < through,
                    CheckRequest.voided_at >= through,
                )
            ],
        ):
            per_report = claimed.where(*window).subquery()
            add(
                await self._sum_by_line(
                    select(
                        per_report.c.budget_id, func.sum(per_report.c.amount)
                    ).group_by(per_report.c.budget_id)
                )
            )
        # A report paid by a reimbursement check since voided was spent from
        # the check's date until the void, as the check itself would have been.
        add(
            await self._sum_by_line(
                select(ExpenseLineItem.budget_id, func.sum(ExpenseLineItem.amount))
                .join(
                    ExpenseReport,
                    ExpenseReport.id == ExpenseLineItem.expense_report_id,
                )
                .join(
                    CheckRequest,
                    and_(
                        CheckRequest.expense_report_id == ExpenseReport.id,
                        CheckRequest.organization_id == org_id,
                    ),
                )
                .where(
                    ExpenseReport.organization_id == org_id,
                    ExpenseLineItem.budget_id.in_(budget_ids),
                    CheckRequest.status == CheckRequestStatus.VOIDED,
                    CheckRequest.check_date < through,
                    CheckRequest.voided_at >= through,
                )
                .group_by(ExpenseLineItem.budget_id)
            )
        )
        return spent

    # ------------------------------------------------------------------
    # Amendment log
    # ------------------------------------------------------------------

    async def amendment_log(self, org_id: str, fiscal_year_id: str) -> dict:
        year = await self._year(fiscal_year_id, org_id)
        entered_by = aliased(User)
        decided_by = aliased(User)
        station = aliased(Facility)
        result = await self.db.execute(
            select(
                BudgetAmendment,
                BudgetCategory.name.label("category_name"),
                station.name.label("station_name"),
                entered_by.first_name.label("e_first"),
                entered_by.last_name.label("e_last"),
                entered_by.preferred_name.label("e_preferred"),
                entered_by.username.label("e_username"),
                decided_by.first_name.label("d_first"),
                decided_by.last_name.label("d_last"),
                decided_by.preferred_name.label("d_preferred"),
                decided_by.username.label("d_username"),
            )
            .join(
                Budget,
                and_(
                    Budget.id == BudgetAmendment.budget_id,
                    Budget.organization_id == org_id,
                ),
            )
            .join(
                BudgetCategory,
                and_(
                    BudgetCategory.id == Budget.category_id,
                    BudgetCategory.organization_id == org_id,
                ),
            )
            .outerjoin(
                station,
                and_(
                    station.id == Budget.station_id, station.organization_id == org_id
                ),
            )
            .outerjoin(
                entered_by,
                and_(
                    entered_by.id == BudgetAmendment.created_by,
                    entered_by.organization_id == org_id,
                ),
            )
            .outerjoin(
                decided_by,
                and_(
                    decided_by.id == BudgetAmendment.decided_by,
                    decided_by.organization_id == org_id,
                ),
            )
            .where(
                BudgetAmendment.organization_id == org_id,
                Budget.fiscal_year_id == fiscal_year_id,
            )
            .order_by(BudgetAmendment.created_at, BudgetAmendment.id)
        )
        rows = []
        confirmed_net = ZERO
        for row in result.all():
            amendment: BudgetAmendment = row[0]
            status = amendment.status.value
            if amendment.status == BudgetAmendmentStatus.CONFIRMED:
                confirmed_net += _money(amendment.amount)
            rows.append(
                {
                    "amendment_id": amendment.id,
                    "budget_id": amendment.budget_id,
                    "category_name": row.category_name,
                    "station_name": row.station_name,
                    "amount": _money(amendment.amount),
                    "is_reversal": amendment.reverses_amendment_id is not None
                    or amendment.amount < 0,
                    "reason": amendment.reason,
                    "approved_by": amendment.approved_by,
                    "approved_on": amendment.approved_on,
                    "entered_by_name": (
                        _name(row.e_first, row.e_last, row.e_preferred, row.e_username)
                        if amendment.created_by
                        else None
                    ),
                    "entered_at": amendment.created_at,
                    "status": status,
                    "decided_by_name": (
                        _name(row.d_first, row.d_last, row.d_preferred, row.d_username)
                        if amendment.decided_by
                        else None
                    ),
                    "decided_at": amendment.decided_at,
                    "decision_note": amendment.decision_note,
                }
            )
        return {
            "fiscal_year_id": year.id,
            "fiscal_year_name": year.name,
            "rows": rows,
            "confirmed_net": confirmed_net,
        }

    # ------------------------------------------------------------------
    # Payments register
    # ------------------------------------------------------------------

    async def payments_register(self, org_id: str, start: date, end: date) -> dict:
        if end < start:
            raise ValueError("The period's end must be on or after its start.")
        if (end - start).days + 1 > MAX_REGISTER_DAYS:
            raise ValueError(
                f"The payments register covers at most {MAX_REGISTER_DAYS} days; "
                "choose a shorter period."
            )
        tz = await resolve_scheduling_timezone(self.db, org_id)
        window = _Window(_day_start(start, tz), _day_start(end + timedelta(days=1), tz))

        def local_day(value: datetime) -> date:
            aware = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
            return aware.astimezone(tz).date()

        labels = await self._line_labels(org_id)

        def line_label(budget_id: Optional[str]) -> Optional[str]:
            return labels.get(budget_id) if budget_id else None

        rows: list[dict] = []

        purchases = await self.db.execute(
            select(PurchaseRequest).where(
                PurchaseRequest.organization_id == org_id,
                PurchaseRequest.status == PurchaseRequestStatus.PAID,
                PurchaseRequest.paid_at >= window.start,
                PurchaseRequest.paid_at < window.end,
            )
        )
        for pr in purchases.scalars():
            if pr.paid_at is None:  # excluded by the query; narrows the type
                continue
            rows.append(
                {
                    "paid_on": local_day(pr.paid_at),
                    "kind": "purchase_request",
                    "entity_id": pr.id,
                    "number": pr.request_number,
                    "payee": pr.vendor or "",
                    "description": pr.title,
                    "budget_line": line_label(pr.budget_id),
                    "check_number": None,
                    "amount": _money(pr.actual_amount or pr.estimated_amount),
                }
            )

        checks = await self.db.execute(
            select(CheckRequest).where(
                CheckRequest.organization_id == org_id,
                or_(
                    and_(
                        CheckRequest.status.in_(
                            [CheckRequestStatus.ISSUED, CheckRequestStatus.VOIDED]
                        ),
                        CheckRequest.check_date >= window.start,
                        CheckRequest.check_date < window.end,
                    ),
                    and_(
                        CheckRequest.status == CheckRequestStatus.VOIDED,
                        CheckRequest.voided_at >= window.start,
                        CheckRequest.voided_at < window.end,
                    ),
                ),
            )
        )
        check_rows = list(checks.scalars())
        reimbursed = await self._reports(
            org_id, [cr.expense_report_id for cr in check_rows]
        )
        reimbursed_items = await self._line_items(list(reimbursed))
        reimbursed_advances = await self._request_numbers(
            org_id, [er.advance_id for er in reimbursed.values() if er.advance_applied]
        )
        reimbursed_claims = await covered_claims(self.db, org_id, reimbursed)

        def report_parts(
            er: ExpenseReport,
            items: list,
            advances: dict[str, str],
            claims: dict[str, PurchaseRequest],
        ):
            """The register's description, budget lines and amount for a
            report: what the member was paid beyond any cash advance.

            The budget lines are those its payment was charged to: a claim on
            a covered purchase stores only the grant line, and its cover part
            was paid from the cover line (``report_line_parts``)."""
            line_names = sorted(
                {
                    labels[budget_id]
                    for _, budget_id, _, _ in report_line_parts(
                        items, claims.get(er.id)
                    )
                    if budget_id in labels
                }
            )
            total = _money(sum((i.amount for i in items), ZERO))
            description = er.title
            # The cash advance this report accounts for went out when its
            # check did; only what the member is paid beyond it moves now.
            covered = _money(er.advance_applied) if er.advance_id else ZERO
            if covered:
                number = advances.get(er.advance_id or "", "")
                description = f"{er.title} ({covered:,.2f} from advance {number})"
            return description, ", ".join(line_names) or None, total - covered

        for cr in check_rows:
            report = reimbursed.get(cr.expense_report_id or "")
            if report is not None:
                description, lines, _owed = report_parts(
                    report,
                    reimbursed_items.get(report.id, []),
                    reimbursed_advances,
                    reimbursed_claims,
                )
                if (
                    cr.check_date is not None
                    and window.start <= _aware(cr.check_date) < window.end
                ):
                    rows.append(
                        {
                            "paid_on": local_day(cr.check_date),
                            "kind": "expense_report",
                            "entity_id": report.id,
                            "number": report.report_number,
                            "payee": cr.payee_name,
                            "description": description,
                            "budget_line": lines,
                            "check_number": cr.check_number,
                            "amount": _money(cr.amount),
                            "member_id": report.submitted_by,
                        }
                    )
                if (
                    cr.status == CheckRequestStatus.VOIDED
                    and cr.voided_at is not None
                    and window.start <= _aware(cr.voided_at) < window.end
                ):
                    rows.append(
                        {
                            "paid_on": local_day(cr.voided_at),
                            "kind": "check_void",
                            "entity_id": cr.id,
                            "number": cr.request_number,
                            "payee": cr.payee_name,
                            "description": (
                                f"Reimbursement check for {report.report_number} "
                                "voided"
                            ),
                            "budget_line": lines,
                            "check_number": cr.check_number,
                            "amount": -_money(cr.amount),
                            "member_id": report.submitted_by,
                        }
                    )
                continue
            line = line_label(cr.budget_id)
            if (
                cr.check_date is not None
                and window.start <= _aware(cr.check_date) < window.end
            ):
                rows.append(
                    {
                        "paid_on": local_day(cr.check_date),
                        "kind": "cash_advance" if cr.is_advance else "check_request",
                        "entity_id": cr.id,
                        "number": cr.request_number,
                        "payee": cr.payee_name,
                        "description": cr.memo or cr.purpose or "",
                        "budget_line": line,
                        "check_number": cr.check_number,
                        "amount": _money(cr.amount),
                    }
                )
            if (
                cr.status == CheckRequestStatus.VOIDED
                and cr.voided_at is not None
                and window.start <= _aware(cr.voided_at) < window.end
            ):
                rows.append(
                    {
                        "paid_on": local_day(cr.voided_at),
                        "kind": "check_void",
                        "entity_id": cr.id,
                        "number": cr.request_number,
                        "payee": cr.payee_name,
                        "description": "Check voided",
                        "budget_line": line,
                        "check_number": cr.check_number,
                        "amount": -_money(cr.amount),
                    }
                )

        submitter = aliased(User)
        reports = await self.db.execute(
            select(
                ExpenseReport,
                submitter.first_name,
                submitter.last_name,
                submitter.preferred_name,
                submitter.username,
            )
            .outerjoin(
                submitter,
                and_(
                    submitter.id == ExpenseReport.submitted_by,
                    submitter.organization_id == org_id,
                ),
            )
            .where(
                ExpenseReport.organization_id == org_id,
                ExpenseReport.status == ExpenseReportStatus.PAID,
                ExpenseReport.paid_at >= window.start,
                ExpenseReport.paid_at < window.end,
                ~_paid_by_check(org_id),
            )
        )
        report_rows = reports.all()
        line_items = await self._line_items([r[0].id for r in report_rows])
        advance_numbers = await self._request_numbers(
            org_id, [r[0].advance_id for r in report_rows if r[0].advance_applied]
        )
        claims = await covered_claims(self.db, org_id, [r[0].id for r in report_rows])
        for er, first, last, preferred, username in report_rows:
            if er.paid_at is None:  # excluded by the query; narrows the type
                continue
            description, lines, owed = report_parts(
                er, line_items.get(er.id, []), advance_numbers, claims
            )
            rows.append(
                {
                    "paid_on": local_day(er.paid_at),
                    "kind": "expense_report",
                    "entity_id": er.id,
                    "number": er.report_number,
                    "payee": _name(first, last, preferred, username),
                    "description": description,
                    "budget_line": lines,
                    "check_number": None,
                    "amount": owed,
                    "member_id": er.submitted_by,
                }
            )

        returns = await self.db.execute(
            select(AdvanceReturn, CheckRequest.request_number, CheckRequest.payee_name)
            .join(
                CheckRequest,
                and_(
                    CheckRequest.id == AdvanceReturn.advance_id,
                    CheckRequest.organization_id == org_id,
                ),
            )
            .where(
                AdvanceReturn.organization_id == org_id,
                AdvanceReturn.returned_at >= window.start,
                AdvanceReturn.returned_at < window.end,
            )
        )
        for entry, number, payee_name in returns.all():
            rows.append(
                {
                    "paid_on": local_day(entry.returned_at),
                    "kind": "advance_return",
                    "entity_id": entry.id,
                    "number": number,
                    "payee": payee_name,
                    "description": "Unspent advance returned",
                    "budget_line": None,
                    "check_number": None,
                    "amount": -_money(entry.amount),
                }
            )

        rows.sort(key=lambda r: (r["paid_on"], r["number"], r["kind"]))
        return {
            "start": start,
            "end": end,
            "rows": rows,
            "total": sum((r["amount"] for r in rows), ZERO),
        }

    # ------------------------------------------------------------------
    # Outside the accountable plan
    # ------------------------------------------------------------------

    async def late_substantiation(self, org_id: str, start: date, end: date) -> dict:
        """Reimbursements paid in the period for lines submitted too late.

        A line submitted after the department's substantiation deadline was
        reimbursed outside the accountable plan, so the department may have to
        treat it as wages. One row per such line on an expense report paid in
        the period, for the treasurer to hand to whoever runs payroll.
        """
        if end < start:
            raise ValueError("The period's end must be on or after its start.")
        if (end - start).days + 1 > MAX_REGISTER_DAYS:
            raise ValueError(
                f"This report covers at most {MAX_REGISTER_DAYS} days; "
                "choose a shorter period."
            )
        tz = await resolve_scheduling_timezone(self.db, org_id)
        window = _Window(_day_start(start, tz), _day_start(end + timedelta(days=1), tz))
        labels = await self._line_labels(org_id)

        submitter = aliased(User)
        acknowledger = aliased(User)
        result = await self.db.execute(
            select(
                ExpenseReport,
                ExpenseLineItem,
                submitter.first_name,
                submitter.last_name,
                submitter.preferred_name,
                submitter.username,
                acknowledger.first_name,
                acknowledger.last_name,
                acknowledger.preferred_name,
                acknowledger.username,
            )
            .join(
                ExpenseLineItem,
                and_(
                    ExpenseLineItem.expense_report_id == ExpenseReport.id,
                    ExpenseLineItem.substantiated_late.is_(True),
                ),
            )
            .outerjoin(
                submitter,
                and_(
                    submitter.id == ExpenseReport.submitted_by,
                    submitter.organization_id == org_id,
                ),
            )
            .outerjoin(
                acknowledger,
                and_(
                    acknowledger.id == ExpenseReport.late_acknowledged_by,
                    acknowledger.organization_id == org_id,
                ),
            )
            .where(
                ExpenseReport.organization_id == org_id,
                ExpenseReport.status == ExpenseReportStatus.PAID,
                ExpenseReport.paid_at >= window.start,
                ExpenseReport.paid_at < window.end,
            )
        )

        rows: list[dict[str, Any]] = []
        for er, item, *names in result.all():
            if er.paid_at is None:  # excluded by the query; narrows the type
                continue
            incurred = incurred_day(item.date_incurred)
            submitted = (
                _aware(er.submitted_at).astimezone(tz).date()
                if er.submitted_at is not None
                else None
            )
            rows.append(
                {
                    "paid_on": _aware(er.paid_at).astimezone(tz).date(),
                    "report_id": er.id,
                    "report_number": er.report_number,
                    "member_name": _name(*names[:4]),
                    "description": item.description,
                    "budget_line": (
                        labels.get(item.budget_id) if item.budget_id else None
                    ),
                    "incurred_on": incurred,
                    "submitted_on": submitted,
                    "days_to_submit": (
                        (submitted - incurred).days if submitted is not None else None
                    ),
                    "amount": _money(item.amount),
                    "acknowledged_by_name": (
                        _name(*names[4:]) if er.late_acknowledged_by else None
                    ),
                }
            )
        rows.sort(key=lambda r: (r["paid_on"], r["report_number"], r["incurred_on"]))
        return {
            "start": start,
            "end": end,
            "rows": rows,
            "total": sum((r["amount"] for r in rows), ZERO),
        }

    # ------------------------------------------------------------------
    # Functional expenses
    # ------------------------------------------------------------------

    async def functional_expenses(self, org_id: str, start: date, end: date) -> dict:
        """Payments in the period by function, then by budget category.

        The same payments as the payments register for the period — paid
        purchase requests, issued checks less the checks voided in it, and
        paid expense reports line by line — so the two total alike, except
        for cash advances. An advance is not an expense: it is money the
        member owes back until a report accounts for it, so its check and any
        cash returned are left out here, and the report's lines are counted
        whole when it is paid. The two then differ by the advances paid in the
        period and not yet accounted for. Each payment is classified by
        ``FunctionalClassifier``; one with no class is reported as
        unclassified, and one with no budget line under no category.
        """
        if end < start:
            raise ValueError("The period's end must be on or after its start.")
        if (end - start).days + 1 > MAX_REGISTER_DAYS:
            raise ValueError(
                f"This report covers at most {MAX_REGISTER_DAYS} days; "
                "choose a shorter period."
            )
        tz = await resolve_scheduling_timezone(self.db, org_id)
        window = _Window(_day_start(start, tz), _day_start(end + timedelta(days=1), tz))
        classifier = await FunctionalClassifier.load(self.db, org_id)

        sums: dict[tuple[Optional[str], Optional[str]], Decimal] = {}

        def add(
            override,
            budget_id: Optional[str],
            grant_line_id: Optional[str],
            amount,
        ) -> None:
            fc = classifier.resolve(override, budget_id, grant_line_id)
            key = (fc.value if fc else None, classifier.category_of(budget_id))
            sums[key] = sums.get(key, ZERO) + _money(amount)

        purchases = await self.db.execute(
            select(PurchaseRequest).where(
                PurchaseRequest.organization_id == org_id,
                PurchaseRequest.status == PurchaseRequestStatus.PAID,
                PurchaseRequest.paid_at >= window.start,
                PurchaseRequest.paid_at < window.end,
            )
        )
        for pr in purchases.scalars():
            # A covered request counts as the two lines it was paid from.
            for budget_id, grant_line_id, part in charge_parts(pr, paid_amount(pr)):
                add(pr.functional_class, budget_id, grant_line_id, part)

        checks = await self.db.execute(
            select(CheckRequest).where(
                CheckRequest.organization_id == org_id,
                or_(
                    and_(
                        CheckRequest.status.in_(
                            [CheckRequestStatus.ISSUED, CheckRequestStatus.VOIDED]
                        ),
                        CheckRequest.check_date >= window.start,
                        CheckRequest.check_date < window.end,
                    ),
                    and_(
                        CheckRequest.status == CheckRequestStatus.VOIDED,
                        CheckRequest.voided_at >= window.start,
                        CheckRequest.voided_at < window.end,
                    ),
                ),
            )
        )
        reimbursement_checks = []
        for cr in checks.scalars():
            if cr.is_advance:
                continue
            if cr.expense_report_id:
                reimbursement_checks.append(cr)
                continue
            if (
                cr.check_date is not None
                and window.start <= _aware(cr.check_date) < window.end
            ):
                for budget_id, grant_line_id, part in charge_parts(cr, cr.amount):
                    add(cr.functional_class, budget_id, grant_line_id, part)
            if (
                cr.status == CheckRequestStatus.VOIDED
                and cr.voided_at is not None
                and window.start <= _aware(cr.voided_at) < window.end
            ):
                for budget_id, grant_line_id, part in charge_parts(cr, cr.amount):
                    add(cr.functional_class, budget_id, grant_line_id, -part)

        # A report a reimbursement check paid is counted whole when the check
        # is issued, and taken back when it is voided, as a check would be.
        reimbursed = await self._reports(
            org_id, [cr.expense_report_id for cr in reimbursement_checks]
        )
        reimbursed_items = await self._line_items(list(reimbursed))
        reimbursed_claims = await covered_claims(self.db, org_id, reimbursed)
        for cr in reimbursement_checks:
            if (cr.expense_report_id or "") not in reimbursed:
                continue
            sign = ZERO
            if (
                cr.check_date is not None
                and window.start <= _aware(cr.check_date) < window.end
            ):
                sign += 1
            if (
                cr.status == CheckRequestStatus.VOIDED
                and cr.voided_at is not None
                and window.start <= _aware(cr.voided_at) < window.end
            ):
                sign -= 1
            if not sign:
                continue
            # A claim on a covered purchase counts as the purchase's two parts.
            for item, budget_id, grant_line_id, part in report_line_parts(
                reimbursed_items.get(cr.expense_report_id or "", []),
                reimbursed_claims.get(cr.expense_report_id or ""),
            ):
                add(
                    item.functional_class,
                    budget_id,
                    grant_line_id,
                    sign * _money(part),
                )

        paid_lines = await self.db.execute(
            select(ExpenseLineItem)
            .join(ExpenseReport, ExpenseReport.id == ExpenseLineItem.expense_report_id)
            .where(
                ExpenseReport.organization_id == org_id,
                ExpenseReport.status == ExpenseReportStatus.PAID,
                ExpenseReport.paid_at >= window.start,
                ExpenseReport.paid_at < window.end,
                ~_paid_by_check(org_id),
            )
        )
        by_report: dict[str, list[ExpenseLineItem]] = {}
        for item in paid_lines.scalars():
            by_report.setdefault(item.expense_report_id, []).append(item)
        claims = await covered_claims(self.db, org_id, by_report)
        for report_id, report_items in by_report.items():
            for item, budget_id, grant_line_id, part in report_line_parts(
                report_items, claims.get(report_id)
            ):
                add(item.functional_class, budget_id, grant_line_id, part)

        classes: list[dict[str, Any]] = []
        for fc_value in [fc.value for fc in FunctionalClass] + [None]:
            categories: list[dict[str, Any]] = [
                {
                    "category_id": category_id,
                    "category_name": classifier.category_name(category_id),
                    "amount": amount,
                }
                for (key, category_id), amount in sums.items()
                if key == fc_value
            ]
            if not categories and fc_value is None:
                continue
            categories.sort(
                key=lambda c: (c["category_name"] is None, c["category_name"] or "")
            )
            classes.append(
                {
                    "functional_class": fc_value,
                    "categories": categories,
                    "total": sum((c["amount"] for c in categories), ZERO),
                }
            )
        return {
            "start": start,
            "end": end,
            "classes": classes,
            "total": sum((c["total"] for c in classes), ZERO),
        }

    # ------------------------------------------------------------------
    # Restricted fund balances
    # ------------------------------------------------------------------

    async def fund_balances(self, org_id: str) -> dict:
        """Every restricted fund's balance today, by name, and their totals.

        A fund is a fundraising campaign marked restricted; a deleted one is
        still listed, since what was charged to it still has to be accounted
        for (app/services/restricted_funds.py)."""
        balances = sorted(
            (await fund_balances(self.db, org_id)).values(),
            key=lambda f: (f.name.lower(), f.campaign_id),
        )
        funds = [
            {
                "campaign_id": f.campaign_id,
                "name": f.name,
                "purpose": f.purpose,
                "active": f.active,
                "received": f.received,
                "spent": f.spent,
                "committed": f.committed,
                "awaiting_approval": f.awaiting_approval,
                "available": f.available,
            }
            for f in balances
        ]
        totals = {
            key: sum((getattr(f, key) for f in balances), ZERO)
            for key in (
                "received",
                "spent",
                "committed",
                "awaiting_approval",
                "available",
            )
        }
        return {"funds": funds, **totals}

    async def _line_labels(self, org_id: str) -> dict[str, str]:
        station = aliased(Facility)
        result = await self.db.execute(
            select(
                Budget.id,
                BudgetCategory.name,
                station.name,
                FiscalYear.name,
            )
            .join(
                BudgetCategory,
                and_(
                    BudgetCategory.id == Budget.category_id,
                    BudgetCategory.organization_id == org_id,
                ),
            )
            .join(
                FiscalYear,
                and_(
                    FiscalYear.id == Budget.fiscal_year_id,
                    FiscalYear.organization_id == org_id,
                ),
            )
            .outerjoin(
                station,
                and_(
                    station.id == Budget.station_id, station.organization_id == org_id
                ),
            )
            .where(Budget.organization_id == org_id)
        )
        labels = {}
        for budget_id, category, station_name, year_name in result.all():
            label = f"{category} ({station_name})" if station_name else category
            labels[budget_id] = f"{label}, {year_name}"
        return labels

    async def _request_numbers(
        self, org_id: str, check_ids: list[Optional[str]]
    ) -> dict[str, str]:
        wanted = sorted({i for i in check_ids if i})
        if not wanted:
            return {}
        result = await self.db.execute(
            select(CheckRequest.id, CheckRequest.request_number).where(
                CheckRequest.organization_id == org_id,
                CheckRequest.id.in_(wanted),
            )
        )
        return {cid: number for cid, number in result.all()}

    async def _reports(
        self, org_id: str, report_ids: list[Optional[str]]
    ) -> dict[str, ExpenseReport]:
        """The department's expense reports among these ids, by id."""
        wanted = sorted({i for i in report_ids if i})
        if not wanted:
            return {}
        result = await self.db.execute(
            select(ExpenseReport).where(
                ExpenseReport.organization_id == org_id,
                ExpenseReport.id.in_(wanted),
            )
        )
        return {er.id: er for er in result.scalars()}

    async def _line_items(self, report_ids: list[str]) -> dict[str, list]:
        if not report_ids:
            return {}
        result = await self.db.execute(
            select(ExpenseLineItem).where(
                ExpenseLineItem.expense_report_id.in_(report_ids)
            )
        )
        items: dict[str, list] = {}
        for item in result.scalars():
            items.setdefault(item.expense_report_id, []).append(item)
        return items

    # ------------------------------------------------------------------
    # Expense summary by member (owner decision 2026-11-01)
    # ------------------------------------------------------------------

    async def expense_summary_by_member(
        self, org_id: str, start: date, end: date
    ) -> dict:
        """What each member was reimbursed in the period.

        Built from the payments register for the same period, never summed
        separately (Pitfall #29): a member's figure is the register's
        reimbursement rows paid to them -- an expense report paid directly,
        or the check that paid it -- less any of those checks voided in the
        period. So the report's total is the register's reimbursements, and
        what a cash advance already covered is not counted again.
        """
        register = await self.payments_register(org_id, start, end)
        by_member: dict[str, dict[str, Any]] = {}
        for row in register["rows"]:
            member_id = row.get("member_id")
            if not member_id:
                continue
            entry = by_member.setdefault(
                member_id, {"reports": set(), "voided": 0, "amount": ZERO}
            )
            entry["amount"] += row["amount"]
            if row["kind"] == "expense_report":
                entry["reports"].add(row["entity_id"])
            else:
                entry["voided"] += 1
        names = await self._member_names(org_id, list(by_member))
        rows = [
            {
                "member_id": member_id,
                "member_name": names.get(member_id, "Unknown"),
                "report_count": len(entry["reports"]),
                "voided_checks": entry["voided"],
                "amount": entry["amount"],
            }
            for member_id, entry in by_member.items()
        ]
        rows.sort(key=lambda r: (r["member_name"].lower(), r["member_id"]))
        return {
            "start": start,
            "end": end,
            "rows": rows,
            "total": sum((r["amount"] for r in rows), ZERO),
        }

    # ------------------------------------------------------------------
    # Dues delinquency (owner decision 2026-11-01)
    # ------------------------------------------------------------------

    async def dues_delinquency(self, org_id: str, start: date, end: date) -> dict:
        """Dues falling due in the period, and the members now behind on them.

        "Overdue" is the dues code's own rule, ``dues_overdue_clause`` -- the
        one the dues screen, its summary and the daily task use -- so this
        report cannot call a member delinquent whom the dues screen does not
        (Pitfall #29). A partly paid record is not overdue under that rule
        and is not listed. What a member owes on an overdue record is its
        amount due less what was paid; a late fee the daily task charged is
        already in the amount due (app/services/dues_terms.py) and is also
        shown on its own.

        The collection totals are ``FinanceService.get_dues_summary``'s
        expected, collected, waived and outstanding, over the records due in
        the period instead of one schedule's.
        """
        _check_period(start, end)
        tz = await resolve_scheduling_timezone(self.db, org_id)
        window = _Window(_day_start(start, tz), _day_start(end + timedelta(days=1), tz))
        now = datetime.now(timezone.utc)
        today = now.astimezone(tz).date()

        in_period = and_(
            MemberDues.organization_id == org_id,
            MemberDues.due_date >= window.start,
            MemberDues.due_date < window.end,
        )
        records = (
            await self.db.execute(
                select(
                    MemberDues.amount_due,
                    MemberDues.amount_paid,
                    MemberDues.status,
                ).where(in_period)
            )
        ).all()
        expected = sum(
            (expected_portion(r.amount_due, r.amount_paid, r.status) for r in records),
            ZERO,
        )
        collected = sum((Decimal(r.amount_paid) for r in records), ZERO)
        waived = sum(
            (waived_portion(r.amount_due, r.amount_paid, r.status) for r in records),
            ZERO,
        )

        member = aliased(User)
        overdue = (
            await self.db.execute(
                select(
                    MemberDues.user_id,
                    MemberDues.amount_due,
                    MemberDues.amount_paid,
                    MemberDues.late_fee_applied,
                    MemberDues.due_date,
                    member.first_name,
                    member.last_name,
                    member.preferred_name,
                    member.username,
                )
                .outerjoin(
                    member,
                    and_(
                        member.id == MemberDues.user_id,
                        member.organization_id == org_id,
                    ),
                )
                .where(in_period, dues_overdue_clause(overdue_cutoff(now, tz)))
            )
        ).all()
        by_member: dict[str, dict[str, Any]] = {}
        for row in overdue:
            entry = by_member.setdefault(
                row.user_id,
                {
                    "member_id": row.user_id,
                    "member_name": _name(
                        row.first_name, row.last_name, row.preferred_name, row.username
                    ),
                    "overdue_records": 0,
                    "amount_overdue": ZERO,
                    "late_fees": ZERO,
                    "oldest_due": None,
                },
            )
            entry["overdue_records"] += 1
            entry["amount_overdue"] += _money(row.amount_due) - _money(row.amount_paid)
            entry["late_fees"] += _money(row.late_fee_applied)
            due_day = local_date(row.due_date, tz)
            if entry["oldest_due"] is None or due_day < entry["oldest_due"]:
                entry["oldest_due"] = due_day
        rows = list(by_member.values())
        for entry in rows:
            entry["days_overdue"] = (today - entry["oldest_due"]).days
        rows.sort(key=lambda r: (-r["amount_overdue"], r["member_name"].lower()))
        return {
            "start": start,
            "end": end,
            "as_of": today,
            "expected": expected,
            "collected": collected,
            "waived": waived,
            "outstanding": expected - collected - waived,
            "members_overdue": len(rows),
            "rows": rows,
            "total_overdue": sum((r["amount_overdue"] for r in rows), ZERO),
        }

    # ------------------------------------------------------------------
    # Purchase orders by vendor (owner decision 2026-11-01)
    # ------------------------------------------------------------------

    async def purchases_by_vendor(self, org_id: str, fiscal_year_id: str) -> dict:
        """A fiscal year's purchase requests, totalled by vendor.

        Only requests the department has agreed to: approved, ordered and
        received ones are **open** at their estimate, the figure their
        approval encumbered; paid ones are **paid** at what the payments
        register shows for them (the actual amount, else the estimate).
        A request bought by the member and claimed back on an expense report
        (reimbursed) is paid too, at the same figure, since the vendor was
        still paid for it. Drafts, pending, denied and cancelled requests
        commit nothing and are left out.

        Vendor names are typed freely, so they are grouped ignoring case and
        surrounding spaces, under the spelling used most often.
        """
        year = await self._year(fiscal_year_id, org_id)
        open_statuses = (
            PurchaseRequestStatus.APPROVED,
            PurchaseRequestStatus.ORDERED,
            PurchaseRequestStatus.RECEIVED,
        )
        paid_statuses = (PurchaseRequestStatus.PAID, PurchaseRequestStatus.REIMBURSED)
        result = await self.db.execute(
            select(
                PurchaseRequest.vendor,
                PurchaseRequest.status,
                PurchaseRequest.estimated_amount,
                PurchaseRequest.actual_amount,
            ).where(
                PurchaseRequest.organization_id == org_id,
                PurchaseRequest.fiscal_year_id == fiscal_year_id,
                PurchaseRequest.status.in_(open_statuses + paid_statuses),
            )
        )
        groups: dict[str, dict[str, Any]] = {}
        for vendor, status, estimated, actual in result.all():
            name = " ".join((vendor or "").split())
            entry = groups.setdefault(
                name.lower(),
                {"spellings": {}, "orders": 0, "open": ZERO, "paid": ZERO},
            )
            entry["spellings"][name] = entry["spellings"].get(name, 0) + 1
            entry["orders"] += 1
            if status in paid_statuses:
                entry["paid"] += _money(actual or estimated)
            else:
                entry["open"] += _money(estimated)
        rows = []
        for key, entry in groups.items():
            spelling = (
                max(sorted(entry["spellings"]), key=lambda s: entry["spellings"][s])
                if key
                else ""
            )
            rows.append(
                {
                    "vendor": spelling or None,
                    "orders": entry["orders"],
                    "open": entry["open"],
                    "paid": entry["paid"],
                    "total": entry["open"] + entry["paid"],
                }
            )
        rows.sort(key=lambda r: (-r["total"], (r["vendor"] or "").lower()))
        return {
            "fiscal_year_id": year.id,
            "fiscal_year_name": year.name,
            "rows": rows,
            "total_open": sum((r["open"] for r in rows), ZERO),
            "total_paid": sum((r["paid"] for r in rows), ZERO),
            "total": sum((r["total"] for r in rows), ZERO),
        }

    async def _member_names(self, org_id: str, user_ids: list[str]) -> dict[str, str]:
        if not user_ids:
            return {}
        result = await self.db.execute(
            select(
                User.id,
                User.first_name,
                User.last_name,
                User.preferred_name,
                User.username,
            ).where(User.organization_id == org_id, User.id.in_(sorted(user_ids)))
        )
        return {row.id: _name(*row[1:]) for row in result.all()}


def _paid_by_check(org_id: str):
    """An expense report a reimbursement check has paid.

    Such a report's payment is the check (app/services/finance_reimbursement.py):
    the reports show it when the check was issued, and take it back when the
    check is voided, rather than reading the report's own paid status, which a
    void returns to approved and so would erase from earlier periods.
    """
    return exists().where(
        CheckRequest.organization_id == org_id,
        CheckRequest.expense_report_id == ExpenseReport.id,
        CheckRequest.status == CheckRequestStatus.ISSUED,
    )


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
