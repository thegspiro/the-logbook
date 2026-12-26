"""
How much a fundraising campaign has raised.

A campaign's money is its **completed** donations, plus what each fundraising
event linked to it made: the event's money raised less its expenses (owner
decision, 2026-12-26). An event that has cost more than it made adds nothing.
It does not take the difference off what donors gave, so an event whose deposit
is paid before its first ticket is sold cannot move the campaign backwards.

A gift taken at an event is either in the event's money raised or recorded as a
donation. Recorded as both it is counted twice, and nothing here can tell.

Every figure that says what a campaign has raised is built from this module,
so they cannot disagree: the campaign's stored total
(``FundraisingService._update_campaign_total``), which the Campaigns screen and
the public website show; the dashboard's campaign progress; and what a
restricted fund has received (``app/services/restricted_funds.py``). Figures
about **gifts** (the Grants dashboard's Total Raised, the Fundraising report)
count donations alone.
"""

from decimal import Decimal
from typing import Iterable

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.grant import Donation, FundraisingEvent, PaymentStatus


def event_net() -> ColumnElement[Decimal]:
    """What one fundraising event adds to its campaign."""
    return func.greatest(FundraisingEvent.actual_revenue - FundraisingEvent.expenses, 0)


async def raised_by_campaign(
    db: AsyncSession,
    organization_id: str,
    campaign_ids: Iterable[str],
    *,
    lock: bool = False,
) -> dict[str, Decimal]:
    """What each of these campaigns has raised; one with nothing is left out.

    ``lock`` makes both sums locking reads (Pitfall #27). The caller locks the
    campaign rows first, as every write to a donation or an event does.
    """
    ids = list(campaign_ids)
    totals: dict[str, Decimal] = {}
    for statement in (
        select(Donation.campaign_id, func.sum(Donation.amount))
        .where(
            Donation.organization_id == organization_id,
            Donation.campaign_id.in_(ids),
            Donation.payment_status == PaymentStatus.COMPLETED.value,
        )
        .group_by(Donation.campaign_id),
        select(FundraisingEvent.campaign_id, func.sum(event_net()))
        .where(
            FundraisingEvent.organization_id == organization_id,
            FundraisingEvent.campaign_id.in_(ids),
        )
        .group_by(FundraisingEvent.campaign_id),
    ):
        if lock:
            statement = statement.with_for_update()
        for campaign_id, total in (await db.execute(statement)).all():
            if campaign_id is not None:
                totals[campaign_id] = totals.get(campaign_id, Decimal("0")) + Decimal(
                    total or 0
                )
    return totals
