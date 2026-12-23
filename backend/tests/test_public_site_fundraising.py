"""Fundraising goals on the public website's Support page.

Pinned:

* a campaign is listed only while the website's fundraising switch is on, the
  Fundraising module is on, the campaign is marked for the public website,
  *and* it is Active. No one of them is enough;
* each money figure is a separate choice on the campaign and none is shown
  until it is chosen: a campaign marked for the website shows its name and
  description and nothing else;
* the amount raised is the campaign's own total, the one the treasurer sees;
* a campaign with no goal has no bar, and the bar never reads past full;
* nothing about a donor reaches the page;
* the migration leaves the campaigns already there with every figure off.
"""

import importlib.util
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from starlette.requests import Request

from app.api.public import site
from app.api.v1.endpoints import public_site as endpoints
from app.core.config import settings
from app.models.grant import (
    CampaignStatus,
    CampaignType,
    Donation,
    FundraisingCampaign,
    PaymentMethod,
    PaymentStatus,
)
from app.models.public_site import PublicSiteSettings
from app.models.user import Organization
from app.services import branding_service
from app.services.fundraising_service import FundraisingService
from app.services.public_site_fundraising import (
    campaign_slug,
    goal_view,
    website_goal,
    website_goal_paths,
    website_goals,
)
from app.utils.org_timezone import resolve_org_today

MODULE_ON = {"modules": {"_user_configured": True, "grants": True}}
MODULE_OFF = {"modules": {"_user_configured": True, "grants": False}}

ALL_FIGURES = {
    "public_show_goal": True,
    "public_show_raised": True,
    "public_show_progress": True,
}


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": [],
            "query_string": b"",
        }
    )


def _text(response) -> str:
    return response.body.decode("utf-8")


@pytest.fixture(autouse=True)
def _no_cached_logo():
    branding_service.reset_branding_cache()
    yield
    branding_service.reset_branding_cache()


async def _department(db, modules: dict[str, Any] = MODULE_ON, **website: Any) -> str:
    org = Organization(name="Falls Church VFD", slug="fcvfd", settings=modules)
    db.add(org)
    await db.flush()
    values = {
        "enabled": True,
        "show_support": True,
        "show_fundraising": True,
        **website,
    }
    db.add(PublicSiteSettings(organization_id=str(org.id), **values))
    await db.flush()
    return str(org.id)


async def _campaign(db, org_id: str, **fields: Any) -> FundraisingCampaign:
    values: dict[str, Any] = {
        "name": "A new engine",
        "description": "Engine 2 is thirty years old.\n\nHelp us replace it.",
        "campaign_type": CampaignType.EQUIPMENT,
        "goal_amount": Decimal("25000.00"),
        "current_amount": Decimal("18400.00"),
        "start_date": date(2026, 1, 1),
        "status": CampaignStatus.ACTIVE,
        "public_page_enabled": True,
        **fields,
    }
    values.setdefault("public_slug", campaign_slug(values["name"]))
    campaign = FundraisingCampaign(organization_id=org_id, **values)
    db.add(campaign)
    await db.flush()
    return campaign


async def _support(db) -> str:
    response = await site.support(_request(), db)
    assert response.status_code == 200
    return _text(response)


async def _campaign_page(db, slug: str = "a-new-engine") -> str:
    response = await site.support_campaign(slug, _request(), db)
    assert response.status_code == 200
    return _text(response)


def _made(**fields: Any) -> FundraisingCampaign:
    values: dict[str, Any] = {
        "name": "A new engine",
        "goal_amount": Decimal("25000"),
        "current_amount": Decimal("18400"),
        "public_show_goal": False,
        "public_show_raised": False,
        "public_show_progress": False,
        **fields,
    }
    return FundraisingCampaign(**values)


