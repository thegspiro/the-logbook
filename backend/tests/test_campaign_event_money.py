"""A fundraising event's money counts toward its campaign.

Owner decision, 2026-12-26: an event linked to a campaign adds what it made,
less its expenses, to the campaign's raised total. The rule is stated once, in
``app/services/campaign_money.py``, and every figure that says how much a
campaign has raised reads it: the campaign's own total, the dashboard's
campaign progress and a restricted fund's received.
"""

import asyncio
import importlib.util
import uuid
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from types import ModuleType
from unittest.mock import patch

import pytest
from sqlalchemy import delete, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.database import database_manager
from app.models.grant import (
    Donation,
    FundraisingCampaign,
    FundraisingEvent,
    PaymentStatus,
)
from app.models.user import Organization, User
from app.services.dashboard_widget_service import DashboardWidgetService
from app.services.fundraising_service import FundraisingService
from app.services.restricted_funds import fund_balances
from app.services.zeffy_sync_service import ZeffySyncService
from tests.audit_cleanup import discard_committed_audit_rows

pytestmark = pytest.mark.integration

WHEN = datetime(2026, 10, 3, 14, 0, tzinfo=timezone.utc)
MIGRATION = "20261226_0730_4d1f8a6b93ce_campaign_totals_count_event_money.py"


async def _org(db: AsyncSession) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Breakfast VFD",
        slug=f"breakfast-{uuid.uuid4().hex[:8]}",
        timezone="America/New_York",
    )
    db.add(org)
    await db.flush()
    return org


class Books:
    """One department's fundraising, driven through the service."""

    def __init__(self, db: AsyncSession, org_id: str, user_id: str) -> None:
        self.db, self.org_id, self.user_id = db, org_id, user_id
        self.service = FundraisingService(db)

    async def campaign(self, name: str = "Rescue Tools", **extra) -> str:
        made = await self.service.create_campaign(
            self.org_id,
            {
                "name": name,
                "campaign_type": "equipment",
                "status": "active",
                "goal_amount": Decimal("10000"),
                "start_date": date(2026, 1, 1),
                **extra,
            },
            self.user_id,
        )
        return str(made.id)

    async def event(self, campaign_id: str | uuid.UUID | None, **extra) -> str:
        made = await self.service.create_fundraising_event(
            self.org_id,
            {
                "name": "Pancake breakfast",
                "event_type": "other",
                "event_date": WHEN,
                "campaign_id": campaign_id,
                **extra,
            },
            self.user_id,
        )
        return str(made.id)

    async def results(self, event_id: str, raised: str, spent: str) -> None:
        await self.update(
            event_id, actual_revenue=Decimal(raised), expenses=Decimal(spent)
        )

    async def update(self, event_id: str, **data) -> None:
        assert await self.service.update_fundraising_event(event_id, self.org_id, data)

    async def gift(
        self, campaign_id: str | uuid.UUID, amount: str, on: datetime = WHEN, **extra
    ) -> None:
        await self.service.create_donation(
            self.org_id,
            {
                "campaign_id": campaign_id,
                "amount": Decimal(amount),
                "donation_date": on,
                "payment_method": "cash",
                "payment_status": PaymentStatus.COMPLETED,
                **extra,
            },
            self.user_id,
        )

    async def raised(self, campaign_id: str) -> Decimal:
        await self.db.flush()
        total = await self.db.scalar(
            text("SELECT current_amount FROM fundraising_campaigns WHERE id = :id"),
            {"id": campaign_id},
        )
        return Decimal(total)


async def _books(db: AsyncSession) -> Books:
    org = await _org(db)
    name = f"tess-{uuid.uuid4().hex[:8]}"
    user = User(
        organization_id=org.id,
        username=name,
        first_name="Tess",
        last_name="Park",
        email=f"{name}@example.com",
    )
    db.add(user)
    await db.flush()
    return Books(db, str(org.id), str(user.id))


@pytest.fixture
async def books(db_session: AsyncSession) -> Books:
    return await _books(db_session)


