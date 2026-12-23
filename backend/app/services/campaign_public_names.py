"""
Which donor names a campaign may show on the department's public website.

Owner decision, 2026-12-05: a campaign may list its donors' names publicly,
and each name is approved by somebody with ``fundraising.manage`` before it
shows. A donor's name is free text typed by whoever recorded the gift, or by
the donor at a payment provider, so it can be a prank or something the donor
never meant to be published; nothing reaches the public unread.

A gift is offered for review only when it is completed, belongs to the
campaign, carries a name, and neither the gift nor its donor is marked
anonymous. An anonymous gift is never offered, so it cannot be approved by
mistake.

The decision is stored against the exact text reviewed
(``Donation.public_name``). It holds only while the gift's name still reads
as that text: a name edited after approval is pending again. That is what
keeps the approval from being a one-time gate somebody can walk a different
name through afterwards.

An approval is also given for one campaign and for a gift that is not
anonymous. Moving the gift to another campaign or donor, or changing whether
the gift or its donor is anonymous, sends the name back to review
(``FundraisingService``).

The website's own read of the approved names is cached (``approved_names``),
because an anonymous visitor's page view should not load every gift. Any
committed change to a gift or donor discards what was cached, so a name leaves
the page as soon as it did before.
"""

import asyncio
import secrets
from typing import Any, Optional

from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session, selectinload

from app.core.cache import cache_manager
from app.models.grant import (
    CampaignStatus,
    Donation,
    Donor,
    FundraisingCampaign,
    PaymentStatus,
)

PENDING = "pending"
APPROVED = "approved"
DECLINED = "declined"

#: ``FundraisingCampaign.public_donor_display`` for a campaign that lists names.
DISPLAY_NAMES = "names"

# Owner decision, 2026-12-18: only an Active campaign's names count as
# waiting. A Draft or Paused one's are held back until it is made Active;
# they are counted, and its managers told, from then.
_COUNTS_AS_WAITING = CampaignStatus.ACTIVE.value

#: The most gifts one campaign's review list returns, the most names the
#: public website reads for one campaign, and the most one batch decides.
MAX_NAMES = 2000

#: How long the website may reuse a campaign's approved names. A backstop:
#: a change to any gift or donor discards them at once.
NAMES_CACHE_SECONDS = 600

_CHANGED = "public_names_changed"
_discard_tasks: set[asyncio.Task[None]] = set()


# One version for the installation rather than one a department, because it has
# to be read before the page knows which department it is for (names_version).
_VERSION_KEY = "public_names:version"


async def names_version() -> str:
    """The version a page's names are cached under.

    A page reads this before its first query. Its transaction sees the gifts
    as they were at that query, so a version read any later could be newer
    than the gifts, and a name withdrawn in between would be cached as though
    it were still approved.
    """
    return str(await cache_manager.get(_VERSION_KEY) or 0)


async def approved_names(
    db: AsyncSession,
    organization_id: str,
    campaign_id: str,
    version: Optional[str] = None,
) -> list[str]:
    """The names approved for one campaign's public page.

    Cached under ``version`` (``names_version``), which every committed change
    to a gift or donor replaces. A page that loaded them just before a change
    files its copy under the version that change retired, where nothing reads
    it again. Without a version the gifts are read and nothing is cached.
    """
    key = f"public_names:{organization_id}:{campaign_id}:{version}"
    cached = await cache_manager.get(key) if version is not None else None
    if isinstance(cached, dict):
        return [str(name) for name in cached.get("names", [])]
    names = [
        name
        for donation, name in await offered_donations(db, organization_id, campaign_id)
        if review_status(donation, name) == APPROVED
    ]
    if version is not None:
        # In a dict, so a campaign with no approved names is a hit as well.
        await cache_manager.set(key, {"names": names}, ttl=NAMES_CACHE_SECONDS)
    return names


