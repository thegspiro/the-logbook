"""What medical screenings will cost the department, for the treasurer.

Owner decisions of 2026-12-16 and 2026-12-17:

* finance learns only that a screening will happen and what it costs --
  never who, which result, or anything else from the record. Everything here
  leaves as totals by month and by requirement;
* the forecast counts booked screenings and every current member's renewal
  (``MedicalScreeningService.expected_visits``);
* a visit is priced at the highest price among the member's positions that
  the requirement lists, else the requirement's cost per visit;
* the clinic bills per visit, monthly or quarterly, and each visit's payment
  is placed in the month that billing falls in;
* the department chooses the budget category screening costs are charged
  to, and the forecast sets the budget for it beside the total.
"""

import copy
from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Any, Dict, Optional, Tuple

from dateutil.relativedelta import relativedelta
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.finance import Budget, BudgetCategory, FiscalYear
from app.models.medical_screening import ScreeningBillingCadence
from app.models.user import Organization
from app.services.finance_budget_access import load_category_tree
from app.services.finance_report_service import ReportNotFoundError
from app.services.medical_screening_service import MedicalScreeningService
from app.utils.finance_settings import (
    FINANCE_SETTINGS_KEY,
    SCREENING_COST_CATEGORY_KEY,
    screening_cost_category_in,
)
from app.utils.org_timezone import resolve_org_today, stored_calendar_day

ZERO = Decimal("0.00")


def billing_date(visit_on: date, cadence: Any) -> date:
    """The day the clinic is expected to bill a visit.

    Per visit: the visit's own day. Monthly: the first of the month after it.
    Quarterly: the first of the month after its calendar quarter ends. A
    clinic's terms vary; this is when the money is expected to leave, which
    is what a treasurer plans. It is a day, not a month, because a fiscal
    year may start mid-month: a per-visit bill on the 10th belongs to a year
    that ends on the 14th, not to the one that starts on the 15th.
    """
    value = getattr(cadence, "value", cadence)
    month_start = visit_on.replace(day=1)
    if value == ScreeningBillingCadence.MONTHLY.value:
        months_on = 1
    elif value == ScreeningBillingCadence.QUARTERLY.value:
        months_on = 3 - (visit_on.month - 1) % 3
    else:
        return visit_on
    year, month = divmod(month_start.month - 1 + months_on, 12)
    return date(month_start.year + year, month + 1, 1)


async def _year(db: AsyncSession, org_id: str, fiscal_year_id: str) -> FiscalYear:
    year = (
        await db.execute(
            select(FiscalYear).where(
                FiscalYear.id == fiscal_year_id, FiscalYear.organization_id == org_id
            )
        )
    ).scalar_one_or_none()
    if year is None:
        raise ReportNotFoundError("Fiscal year not found")
    return year


async def chosen_category(db: AsyncSession, org_id: str) -> Optional[BudgetCategory]:
    """The department's screening-cost category, if it still exists."""
    settings = (
        await db.execute(select(Organization.settings).where(Organization.id == org_id))
    ).scalar_one_or_none()
    category_id = screening_cost_category_in(settings)
    if category_id is None:
        return None
    return (
        await db.execute(
            select(BudgetCategory).where(
                BudgetCategory.id == category_id,
                BudgetCategory.organization_id == org_id,
            )
        )
    ).scalar_one_or_none()


async def set_chosen_category(
    db: AsyncSession, org_id: str, category_id: Optional[str]
) -> Optional[BudgetCategory]:
    """Store the screening-cost category; None clears it.

    The category must be one of this department's categories (pitfall #14c)
    and open to new use: neither it nor any category above it inactive, the
    rule every other finance picker follows
    (``CategoryTree.inactive_source``). The organization row is locked and the section deep-copied, as for
    every finance setting (pitfall #12).
    """
    category: Optional[BudgetCategory] = None
    if category_id is not None:
        category = (
            await db.execute(
                select(BudgetCategory).where(
                    BudgetCategory.id == category_id,
                    BudgetCategory.organization_id == org_id,
                )
            )
        ).scalar_one_or_none()
        if category is None or not (
            await load_category_tree(db, org_id)
        ).is_effectively_active(str(category.id)):
            raise ValueError("Choose one of the department's active budget categories.")
    org = (
        await db.execute(
            select(Organization).where(Organization.id == org_id).with_for_update()
        )
    ).scalar_one_or_none()
    if org is None:
        raise ValueError("Organization not found")
    org_settings = copy.deepcopy(org.settings or {})
    section = org_settings.get(FINANCE_SETTINGS_KEY)
    if not isinstance(section, dict):
        section = {}
    if category is None:
        section.pop(SCREENING_COST_CATEGORY_KEY, None)
    else:
        section[SCREENING_COST_CATEGORY_KEY] = str(category.id)
    org_settings[FINANCE_SETTINGS_KEY] = section
    org.settings = org_settings
    await db.flush()
    return category