class TestTheCampaignTotal:
    async def test_an_events_net_is_added_to_the_gifts(self, books):
        campaign = await books.campaign()
        await books.gift(campaign, "200")
        event = await books.event(campaign)
        await books.results(event, "4150", "650")
        assert await books.raised(campaign) == Decimal("3700.00")

        # And a gift recorded afterwards does not take it back off.
        await books.gift(campaign, "100")
        assert await books.raised(campaign) == Decimal("3800.00")

    async def test_an_event_that_lost_money_takes_nothing_from_the_gifts(self, books):
        campaign = await books.campaign()
        await books.gift(campaign, "200")
        lost = await books.event(campaign)
        await books.results(lost, "100", "450")
        made = await books.event(campaign)
        await books.results(made, "300", "0")
        assert await books.raised(campaign) == Decimal("500.00")

    async def test_moving_an_event_moves_its_money(self, books):
        first, second = await books.campaign("A"), await books.campaign("B")
        event = await books.event(first)
        await books.results(event, "1000", "0")

        await books.update(event, campaign_id=second)
        assert (await books.raised(first), await books.raised(second)) == (0, 1000)

        await books.update(event, campaign_id=None)
        assert await books.raised(second) == 0

    async def test_ids_as_the_api_sends_them(self, books):
        campaign = await books.campaign()
        event = await books.event(uuid.UUID(campaign))
        await books.results(event, "300", "0")
        donor = await books.service.create_donor(
            books.org_id, {"first_name": "Ann", "last_name": "Lee"}
        )
        await books.gift(uuid.UUID(campaign), "200", donor_id=uuid.UUID(donor.id))
        assert await books.raised(campaign) == 500
        await books.db.refresh(donor)
        assert donor.total_donated == 200

    async def test_an_edit_that_moves_no_money_leaves_the_total(self, books):
        campaign = await books.campaign()
        event = await books.event(campaign)
        await books.results(event, "1000", "0")
        await books.update(event, name="Fall breakfast")
        assert await books.raised(campaign) == 1000


class TestEveryFigureAgrees:
    async def test_the_dashboard_progress_counts_it_on_the_events_day(self, books):
        today = datetime.now(timezone.utc) - timedelta(days=2)
        campaign = await books.campaign()
        await books.gift(campaign, "200", on=today)
        await books.results(
            await books.event(campaign, event_date=today), "4150", "650"
        )
        # Linked to no campaign, so it is no campaign's progress.
        await books.results(await books.event(None, event_date=today), "999", "0")
        # Neither is a closed campaign's money: its goal is not in the figure.
        closed = await books.campaign("Last drive")
        await books.gift(closed, "300", on=today)
        await books.results(await books.event(closed, event_date=today), "500", "0")
        await books.service.update_campaign(
            closed, books.org_id, {"status": "completed"}
        )
        old = await books.event(campaign, event_date=today - timedelta(days=60))
        await books.results(old, "70", "0")

        figures = await DashboardWidgetService(books.db).fundraising(
            books.org_id, "rolling_30"
        )
        assert Decimal(figures["campaign_raised"]) == Decimal("3700.00")

    async def test_a_restricted_fund_may_spend_what_its_event_made(self, books):
        fund = await books.campaign(is_restricted=True, restriction_purpose="Tools")
        await books.gift(fund, "200")
        await books.results(await books.event(fund), "4150", "650")
        balances = await fund_balances(books.db, books.org_id, [fund], lock=True)
        assert balances[fund].received == await books.raised(fund)
        assert balances[fund].received == Decimal("3700.00")


@asynccontextmanager
async def _committed_books():
    """Books other connections can see, and a way to open one; removed after."""
    make = async_sessionmaker(database_manager.engine, expire_on_commit=False)
    async with make() as db:
        books = await _books(db)
        await db.commit()
    try:
        yield make, books
    finally:
        await discard_committed_audit_rows(
            "organization_id = :org", {"org": books.org_id}
        )
        async with make() as db:
            for table in ("donations", "fundraising_events"):
                await db.execute(
                    text(f"DELETE FROM {table} WHERE organization_id = :o"),
                    {"o": books.org_id},
                )
            await db.execute(
                delete(FundraisingCampaign).where(
                    FundraisingCampaign.organization_id == books.org_id
                )
            )
            await db.execute(delete(User).where(User.id == books.user_id))
            await db.execute(
                delete(Organization).where(Organization.id == books.org_id)
            )
            await db.commit()