async def discard_cached_names() -> None:
    # Kept longer than any list filed under the version before it, so an
    # expired version can never bring an old list back.
    await cache_manager.set(
        _VERSION_KEY,
        secrets.token_hex(8),
        ttl=NAMES_CACHE_SECONDS * 6,
    )


@event.listens_for(Session, "after_flush")
def _note_changed_gifts(session: Session, _context: Any) -> None:
    if any(
        isinstance(row, (Donation, Donor))
        for row in (*session.new, *session.dirty, *session.deleted)
    ):
        session.info[_CHANGED] = True


@event.listens_for(Session, "after_commit")
def _discard_names_after_commit(session: Session) -> None:
    """Watched on the session rather than called by each writer: gifts are
    also written by the payment imports, and a writer that forgot would leave
    a withdrawn name on a public page."""
    # Called for a savepoint's release too, when nothing is committed yet.
    if session.get_nested_transaction() is not None:
        return
    if not session.info.pop(_CHANGED, False):
        return
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return  # a synchronous script; the cached copy expires by itself
    task = loop.create_task(discard_cached_names())
    _discard_tasks.add(task)
    task.add_done_callback(_discard_tasks.discard)


def offered_name(donation: Donation) -> Optional[str]:
    """The name this gift would show, or None when it may show none.

    The wording the donor asked for where one was recorded; otherwise the
    gift's own name; otherwise the linked donor's, the way the donor list
    reads it. Anonymity wins over all three: a wording typed on an anonymous
    gift is still never offered. The caller loads ``donation.donor``.
    """
    donor = donation.donor
    if donation.is_anonymous or (donor is not None and donor.is_anonymous):
        return None
    name = " ".join((donation.public_name_requested or "").split())
    if not name:
        name = " ".join((donation.donor_name or "").split())
    if not name and donor is not None:
        person = " ".join(part for part in (donor.first_name, donor.last_name) if part)
        name = " ".join((person or donor.company_name or "").split())
    return name or None


def review_status(donation: Donation, name: str) -> str:
    if donation.public_name != name:
        return PENDING
    if donation.public_name_decision in (APPROVED, DECLINED):
        return donation.public_name_decision
    return PENDING


async def offered_donations(
    db: AsyncSession, organization_id: str, campaign_id: str
) -> list[tuple[Donation, str]]:
    """The completed, non-anonymous gifts of one campaign that carry a name,
    newest first, each with the name it offers.

    One campaign a call, so the cap is each campaign's own: read together
    under one limit, a campaign with many recent gifts took the rows of a
    quieter one, whose approved names then left the page.
    """
    result = await db.execute(
        select(Donation)
        .options(selectinload(Donation.donor))
        .where(
            Donation.organization_id == organization_id,
            Donation.campaign_id == campaign_id,
            Donation.payment_status == PaymentStatus.COMPLETED.value,
            Donation.is_anonymous.is_(False),
        )
        .order_by(Donation.donation_date.desc(), Donation.id.asc())
        .limit(MAX_NAMES)
    )
    offered = []
    for donation in result.scalars().all():
        name = offered_name(donation)
        if name:
            offered.append((donation, name))
    return offered


async def list_names(
    db: AsyncSession, organization_id: str, campaign_id: str
) -> list[dict[str, Any]]:
    """The review list for one campaign: names still to decide first."""
    rows = [
        {
            "donation_id": donation.id,
            "name": name,
            "donation_date": donation.donation_date,
            "status": review_status(donation, name),
        }
        for donation, name in await offered_donations(db, organization_id, campaign_id)
    ]
    rows.sort(key=lambda row: row["status"] != PENDING)
    return rows


