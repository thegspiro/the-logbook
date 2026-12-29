"""
What the department's public website says about its fundraising campaigns.

The website decides nothing about a campaign. Fundraising marks a campaign
for the public website and chooses, figure by figure, what may be said about
its money; this module reads those choices and builds what the Support page
prints. A campaign is listed only while its module is on, it is marked for
the website, it is Active, and today is within its dates in the department's
own timezone.

The amount raised is the campaign's own ``current_amount``, the total that
Fundraising keeps of completed donations and what linked events made
(``app/services/campaign_money.py``), so the website and the treasurer's screen
cannot disagree.

What is said about donors is the campaign's own choice too
(``public_donor_display``): nothing, the number of completed gifts, or the
names somebody approved one by one (``campaign_public_names``). Never an
amount beside a name, and never a gift marked anonymous.

Each listed campaign also has a page of its own (``/support/<public_slug>``),
under exactly the rule that lists it: the page is there while the campaign is
on the Support page and gone the moment it is not. The approved names are
printed on that page only, so the Support page stays short however many
people gave.
"""

from decimal import ROUND_DOWN, Decimal
from typing import Any, Iterable, Optional

from sqlalchemy import Select, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.grant import (
    CAMPAIGN_SLUG_MAX_LENGTH,
    CampaignStatus,
    Donation,
    FundraisingCampaign,
    PaymentStatus,
)
from app.services.campaign_public_names import DISPLAY_NAMES, approved_names
from app.services.public_site_elements import paragraphs
from app.services.public_site_news_service import SLUG_PATTERN, slugify
from app.utils.org_timezone import resolve_org_today

FUNDRAISING_MODULE = "grants"

DISPLAY_COUNT = "count"

#: The most campaigns the Support page lists.
MAX_GOALS = 24

#: The most campaign pages the sitemap names.
MAX_SITEMAP_GOALS = 1000


def campaign_slug(name: str) -> str:
    """A campaign's name as the last part of its address."""
    return slugify(name, fallback="campaign")


def is_campaign_slug(value: str) -> bool:
    return len(value) <= CAMPAIGN_SLUG_MAX_LENGTH and bool(
        SLUG_PATTERN.fullmatch(value)
    )


async def free_campaign_slug(db: AsyncSession, organization_id: str, name: str) -> str:
    """The address for a new campaign called ``name``: its slug, or that with
    "-2", "-3" where the department already has one.

    A deleted campaign keeps its address, so a link to it can never come to
    show a different campaign.
    """
    base = campaign_slug(name)
    slug, number = base, 1
    # One equality lookup per candidate rather than a prefix search: a
    # department has few campaigns sharing a name, and this needs no LIKE.
    while (
        await db.scalar(
            select(FundraisingCampaign.id).where(
                FundraisingCampaign.organization_id == str(organization_id),
                FundraisingCampaign.public_slug == slug,
            )
        )
    ) is not None:
        number += 1
        slug = f"{base}-{number}"
    return slug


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
        "path": (f"/support/{campaign.public_slug}" if campaign.public_slug else None),
        "description": paragraphs(campaign.description),
        "goal": _money(goal) if campaign.public_show_goal and goal > 0 else None,
        "raised": _money(raised) if campaign.public_show_raised else None,
        "percent": None,
        "bar": None,
        "gift_count": gift_count or None,
        "donor_names": _in_reading_order(donor_names),
    }
    # A campaign with no goal has nothing to be a share of: no bar, rather
    # than one that reads empty or full. A hidden goal hides the share too:
    # beside the amount raised, the share gives the goal away.
    if view["goal"] is not None and campaign.public_show_progress:
        percent = _percent(raised, goal)
        view["percent"] = percent
        view["bar"] = min(percent, 100)
    return view


async def _listed(
    db: AsyncSession, organization_id: str
) -> Select[FundraisingCampaign]:
    # The one rule for what the website may show of Fundraising. The Support
    # page's list and each campaign's own page both read it, so a campaign
    # cannot be on one and off the other. Nothing moves a campaign to
    # Completed when its end date passes, so its dates are read here; both
    # days are the department's, and the last one counts in full.
    today = await resolve_org_today(db, organization_id)
    return select(FundraisingCampaign).where(
        FundraisingCampaign.organization_id == organization_id,
        FundraisingCampaign.public_page_enabled.is_(True),
        FundraisingCampaign.active.is_(True),
        FundraisingCampaign.status == CampaignStatus.ACTIVE.value,
        FundraisingCampaign.start_date <= today,
        or_(
            FundraisingCampaign.end_date.is_(None),
            FundraisingCampaign.end_date >= today,
        ),
    )


async def website_goals(
    db: AsyncSession, organization_id: str, enabled_modules: Iterable[str]
) -> list[dict[str, Any]]:
    """The campaigns the website may list right now, soonest to end first.
    Empty while the Fundraising module is off. Donors' names are left to each
    campaign's own page (``website_goal``)."""
    if FUNDRAISING_MODULE not in enabled_modules:
        return []
    result = await db.execute(
        (await _listed(db, organization_id))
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
    return [goal_view(campaign, counts.get(campaign.id, 0)) for campaign in campaigns]


async def website_goal(
    db: AsyncSession,
    organization_id: str,
    enabled_modules: Iterable[str],
    slug: str,
    names_version: Optional[str] = None,
) -> Optional[dict[str, Any]]:
    """One listed campaign by its address, with the names approved for it, or
    ``None`` where the website may not show it. ``names_version`` lets the
    names come from the cache (``campaign_public_names.names_version``)."""
    if FUNDRAISING_MODULE not in enabled_modules or not is_campaign_slug(slug):
        return None
    campaign = await db.scalar(
        (await _listed(db, organization_id)).where(
            FundraisingCampaign.public_slug == slug
        )
    )
    if campaign is None:
        return None
    count = (
        (await _gift_counts(db, organization_id, [campaign.id])).get(campaign.id, 0)
        if campaign.public_donor_display == DISPLAY_COUNT
        else 0
    )
    names = (
        await approved_names(db, organization_id, campaign.id, names_version)
        if campaign.public_donor_display == DISPLAY_NAMES
        else []
    )
    return goal_view(campaign, count, names)


async def website_goal_paths(
    db: AsyncSession, organization_id: str, enabled_modules: Iterable[str]
) -> list[str]:
    """The address of every listed campaign's page, for the sitemap.

    Every one, not only the ``MAX_GOALS`` the Support page has room for: a
    campaign past that number still has its page, and the sitemap is then the
    only place that names it.
    """
    if FUNDRAISING_MODULE not in enabled_modules:
        return []
    result = await db.execute(
        (await _listed(db, organization_id))
        .with_only_columns(FundraisingCampaign.public_slug)
        .where(FundraisingCampaign.public_slug.is_not(None))
        .order_by(FundraisingCampaign.public_slug)
        .limit(MAX_SITEMAP_GOALS)
    )
    return [f"/support/{slug}" for slug in result.scalars().all()]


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
