"""A page for each fundraising campaign on the public website
(``/support/<public_slug>``).

Pinned:

* a campaign's address is cut from its name once, and a rename keeps it;
* the page is served under exactly the rule that lists the campaign on the
  Support page, and is the website's Not Found otherwise;
* approved donor names are printed on the campaign's page and no longer on
  the Support page (owner decision, 2026-12-09);
* the migration gives every campaign already there an address, and two with
  one name get different ones.
"""

import importlib.util
import re
import uuid
from datetime import date
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
import sqlalchemy as sa

from app.api.public import site
from app.core.config import settings
from app.models.grant import CAMPAIGN_SLUG_MAX_LENGTH, CampaignStatus
from app.models.user import User
from app.schemas.grant import CampaignCreate, CampaignResponse, CampaignUpdate
from app.services.fundraising_service import FundraisingService
from app.services.public_site_fundraising import (
    campaign_slug,
    free_campaign_slug,
    goal_view,
    is_campaign_slug,
)
from tests.test_public_site_donors import _approve, _gift, _run
from tests.test_public_site_fundraising import (
    ALL_FIGURES,
    MODULE_ON,
    _campaign,
    _campaign_page,
    _department,
    _made,
    _no_cached_logo,
    _request,
    _support,
    _text,
)

__all__ = ["_no_cached_logo"]

ADDRESS = "https://www.fcvfd.example"

NEW_CAMPAIGN: dict[str, Any] = {
    "name": "Thermal Camera Drive",
    "campaign_type": "equipment",
    "goal_amount": Decimal("25000"),
    "start_date": date(2026, 10, 1),
}


async def _member(db, org_id: str) -> str:
    name = f"treasurer-{uuid.uuid4().hex[:8]}"
    user = User(
        organization_id=org_id,
        username=name,
        first_name="Tess",
        last_name="Park",
        email=f"{name}@example.com",
    )
    db.add(user)
    await db.flush()
    return str(user.id)


@pytest.mark.unit
class TestACampaignsAddress:
    @pytest.mark.parametrize(
        ("name", "slug"),
        [
            ("A New Engine!", "a-new-engine"),
            ("  Café  Night — 2026 ", "cafe-night-2026"),
            ("---", "campaign"),
            ("日本語", "campaign"),
            ("A" * 300, "a" * 92),
        ],
    )
    def test_a_name_becomes_an_address(self, name, slug):
        assert campaign_slug(name) == slug
        assert is_campaign_slug(slug)

    @pytest.mark.parametrize(
        "value",
        ["", "New-Engine", "new engine", "../etc", "feed.xml", "a" * 101],
    )
    def test_anything_else_is_not_an_address(self, value):
        assert not is_campaign_slug(value)

    def test_the_address_fits_its_column_with_room_for_a_number(self):
        assert len(campaign_slug("a" * 300)) + len("-999999") < CAMPAIGN_SLUG_MAX_LENGTH

    def test_the_view_names_the_page(self):
        assert goal_view(_made(public_slug="a-new-engine"))["path"] == (
            "/support/a-new-engine"
        )

    def test_a_campaign_with_no_address_names_no_page(self):
        assert goal_view(_made())["path"] is None

    def test_the_address_is_reported_and_not_chosen_on_creation(self):
        assert "public_slug" in CampaignResponse.model_fields
        assert "public_slug" not in CampaignCreate.model_fields
        # Until the campaign is first listed: test_campaign_public_address_change.
        assert "public_slug" in CampaignUpdate.model_fields