async def waiting_names(db: AsyncSession, organization_id: str) -> list[dict[str, Any]]:
    """The names waiting for review, by campaign, for this department.

    Only a campaign that is Active, marked for the public website and set to
    show names. A campaign with none waiting is left out.

    Both the count on the Campaigns page and the daily email read this, so
    they cannot disagree about what is waiting.
    """
    result = await db.execute(
        select(FundraisingCampaign.id, FundraisingCampaign.name)
        .where(
            FundraisingCampaign.organization_id == organization_id,
            FundraisingCampaign.public_page_enabled.is_(True),
            FundraisingCampaign.active.is_(True),
            FundraisingCampaign.public_donor_display == DISPLAY_NAMES,
            FundraisingCampaign.status == _COUNTS_AS_WAITING,
        )
        .order_by(FundraisingCampaign.name, FundraisingCampaign.id)
    )
    waiting = []
    for campaign_id, campaign_name in result.all():
        # One campaign at a time, through the review list itself: asking for
        # several at once shares one row limit between them, so a campaign
        # with many gifts could crowd another's out, and the count would not
        # match what the list shows.
        gifts = [
            (str(row["donation_id"]), row["name"])
            for row in await list_names(db, organization_id, str(campaign_id))
            if row["status"] == PENDING
        ]
        if gifts:
            waiting.append(
                {
                    "campaign_id": str(campaign_id),
                    "campaign_name": campaign_name,
                    "gifts": gifts,
                }
            )
    return waiting


async def decide_name(
    db: AsyncSession,
    organization_id: str,
    campaign_id: str,
    donation_id: str,
    name: str,
    decision: str,
) -> Optional[dict[str, Any]]:
    """Record a decision on one gift's name.

    Returns None when the gift is not one this campaign offers. Raises
    ``ValueError`` when the name has changed since the reviewer saw it, so a
    decision is never filed against text nobody read.
    """
    result = await db.execute(
        select(Donation)
        .options(selectinload(Donation.donor))
        .where(
            Donation.id == donation_id,
            Donation.organization_id == organization_id,
            Donation.campaign_id == campaign_id,
            Donation.payment_status == PaymentStatus.COMPLETED.value,
        )
        .with_for_update()
    )
    donation: Optional[Donation] = result.scalar_one_or_none()
    if donation is None:
        return None
    current = offered_name(donation)
    if current is None:
        return None
    if current != name:
        raise ValueError(
            "This name has changed since you opened the list. Reload it and "
            "review the name as it reads now."
        )
    donation.public_name = current
    donation.public_name_decision = decision
    await db.flush()
    return {
        "donation_id": donation.id,
        "name": current,
        "donation_date": donation.donation_date,
        "status": decision,
    }


async def decide_names(
    db: AsyncSession,
    organization_id: str,
    campaign_id: str,
    reviewed: dict[str, str],
    decision: str,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Record one decision on several gifts' names.

    ``reviewed`` maps each donation id to the name the reviewer was shown.
    Every gift is held to the same rule as a single decision: its name must
    still read as that text. A gift that no longer offers that name (edited,
    marked anonymous, refunded, moved to another campaign) is left exactly as
    it was and its id is returned in the second list, so a batch can never
    approve text nobody read. The rest are decided.

    Sending the same batch again changes nothing: each gift already carries
    the decision.
    """
    if not reviewed:
        return [], []
    result = await db.execute(
        select(Donation)
        .options(selectinload(Donation.donor))
        .where(
            Donation.id.in_(list(reviewed)),
            Donation.organization_id == organization_id,
            Donation.campaign_id == campaign_id,
            Donation.payment_status == PaymentStatus.COMPLETED.value,
        )
        # One order for every batch, so two reviewers deciding overlapping
        # sets take the row locks in the same sequence and cannot deadlock.
        .order_by(Donation.id)
        .with_for_update()
    )
    decided: list[dict[str, Any]] = []
    for donation in result.scalars().all():
        current = offered_name(donation)
        if current is None or current != reviewed[str(donation.id)]:
            continue
        donation.public_name = current
        donation.public_name_decision = decision
        decided.append(
            {
                "donation_id": donation.id,
                "name": current,
                "donation_date": donation.donation_date,
                "status": decision,
            }
        )
    await db.flush()
    done = {str(row["donation_id"]) for row in decided}
    skipped = [donation_id for donation_id in reviewed if donation_id not in done]
    return decided, skipped
