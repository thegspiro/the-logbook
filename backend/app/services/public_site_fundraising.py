"""
What the department's public website says about its fundraising campaigns.

The website decides nothing about a campaign. Fundraising marks a campaign
for the public website and chooses, figure by figure, what may be said about
its money; this module reads those choices and builds what the Support page
prints. A campaign is listed only while its module is on, it is marked for
the website, and it is Active.

The amount raised is the campaign's own ``current_amount``, the total of
completed donations that Fundraising keeps (``FundraisingService``), so the
website and the treasurer's screen cannot disagree.

What is said about donors is the campaign's own choice too
(``public_donor_display``): nothing, the number of completed gifts, or the
names somebody approved one by one (``campaign_public_names``). Never an
amount beside a name, and never a gift marked anonymous.
"""

from decimal import ROUND_DOWN, Decimal
from typing import Any, Iterable

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.grant import (
    CampaignStatus,
    Donation,
    FundraisingCampaign,
    PaymentStatus,
)
from app.services.campaign_public_names import (
    APPROVED,
    DISPLAY_NAMES,
    offered_donations,
    review_status,
)
from app.services.public_site_service import paragraphs

FUNDRAISING_MODULE = "grants"

DISPLAY_COUNT = "count"

#: The most campaigns the Support page lists.
MAX_GOALS = 24


def _money(value: Any) -> str:
    """Whole dollars where there are no cents, as a public page reads."""
    amount = Decimal(value or 0).quantize(Decimal("0.01"))
    if amount == amount.to_integral_value():
        return f"${amount:,.0f}"
    return f"${amount:,.2f}"


def _percent(raised: Decimal, goal: Decimal) -> int:
    """Rounded down, so a campaign reads 100% only once the goal is met."""
    return int((raised * 100 / goal).to_integral_value(rounding=ROUND_DOWN))


def _in_reading_order(names: Iterable[str]) -> list[str]:
    """One line per name, alphabetical. Not by date or by size of gift: the
    order must say nothing about who gave what, or when."""
    unique: dict[str, str] = {}
    for name in names:
        unique.setdefault(name.casefold(), name)
    return [unique[key] for key in sorted(unique)]


def goal_view(
    campaign: FundraisingCampaign,
    gift_count: int = 0,
    donor_names: Iterable[str] = (),
) -> dict[str, Any]:
    goal = Decimal(campaign.goal_amount or 0)
    raised = Decimal(campaign.current_amount or 0)
    view: dict[str, Any] = {
        "name": campaign.name,
        "description": paragraphs(campaign.description),
        "goal": _money(goal) if campaign.public_show_goal and goal > 0 else None,
        "raised": _money(raised) if campaign.public_show_raised else None,
        "percent": None,
        "bar": None,
        "gift_count": gift_count or None,
        "donor_names": _in_reading_order(donor_names),
    }
    # A campaign with no goal has nothing to be a share of: no bar, rather
    # than one that reads empty or full.
    if campaign.public_show_progress and goal > 0:
        percent = _percent(raised, goal)
        view["percent"] = percent
        view["bar"] = min(percent, 100)
    return view


async def website_goals(
    db: AsyncSession, organization_id: str, enabled_modules: Iterable[str]
) -> list[dict[str, Any]]:
    """The campaigns the website may list right now, soonest to end first.
    Empty while the Fundraising module is off."""
    if FUNDRAISING_MODULE not in enabled_modules:
        return []
    result = await db.execute(
        select(FundraisingCampaign)
        .where(
            FundraisingCampaign.organization_id == organization_id,
            FundraisingCampaign.public_page_enabled.is_(True),
            FundraisingCampaign.active.is_(True),
            FundraisingCampaign.status == CampaignStatus.ACTIVE.value,
        )
        .order_by(
            FundraisingCampaign.end_date.is_(None),
            FundraisingCampaign.end_date,
            FundraisingCampaign.name,
        )
        .limit(MAX_GOALS)
    )
    campaigns = list(result.scalars().all())
    counts = await _gift_counts(
        db,
        organization_id,
        [c.id for c in campaigns if c.public_donor_display == DISPLAY_COUNT],
    )
    names = await _approved_names(
        db,
        organization_id,
        [c.id for c in campaigns if c.public_donor_display == DISPLAY_NAMES],
    )
    return [
        goal_view(campaign, counts.get(campaign.id, 0), names.get(campaign.id, ()))
        for campaign in campaigns
    ]


async def _gift_counts(
    db: AsyncSession, organization_id: str, campaign_ids: list[str]
) -> dict[str, int]:
    """Completed gifts per campaign. An anonymous gift is counted: a number
    names nobody."""
    if not campaign_ids:
        return {}
    result = await db.execute(
        select(Donation.campaign_id, func.count(Donation.id))
        .where(
            Donation.organization_id == organization_id,
            Donation.campaign_id.in_(campaign_ids),
            Donation.payment_status == PaymentStatus.COMPLETED.value,
        )
        .group_by(Donation.campaign_id)
    )
    return {str(campaign_id): count for campaign_id, count in result.all()}


async def _approved_names(
    db: AsyncSession, organization_id: str, campaign_ids: list[str]
) -> dict[str, list[str]]:
    names: dict[str, list[str]] = {}
    for campaign_id in campaign_ids:
        names[str(campaign_id)] = [
            name
            for donation, name in await offered_donations(
                db, organization_id, campaign_id
            )
            if review_status(donation, name) == APPROVED
        ]
    return names