@pytest.mark.integration
class TestAnAddressIsGivenOnceAndKept:
    async def test_a_new_campaign_is_given_one_from_its_name(self, db_session):
        org_id = await _department(db_session)
        user_id = await _member(db_session, org_id)
        campaign = await FundraisingService(db_session).create_campaign(
            org_id, dict(NEW_CAMPAIGN), user_id
        )
        assert campaign.public_slug == "thermal-camera-drive"

    async def test_a_second_of_the_same_name_takes_a_number(self, db_session):
        org_id = await _department(db_session)
        user_id = await _member(db_session, org_id)
        service = FundraisingService(db_session)
        await service.create_campaign(org_id, dict(NEW_CAMPAIGN), user_id)
        second = await service.create_campaign(org_id, dict(NEW_CAMPAIGN), user_id)
        third = await service.create_campaign(org_id, dict(NEW_CAMPAIGN), user_id)
        assert second.public_slug == "thermal-camera-drive-2"
        assert third.public_slug == "thermal-camera-drive-3"

    async def test_a_deleted_campaign_keeps_its_address(self, db_session):
        """So a link to it can never come to show a different campaign."""
        org_id = await _department(db_session)
        await _campaign(db_session, org_id, active=False)
        assert await free_campaign_slug(db_session, org_id, "A new engine") == (
            "a-new-engine-2"
        )

    async def test_renaming_does_not_move_it(self, db_session):
        org_id = await _department(db_session)
        user_id = await _member(db_session, org_id)
        service = FundraisingService(db_session)
        campaign = await service.create_campaign(org_id, dict(NEW_CAMPAIGN), user_id)
        await service.update_campaign(
            campaign.id, org_id, {"name": "Thermal Imaging Fund"}, user_id
        )
        assert campaign.name == "Thermal Imaging Fund"
        assert campaign.public_slug == "thermal-camera-drive"


@pytest.mark.integration
class TestTheCampaignsPage:
    async def test_it_says_what_the_campaign_chose_to_say(self, db_session):
        org_id = await _department(
            db_session, public_url=ADDRESS, paypal_url="https://paypal.me/x"
        )
        await _campaign(db_session, org_id, **ALL_FIGURES)
        body = await _campaign_page(db_session)
        assert "<h1>A new engine</h1>" in body
        assert "<title>A new engine | Falls Church VFD</title>" in body
        assert "<p>Engine 2 is thirty years old.</p>" in body
        assert "<p>Help us replace it.</p>" in body
        assert "<strong>$18,400</strong> raised of $25,000" in body
        assert 'value="73"' in body
        assert f'<link rel="canonical" href="{ADDRESS}/support/a-new-engine">' in body
        assert 'href="https://paypal.me/x"' in body
        assert 'href="/public-site/support">All the ways to support us</a>' in body

    async def test_no_figure_is_shown_until_it_is_chosen(self, db_session):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id)
        body = await _campaign_page(db_session)
        assert "$" not in body
        assert "<progress" not in body

    async def test_what_a_department_types_arrives_as_text(self, db_session):
        org_id = await _department(db_session)
        await _campaign(
            db_session,
            org_id,
            name="<b>Engine</b>",
            description="<script>alert(1)</script>",
            public_slug="engine",
        )
        body = await _campaign_page(db_session, "engine")
        assert "<b>Engine</b>" not in body
        assert "<script>alert(1)</script>" not in body
        assert "&lt;b&gt;Engine&lt;/b&gt;" in body

    async def test_approved_names_are_on_this_page_only(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id, public_donor_display="names")
        gift = await _gift(db_session, org_id, campaign.id)
        await _approve(db_session, org_id, gift, "Margaret Okafor")
        page = await _campaign_page(db_session)
        assert "With thanks to" in page
        assert "<li>Margaret Okafor</li>" in page
        support = await _support(db_session)
        assert "Okafor" not in support
        assert "With thanks to" not in support
        assert (
            '<a class="more" href="/public-site/support/a-new-engine">'
            "More about A new engine</a>" in support
        )

    async def test_another_campaigns_names_are_not_on_it(self, db_session):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id, public_donor_display="names")
        other = await _campaign(
            db_session, org_id, name="Memorial garden", public_donor_display="names"
        )
        gift = await _gift(db_session, org_id, other.id)
        await _approve(db_session, org_id, gift, "Margaret Okafor")
        assert "Okafor" not in await _campaign_page(db_session)
        assert "Okafor" in await _campaign_page(db_session, "memorial-garden")


