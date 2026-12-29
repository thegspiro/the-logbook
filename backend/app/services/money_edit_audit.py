"""Audit rows for money an officer enters or changes by hand.

Owner decision 2026-12-16 (GF2-29): a donation, pledge, grant budget line or
grant expenditure created, edited or deleted by hand is audit-logged with ids,
old and new amounts, and status only. Zeffy's writes keep their own rows, so
its calls into the same services pass no officer and write nothing here.

A gift's donor is never a value in the row: the donation screens hide who gave
an anonymous gift from anyone without ``fundraising.manage``, and the audit log
is read by people who do not hold it. A change of donor is still named in
``fields_changed``.

A fundraising event's money and campaign are recorded too, since they count
toward the campaign's total and so toward what a restricted fund may spend.
"""

from decimal import Decimal
from enum import Enum
from typing import Any, Dict, Iterable, Optional
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit_event
from app.models.grant import (
    Donation,
    FundraisingEvent,
    GrantBudgetItem,
    GrantExpenditure,
    Pledge,
)
from app.models.user import User

MoneyRow = Donation | Pledge | GrantBudgetItem | GrantExpenditure | FundraisingEvent

_AMOUNTS_AND_STATUS = {
    Donation: ("amount", "payment_status"),
    Pledge: ("pledged_amount", "fulfilled_amount", "status"),
    GrantBudgetItem: ("amount_budgeted", "federal_share", "local_match"),
    GrantExpenditure: ("amount",),
    FundraisingEvent: ("actual_revenue", "expenses"),
}
_PARENT_IDS = ("campaign_id", "application_id", "budget_item_id")
_NAMES = {
    Donation: "donation",
    Pledge: "pledge",
    GrantBudgetItem: "grant_budget_line",
    GrantExpenditure: "grant_expenditure",
    FundraisingEvent: "fundraising_event",
}


def _plain(value: Any) -> Any:
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, Decimal):
        return str(value.quantize(Decimal("0.01")))
    if isinstance(value, UUID):
        # A request sets ids as UUID; the column reads back as text.
        return str(value)
    return value


def snapshot(row: MoneyRow, fields: Iterable[str] = ()) -> Dict[str, Any]:
    """The row's audited values, and any ``fields`` an edit is about to set."""
    names = {*_AMOUNTS_AND_STATUS[type(row)], *_PARENT_IDS, *fields}
    return {name: getattr(row, name) for name in names if hasattr(row, name)}


async def audit_money_edit(
    db: AsyncSession,
    row: MoneyRow,
    action: str,
    by: Optional[User],
    before: Optional[Dict[str, Any]] = None,
) -> None:
    """Record one hand edit. ``before`` is the ``snapshot`` an edit started
    from; without it the row's current values are recorded."""
    if by is None:
        return
    kind = type(row)
    data: Dict[str, Any] = {"record_id": str(row.id)}
    for name in _PARENT_IDS:
        if getattr(row, name, None):
            data[name] = str(getattr(row, name))
    if before is None:
        for name in _AMOUNTS_AND_STATUS[kind]:
            data[name] = _plain(getattr(row, name))
    else:
        changed = [
            name
            for name, old in before.items()
            if _plain(old) != _plain(getattr(row, name))
        ]
        if not changed:
            return
        data["fields_changed"] = sorted(changed)
        for name in changed:
            if name in _AMOUNTS_AND_STATUS[kind] or name in _PARENT_IDS:
                data[f"old_{name}"] = _plain(before[name])
                data[f"new_{name}"] = _plain(getattr(row, name))
    await log_audit_event(
        db=db,
        event_type=f"{_NAMES[kind]}_{action}",
        event_category="grants",
        severity="warning" if action == "deleted" else "info",
        event_data=data,
        user_id=str(by.id),
        username=by.username,
    )
