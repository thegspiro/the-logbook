"""
Fundraising Service

Business logic for fundraising campaigns, donors, donations, pledges,
and fundraising events. Provides dashboard aggregation and reporting.
"""

from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Dict, List, Optional

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.audit import log_audit_event
from app.core.security import email_fingerprints
from app.models.event import Event
from app.models.finance import CheckRequest, ExpenseLineItem, PurchaseRequest
from app.models.grant import (
    CampaignStatus,
    Donation,
    Donor,
    DonorType,
    FundraisingCampaign,
    FundraisingEvent,
    GrantApplication,
    PaymentStatus,
    Pledge,
    PledgeStatus,
)
from app.models.user import User
from app.models.zeffy import ZeffyCampaignLink
from app.services.campaign_money import raised_by_campaign
from app.services.money_edit_audit import audit_money_edit, snapshot
from app.services.public_site_fundraising import free_campaign_slug, is_campaign_slug
from app.services.restricted_funds import is_charged
from app.utils.model_updates import apply_updates, reload_updated_at
from app.utils.org_timezone import (
    local_date,
    local_day_start_utc,
    local_range_utc,
    resolve_local_range_utc,
    resolve_org_today,
    resolve_reporting_timezone,
    resolve_scheduling_timezone,
    to_local,
)
from app.utils.sql_ordering import nulls_last_asc
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern


def _json_safe_amounts(data: Dict[str, Any]) -> Dict[str, Any]:
    """Make ``suggested_amounts`` storable in its JSON column.

    ``FundraisingCampaign.suggested_amounts`` is a plain ``JSON`` column, but the
    schema types the field as ``List[Decimal]`` — so ``model_dump()`` hands the
    service ``Decimal`` objects and the driver's JSON encoder rejects them
    ("Object of type Decimal is not JSON serializable"), 500-ing any create or
    update that includes suggested donation amounts.

    Stored as strings rather than floats: the read side parses them straight
    back into ``Decimal`` and currency values survive the round trip exactly,
    which binary floating point cannot promise.
    """
    amounts = data.get("suggested_amounts")
    if not amounts:
        return data
    return {**data, "suggested_amounts": [str(amount) for amount in amounts]}


#: A campaign's choices about the department's public website: whether it is
#: listed on the Support page, and which of its figures are printed there.
PUBLIC_WEBSITE_FIELDS = (
    "public_page_enabled",
    "public_show_goal",
    "public_show_raised",
    "public_show_progress",
)

#: What the website says about the campaign's donors ("off", "count" or
#: "names"). Not a switch, so it is compared as its value; audited with the
#: switches because printing donors' names publishes more than any figure.
PUBLIC_DONOR_DISPLAY_FIELD = "public_donor_display"


def _public_choices(campaign: FundraisingCampaign) -> Dict[str, Any]:
    choices: Dict[str, Any] = {
        field: bool(getattr(campaign, field)) for field in PUBLIC_WEBSITE_FIELDS
    }
    # A row built in memory has no server default yet; "off" is what the
    # column holds until somebody chooses otherwise.
    choices[PUBLIC_DONOR_DISPLAY_FIELD] = (
        getattr(campaign, PUBLIC_DONOR_DISPLAY_FIELD) or "off"
    )
    choices["public_slug"] = campaign.public_slug
    return choices


def pledge_share(pledge_id: Any, amount: Any, payment_status: Any) -> Decimal:
    """What a donation counts toward its pledge: its amount once completed.

    A pending, failed or refunded gift counts for nothing, as it counts for
    nothing toward its campaign's total.
    """
    status = getattr(payment_status, "value", payment_status)
    if not pledge_id or status != PaymentStatus.COMPLETED.value:
        return Decimal(0)
    return Decimal(amount)


def pledge_status_after(
    status: PledgeStatus, fulfilled: Decimal, pledged: Decimal
) -> PledgeStatus:
    """A pledge's status once a linked donation moved its fulfilled amount.

    Paid in full is fulfilled. A cancelled pledge stays cancelled whatever
    arrives, and an overdue one stays overdue until it is paid in full — both
    are an officer's call, not the arithmetic's. Otherwise partial once
    anything is in, pending when nothing is (a fulfilled pledge whose gift
    was refunded goes back to one of these).
    """
    if status == PledgeStatus.CANCELLED:
        return status
    if fulfilled >= pledged:
        return PledgeStatus.FULFILLED
    if status == PledgeStatus.OVERDUE:
        return status
    return PledgeStatus.PARTIAL if fulfilled > 0 else PledgeStatus.PENDING


def _check_campaign_dates(start: Optional[date], end: Optional[date]) -> None:
    """Refuse a campaign that ends before it starts.

    The form checks this too, but an update may send only one of the two
    dates, so the rule is applied to the values the row will hold.
    """
    if start is not None and end is not None and end < start:
        raise ValueError("The end date cannot be before the start date.")