class TestTwoAtOnce:
    async def test_a_gift_and_an_event_saved_together_both_count(self, db_session):
        async with _committed_books() as (make, books):
            async with make() as db:
                setup = Books(db, books.org_id, books.user_id)
                campaign = await setup.campaign()
                event = await setup.event(campaign)
                await db.commit()
            async with make() as first, make() as second:
                gifts = Books(first, books.org_id, books.user_id)
                events = Books(second, books.org_id, books.user_id)
                # Both have read before either writes.
                await gifts.raised(campaign)
                await events.raised(campaign)
                await gifts.gift(campaign, "200")
                waiting = asyncio.create_task(events.results(event, "1000", "0"))
                await asyncio.sleep(0.3)
                assert not waiting.done()
                await first.commit()
                await waiting
                await second.commit()
            async with make() as db:
                assert await Books(db, books.org_id, "").raised(campaign) == 1200

    @pytest.mark.parametrize("busy", [False, True])
    async def test_a_ticket_sale_for_an_event_that_just_moved(self, db_session, busy):
        """It read the event under its old campaign, and holds the event by the
        time it learns the new one. Waiting for that campaign then would be the
        wrong way round, so it takes it only if it is free."""
        async with _committed_books() as (make, books):
            async with make() as db:
                setup = Books(db, books.org_id, books.user_id)
                old, new = await setup.campaign("Old"), await setup.campaign("New")
                event = await setup.event(old)
                await db.commit()
            async with make() as sale, make() as officer, make() as gifts:
                await Books(sale, books.org_id, "").raised(old)
                await Books(officer, books.org_id, "").update(event, campaign_id=new)
                await officer.commit()
                if busy:
                    await FundraisingService(gifts)._lock_campaign(new, books.org_id)
                locking = asyncio.wait_for(
                    ZeffySyncService(sale)._locked_event(books.org_id, event), 5
                )
                if busy:
                    with pytest.raises(DBAPIError):
                        await locking
                else:
                    locked = await locking
                    assert locked is not None
                    assert locked.campaign_id == new
                    # Held now, so nobody else can take it first.
                    with pytest.raises(DBAPIError):
                        await FundraisingService(gifts)._lock_campaign(
                            new, books.org_id, wait=False
                        )
                await sale.rollback()
                await gifts.rollback()

    async def test_moving_a_gift_locks_campaigns_in_the_order_events_do(self, books):
        for number in range(8):
            first = await books.campaign(f"First {number}")
            second = await books.campaign(f"Second {number}")
            await books.gift(first, "10")
            gift = await books.db.scalar(
                select(Donation.id).where(Donation.campaign_id == first)
            )
            locked: list[str] = []
            lock = books.service._lock_campaign

            async def note(campaign_id, *args, lock=lock, locked=locked, **kwargs):
                locked.append(str(campaign_id))
                await lock(campaign_id, *args, **kwargs)

            with patch.object(books.service, "_lock_campaign", note):
                await books.service.update_donation(
                    gift, books.org_id, {"campaign_id": second}
                )
            assert locked == sorted([first, second])


def _migration() -> ModuleType:
    path = Path(__file__).parents[1] / "alembic" / "versions" / MIGRATION
    spec = importlib.util.spec_from_file_location("campaign_event_money", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class TestTheMigration:
    async def test_it_settles_the_totals_already_stored(self, books):
        campaign = await books.campaign()
        plain = await books.campaign("No events")
        await books.gift(campaign, "200")
        await books.gift(plain, "50")
        event = await books.event(campaign)
        await books.db.execute(
            text(
                "UPDATE fundraising_events SET actual_revenue = 4150, expenses = 650 "
                "WHERE id = :id"
            ),
            {"id": event},
        )
        lost = await books.event(campaign)
        await books.db.execute(
            text("UPDATE fundraising_events SET expenses = 90 WHERE id = :id"),
            {"id": lost},
        )
        assert await books.raised(campaign) == 200

        module = _migration()
        conn = await books.db.connection()
        for _ in range(2):
            await conn.run_sync(module.count_events)
            assert await books.raised(campaign) == Decimal("3700.00")
            assert await books.raised(plain) == 50

        await conn.run_sync(module.count_gifts_only)
        assert await books.raised(campaign) == 200
        assert await books.raised(plain) == 50


async def test_the_model_keeps_an_event_without_a_campaign(books):
    event = await books.event(None)
    await books.results(event, "10", "0")
    row = await books.db.scalar(
        select(FundraisingEvent).where(FundraisingEvent.id == event)
    )
    assert row.campaign_id is None
