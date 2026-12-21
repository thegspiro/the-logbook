"""
Grant overspend, measured and warned about but never blocked (GF-7).

Owner decision: a grant gets a lifecycle, and spending past what was awarded
or budgeted raises a warning rather than refusing the expenditure. Money
already went out the door when an expenditure is recorded; refusing to record
it would only make the books disagree with the bank.

One definition, read by the application response (``overspent_by`` on the
grant and on each budget line) and by the expenditure endpoints (the warnings
returned with the write), so the banner on the grant and the message after a
write always agree.
"""

from decimal import Decimal
from typing import Any, Iterable, Optional


def _money(value: Any) -> Decimal:
    return Decimal(str(value or 0))


def total_expended(expenditures: Iterable[Any]) -> Decimal:
    return sum((_money(e.amount) for e in expenditures), Decimal("0"))


def application_overspend(
    amount_awarded: Any, expenditures: Iterable[Any]
) -> Optional[Decimal]:
    """How far spending exceeds the award, or None when it does not (or
    nothing has been awarded yet to compare against)."""
    if amount_awarded is None:
        return None
    over = total_expended(expenditures) - _money(amount_awarded)
    return over if over > 0 else None


def budget_item_overspend(amount_budgeted: Any, amount_spent: Any) -> Optional[Decimal]:
    over = _money(amount_spent) - _money(amount_budgeted)
    return over if over > 0 else None


def spending_warnings(
    application: Any, budget_item_id: Optional[str] = None
) -> list[str]:
    """Plain-language warnings for an application whose spending is over.

    ``budget_item_id`` narrows the line-level warning to the line a write just
    touched; the grant-level warning is always included when it applies.
    """
    warnings: list[str] = []
    over = application_overspend(application.amount_awarded, application.expenditures)
    if over is not None:
        warnings.append(
            f"Spending on this grant is now ${over:,.2f} over the "
            f"${_money(application.amount_awarded):,.2f} awarded."
        )
    for item in application.budget_items:
        if budget_item_id is not None and str(item.id) != str(budget_item_id):
            continue
        line_over = budget_item_overspend(item.amount_budgeted, item.amount_spent)
        if line_over is not None:
            warnings.append(
                f"Budget line “{item.description}” is ${line_over:,.2f} "
                f"over its ${_money(item.amount_budgeted):,.2f} budget."
            )
    return warnings


def charge_warnings(
    *,
    grant_title: str,
    amount_awarded: Any,
    grant_total: Any,
    line_description: Optional[str],
    line_budgeted: Any,
    line_total: Any,
) -> list[str]:
    """Warnings for what spent plus reserved would come to, before it is paid.

    ``spending_warnings`` reports money already out the door; this reports a
    Finance document that would put a grant or a line over. ``*_total`` is
    spent + committed, plus any amount the caller is previewing. Never
    blocks (GF-7).
    """
    warnings: list[str] = []
    if amount_awarded is not None:
        over = _money(grant_total) - _money(amount_awarded)
        if over > 0:
            warnings.append(
                f"Spending and reservations on this grant would be ${over:,.2f} "
                f"over the ${_money(amount_awarded):,.2f} awarded."
            )
    line_over = _money(line_total) - _money(line_budgeted)
    if line_over > 0:
        warnings.append(
            f"Budget line “{line_description or grant_title}” would be "
            f"${line_over:,.2f} over its ${_money(line_budgeted):,.2f} budget."
        )
    return warnings


FIGURE_FREE_WARNING = "This request is more than its grant line has left."

# Whoever holds one of these may see how much a grant has left. A member who
# only raises requests learns that a line is short, not by how much: the
# remaining balance is the grant's, not theirs to read off a warning.
GRANT_FIGURE_PERMISSIONS = (
    "fundraising.view",
    "finance.view",
    "finance.approve",
    "finance.manage",
)


def viewer_sees_grant_figures(viewer: Any) -> bool:
    # Imported here: the dependencies module imports services that import this
    # one, so a top-level import would be circular.
    from app.api.dependencies import user_has_permission

    return any(user_has_permission(viewer, p) for p in GRANT_FIGURE_PERMISSIONS)


def warnings_for_viewer(viewer: Any, warnings: list[str]) -> list[str]:
    """``warnings`` as ``viewer`` may read them: dollar figures only for a
    holder of a grant-figure permission, otherwise one figure-free line."""
    if viewer_sees_grant_figures(viewer):
        return list(warnings)
    return [FIGURE_FREE_WARNING] if warnings else []
