"""A campaign's public address can be changed until it is first listed (GF2-49)."""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from app.models.grant import CampaignStatus, FundraisingCampaign
from app.schemas.grant import CampaignResponse
from app.services.fundraising_service import FundraisingService
from tests.test_public_site_campaign_pages import NEW_CAMPAIGN, _member
from tests.test_public_site_fundraising import _department

pytestmark = pytest.mark.integration

LISTED = {"public_page_enabled": True, "status": "active"}


@pytest.fixture
async def campaigns(db_session):
    org_id = await _department(db_session)
    user_id = await _member(db_session, org_id)
    service = FundraisingService(db_session)

    async def create(**fields):
        return await service.create_campaign(
            org_id, {**NEW_CAMPAIGN, "start_date": date(2020, 1, 1), **fields}, user_id
        )

    async def update(campaign, **fields):
        return await service.update_campaign(campaign.id, org_id, fields, user_id)

    return create, update


async def test_a_draft_takes_a_new_address(campaigns, db_session):
    create, update = campaigns
    campaign = await create(name="Working title")

    changed = await update(campaign, public_slug=" Ladder-Truck ")

    assert changed.public_slug == "ladder-truck"
    assert CampaignResponse.model_validate(changed).public_address_fixed is False
    logged = await db_session.scalar(
        select(AuditLog.event_data)
        .where(AuditLog.event_type == "campaign_public_website_changed")
        .order_by(AuditLog.id.desc())
        .limit(1)
    )
    assert logged["changed"]["public_slug"] == {
        "from": "working-title",
        "to": "ladder-truck",
    }


async def test_the_edit_that_lists_it_can_still_name_it(campaigns):
    create, update = campaigns
    campaign = await create()

    changed = await update(campaign, public_slug="cameras", **LISTED)

    assert changed.public_slug == "cameras"
    assert changed.public_first_listed_at is not None


@pytest.mark.parametrize("taken_down", [{}, {"public_page_enabled": False}])
async def test_once_listed_it_stays(campaigns, taken_down):
    create, update = campaigns
    campaign = await create(**LISTED)
    await update(campaign, name="Renamed", **taken_down)

    with pytest.raises(ValueError, match="can no longer be changed"):
        await update(campaign, public_slug="cameras")

    assert campaign.public_slug == "thermal-camera-drive"
    # The form sends every field it owns; the same address is not a change.
    await update(campaign, public_slug="thermal-camera-drive")


async def test_a_start_date_arriving_lists_it_with_nothing_saved(campaigns, db_session):
    create, update = campaigns
    ahead = datetime.now(timezone.utc).date() + timedelta(days=30)
    campaign = await create(start_date=ahead, **LISTED)
    assert campaign.public_address_fixed is False
    campaign.start_date = date(2020, 1, 1)
    await db_session.flush()

    with pytest.raises(ValueError, match="can no longer be changed"):
        await update(campaign, public_slug="cameras", public_page_enabled=False)


@pytest.mark.parametrize("address", ["", None, "two  words", "-lead", "a/b", "é"])
async def test_what_is_not_an_address_is_refused(campaigns, address):
    create, update = campaigns
    campaign = await create()

    with pytest.raises(ValueError, match="lowercase letters"):
        await update(campaign, public_slug=address)


async def test_another_campaigns_address_is_refused_even_a_deleted_one(
    campaigns, db_session
):
    create, update = campaigns
    gone = await create(name="Gone")
    gone.active = False
    campaign = await create()
    await db_session.flush()

    with pytest.raises(ValueError, match="already has that web address"):
        await update(campaign, public_slug="gone")


@pytest.mark.unit
def test_a_campaign_not_yet_marked_active_or_started_is_free():
    def campaign(**fields):
        values = {
            "id": str(uuid.uuid4()),
            "public_page_enabled": True,
            "status": CampaignStatus.ACTIVE,
            "start_date": date(2020, 1, 1),
            **fields,
        }
        return FundraisingCampaign(**values).public_address_fixed

    assert campaign() is True
    assert campaign(public_page_enabled=False) is False
    assert campaign(status=CampaignStatus.DRAFT) is False
    assert campaign(start_date=date(2999, 1, 1)) is False
