"""When an approved donor name goes back to review, and what the website caches.

GF2-48: a name approved for one campaign's page is not approved for another's,
and an approval does not survive the gift or its donor being marked anonymous
and un-marked again. PP9-4: the website reads approved names from a cache that
a committed change to a gift or donor discards.
"""

from datetime import date, datetime, timezone
from decimal import Decimal
from typing import cast

import pytest
from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.public import site
from app.core.cache import cache_manager
from app.models.grant import (
    CampaignType,
    Donation,
    Donor,
    FundraisingCampaign,
    PaymentMethod,
    PaymentStatus,
)
from app.models.user import Organization
from app.services import campaign_public_names as names
from app.services.campaign_public_names import (
    APPROVED,
    approved_names,
    decide_name,
    discard_cached_names,
    names_version,
    offered_donations,
    review_status,
)
from app.services.fundraising_service import FundraisingService

pytestmark = pytest.mark.integration


class _Store:
    """The two cache calls the module makes, kept in a dict."""

    def __init__(self) -> None:
        self.values: dict[str, object] = {}

    async def get(self, key: str) -> object | None:
        return self.values.get(key)

    async def set(self, key: str, value: object, ttl: int | None = None) -> bool:
        self.values[key] = value
        return True


@pytest.fixture
def store(monkeypatch) -> _Store:
    fake = _Store()
    monkeypatch.setattr(cache_manager, "get", fake.get)
    monkeypatch.setattr(cache_manager, "set", fake.set)
    return fake


async def _campaign(db: AsyncSession, org_id: str, name: str) -> FundraisingCampaign:
    campaign = FundraisingCampaign(
        organization_id=org_id,
        name=name,
        campaign_type=CampaignType.EQUIPMENT,
        goal_amount=Decimal("1000"),
        start_date=date(2026, 1, 1),
        public_slug=name.lower().replace(" ", "-"),
    )
    db.add(campaign)
    await db.flush()
    return campaign


@pytest.fixture
async def gift(db_session):
    org = Organization(name="Falls Church VFD", slug="fcvfd-names")
    db_session.add(org)
    await db_session.flush()
    org_id = str(org.id)
    campaign = await _campaign(db_session, org_id, "New engine")
    donor = Donor(organization_id=org_id, first_name="Margaret", last_name="Okafor")
    db_session.add(donor)
    await db_session.flush()
    donation = Donation(
        organization_id=org_id,
        campaign_id=campaign.id,
        donor_id=donor.id,
        amount=Decimal("50"),
        donation_date=datetime.now(timezone.utc),
        payment_method=PaymentMethod.CHECK,
        payment_status=PaymentStatus.COMPLETED,
        donor_name="Margaret Okafor",
    )
    db_session.add(donation)
    await db_session.flush()
    await decide_name(
        db_session, org_id, campaign.id, donation.id, "Margaret Okafor", APPROVED
    )
    return donation


async def _status(db: AsyncSession, donation: Donation) -> str:
    offered = await offered_donations(
        db, donation.organization_id, str(donation.campaign_id)
    )
    return review_status(*next(pair for pair in offered if pair[0].id == donation.id))


class TestANameGoesBackToReview:
    async def test_when_the_gift_moves_to_another_campaign(self, db_session, gift):
        other = await _campaign(db_session, gift.organization_id, "Station roof")
        await FundraisingService(db_session).update_donation(
            gift.id, gift.organization_id, {"campaign_id": other.id}
        )
        assert await _status(db_session, gift) == "pending"

    async def test_when_the_gift_is_marked_anonymous_and_unmarked(
        self, db_session, gift
    ):
        service = FundraisingService(db_session)
        for anonymous in (True, False):
            await service.update_donation(
                gift.id, gift.organization_id, {"is_anonymous": anonymous}
            )
        assert await _status(db_session, gift) == "pending"

    async def test_when_its_donor_is_marked_anonymous_and_unmarked(
        self, db_session, gift
    ):
        service = FundraisingService(db_session)
        for anonymous in (True, False):
            await service.update_donor(
                gift.donor_id, gift.organization_id, {"is_anonymous": anonymous}
            )
        assert await _status(db_session, gift) == "pending"

    async def test_not_when_something_else_about_it_changes(self, db_session, gift):
        service = FundraisingService(db_session)
        await service.update_donation(
            gift.id, gift.organization_id, {"notes": "Handed in at the open house"}
        )
        await service.update_donor(gift.donor_id, gift.organization_id, {"city": "FC"})
        assert await _status(db_session, gift) == APPROVED


class TestTheWebsitesCopy:
    async def test_a_second_view_reads_no_gifts(
        self, db_session, gift, store, monkeypatch
    ):
        read = (gift.organization_id, str(gift.campaign_id), "v1")
        assert await approved_names(db_session, *read) == ["Margaret Okafor"]

        async def no_read(*_args):
            raise AssertionError("the gifts were read again")

        monkeypatch.setattr(names, "offered_donations", no_read)
        assert await approved_names(db_session, *read) == ["Margaret Okafor"]

    async def test_a_discarded_copy_is_never_read_again(self, db_session, gift, store):
        read = (gift.organization_id, str(gift.campaign_id))
        before = await names_version()
        assert await approved_names(db_session, *read, before) == ["Margaret Okafor"]
        gift.is_anonymous = True
        await db_session.flush()
        await discard_cached_names()
        after = await names_version()
        assert await approved_names(db_session, *read, after) == []

    async def test_a_page_older_than_the_change_does_not_file_the_old_names(
        self, db_session, gift, store
    ):
        """The page read its version, then the name was withdrawn, then the
        page read the gifts as they stood when its transaction began."""
        read = (gift.organization_id, str(gift.campaign_id))
        page_version = await names_version()
        await discard_cached_names()
        assert await approved_names(db_session, *read, page_version) == [
            "Margaret Okafor"
        ]
        gift.is_anonymous = True
        await db_session.flush()
        assert await approved_names(db_session, *read, await names_version()) == []

    async def test_the_campaign_page_reads_its_version_before_the_database(
        self, monkeypatch
    ):
        steps: list[str] = []

        async def version() -> str:
            steps.append("version")
            return "v1"

        async def no_site(_db):
            steps.append("database")

        monkeypatch.setattr(site, "names_version", version)
        monkeypatch.setattr(site, "_site", no_site)
        await site.support_campaign(
            "new-engine", Request({"type": "http"}), cast(AsyncSession, None)
        )
        assert steps == ["version", "database"]

    async def test_a_committed_change_discards_the_copy(
        self, db_session, gift, monkeypatch
    ):
        discarded: list[bool] = []

        async def record() -> None:
            discarded.append(True)

        monkeypatch.setattr(names, "discard_cached_names", record)
        gift.notes = "Thanked by letter"
        await db_session.commit()
        for task in list(names._discard_tasks):
            await task
        assert discarded == [True]
