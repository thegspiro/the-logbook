"""
What the department's public website says about its fundraising campaigns.

The website decides nothing about a campaign. Fundraising marks a campaign
for the public website and chooses, figure by figure, what may be said about
its money; this module reads those choices and builds what the Support page
prints. A campaign is listed only while its module is on, it is marked for
the website, and it is Active.

The amount raised is the campaign's own ``current_amount``, the total of
completed donations that Fundraising keeps (``FundraisingService``), so the
website and the treasurer's screen cannot disagree. Nothing about a donor is
read here.
"""

from decimal import ROUND_DOWN, Decimal
from typing import Any, Iterable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.grant import CampaignStatus, FundraisingCampaign
from app.services.public_site_service import paragraphs

FUNDRAISING_MODULE = "grants"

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


def goal_view(campaign: FundraisingCampaign) -> dict[str, Any]:
    goal = Decimal(campaign.goal_amount or 0)
    raised = Decimal(campaign.current_amount or 0)
    view: dict[str, Any] = {
        "name": campaign.name,
        "description": paragraphs(campaign.description),
        "goal": _money(goal) if campaign.public_show_goal and goal > 0 else None,
        "raised": _money(raised) if campaign.public_show_raised else None,
        "percent": None,
        "bar": None,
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
    return [goal_view(campaign) for campaign in result.scalars().all()]