@pytest.mark.unit
class TestWhatOneCampaignSays:
    def test_no_figure_is_shown_until_it_is_chosen(self):
        view = goal_view(_made(description="For Engine 2."))
        assert view == {
            "name": "A new engine",
            "path": None,
            "description": ["For Engine 2."],
            "goal": None,
            "raised": None,
            "percent": None,
            "bar": None,
            "gift_count": None,
            "donor_names": [],
        }

    @pytest.mark.parametrize(
        ("chosen", "shown"),
        [
            ("public_show_goal", {"goal": "$25,000"}),
            ("public_show_raised", {"raised": "$18,400"}),
            # The share alone would give a hidden goal away beside the raised
            # amount, so it waits for the goal.
            ("public_show_progress", {}),
        ],
    )
    def test_each_choice_shows_its_own_figure_and_no_other(self, chosen, shown):
        view = goal_view(_made(**{chosen: True}))
        figures = {key: view[key] for key in ("goal", "raised", "percent", "bar")}
        assert figures == {
            "goal": None,
            "raised": None,
            "percent": None,
            "bar": None,
            **shown,
        }

    def test_cents_are_written_only_where_there_are_some(self):
        view = goal_view(_made(current_amount=Decimal("18400.50"), **ALL_FIGURES))
        assert (view["raised"], view["goal"]) == ("$18,400.50", "$25,000")

    def test_the_share_is_rounded_down_so_full_means_met(self):
        view = goal_view(_made(current_amount=Decimal("24999.99"), **ALL_FIGURES))
        assert (view["percent"], view["bar"]) == (99, 99)

    def test_past_the_goal_the_bar_is_full_and_the_share_is_the_true_one(self):
        view = goal_view(_made(current_amount=Decimal("30000"), **ALL_FIGURES))
        assert (view["percent"], view["bar"]) == (120, 100)

    def test_a_campaign_with_no_goal_has_no_goal_line_and_no_bar(self):
        view = goal_view(_made(goal_amount=Decimal("0"), **ALL_FIGURES))
        assert (view["goal"], view["percent"], view["bar"]) == (None, None, None)
        assert view["raised"] == "$18,400"


@pytest.mark.integration
class TestFourThingsMustAllBeOn:
    async def test_all_four_on_lists_the_campaign(self, db_session):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id, **ALL_FIGURES)
        body = await _support(db_session)
        assert "What we are raising for" in body
        assert (
            '<h3><a href="/public-site/support/a-new-engine">A new engine</a></h3>'
            in body
        )
        assert "<strong>$18,400</strong> raised of $25,000" in body
        assert 'max="100" value="73"' in body
        assert "73% of the goal" in body
        assert "<p>Engine 2 is thirty years old.</p>" in body

    async def test_the_websites_switch_off_lists_nothing(self, db_session):
        org_id = await _department(db_session, show_fundraising=False)
        await _campaign(db_session, org_id, **ALL_FIGURES)
        assert "A new engine" not in await _support(db_session)

    async def test_the_module_off_lists_nothing(self, db_session):
        org_id = await _department(db_session, modules=MODULE_OFF)
        await _campaign(db_session, org_id, **ALL_FIGURES)
        assert "A new engine" not in await _support(db_session)

    async def test_a_campaign_not_marked_for_the_website_is_not_listed(
        self, db_session
    ):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id, public_page_enabled=False, **ALL_FIGURES)
        assert "A new engine" not in await _support(db_session)

    @pytest.mark.parametrize(
        "status",
        [
            CampaignStatus.DRAFT,
            CampaignStatus.PAUSED,
            CampaignStatus.COMPLETED,
            CampaignStatus.CANCELLED,
        ],
    )
    async def test_only_an_active_campaign_is_listed(self, db_session, status):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id, status=status, **ALL_FIGURES)
        assert "A new engine" not in await _support(db_session)

    @pytest.mark.parametrize(
        ("starts_in", "ends_in", "listed"),
        [
            (0, 0, True),
            (-30, None, True),
            (-30, -1, False),
            (1, 30, False),
        ],
        ids=["its only day", "no end date", "ended yesterday", "starts tomorrow"],
    )
    async def test_a_campaign_is_listed_only_within_its_dates(
        self, db_session, starts_in, ends_in, listed
    ):
        org_id = await _department(db_session)
        today = await resolve_org_today(db_session, org_id)
        await _campaign(
            db_session,
            org_id,
            start_date=today + timedelta(days=starts_in),
            end_date=None if ends_in is None else today + timedelta(days=ends_in),
        )
        goals = await website_goals(db_session, org_id, frozenset({"grants"}))
        assert bool(goals) is listed
        page = await website_goal(
            db_session, org_id, frozenset({"grants"}), "a-new-engine"
        )
        assert (page is not None) is listed
        paths = await website_goal_paths(db_session, org_id, frozenset({"grants"}))
        assert bool(paths) is listed

    async def test_a_deleted_campaign_is_not_listed(self, db_session):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id, active=False, **ALL_FIGURES)
        assert "A new engine" not in await _support(db_session)

    async def test_the_support_page_off_serves_no_goals_anywhere(self, db_session):
        org_id = await _department(db_session, show_support=False)
        await _campaign(db_session, org_id, **ALL_FIGURES)
        assert (await site.support(_request(), db_session)).status_code == 404
        assert "A new engine" not in _text(await site.home(_request(), db_session))