@pytest.mark.integration
class TestThePageFollowsTheSupportPagesRule:
    @pytest.mark.parametrize(
        "campaign",
        [
            {"public_page_enabled": False},
            {"status": CampaignStatus.DRAFT},
            {"status": CampaignStatus.COMPLETED},
            {"active": False},
        ],
        ids=["not marked for the website", "draft", "completed", "deleted"],
    )
    async def test_a_campaign_that_is_not_listed_has_no_page(
        self, db_session, campaign
    ):
        org_id = await _department(db_session, public_url=ADDRESS)
        await _campaign(db_session, org_id, **campaign)
        response = await site.support_campaign("a-new-engine", _request(), db_session)
        assert response.status_code == 404
        assert "A new engine" not in _text(response)
        assert "a-new-engine" not in _text(await site.sitemap(db_session))

    @pytest.mark.parametrize(
        "website",
        [{"show_support": False}, {"show_fundraising": False}],
        ids=["support page off", "fundraising switch off"],
    )
    async def test_a_switch_off_takes_every_page_with_it(self, db_session, website):
        org_id = await _department(db_session, public_url=ADDRESS, **website)
        await _campaign(db_session, org_id)
        response = await site.support_campaign("a-new-engine", _request(), db_session)
        assert response.status_code == 404
        assert "A new engine" not in _text(response)
        assert "a-new-engine" not in _text(await site.sitemap(db_session))

    async def test_the_module_off_takes_every_page_with_it(self, db_session):
        modules = {"modules": {**MODULE_ON["modules"], "grants": False}}
        org_id = await _department(db_session, modules)
        await _campaign(db_session, org_id)
        response = await site.support_campaign("a-new-engine", _request(), db_session)
        assert response.status_code == 404

    async def test_the_website_off_names_nobody(self, db_session):
        org_id = await _department(db_session, enabled=False)
        await _campaign(db_session, org_id)
        response = await site.support_campaign("a-new-engine", _request(), db_session)
        assert response.status_code == 404
        assert "Falls Church" not in _text(response)

    @pytest.mark.parametrize("slug", ["no-such-campaign", "A-New-Engine", "a" * 300])
    async def test_an_address_that_is_no_campaigns_is_not_found(self, db_session, slug):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id)
        response = await site.support_campaign(slug, _request(), db_session)
        assert response.status_code == 404

    async def test_another_departments_campaign_is_not_served(self, db_session):
        """Two departments means no website at all; the query is still scoped,
        so this holds even if that safeguard were ever relaxed."""
        from app.services.public_site_fundraising import website_goal

        org_id = await _department(db_session)
        await _campaign(db_session, org_id)
        found = await website_goal(
            db_session, str(uuid.uuid4()), frozenset({"grants"}), "a-new-engine"
        )
        assert found is None

    async def test_the_sitemap_names_each_listed_campaign(self, db_session):
        org_id = await _department(db_session, public_url=ADDRESS)
        await _campaign(db_session, org_id)
        await _campaign(
            db_session, org_id, name="Old drive", status=CampaignStatus.COMPLETED
        )
        locations = re.findall(
            r"<loc>([^<]+)</loc>", _text(await site.sitemap(db_session))
        )
        assert f"{ADDRESS}/support/a-new-engine" in locations
        assert f"{ADDRESS}/support/old-drive" not in locations


@pytest.mark.integration
class TestMoreCampaignsThanTheSupportPageLists:
    async def test_one_past_the_list_still_has_its_page_and_sitemap_entry(
        self, db_session, monkeypatch
    ):
        from app.services import public_site_fundraising as fundraising

        monkeypatch.setattr(fundraising, "MAX_GOALS", 2)
        org_id = await _department(db_session, public_url=ADDRESS)
        for number, month in ((1, 3), (2, 4), (3, 5)):
            await _campaign(
                db_session,
                org_id,
                name=f"Drive {number}",
                end_date=date(2027, month, 1),
            )
        support = await _support(db_session)
        assert "Drive 2" in support
        assert "Drive 3" not in support
        assert "<h1>Drive 3</h1>" in await _campaign_page(db_session, "drive-3")
        locations = re.findall(
            r"<loc>([^<]+)</loc>", _text(await site.sitemap(db_session))
        )
        assert f"{ADDRESS}/support/drive-3" in locations