class FundraisingService:
    """Service for fundraising management"""

    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Campaigns
    # ------------------------------------------------------------------

    async def list_campaigns(
        self,
        organization_id: str,
        status: Optional[str] = None,
        campaign_type: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FundraisingCampaign]:
        query = select(FundraisingCampaign).where(
            FundraisingCampaign.organization_id == organization_id,
            FundraisingCampaign.active.is_(True),
        )
        if status:
            query = query.where(FundraisingCampaign.status == status)
        if campaign_type:
            query = query.where(FundraisingCampaign.campaign_type == campaign_type)
        # Tie-broken by id: created_at can collide, and an unbroken ORDER BY
        # over a paginated query has no guaranteed tie order in MySQL —
        # different pages of the same query can then return duplicate or
        # missing rows across ties.
        query = query.order_by(
            FundraisingCampaign.created_at.desc(), FundraisingCampaign.id.asc()
        )
        # GF-35: apply skip/limit in SQL rather than fetching the whole
        # org-wide table and slicing in Python (Checklist #6 — an unbounded
        # list endpoint). Ordering already happens above, so this is a
        # behavior-preserving optimization, not a semantic change.
        query = query.offset(skip).limit(limit)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_campaign(
        self, campaign_id: str, organization_id: str, for_update: bool = False
    ) -> Optional[FundraisingCampaign]:
        # Deleting a campaign only clears ``active``, so every by-id read and
        # mutation goes through here and treats a deleted one as not found.
        query = select(FundraisingCampaign).where(
            FundraisingCampaign.id == campaign_id,
            FundraisingCampaign.organization_id == organization_id,
            FundraisingCampaign.active.is_(True),
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        fundraising_campaign: Optional[FundraisingCampaign] = (
            result.scalar_one_or_none()
        )
        return fundraising_campaign

    async def create_campaign(
        self, organization_id: str, data: Dict[str, Any], user_id: str
    ) -> FundraisingCampaign:
        _check_campaign_dates(data.get("start_date"), data.get("end_date"))
        campaign = FundraisingCampaign(
            organization_id=organization_id,
            created_by=user_id,
            public_slug=await free_campaign_slug(
                self.db, organization_id, data["name"]
            ),
            **_json_safe_amounts(data),
        )
        self._note_first_listing(campaign)
        self.db.add(campaign)
        try:
            # A savepoint, so an address two people raced to take costs only
            # this insert and not whatever else the request has done.
            async with self.db.begin_nested():
                await self.db.flush()
        except IntegrityError as exc:
            self.db.expunge(campaign)
            raise ValueError(
                "Another campaign took that web address at the same moment. "
                "Save again."
            ) from exc
        await log_audit_event(
            db=self.db,
            event_type="campaign_created",
            event_category="fundraising",
            severity="info",
            event_data={"campaign_id": campaign.id, "name": campaign.name},
            user_id=user_id,
        )
        # Server-side `created_at` / `updated_at` stay expired after the flush,
        # and the response_model requires both. Pydantic reads attributes
        # synchronously, so the lazy reload raises MissingGreenlet and the POST
        # 500s on a row it did create.
        await self.db.refresh(campaign)
        return campaign

    @staticmethod
    def _note_first_listing(campaign: FundraisingCampaign) -> None:
        if campaign.public_first_listed_at is None and campaign.public_address_fixed:
            campaign.public_first_listed_at = datetime.now(timezone.utc)

    async def _change_public_address(
        self, campaign: FundraisingCampaign, slug: Optional[str]
    ) -> None:
        """Give the campaign another address on the website (GF2-49)."""
        slug = (slug or "").strip().lower()
        if slug == campaign.public_slug:
            return
        if campaign.public_first_listed_at is not None:
            raise ValueError(
                "This campaign has been listed on the public website, so its "
                "address can no longer be changed."
            )
        if not is_campaign_slug(slug):
            raise ValueError(
                "The web address may use only lowercase letters, numbers and "
                "single hyphens between them."
            )
        # A deleted campaign keeps its address, so it is looked at too.
        taken = await self.db.scalar(
            select(FundraisingCampaign.id).where(
                FundraisingCampaign.organization_id == campaign.organization_id,
                FundraisingCampaign.public_slug == slug,
            )
        )
        if taken is not None:
            raise ValueError("Another campaign already has that web address.")
        campaign.public_slug = slug
        try:
            async with self.db.begin_nested():
                await self.db.flush()
        except IntegrityError as exc:
            raise ValueError("Another campaign already has that web address.") from exc

    async def update_campaign(
        self,
        campaign_id: str,
        organization_id: str,
        data: Dict[str, Any],
        user_id: Optional[str] = None,
    ) -> Optional[FundraisingCampaign]:
        # Locked, so two saves moving opposite dates cannot each pass the date
        # check against the row as both read it and store a campaign that ends
        # before it starts: the second waits and checks the first's dates.
        campaign = await self.get_campaign(
            campaign_id, organization_id, for_update=True
        )
        if not campaign:
            return None
        public_before = _public_choices(campaign)
        # Before the edit as well as after it: a campaign its start date brought
        # onto the website is stamped even by the edit that takes it off.
        self._note_first_listing(campaign)
        if "public_slug" in data:
            await self._change_public_address(campaign, data["public_slug"])
        # A restricted fund that payments are charged to stays restricted:
        # unmarking it would drop those charges out of every fund balance
        # while the donors' restriction still binds the money.
        if (
            campaign.is_restricted
            and data.get("is_restricted") is False
            and await is_charged(self.db, organization_id, campaign_id)
        ):
            raise ValueError(
                "Payments are charged to this restricted fund, so it cannot be "
                "made unrestricted."
            )
        apply_updates(
            campaign,
            _json_safe_amounts(data),
            skip={"organization_id", "id", "public_slug"},
        )
        self._note_first_listing(campaign)
        if campaign.is_restricted and not (campaign.restriction_purpose or "").strip():
            raise ValueError("A restricted fund needs the purpose it is for.")
        _check_campaign_dates(campaign.start_date, campaign.end_date)
        await self.db.flush()
        # Listing a campaign on the public website, or printing one of its
        # figures or its donors there, publishes the department's data to
        # anyone; the website's own switch is audited, so the per-campaign
        # choices are too. The values only, never the campaign's text.
        public_after = _public_choices(campaign)
        changed = {
            field: {"from": before, "to": public_after[field]}
            for field, before in public_before.items()
            if public_after[field] != before
        }
        if changed:
            await log_audit_event(
                db=self.db,
                event_type="campaign_public_website_changed",
                event_category="fundraising",
                severity="info",
                event_data={"campaign_id": campaign.id, "changed": changed},
                user_id=user_id,
                organization_id=organization_id,
            )
        await reload_updated_at(self.db, campaign)
        return campaign

    # What can point at a campaign, named the way the refusal reads it.
    _CAMPAIGN_REFERENCES = (
        ("donations", Donation.campaign_id),
        ("pledges", Pledge.campaign_id),
        ("fundraising events", FundraisingEvent.campaign_id),
        ("a Zeffy fundraiser link", ZeffyCampaignLink.fundraising_campaign_id),
        ("grant applications", GrantApplication.linked_campaign_id),
        ("purchase requests", PurchaseRequest.fund_campaign_id),
        ("expense lines", ExpenseLineItem.fund_campaign_id),
        ("check requests", CheckRequest.fund_campaign_id),
    )

    async def delete_campaign(self, campaign_id: str, organization_id: str) -> bool:
        """Remove a campaign entered by mistake.

        Owner decision (2026-12-12): only a campaign nothing refers to. Removal
        clears ``active``, and an inactive campaign is treated as not found
        everywhere, so anything still pointing at it breaks quietly: a Zeffy
        link keeps importing gifts that can no longer be posted, a restricted
        fund's balance stays in the Finance report but cannot be charged, and
        donations lose their campaign. A campaign that has been used is ended
        by its status, Completed or Cancelled, which keeps all of that working.
        """
        campaign = await self.get_campaign(campaign_id, organization_id)
        if not campaign:
            return False
        in_use = []
        for label, column in self._CAMPAIGN_REFERENCES:
            found = await self.db.scalar(
                select(column).where(column == campaign.id).limit(1)
            )
            if found:
                in_use.append(label)
        if in_use:
            listed = (
                in_use[0]
                if len(in_use) == 1
                else ", ".join(in_use[:-1]) + " and " + in_use[-1]
            )
            raise ValueError(
                f"This campaign has {listed} recorded against it, so it cannot "
                "be removed. Set its status to Completed or Cancelled instead."
            )
        campaign.active = False
        await self.db.flush()
        return True

    # ------------------------------------------------------------------
    # Donors
    # ------------------------------------------------------------------

    async def list_donors(
        self,
        organization_id: str,
        donor_type: Optional[str] = None,
        search: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
        search_anonymous: bool = True,
        search_contact: bool = True,
    ) -> List[Donor]:
        """``search_anonymous=False`` keeps anonymous donors out of search
        matches (GF-8): a caller who is shown such a donor without its name
        must not be able to confirm the name by searching for it.

        ``search_contact=False`` leaves the email out of what a search matches
        (GF-9), for the same reason: a caller who is not shown an address must
        not be able to confirm one by typing it."""
        query = select(Donor).where(
            Donor.organization_id == organization_id,
            Donor.active.is_(True),
        )
        if donor_type:
            query = query.where(Donor.donor_type == donor_type)
        if search:
            pattern = like_pattern(search)
            matches = (
                (Donor.first_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR))
                | (Donor.last_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR))
                | (Donor.company_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR))
            )
            if search_contact:
                # Encrypted at rest: only a complete address matches.
                matches = matches | Donor.email_hash.in_(email_fingerprints(search))
            query = query.where(matches)
            if not search_anonymous:
                query = query.where(Donor.is_anonymous.is_(False))
        # Tie-broken by id: identical name pairs are common (family
        # donations, common names) — see list_campaigns for why an unbroken
        # ORDER BY breaks pagination.
        # An organization recorded without a contact has no last_name; it sorts
        # by its company name among the surnames rather than ahead of them all.
        query = query.order_by(
            func.coalesce(Donor.last_name, Donor.company_name).asc(),
            Donor.first_name.asc(),
            Donor.id.asc(),
        )
        query = query.offset(skip).limit(limit)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_donor(self, donor_id: str, organization_id: str) -> Optional[Donor]:
        result = await self.db.execute(
            select(Donor).where(
                Donor.id == donor_id,
                Donor.organization_id == organization_id,
            )
        )
        donor: Optional[Donor] = result.scalar_one_or_none()
        return donor

    @staticmethod
    def check_donor_name(donor: Donor) -> None:
        """Refuse a donor nobody could name (W69-6).

        An individual needs a first and a last name. Any other type (business,
        foundation, government, other) may be recorded by its organization
        name alone, or by a contact's full name.
        """

        def given(value: Optional[str]) -> bool:
            return bool(value and value.strip())

        has_person = given(donor.first_name) and given(donor.last_name)
        donor_type = getattr(donor.donor_type, "value", donor.donor_type)
        if (donor_type or DonorType.INDIVIDUAL.value) == DonorType.INDIVIDUAL.value:
            if not has_person:
                raise ValueError("An individual donor needs a first and last name")
        elif not (has_person or given(donor.company_name)):
            raise ValueError(
                "Give the organization's name, or a contact's first and last name"
            )

    async def create_donor(self, organization_id: str, data: Dict[str, Any]) -> Donor:
        donor = Donor(organization_id=organization_id, **data)
        self.check_donor_name(donor)
        self.db.add(donor)
        await self.db.flush()
        # A full refresh, not just the timestamps: these models carry other
        # server-side defaults too (Donor alone has country, total_donated,
        # donation_count, is_anonymous and active), and every unloaded one
        # raises MissingGreenlet when the response model reads it.
        await self.db.refresh(donor)
        return donor

    async def update_donor(
        self, donor_id: str, organization_id: str, data: Dict[str, Any]
    ) -> Optional[Donor]:
        donor = await self.get_donor(donor_id, organization_id)
        if not donor:
            return None
        was_anonymous = donor.is_anonymous
        apply_updates(donor, data, skip={"organization_id", "id"})
        # Raises before the flush; the request's rollback discards the change.
        self.check_donor_name(donor)
        if donor.is_anonymous != was_anonymous:
            await self._review_names_again(donor)
        await self.db.flush()
        await reload_updated_at(self.db, donor)
        return donor

    async def _review_names_again(self, donor: Donor) -> None:
        """Send every reviewed name on this donor's gifts back to review.

        A donor marked anonymous and later un-marked had a reason to ask for
        it, and that reason may still stand, so an approval given before does
        not put the name back on the website by itself.
        """
        gifts = await self.db.execute(
            select(Donation)
            .where(
                Donation.donor_id == donor.id,
                Donation.organization_id == donor.organization_id,
                Donation.public_name_decision.is_not(None),
            )
            .order_by(Donation.id)
            .with_for_update()
        )
        for donation in gifts.scalars().all():
            donation.public_name = None
            donation.public_name_decision = None

    # ------------------------------------------------------------------
    # Donations
    # ------------------------------------------------------------------

    async def get_donation(
        self, donation_id: str, organization_id: str
    ) -> Optional[Donation]:
        result = await self.db.execute(
            select(Donation)
            # present_donation reads the donor's anonymous flag.
            .options(selectinload(Donation.donor)).where(
                Donation.id == donation_id,
                Donation.organization_id == organization_id,
            )
        )
        donation: Optional[Donation] = result.scalar_one_or_none()
        return donation

    async def list_donations(
        self,
        organization_id: str,
        campaign_id: Optional[str] = None,
        donor_id: Optional[str] = None,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[Donation]:
        query = (
            select(Donation)
            # present_donation reads the donor's anonymous flag.
            .options(selectinload(Donation.donor)).where(
                Donation.organization_id == organization_id
            )
        )
        if campaign_id:
            query = query.where(Donation.campaign_id == campaign_id)
        if donor_id:
            query = query.where(Donation.donor_id == donor_id)
        # donation_date is a timestamp, displayed in the department's
        # timezone: bound it at the department's midnights, through the whole
        # end date (GF-24, GF-24a).
        range_start, range_end = await resolve_local_range_utc(
            self.db, organization_id, start_date, end_date
        )
        if range_start:
            query = query.where(Donation.donation_date >= range_start)
        if range_end:
            query = query.where(Donation.donation_date < range_end)
        # Tie-broken by id: date-only donations recorded on the same day
        # collide on donation_date — see list_campaigns for why an unbroken
        # ORDER BY breaks pagination.
        query = query.order_by(Donation.donation_date.desc(), Donation.id.asc())
        query = query.offset(skip).limit(limit)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def _campaign_assignable(
        self,
        campaign_id: Any,
        organization_id: str,
        current_campaign_id: Optional[str] = None,
    ) -> bool:
        """Whether a record may be filed under ``campaign_id``.

        Only a live campaign of this department takes new records; a deleted
        one is gone from every list, so nothing should keep landing in it. A
        record already under a campaign that was later deleted keeps it: an
        unrelated edit must not be refused for a choice made before.
        """
        if current_campaign_id is not None and str(campaign_id) == str(
            current_campaign_id
        ):
            return True
        return await self.get_campaign(str(campaign_id), organization_id) is not None

    async def _entity_in_org(
        self, model: Any, entity_id: Any, organization_id: str
    ) -> bool:
        """Whether a row of ``model`` with ``entity_id`` is in the org.

        Client-supplied campaign/donor ids feed the campaign-total / donor-stats
        recompute (which fetches and writes the parent) — validate them in-org
        first so a donation can't corrupt another org's campaign/donor totals.
        """
        if not entity_id:
            return False
        result = await self.db.execute(
            select(model.id).where(
                model.id == str(entity_id),
                model.organization_id == str(organization_id),
            )
        )
        return result.scalar_one_or_none() is not None

    async def create_donation(
        self,
        organization_id: str,
        data: Dict[str, Any],
        user_id: Optional[str],
        by: Optional[User] = None,
    ) -> Donation:
        campaign_id = data.get("campaign_id")
        donor_id = data.get("donor_id")
        if campaign_id and not await self._campaign_assignable(
            campaign_id, organization_id
        ):
            raise ValueError("Campaign not found")
        if donor_id and not await self._entity_in_org(Donor, donor_id, organization_id):
            raise ValueError("Donor not found")

        donation = Donation(
            organization_id=organization_id,
            recorded_by=user_id,
            **data,
        )
        # Normalize the payment status so the running-total guard below sees the
        # effective value — the column's server_default only materializes in the
        # DB, so an omitted status is None on the in-memory row and would
        # otherwise skip the campaign/donor total update.
        if not donation.payment_status:
            donation.payment_status = PaymentStatus.COMPLETED

        # Lock the campaign/donor parents *before* inserting the donation
        # below. Donation.campaign_id / donor_id are FK columns — InnoDB's
        # own FK check on the INSERT takes a shared lock on the referenced
        # parent row, held until this transaction ends. If that happened
        # first, two concurrent completed donations to the same campaign (or
        # donor) would each hold a shared lock from their own FK check, then
        # both try to upgrade to the exclusive FOR UPDATE lock
        # `_update_campaign_total`/`_update_donor_stats` take below — a
        # lock-upgrade deadlock InnoDB resolves by killing one transaction
        # (an unhandled 500, not retried). Locking first, in the same order
        # the recompute below will need, avoids that.
        if donation.payment_status == PaymentStatus.COMPLETED:
            if donation.campaign_id:
                await self._lock_campaign(donation.campaign_id, organization_id)
            if donation.donor_id:
                await self._lock_donor(donation.donor_id, organization_id)

        # The pledge is locked before the insert for the same reason, and
        # whatever the payment status: it has to be validated either way.
        pledges = await self._lock_pledges([donation.pledge_id], organization_id)
        if donation.pledge_id:
            self._check_pledge_link(
                pledges.get(str(donation.pledge_id)), donation.donor_id, True
            )
            donation.pledge_id = str(donation.pledge_id)

        self.db.add(donation)
        await self.db.flush()

        if donation.pledge_id:
            self._move_pledge(
                pledges[donation.pledge_id],
                pledge_share(
                    donation.pledge_id, donation.amount, donation.payment_status
                ),
            )

        # Update campaign current_amount
        if donation.campaign_id and donation.payment_status == PaymentStatus.COMPLETED:
            await self._update_campaign_total(donation.campaign_id, organization_id)

        # Update donor stats
        if donation.donor_id and donation.payment_status == PaymentStatus.COMPLETED:
            await self._update_donor_stats(donation.donor_id, organization_id)

        # Refreshed last, after the total updates above: those flush again, and a
        # refresh before them would be re-expired by the time this returns.
        # created_at / updated_at are server-side defaults, and the response
        # model requires both.
        await self.db.refresh(donation)
        await audit_money_edit(self.db, donation, "created", by)
        return donation

    async def update_donation(
        self,
        donation_id: str,
        organization_id: str,
        data: Dict[str, Any],
        by: Optional[User] = None,
    ) -> Optional[Donation]:
        result = await self.db.execute(
            select(Donation).where(
                Donation.id == donation_id,
                Donation.organization_id == organization_id,
            )
        )
        donation: Optional[Donation] = result.scalar_one_or_none()
        if not donation:
            return None

        # Capture the prior campaign/donor before applying the update so a
        # reassignment (donation moved to a different campaign or donor)
        # recomputes the *old* parent too — otherwise the previous campaign's
        # current_amount and donor's total_donated stay overstated.
        old_campaign_id = donation.campaign_id
        old_donor_id = donation.donor_id
        old_pledge_id = donation.pledge_id

        # Validate any reassigned FK is in-org before applying — the recompute
        # below fetches and writes the referenced campaign/donor.
        if data.get("campaign_id") and not await self._campaign_assignable(
            data["campaign_id"], organization_id, old_campaign_id
        ):
            raise ValueError("Campaign not found")
        if data.get("donor_id") and not await self._entity_in_org(
            Donor, data["donor_id"], organization_id
        ):
            raise ValueError("Donor not found")

        # Lock every campaign/donor this update could touch — old and
        # (if reassigned) new — before the update flush below, for the same
        # reason create_donation locks them before its insert.
        new_campaign_id = data.get("campaign_id", old_campaign_id)
        new_donor_id = data.get("donor_id", old_donor_id)
        # In sorted order, as every save that locks two campaigns does, or two
        # moves between the same pair could each hold what the other wants.
        for cid in sorted({str(c) for c in (old_campaign_id, new_campaign_id) if c}):
            await self._lock_campaign(cid, organization_id)
        for did in sorted({str(d) for d in (old_donor_id, new_donor_id) if d}):
            await self._lock_donor(did, organization_id)

        new_pledge_id = data["pledge_id"] if "pledge_id" in data else old_pledge_id
        new_pledge_id = str(new_pledge_id) if new_pledge_id else None
        pledges = await self._lock_pledges(
            [old_pledge_id, new_pledge_id], organization_id
        )
        # Another edit of this gift may have committed while the locks above
        # were waited for. Its share is taken off the pledge from the row as it
        # stands now, or the amount before that edit would come off twice.
        # Read after the parents, the order every other write takes them in.
        await self.db.refresh(
            donation,
            ["campaign_id", "donor_id", "pledge_id", "amount", "payment_status"],
            with_for_update=True,
        )
        if (donation.campaign_id, donation.donor_id, donation.pledge_id) != (
            old_campaign_id,
            old_donor_id,
            old_pledge_id,
        ):
            raise ValueError(
                "This donation was changed while you were saving it. Reload it "
                "and try again."
            )
        old_share = pledge_share(
            old_pledge_id, donation.amount, donation.payment_status
        )
        if new_pledge_id:
            self._check_pledge_link(
                pledges.get(new_pledge_id),
                data["donor_id"] if "donor_id" in data else old_donor_id,
                new_pledge_id != old_pledge_id,
            )
            if "pledge_id" in data:
                data = {**data, "pledge_id": new_pledge_id}

        before = snapshot(donation, data)
        was_anonymous = donation.is_anonymous
        apply_updates(donation, data, skip={"organization_id", "id"})
        # A name approved for the public website was approved for the donor
        # the gift had then. Moved to another donor, the gift goes back to
        # review even where the text it offers has not changed, or the page
        # would go on thanking the first donor for the second one's gift.
        # Moved to another campaign, nobody has reviewed the name for that
        # campaign's page; and a change to its anonymity may have had a reason
        # that still stands.
        # Compared as text: the id arrives from the request as a UUID and is
        # read back from the row as a string.
        if (
            str(donation.donor_id or "") != str(old_donor_id or "")
            or str(donation.campaign_id or "") != str(old_campaign_id or "")
            or donation.is_anonymous != was_anonymous
        ):
            donation.public_name = None
            donation.public_name_decision = None
        await self.db.flush()

        # Take the gift's old share off the pledge it counted toward and put
        # its new share on the one it counts toward now — the same pledge
        # when only the amount or the payment status moved.
        if old_pledge_id and old_pledge_id in pledges:
            self._move_pledge(pledges[old_pledge_id], -old_share)
        if new_pledge_id:
            self._move_pledge(
                pledges[new_pledge_id],
                pledge_share(new_pledge_id, donation.amount, donation.payment_status),
            )

        # Recalculate aggregates for both the old and new campaign/donor.
        for cid in {
            c for c in (old_campaign_id, donation.campaign_id) if c is not None
        }:
            await self._update_campaign_total(cid, organization_id)
        for did in {d for d in (old_donor_id, donation.donor_id) if d is not None}:
            await self._update_donor_stats(did, organization_id)

        await audit_money_edit(self.db, donation, "updated", by, before)
        await reload_updated_at(self.db, donation)
        return donation

    async def _lock_campaign(
        self, campaign_id: str, organization_id: str, *, wait: bool = True
    ) -> None:
        """Acquire a FOR UPDATE lock on a campaign ahead of a child insert/update.

        Called before `create_donation`/`update_donation` flush a `Donation`
        row whose `campaign_id` FK would otherwise be the first thing to
        lock this row this transaction (see the callers for the deadlock
        this avoids).

        A request's ids are UUID objects, which SQLAlchemy sends to MySQL
        without dashes, so compared as they are they match no row: hence
        ``str`` here and below.

        Lock several in sorted order. ``wait=False`` raises instead of waiting
        for another transaction, for a caller already holding a child row.
        """
        await self.db.execute(
            select(FundraisingCampaign.id)
            .where(
                FundraisingCampaign.id == str(campaign_id),
                FundraisingCampaign.organization_id == organization_id,
            )
            .with_for_update(nowait=not wait)
        )

    async def _lock_donor(self, donor_id: str, organization_id: str) -> None:
        """Acquire a FOR UPDATE lock on a donor ahead of a child insert/update.

        Same reasoning as `_lock_campaign` above, for `Donation.donor_id`.
        """
        await self.db.execute(
            select(Donor.id)
            .where(
                Donor.id == str(donor_id),
                Donor.organization_id == organization_id,
            )
            .with_for_update()
        )

    async def _update_campaign_total(
        self, campaign_id: str, organization_id: str
    ) -> None:
        """Recalculate a campaign's running total from its donations and events.

        Read-then-write aggregate recompute (Pitfall #27): two donations to
        the same campaign, recorded/updated concurrently, would each read a
        stale SUM and one could overwrite the other's contribution. Lock the
        campaign row first — the parent both writers actually contend on —
        and make the SUM itself a locking read too: under REPEATABLE READ a
        plain SELECT answers from the transaction's first-read snapshot even
        after a lock is acquired elsewhere, so the row lock alone would not
        make the SUM current.
        """
        camp_result = await self.db.execute(
            select(FundraisingCampaign)
            .where(
                FundraisingCampaign.id == str(campaign_id),
                FundraisingCampaign.organization_id == organization_id,
            )
            .with_for_update()
            # A copy loaded before the wait may already hold this total, and
            # setting it again would then write nothing.
            .execution_options(populate_existing=True)
        )
        campaign = camp_result.scalar_one_or_none()
        if not campaign:
            return
        raised = await raised_by_campaign(
            self.db, organization_id, [str(campaign_id)], lock=True
        )
        campaign.current_amount = raised.get(str(campaign_id), Decimal(0))

    async def _update_donor_stats(self, donor_id: str, organization_id: str) -> None:
        """Recalculate a donor's lifetime stats from their donations.

        Same read-then-write race as `_update_campaign_total` above — lock
        the donor row first, then make the aggregate read itself a locking
        read so it does not answer from a pre-lock snapshot.
        """
        donor_result = await self.db.execute(
            select(Donor)
            .where(
                Donor.id == str(donor_id),
                Donor.organization_id == organization_id,
            )
            .with_for_update()
        )
        donor = donor_result.scalar_one_or_none()
        if not donor:
            return
        result = await self.db.execute(
            select(
                func.coalesce(func.sum(Donation.amount), 0),
                func.count(Donation.id),
                func.min(Donation.donation_date),
                func.max(Donation.donation_date),
            )
            .where(
                Donation.donor_id == str(donor_id),
                Donation.organization_id == organization_id,
                Donation.payment_status == PaymentStatus.COMPLETED.value,
            )
            .with_for_update()
        )
        row = result.one()
        donor.total_donated = row[0]
        donor.donation_count = row[1]
        # Donation times are UTC; the donor's first and last dates are the
        # department's calendar days, as the donation screens show them.
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        donor.first_donation_date = local_date(row[2], tz) if row[2] else None
        donor.last_donation_date = local_date(row[3], tz) if row[3] else None

    # ------------------------------------------------------------------
    # Donations paying toward a pledge (owner decision, 2026-11-01)
    # ------------------------------------------------------------------

    async def _lock_pledges(
        self, pledge_ids: List[Any], organization_id: str
    ) -> Dict[str, Pledge]:
        """Lock the pledges a donation write moves, in id order.

        A pledge's fulfilled amount is moved by a delta, read then written
        (pitfall #27): two gifts recorded together against one pledge must
        not both start from the same figure. Locked in a fixed order so two
        writes touching the same two pledges cannot deadlock. Only this
        department's pledges are returned; a foreign id is simply absent.
        """
        ids = sorted({str(pid) for pid in pledge_ids if pid})
        if not ids:
            return {}
        result = await self.db.execute(
            select(Pledge)
            .where(Pledge.id.in_(ids), Pledge.organization_id == organization_id)
            .order_by(Pledge.id)
            .with_for_update()
        )
        return {str(p.id): p for p in result.scalars().all()}

    @staticmethod
    def _check_pledge_link(
        pledge: Optional[Pledge], donor_id: Any, newly_linked: bool
    ) -> None:
        if pledge is None:
            raise ValueError("Pledge not found")
        if newly_linked and pledge.status in (
            PledgeStatus.FULFILLED,
            PledgeStatus.CANCELLED,
        ):
            status = getattr(pledge.status, "value", pledge.status)
            raise ValueError(
                f"That pledge is {status}; a donation can only "
                "pay toward an open pledge"
            )
        if pledge.donor_id and str(pledge.donor_id) != str(donor_id or ""):
            raise ValueError("That pledge was made by a different donor")

    @staticmethod
    def _move_pledge(pledge: Pledge, delta: Decimal) -> None:
        if not delta:
            return
        fulfilled = max(Decimal(0), Decimal(pledge.fulfilled_amount or 0) + delta)
        pledge.fulfilled_amount = fulfilled
        pledge.status = pledge_status_after(
            pledge.status, fulfilled, Decimal(pledge.pledged_amount)
        )

    # ------------------------------------------------------------------
    # Pledges
    # ------------------------------------------------------------------

    async def list_pledges(
        self,
        organization_id: str,
        status: Optional[str] = None,
        campaign_id: Optional[str] = None,
        donor_id: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[Pledge]:
        query = select(Pledge).where(Pledge.organization_id == organization_id)
        if status:
            query = query.where(Pledge.status == status)
        if campaign_id:
            query = query.where(Pledge.campaign_id == campaign_id)
        if donor_id:
            query = query.where(Pledge.donor_id == donor_id)
        # Tie-broken by id: due_date is nullable and often shared — see
        # list_campaigns for why an unbroken ORDER BY breaks pagination.
        query = query.order_by(*nulls_last_asc(Pledge.due_date), Pledge.id.asc())
        query = query.offset(skip).limit(limit)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def _validate_pledge_fks(
        self,
        data: Dict[str, Any],
        organization_id: str,
        current_campaign_id: Optional[str] = None,
    ) -> None:
        """GF-6: campaign_id / donor_id on a pledge must be in the caller's org."""
        if data.get("campaign_id") and not await self._campaign_assignable(
            data["campaign_id"], organization_id, current_campaign_id
        ):
            raise ValueError("Campaign not found")
        if data.get("donor_id") and not await self._entity_in_org(
            Donor, data["donor_id"], organization_id
        ):
            raise ValueError("Donor not found")

    async def create_pledge(
        self,
        organization_id: str,
        data: Dict[str, Any],
        user_id: str,
        by: Optional[User] = None,
    ) -> Pledge:
        await self._validate_pledge_fks(data, organization_id)
        pledge = Pledge(
            organization_id=organization_id,
            created_by=user_id,
            **data,
        )
        self.db.add(pledge)
        await self.db.flush()
        # A full refresh, not just the timestamps: these models carry other
        # server-side defaults too (Donor alone has country, total_donated,
        # donation_count, is_anonymous and active), and every unloaded one
        # raises MissingGreenlet when the response model reads it.
        await self.db.refresh(pledge)
        await audit_money_edit(self.db, pledge, "created", by)
        return pledge

    async def _refuse_donor_change_under_gifts(
        self, pledge: Pledge, data: Dict[str, Any]
    ) -> None:
        """A pledge cannot move to a donor its linked gifts did not come from.

        A gift and the pledge it pays must share a donor (`_check_pledge_link`),
        so moving the pledge out from under its gifts left each of them refused
        on any later edit, a corrected note included.
        """
        new_donor = str(data["donor_id"]) if data.get("donor_id") else None
        if new_donor is None or new_donor == str(pledge.donor_id or ""):
            return
        # A locking read, behind the pledge's lock: a gift linked while this
        # edit waited is not in the transaction's earlier snapshot.
        other_donor_gift = await self.db.scalar(
            select(Donation.id)
            .where(
                Donation.pledge_id == pledge.id,
                Donation.organization_id == pledge.organization_id,
                or_(Donation.donor_id.is_(None), Donation.donor_id != new_donor),
            )
            .limit(1)
            .with_for_update()
        )
        if other_donor_gift is not None:
            raise ValueError(
                "Gifts from another donor are recorded against this pledge. "
                "Unlink them before changing the pledge's donor."
            )

    async def update_pledge(
        self,
        pledge_id: str,
        organization_id: str,
        data: Dict[str, Any],
        by: Optional[User] = None,
    ) -> Optional[Pledge]:
        # Locked like the donation writes that move fulfilled_amount by a
        # delta (pitfall #27): an edit saved alongside a gift must not write
        # back the amount it read before the gift landed.
        result = await self.db.execute(
            select(Pledge)
            .where(
                Pledge.id == pledge_id,
                Pledge.organization_id == organization_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        pledge: Optional[Pledge] = result.scalar_one_or_none()
        if not pledge:
            return None
        await self._validate_pledge_fks(data, organization_id, pledge.campaign_id)
        await self._refuse_donor_change_under_gifts(pledge, data)
        amounts_before = (pledge.pledged_amount, pledge.fulfilled_amount)
        before = snapshot(pledge, data)
        apply_updates(pledge, data, skip={"organization_id", "id"})
        # A new amount re-settles the status the arithmetic owns: a paid-up
        # pledge raised to more is open again (or the next gift is refused as
        # paying a fulfilled pledge), and one lowered to what was received is
        # fulfilled. A status sent with the edit is the officer's and stands.
        # The dialog sends the pledged amount on every save, so only a changed
        # amount counts: a notes edit must not undo a status set by hand.
        amounts_changed = (pledge.pledged_amount, pledge.fulfilled_amount) != (
            amounts_before
        )
        if amounts_changed and "status" not in data:
            pledge.status = pledge_status_after(
                PledgeStatus(pledge.status),
                Decimal(pledge.fulfilled_amount or 0),
                Decimal(pledge.pledged_amount or 0),
            )
        await self.db.flush()
        await audit_money_edit(self.db, pledge, "updated", by, before)
        await reload_updated_at(self.db, pledge)
        return pledge

    # ------------------------------------------------------------------
    # Fundraising Events
    # ------------------------------------------------------------------

    async def list_fundraising_events(
        self,
        organization_id: str,
        campaign_id: Optional[str] = None,
        status: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FundraisingEvent]:
        query = select(FundraisingEvent).where(
            FundraisingEvent.organization_id == organization_id
        )
        if campaign_id:
            query = query.where(FundraisingEvent.campaign_id == campaign_id)
        if status:
            query = query.where(FundraisingEvent.status == status)
        # Tie-broken by id: default sort positions and same-day events
        # collide on event_date — see list_campaigns for why an unbroken
        # ORDER BY breaks pagination.
        query = query.order_by(
            FundraisingEvent.event_date.desc(), FundraisingEvent.id.asc()
        )
        query = query.offset(skip).limit(limit)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def _validate_fundraising_event_fks(
        self,
        data: Dict[str, Any],
        organization_id: str,
        current_campaign_id: Optional[str] = None,
    ) -> None:
        """GF-6: campaign_id / event_id on a fundraising event must be in-org.

        ``event_id`` links to a calendar ``Event`` row; validating it in-org
        prevents attaching a fundraiser to another org's event (a mis-attributed
        FK, and a potential read of that event via the link).
        """
        if data.get("campaign_id") and not await self._campaign_assignable(
            data["campaign_id"], organization_id, current_campaign_id
        ):
            raise ValueError("Campaign not found")
        if data.get("event_id") and not await self._entity_in_org(
            Event, data["event_id"], organization_id
        ):
            raise ValueError("Event not found")

    async def create_fundraising_event(
        self, organization_id: str, data: Dict[str, Any], user_id: str
    ) -> FundraisingEvent:
        await self._validate_fundraising_event_fks(data, organization_id)
        # Before the insert, whose own foreign-key check would lock the
        # campaign first (see create_donation). A new event has made nothing
        # yet, so the campaign's total does not change here.
        if data.get("campaign_id"):
            await self._lock_campaign(str(data["campaign_id"]), organization_id)
        event = FundraisingEvent(
            organization_id=organization_id,
            created_by=user_id,
            **data,
        )
        self.db.add(event)
        await self.db.flush()
        # A full refresh, not just the timestamps: these models carry other
        # server-side defaults too (Donor alone has country, total_donated,
        # donation_count, is_anonymous and active), and every unloaded one
        # raises MissingGreenlet when the response model reads it.
        await self.db.refresh(event)
        return event

    async def update_fundraising_event(
        self,
        event_id: str,
        organization_id: str,
        data: Dict[str, Any],
        by: Optional[User] = None,
    ) -> Optional[FundraisingEvent]:
        result = await self.db.execute(
            select(FundraisingEvent).where(
                FundraisingEvent.id == event_id,
                FundraisingEvent.organization_id == organization_id,
            )
        )
        event: Optional[FundraisingEvent] = result.scalar_one_or_none()
        if not event:
            return None
        await self._validate_fundraising_event_fks(
            data, organization_id, event.campaign_id
        )
        old_campaign_id = event.campaign_id
        new_campaign_id = data.get("campaign_id", old_campaign_id)
        # The campaigns first, then the event: the order every write to a
        # campaign's money takes them in.
        campaign_ids = sorted({str(c) for c in (old_campaign_id, new_campaign_id) if c})
        for campaign_id in campaign_ids:
            await self._lock_campaign(campaign_id, organization_id)
        await self.db.refresh(event, with_for_update=True)
        if event.campaign_id != old_campaign_id:
            raise ValueError(
                "This event was changed while you were saving it. Reload it "
                "and try again."
            )
        before = snapshot(event)
        apply_updates(event, data, skip={"organization_id", "id"})
        await self.db.flush()
        for campaign_id in campaign_ids:
            await self._update_campaign_total(campaign_id, organization_id)
        await self.db.flush()
        await audit_money_edit(self.db, event, "updated", by, before)
        await reload_updated_at(self.db, event)
        return event

    # ------------------------------------------------------------------
    # Dashboard & Reporting
    # ------------------------------------------------------------------

    async def get_dashboard_data(self, organization_id: str) -> Dict[str, Any]:
        """Aggregate fundraising dashboard data."""
        today = await resolve_org_today(self.db, organization_id)
        year_start = date(today.year, 1, 1)
        twelve_months_ago = today - timedelta(days=365)
        # donation_date is a UTC timestamp: bound it at the department's
        # midnights, as the fundraising report does (GF-24a), or a gift on the
        # evening of December 31 counts in next year's tile and last year's
        # report at once.
        tz = await resolve_reporting_timezone(self.db, organization_id)

        # Total raised YTD
        ytd_result = await self.db.execute(
            select(func.coalesce(func.sum(Donation.amount), 0)).where(
                Donation.organization_id == organization_id,
                Donation.payment_status == PaymentStatus.COMPLETED.value,
                Donation.donation_date >= local_day_start_utc(year_start, tz),
            )
        )
        total_raised_ytd = float(ytd_result.scalar() or 0)

        # Total raised last 12 months
        twelve_mo_result = await self.db.execute(
            select(func.coalesce(func.sum(Donation.amount), 0)).where(
                Donation.organization_id == organization_id,
                Donation.payment_status == PaymentStatus.COMPLETED.value,
                Donation.donation_date >= local_day_start_utc(twelve_months_ago, tz),
            )
        )
        total_raised_12mo = float(twelve_mo_result.scalar() or 0)

        # Active campaigns
        campaigns_result = await self.db.execute(
            select(FundraisingCampaign).where(
                FundraisingCampaign.organization_id == organization_id,
                FundraisingCampaign.status == CampaignStatus.ACTIVE.value,
                FundraisingCampaign.active.is_(True),
            )
        )
        active_campaigns = list(campaigns_result.scalars().all())

        # Recent donations
        recent_result = await self.db.execute(
            select(Donation)
            # present_donation reads the donor's anonymous flag.
            .options(selectinload(Donation.donor))
            .where(
                Donation.organization_id == organization_id,
                Donation.payment_status == PaymentStatus.COMPLETED.value,
            )
            .order_by(Donation.donation_date.desc())
            .limit(10)
        )
        recent_donations = list(recent_result.scalars().all())

        # Donor count
        donor_count_result = await self.db.execute(
            select(func.count(Donor.id)).where(
                Donor.organization_id == organization_id,
                Donor.active.is_(True),
            )
        )
        total_donors = donor_count_result.scalar() or 0

        # Outstanding pledges: what is still owed on every open pledge, the
        # same set the pledge reminders treat as open (overdue included) and
        # the same per-pledge floor at zero the Pledges page shows. A pledge
        # lowered below what was already received owes nothing; it must not
        # subtract from the others.
        pledges_result = await self.db.execute(
            select(
                func.coalesce(
                    func.sum(
                        func.greatest(
                            Pledge.pledged_amount - Pledge.fulfilled_amount, 0
                        )
                    ),
                    0,
                )
            ).where(
                Pledge.organization_id == organization_id,
                Pledge.status.in_(
                    [
                        PledgeStatus.PENDING.value,
                        PledgeStatus.PARTIAL.value,
                        PledgeStatus.OVERDUE.value,
                    ]
                ),
            )
        )
        outstanding_pledges = float(pledges_result.scalar() or 0)

        return {
            "total_raised_ytd": total_raised_ytd,
            "total_raised_12mo": total_raised_12mo,
            "active_campaigns": active_campaigns,
            "active_campaigns_count": len(active_campaigns),
            "recent_donations": recent_donations,
            "total_donors": total_donors,
            "outstanding_pledges": outstanding_pledges,
        }

    async def get_fundraising_report(
        self,
        organization_id: str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
    ) -> Dict[str, Any]:
        """Generate a fundraising performance report."""
        query = select(Donation).where(
            Donation.organization_id == organization_id,
            Donation.payment_status == PaymentStatus.COMPLETED.value,
        )
        # donation_date is a timestamp, displayed in the department's
        # timezone: bound it at the department's midnights, through the whole
        # end date (GF-24, GF-24a). The monthly totals below use the same zone,
        # so a month's bar holds exactly the gifts the range filter counts.
        tz = await resolve_reporting_timezone(self.db, organization_id)
        range_start, range_end = local_range_utc(start_date, end_date, tz)
        if range_start:
            query = query.where(Donation.donation_date >= range_start)
        if range_end:
            query = query.where(Donation.donation_date < range_end)
        result = await self.db.execute(query)
        donations = list(result.scalars().all())

        # Money is summed as Decimal and converted once, at the end: a float
        # running total drifts by fractions of a cent over many rows (GF-9).
        total_donations = sum((Decimal(d.amount or 0) for d in donations), Decimal(0))
        unique_donors = len({d.donor_id for d in donations if d.donor_id})
        average_gift = (
            (total_donations / len(donations)).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            )
            if donations
            else Decimal(0)
        )

        # Donations by payment method
        by_method: Dict[str, Decimal] = {}
        for d in donations:
            method = (
                d.payment_method.value
                if hasattr(d.payment_method, "value")
                else d.payment_method
            )
            by_method[method] = by_method.get(method, Decimal(0)) + Decimal(
                d.amount or 0
            )

        # Monthly totals
        monthly_totals: Dict[str, Decimal] = {}
        for d in donations:
            # A gift made on the evening of the last day of a month is already
            # the next month in UTC; file it under the department's month.
            month_key = to_local(d.donation_date, tz).strftime("%Y-%m")
            monthly_totals[month_key] = monthly_totals.get(
                month_key, Decimal(0)
            ) + Decimal(d.amount or 0)

        return {
            "total_donations": float(total_donations),
            "donation_count": len(donations),
            "unique_donors": unique_donors,
            "average_gift": float(average_gift),
            "donations_by_method": {m: float(v) for m, v in by_method.items()},
            "monthly_totals": [
                {"month": k, "total": float(v)}
                for k, v in sorted(monthly_totals.items())
            ],
        }