@pytest.mark.integration
class TestWhatThePagePrints:
    async def test_a_marked_campaign_with_nothing_chosen_shows_no_money(
        self, db_session
    ):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id)
        body = await _support(db_session)
        assert (
            '<h3><a href="/public-site/support/a-new-engine">A new engine</a></h3>'
            in body
        )
        assert "$" not in body
        assert "<progress" not in body
        assert "% of the goal" not in body

    async def test_the_goal_alone(self, db_session):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id, public_show_goal=True)
        body = await _support(db_session)
        assert "Goal: <strong>$25,000</strong>" in body
        assert "18,400" not in body
        assert "<progress" not in body

    async def test_the_share_is_not_shown_while_the_goal_is_hidden(self, db_session):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id, public_show_progress=True)
        body = await _support(db_session)
        assert "of the goal" not in body
        assert "<progress" not in body
        assert "$" not in body

    async def test_a_name_and_description_are_escaped(self, db_session):
        org_id = await _department(db_session)
        await _campaign(
            db_session,
            org_id,
            name="<script>alert(1)</script>",
            description="<img src=x onerror=alert(2)>",
        )
        body = await _support(db_session)
        assert "<script>alert(1)</script>" not in body
        assert "&lt;script&gt;alert(1)&lt;/script&gt;" in body
        assert "<img src=x" not in body

    async def test_the_amount_is_the_campaigns_own_total_and_no_donor_is_named(
        self, db_session
    ):
        org_id = await _department(db_session)
        campaign = await _campaign(
            db_session, org_id, current_amount=Decimal("0"), **ALL_FIGURES
        )
        for amount, state in (
            ("500.00", PaymentStatus.COMPLETED),
            ("250.00", PaymentStatus.COMPLETED),
            ("9000.00", PaymentStatus.PENDING),
        ):
            db_session.add(
                Donation(
                    organization_id=org_id,
                    campaign_id=campaign.id,
                    amount=Decimal(amount),
                    donation_date=datetime.now(timezone.utc),
                    payment_method=PaymentMethod.CHECK,
                    payment_status=state,
                    donor_name="Margaret Okafor",
                    dedication_name="In memory of Tom Brennan",
                )
            )
        await db_session.flush()
        await FundraisingService(db_session)._update_campaign_total(campaign.id, org_id)
        await db_session.flush()
        body = await _support(db_session)
        assert "<strong>$750</strong> raised of $25,000" in body
        assert "Okafor" not in body
        assert "Brennan" not in body

    async def test_with_goals_and_nothing_else_the_placeholder_is_not_shown(
        self, db_session
    ):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id)
        body = await _support(db_session)
        assert "will be posted here soon" not in body

    async def test_campaigns_are_listed_soonest_to_end_first(self, db_session):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id, name="Open ended")
        await _campaign(db_session, org_id, name="Ends June", end_date=date(2027, 6, 1))
        await _campaign(
            db_session, org_id, name="Ends March", end_date=date(2027, 3, 1)
        )
        names = [
            goal["name"]
            for goal in await website_goals(db_session, org_id, frozenset({"grants"}))
        ]
        assert names == ["Ends March", "Ends June", "Open ended"]

    async def test_another_departments_campaign_is_never_read(self, db_session):
        org_id = await _department(db_session)
        other = Organization(name="Elsewhere FD", slug="elsewhere")
        db_session.add(other)
        await db_session.flush()
        await _campaign(db_session, str(other.id), name="Theirs", **ALL_FIGURES)
        goals = await website_goals(db_session, org_id, frozenset({"grants"}))
        assert goals == []