def _migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    path = next(versions.glob("*_45cdfe858df7_*.py"))
    spec = importlib.util.spec_from_file_location("_campaign_public_slug", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def scratch(monkeypatch):
    migration = _migration()
    table = f"t{uuid.uuid4().hex[:6]}_{migration.CAMPAIGNS}"
    monkeypatch.setattr(migration, "CAMPAIGNS", table)
    monkeypatch.setattr(migration, "CONSTRAINT", f"uq_{table}")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY, "
            "organization_id VARCHAR(36) NOT NULL, name VARCHAR(255) NOT NULL, "
            "created_at DATETIME NOT NULL) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"INSERT INTO {table} VALUES "
            "('c1', 'org-a', 'Engine Fund', '2026-03-01 00:00:00'), "
            "('c2', 'org-a', 'Engine fund!', '2026-01-01 00:00:00'), "
            "('c3', 'org-b', 'Engine Fund', '2026-02-01 00:00:00'), "
            "('c4', 'org-a', '消防車', '2026-04-01 00:00:00')"
        )
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine, table=table, migration=migration)
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{table}`")
            conn.commit()
        engine.dispose()


def _slugs(scratch) -> dict[str, Any]:
    with scratch.engine.connect() as conn:
        rows = conn.exec_driver_sql(f"SELECT id, public_slug FROM {scratch.table}")
        return {row[0]: row[1] for row in rows}


@pytest.mark.integration
class TestTheMigration:
    def test_it_cuts_addresses_as_the_application_does(self, scratch):
        for name in ("A New Engine!", "  Café  Night — 2026 ", "---", "A" * 300):
            assert scratch.migration._slug(name) == campaign_slug(name)
        assert scratch.migration.LENGTH == CAMPAIGN_SLUG_MAX_LENGTH

    def test_campaigns_already_there_each_get_an_address(self, scratch):
        """The older of two with one name keeps the plain address; another
        department's is its own matter."""
        _run(scratch.engine, scratch.migration.upgrade)
        assert _slugs(scratch) == {
            "c1": "engine-fund-2",
            "c2": "engine-fund",
            "c3": "engine-fund",
            "c4": "campaign",
        }

    def test_two_in_one_department_cannot_then_share_one(self, scratch):
        _run(scratch.engine, scratch.migration.upgrade)
        with scratch.engine.connect() as conn:
            with pytest.raises(sa.exc.IntegrityError):
                conn.exec_driver_sql(
                    f"UPDATE {scratch.table} SET public_slug = 'engine-fund' "
                    "WHERE id = 'c1'"
                )

    def test_run_again_it_changes_no_address(self, scratch):
        _run(scratch.engine, scratch.migration.upgrade)
        with scratch.engine.connect() as conn:
            conn.exec_driver_sql(
                f"UPDATE {scratch.table} SET name = 'Renamed' WHERE id = 'c2'"
            )
            conn.exec_driver_sql(
                f"INSERT INTO {scratch.table} (id, organization_id, name, created_at)"
                " VALUES ('c5', 'org-a', 'Engine Fund', '2026-05-01 00:00:00')"
            )
            conn.commit()
        _run(scratch.engine, scratch.migration.upgrade)
        slugs = _slugs(scratch)
        assert slugs["c2"] == "engine-fund"
        assert slugs["c1"] == "engine-fund-2"
        assert slugs["c5"] == "engine-fund-3"

    def test_it_runs_back_down_twice_and_leaves_the_rows(self, scratch):
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.downgrade)
        _run(scratch.engine, scratch.migration.downgrade)
        with scratch.engine.connect() as conn:
            rows = conn.exec_driver_sql(f"SELECT * FROM {scratch.table} ORDER BY id")
            assert [tuple(row)[:3] for row in rows] == [
                ("c1", "org-a", "Engine Fund"),
                ("c2", "org-a", "Engine fund!"),
                ("c3", "org-b", "Engine Fund"),
                ("c4", "org-a", "消防車"),
            ]
            assert len(rows.keys()) == 4

    def test_a_database_without_the_table_is_left_alone(self, scratch):
        with scratch.engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE `{scratch.table}`")
            conn.commit()
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.downgrade)