def _money(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"))


#: The forecast's row for visits linked to no requirement.
UNLINKED_NAME = "Not linked to a requirement"


async def screening_cost_forecast(
    db: AsyncSession, org_id: str, fiscal_year_id: str
) -> Dict[str, Any]:
    """Expected screening costs for a fiscal year, from today onward.

    The window is the fiscal year, starting no earlier than today: what is
    still to be paid. A year already over has an empty window and no visits.

    A visit is placed by the month it is billed in, not the month it happens
    in. So a visit already held whose bill is still to come is counted, and
    visits are projected from today even for a year that starts later:
    a physical booked in June and billed monthly is paid in July, from a year
    that starts July 1, and it is also the visit the member's next renewal
    counts from. A visit billed before the year starts is paid from the year
    before and is left out. A bill after the year ends is listed, marked, for
    planning, but is not in this year's totals: the next year's report counts
    it, and a sum compared with this year's budget must not.
    """
    year = await _year(db, org_id, fiscal_year_id)
    today = await resolve_org_today(db, org_id)
    year_start = stored_calendar_day(year.start_date) or today
    year_end = stored_calendar_day(year.end_date) or year_start
    window_start = max(year_start, today)
    this_month = today.replace(day=1)

    # A quarterly bill falls at most three months after the visit's month,
    # so a visit from that far back can still be unpaid today.
    visits = await MedicalScreeningService(db).expected_visits(
        org_id,
        today,
        year_end,
        held_since=today.replace(day=1) - relativedelta(months=3),
    )

    # Keyed by (first of the billing month, billed after the year ends): a
    # year ending mid-month splits that month into two rows.
    months: Dict[Tuple[date, bool], Dict[str, Any]] = defaultdict(
        lambda: {
            "booked_count": 0,
            "booked_amount": ZERO,
            "due_count": 0,
            "due_amount": ZERO,
        }
    )
    by_requirement: Dict[str, Dict[str, Any]] = {}
    unpriced = 0
    for visit in visits:
        requirement, cost = visit.requirement, visit.cost
        cadence = visit.billing_cadence or (
            requirement.billing_cadence if requirement else None
        )
        billed = billing_date(visit.visit_on, cadence)
        if billed < year_start or billed < this_month:
            # From the year before, or from a month already past and paid.
            # This month's bills count in full: nothing yet records which
            # of them are paid.
            continue
        this_year = billed <= year_end
        if cost is None:
            unpriced += int(this_year)
            continue
        bucket = months[(billed.replace(day=1), not this_year)]
        kind = "booked" if visit.booked else "due"
        bucket[f"{kind}_count"] += 1
        bucket[f"{kind}_amount"] += cost
        if not this_year:
            # Listed by month for planning; next year's money, so not in the
            # requirement totals that add up to this year's.
            continue
        # A visit linked to no requirement has a cost only from its charge:
        # the officer's figure, or a requirement deleted since. It goes in a
        # row of its own per billing cadence, so the rows still add up to the
        # year's total.
        unlinked_cadence = str(getattr(cadence, "value", cadence) or "per_visit")
        row = by_requirement.setdefault(
            str(requirement.id) if requirement else f"unlinked:{unlinked_cadence}",
            (
                {
                    "requirement_id": str(requirement.id),
                    "name": requirement.name,
                    "billing_cadence": getattr(
                        requirement.billing_cadence,
                        "value",
                        requirement.billing_cadence,
                    ),
                    "visits": 0,
                    "amount": ZERO,
                }
                if requirement
                else {
                    "requirement_id": "",
                    "name": UNLINKED_NAME,
                    "billing_cadence": unlinked_cadence,
                    "visits": 0,
                    "amount": ZERO,
                }
            ),
        )
        row["visits"] += 1
        row["amount"] += cost

    month_rows = []
    for month, after_year_end in sorted(months):
        bucket = months[(month, after_year_end)]
        month_rows.append(
            {
                "month": month.strftime("%Y-%m"),
                "after_year_end": after_year_end,
                "booked_count": bucket["booked_count"],
                "booked_amount": _money(bucket["booked_amount"]),
                "due_count": bucket["due_count"],
                "due_amount": _money(bucket["due_amount"]),
                "total": _money(bucket["booked_amount"] + bucket["due_amount"]),
            }
        )

    category = await chosen_category(db, org_id)
    budgeted: Optional[Decimal] = None
    if category is not None:
        total_budgeted = (
            await db.execute(
                select(func.sum(Budget.amount_budgeted)).where(
                    Budget.organization_id == org_id,
                    Budget.fiscal_year_id == year.id,
                    Budget.category_id == category.id,
                )
            )
        ).scalar_one_or_none()
        budgeted = _money(Decimal(total_budgeted or 0))

    in_year = [m for m in month_rows if not m["after_year_end"]]
    booked_total = sum((m["booked_amount"] for m in in_year), ZERO)
    due_total = sum((m["due_amount"] for m in in_year), ZERO)
    after_year_end_total = sum(
        (m["total"] for m in month_rows if m["after_year_end"]), ZERO
    )
    return {
        "fiscal_year_id": str(year.id),
        "fiscal_year_name": year.name,
        "window_start": window_start,
        "window_end": year_end,
        "budget_category_id": str(category.id) if category else None,
        "budget_category_name": category.name if category else None,
        "budgeted": budgeted,
        "booked_total": _money(booked_total),
        "due_total": _money(due_total),
        "total": _money(booked_total + due_total),
        "after_year_end_total": _money(after_year_end_total),
        "unpriced_visits": unpriced,
        "months": month_rows,
        "requirements": sorted(
            (
                {**row, "amount": _money(row["amount"])}
                for row in by_requirement.values()
            ),
            key=lambda r: (r["name"].casefold(), r["requirement_id"]),
        ),
    }