@pytest.mark.integration
class TestTheSettingsScreenIsToldWhetherThereIsAnythingToList:
    async def _view(self, db, org_id):
        row = (
            await db.execute(
                sa.select(PublicSiteSettings).where(
                    PublicSiteSettings.organization_id == org_id
                )
            )
        ).scalar_one()
        return await endpoints._view(db, org_id, row)

    async def test_no_marked_campaign_means_nothing_to_list(self, db_session):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id, public_page_enabled=False)
        view = await self._view(db_session, org_id)
        assert (view.show_fundraising, view.fundraising_goals_public) == (True, False)

    async def test_a_marked_active_campaign_is_something_to_list(self, db_session):
        org_id = await _department(db_session, show_fundraising=False)
        await _campaign(db_session, org_id)
        view = await self._view(db_session, org_id)
        assert (view.show_fundraising, view.fundraising_goals_public) == (False, True)

    async def test_the_module_off_means_nothing_to_list(self, db_session):
        org_id = await _department(db_session, modules=MODULE_OFF)
        await _campaign(db_session, org_id)
        view = await self._view(db_session, org_id)
        assert view.fundraising_goals_public is False


def _migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    path = next(versions.glob("*_b6e2f8a4d1c7_*.py"))
    spec = importlib.util.spec_from_file_location("_campaign_public_figures", path)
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
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY, "
            "name VARCHAR(255) NOT NULL, "
            "public_page_enabled BOOLEAN NOT NULL DEFAULT 0) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"INSERT INTO {table} VALUES ('c1', 'Engine fund', 1), "
            "('c2', 'Memorial', 0)"
        )
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine, table=table, migration=migration)
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{table}`")
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _rows(scratch, columns: str) -> list[tuple]:
    with scratch.engine.connect() as conn:
        return [
            tuple(row)
            for row in conn.exec_driver_sql(
                f"SELECT {columns} FROM {scratch.table} ORDER BY id"
            )
        ]


@pytest.mark.integration
class TestTheCampaignMigration:
    def test_the_columns_it_adds_are_the_models(self, scratch):
        _run(scratch.engine, scratch.migration.upgrade)
        columns = {c.name for c in FundraisingCampaign.__table__.columns}
        assert set(scratch.migration.SWITCHES) <= columns

    def test_campaigns_already_there_keep_their_values_and_show_no_figure(
        self, scratch
    ):
        _run(scratch.engine, scratch.migration.upgrade)
        switches = ", ".join(scratch.migration.SWITCHES)
        assert _rows(scratch, f"name, public_page_enabled, {switches}") == [
            ("Engine fund", 1, 0, 0, 0),
            ("Memorial", 0, 0, 0, 0),
        ]

    def test_it_runs_twice_and_back_down_twice(self, scratch):
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.downgrade)
        _run(scratch.engine, scratch.migration.downgrade)
        assert _rows(scratch, "*") == [("c1", "Engine fund", 1), ("c2", "Memorial", 0)]

    def test_a_database_without_the_table_is_left_alone(self, scratch):
        with scratch.engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE `{scratch.table}`")
            conn.commit()
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.downgrade)
