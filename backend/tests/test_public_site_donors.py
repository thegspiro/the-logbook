"""What the public website says about a campaign's donors.

Pinned:

* a campaign says nothing about its donors until it chooses to: a count of
  gifts, or names;
* a name reaches the public only after somebody approved that exact text; a
  name edited afterwards is pending again and leaves the page;
* a gift marked anonymous, or from a donor marked anonymous, is never offered
  for review and never named, whatever was decided before it was marked;
* only completed gifts count or are named, and never with an amount;
* a decision on a name that changed since the reviewer saw it is refused;
* another department's gift cannot be reviewed or read;
* the migration leaves existing campaigns saying nothing and existing gifts
  unreviewed.
"""

import importlib.util
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.v1.endpoints import grants
from app.core.config import settings
from app.models.grant import (
    Donation,
    Donor,
    FundraisingCampaign,
    PaymentMethod,
    PaymentStatus,
)
from app.schemas.grant import CampaignPublicNameDecision, CampaignUpdate
from app.services import branding_service
from app.services.campaign_public_names import (
    decide_name,
    list_names,
    offered_name,
    review_status,
)
from app.services.public_site_fundraising import goal_view
from tests.test_public_site_fundraising import (
    _campaign,
    _campaign_page,
    _department,
    _support,
)


@pytest.fixture(autouse=True)
def _no_cached_logo():
    branding_service.reset_branding_cache()
    yield
    branding_service.reset_branding_cache()


async def _gift(db, org_id: str, campaign_id: str, **fields: Any) -> Donation:
    values: dict[str, Any] = {
        "amount": Decimal("125.00"),
        "donation_date": datetime.now(timezone.utc),
        "payment_method": PaymentMethod.CHECK,
        "payment_status": PaymentStatus.COMPLETED,
        "donor_name": "Margaret Okafor",
        **fields,
    }
    donation = Donation(organization_id=org_id, campaign_id=campaign_id, **values)
    db.add(donation)
    await db.flush()
    return donation


async def _approve(db, org_id: str, donation: Donation, name: str) -> None:
    decided = await decide_name(
        db, org_id, donation.campaign_id, donation.id, name, "approved"
    )
    assert decided is not None


def _unsaved(**fields: Any) -> Donation:
    return Donation(**{"is_anonymous": False, **fields})


@pytest.mark.unit
class TestTheNameAGiftOffers:
    def test_the_gifts_own_name_with_its_spacing_tidied(self):
        assert offered_name(_unsaved(donor_name="  Margaret   Okafor ")) == (
            "Margaret Okafor"
        )

    def test_a_gift_with_no_name_reads_its_donors(self):
        donation = _unsaved(donor_name=None)
        donation.donor = Donor(
            first_name="Luis", last_name="Ferreira", is_anonymous=False
        )
        assert offered_name(donation) == "Luis Ferreira"

    def test_a_donor_with_no_personal_name_reads_as_its_company(self):
        donation = _unsaved(donor_name="")
        donation.donor = Donor(company_name="Harbor Hardware", is_anonymous=False)
        assert offered_name(donation) == "Harbor Hardware"

    def test_an_anonymous_gift_offers_none(self):
        assert offered_name(_unsaved(donor_name="M. Okafor", is_anonymous=True)) is None

    def test_a_gift_from_an_anonymous_donor_offers_none_even_with_a_name_typed(self):
        donation = _unsaved(donor_name="Luis Ferreira")
        donation.donor = Donor(first_name="Luis", is_anonymous=True)
        assert offered_name(donation) is None

    def test_no_name_anywhere_offers_none(self):
        assert offered_name(_unsaved(donor_name="   ")) is None


@pytest.mark.unit
class TestWhereAReviewStands:
    def test_never_reviewed_is_pending(self):
        assert review_status(_unsaved(donor_name="A"), "A") == "pending"

    @pytest.mark.parametrize("decision", ["approved", "declined"])
    def test_a_decision_holds_for_the_text_it_was_made_on(self, decision):
        donation = _unsaved(public_name="A", public_name_decision=decision)
        assert review_status(donation, "A") == decision

    @pytest.mark.parametrize("decision", ["approved", "declined"])
    def test_a_decision_does_not_carry_to_a_different_text(self, decision):
        donation = _unsaved(public_name="A", public_name_decision=decision)
        assert review_status(donation, "B") == "pending"

    def test_an_unknown_decision_is_pending(self):
        donation = _unsaved(public_name="A", public_name_decision="yes")
        assert review_status(donation, "A") == "pending"


@pytest.mark.unit
class TestWhatTheGoalSaysAboutDonors:
    def _campaign(self) -> FundraisingCampaign:
        return FundraisingCampaign(name="A new engine")

    def test_nothing_by_default(self):
        view = goal_view(self._campaign())
        assert (view["gift_count"], view["donor_names"]) == (None, [])

    def test_names_are_alphabetical_whatever_order_they_were_given_in(self):
        view = goal_view(
            self._campaign(), donor_names=["zoe Amos", "Ann Lee", "Bo Diaz"]
        )
        assert view["donor_names"] == ["Ann Lee", "Bo Diaz", "zoe Amos"]

    def test_a_name_given_twice_is_listed_once(self):
        view = goal_view(
            self._campaign(), donor_names=["Ann Lee", "ANN LEE", "Ann Lee"]
        )
        assert view["donor_names"] == ["Ann Lee"]


@pytest.mark.integration
class TestTheCampaignsChoice:
    async def test_by_default_nothing_about_donors_is_printed(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id)
        gift = await _gift(db_session, org_id, campaign.id)
        await _approve(db_session, org_id, gift, "Margaret Okafor")
        for body in (await _support(db_session), await _campaign_page(db_session)):
            assert "A new engine" in body
            assert "Okafor" not in body
            assert "gift" not in body

    async def test_count_prints_completed_gifts_and_no_name(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id, public_donor_display="count")
        gift = await _gift(db_session, org_id, campaign.id)
        await _approve(db_session, org_id, gift, "Margaret Okafor")
        await _gift(db_session, org_id, campaign.id, is_anonymous=True)
        await _gift(
            db_session, org_id, campaign.id, payment_status=PaymentStatus.PENDING
        )
        await _gift(
            db_session, org_id, campaign.id, payment_status=PaymentStatus.REFUNDED
        )
        for body in (await _support(db_session), await _campaign_page(db_session)):
            assert "2 gifts so far" in body
            assert "Okafor" not in body

    async def test_one_gift_is_written_in_the_singular(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id, public_donor_display="count")
        await _gift(db_session, org_id, campaign.id)
        assert "1 gift so far" in await _support(db_session)

    async def test_count_with_no_gifts_prints_no_line(self, db_session):
        org_id = await _department(db_session)
        await _campaign(db_session, org_id, public_donor_display="count")
        assert "so far" not in await _support(db_session)

    async def test_a_gift_to_another_campaign_is_not_counted(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id, public_donor_display="count")
        other = await _campaign(db_session, org_id, name="Memorial")
        await _gift(db_session, org_id, campaign.id)
        await _gift(db_session, org_id, other.id)
        assert "1 gift so far" in await _support(db_session)


@pytest.mark.integration
class TestANameShowsOnlyOnceApproved:
    async def _names_campaign(self, db):
        org_id = await _department(db)
        campaign = await _campaign(db, org_id, public_donor_display="names")
        return org_id, campaign

    async def test_an_unreviewed_name_is_not_printed(self, db_session):
        org_id, campaign = await self._names_campaign(db_session)
        await _gift(db_session, org_id, campaign.id)
        body = await _campaign_page(db_session)
        assert "Okafor" not in body
        assert "With thanks to" not in body

    async def test_an_approved_name_is_printed_without_an_amount(self, db_session):
        org_id, campaign = await self._names_campaign(db_session)
        gift = await _gift(db_session, org_id, campaign.id, amount=Decimal("4321.00"))
        await _approve(db_session, org_id, gift, "Margaret Okafor")
        body = await _campaign_page(db_session)
        assert "With thanks to" in body
        assert "<li>Margaret Okafor</li>" in body
        assert "4321" not in body
        assert "4,321" not in body

    async def test_a_declined_name_is_not_printed(self, db_session):
        org_id, campaign = await self._names_campaign(db_session)
        gift = await _gift(db_session, org_id, campaign.id, donor_name="Seymour Butts")
        await decide_name(
            db_session, org_id, campaign.id, gift.id, "Seymour Butts", "declined"
        )
        assert "Butts" not in await _campaign_page(db_session)

    async def test_a_name_edited_after_approval_leaves_the_page(self, db_session):
        org_id, campaign = await self._names_campaign(db_session)
        gift = await _gift(db_session, org_id, campaign.id)
        await _approve(db_session, org_id, gift, "Margaret Okafor")
        gift.donor_name = "Seymour Butts"
        await db_session.flush()
        body = await _campaign_page(db_session)
        assert "Butts" not in body
        assert "Okafor" not in body

    async def test_a_gift_marked_anonymous_after_approval_leaves_the_page(
        self, db_session
    ):
        org_id, campaign = await self._names_campaign(db_session)
        gift = await _gift(db_session, org_id, campaign.id)
        await _approve(db_session, org_id, gift, "Margaret Okafor")
        gift.is_anonymous = True
        await db_session.flush()
        assert "Okafor" not in await _campaign_page(db_session)

    async def test_a_donor_marked_anonymous_after_approval_leaves_the_page(
        self, db_session
    ):
        org_id, campaign = await self._names_campaign(db_session)
        donor = Donor(organization_id=org_id, first_name="Luis", last_name="Ferreira")
        db_session.add(donor)
        await db_session.flush()
        gift = await _gift(
            db_session, org_id, campaign.id, donor_id=donor.id, donor_name=None
        )
        await _approve(db_session, org_id, gift, "Luis Ferreira")
        assert "Luis Ferreira" in await _campaign_page(db_session)
        donor.is_anonymous = True
        await db_session.flush()
        db_session.expire_all()
        assert "Ferreira" not in await _campaign_page(db_session)

    async def test_a_refunded_gifts_approved_name_leaves_the_page(self, db_session):
        org_id, campaign = await self._names_campaign(db_session)
        gift = await _gift(db_session, org_id, campaign.id)
        await _approve(db_session, org_id, gift, "Margaret Okafor")
        gift.payment_status = PaymentStatus.REFUNDED
        await db_session.flush()
        assert "Okafor" not in await _campaign_page(db_session)

    async def test_a_name_is_escaped(self, db_session):
        org_id, campaign = await self._names_campaign(db_session)
        name = "<script>alert(1)</script>"
        gift = await _gift(db_session, org_id, campaign.id, donor_name=name)
        await _approve(db_session, org_id, gift, name)
        body = await _campaign_page(db_session)
        assert name not in body
        assert "&lt;script&gt;alert(1)&lt;/script&gt;" in body

    async def test_names_are_alphabetical_not_in_the_order_given(self, db_session):
        org_id, campaign = await self._names_campaign(db_session)
        now = datetime.now(timezone.utc)
        for days, name in enumerate(("Zoe Amos", "Ann Lee", "Bo Diaz")):
            gift = await _gift(
                db_session,
                org_id,
                campaign.id,
                donor_name=name,
                donation_date=now - timedelta(days=days),
            )
            await _approve(db_session, org_id, gift, name)
        body = await _campaign_page(db_session)
        assert body.index("Ann Lee") < body.index("Bo Diaz") < body.index("Zoe Amos")

    async def test_a_busy_campaign_does_not_crowd_another_off_the_page(
        self, db_session, monkeypatch
    ):
        from app.services import campaign_public_names as names

        org_id, busy = await self._names_campaign(db_session)
        quiet = await _campaign(
            db_session, org_id, name="Memorial garden", public_donor_display="names"
        )
        now = datetime.now(timezone.utc)
        old = await _gift(
            db_session,
            org_id,
            quiet.id,
            donor_name="Zoe Amos",
            donation_date=now - timedelta(days=30),
        )
        await _approve(db_session, org_id, old, "Zoe Amos")
        for n in range(5):
            gift = await _gift(
                db_session,
                org_id,
                busy.id,
                donor_name=f"Donor {n}",
                donation_date=now - timedelta(minutes=n),
            )
            await _approve(db_session, org_id, gift, f"Donor {n}")
        monkeypatch.setattr(names, "MAX_NAMES", 2)
        quiet_page = await _campaign_page(db_session, "memorial-garden")
        assert "<li>Zoe Amos</li>" in quiet_page
        assert (await _campaign_page(db_session)).count("<li>Donor ") == 2

    async def test_an_approved_name_on_a_count_campaign_is_not_printed(
        self, db_session
    ):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id, public_donor_display="count")
        gift = await _gift(db_session, org_id, campaign.id)
        await _approve(db_session, org_id, gift, "Margaret Okafor")
        assert "Okafor" not in await _campaign_page(db_session)


@pytest.mark.integration
class TestTheReviewList:
    async def test_it_offers_named_completed_gifts_pending_first(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id)
        now = datetime.now(timezone.utc)
        newest = await _gift(
            db_session, org_id, campaign.id, donor_name="Ann Lee", donation_date=now
        )
        await _gift(
            db_session,
            org_id,
            campaign.id,
            donor_name="Bo Diaz",
            donation_date=now - timedelta(days=1),
        )
        await _approve(db_session, org_id, newest, "Ann Lee")
        rows = await list_names(db_session, org_id, campaign.id)
        assert [(row["name"], row["status"]) for row in rows] == [
            ("Bo Diaz", "pending"),
            ("Ann Lee", "approved"),
        ]

    async def test_it_never_offers_an_anonymous_unnamed_or_unpaid_gift(
        self, db_session
    ):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id)
        await _gift(db_session, org_id, campaign.id, is_anonymous=True)
        await _gift(db_session, org_id, campaign.id, donor_name=None)
        await _gift(
            db_session, org_id, campaign.id, payment_status=PaymentStatus.PENDING
        )
        assert await list_names(db_session, org_id, campaign.id) == []

    async def test_an_anonymous_gift_cannot_be_approved(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id)
        gift = await _gift(db_session, org_id, campaign.id, is_anonymous=True)
        decided = await decide_name(
            db_session, org_id, campaign.id, gift.id, "Margaret Okafor", "approved"
        )
        assert decided is None
        assert gift.public_name_decision is None

    async def test_a_decision_on_a_name_that_changed_is_refused(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id)
        gift = await _gift(db_session, org_id, campaign.id, donor_name="Seymour Butts")
        with pytest.raises(ValueError, match="changed"):
            await decide_name(
                db_session, org_id, campaign.id, gift.id, "Margaret Okafor", "approved"
            )
        assert gift.public_name_decision is None

    async def test_a_gift_is_reviewed_only_under_its_own_campaign(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id)
        other = await _campaign(db_session, org_id, name="Memorial")
        gift = await _gift(db_session, org_id, campaign.id)
        decided = await decide_name(
            db_session, org_id, other.id, gift.id, "Margaret Okafor", "approved"
        )
        assert decided is None

    async def test_another_departments_gift_is_neither_listed_nor_decided(
        self, db_session
    ):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id)
        gift = await _gift(db_session, org_id, campaign.id)
        stranger = str(uuid.uuid4())
        assert await list_names(db_session, stranger, campaign.id) == []
        decided = await decide_name(
            db_session, stranger, campaign.id, gift.id, "Margaret Okafor", "approved"
        )
        assert decided is None
        assert gift.public_name_decision is None


@pytest.mark.integration
class TestTheEndpoints:
    def _user(self, org_id: str) -> Any:
        return SimpleNamespace(organization_id=org_id, id=str(uuid.uuid4()))

    async def test_a_decision_is_stored_and_returned(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id)
        gift = await _gift(db_session, org_id, campaign.id)
        decided = await grants.decide_campaign_public_name(
            uuid.UUID(campaign.id),
            uuid.UUID(gift.id),
            CampaignPublicNameDecision(name="Margaret Okafor", decision="approved"),
            db_session,
            self._user(org_id),
        )
        assert decided["status"] == "approved"
        listed = await grants.list_campaign_public_names(
            uuid.UUID(campaign.id), db_session, self._user(org_id)
        )
        assert [(row["name"], row["status"]) for row in listed] == [
            ("Margaret Okafor", "approved")
        ]

    async def test_a_changed_name_answers_409(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id)
        gift = await _gift(db_session, org_id, campaign.id)
        with pytest.raises(HTTPException) as raised:
            await grants.decide_campaign_public_name(
                uuid.UUID(campaign.id),
                uuid.UUID(gift.id),
                CampaignPublicNameDecision(name="Someone Else", decision="approved"),
                db_session,
                self._user(org_id),
            )
        assert raised.value.status_code == 409

    async def test_another_departments_campaign_answers_404(self, db_session):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id)
        gift = await _gift(db_session, org_id, campaign.id)
        stranger = self._user(str(uuid.uuid4()))
        with pytest.raises(HTTPException) as listed:
            await grants.list_campaign_public_names(
                uuid.UUID(campaign.id), db_session, stranger
            )
        assert listed.value.status_code == 404
        with pytest.raises(HTTPException) as decided:
            await grants.decide_campaign_public_name(
                uuid.UUID(campaign.id),
                uuid.UUID(gift.id),
                CampaignPublicNameDecision(name="Margaret Okafor", decision="approved"),
                db_session,
                stranger,
            )
        assert decided.value.status_code == 404
        assert gift.public_name_decision is None


@pytest.mark.unit
class TestTheCampaignSchema:
    def test_the_choice_is_one_of_three(self):
        assert CampaignUpdate(publicDonorDisplay="names").public_donor_display == (
            "names"
        )
        with pytest.raises(ValidationError):
            CampaignUpdate(publicDonorDisplay="amounts")

    def test_a_review_decision_is_approve_or_decline(self):
        with pytest.raises(ValidationError):
            CampaignPublicNameDecision(name="A", decision="pending")


def _migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    path = next(versions.glob("*_c9f4b7e2a6d3_*.py"))
    spec = importlib.util.spec_from_file_location("_campaign_public_donors", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def scratch(monkeypatch):
    migration = _migration()
    prefix = f"t{uuid.uuid4().hex[:6]}_"
    campaigns = prefix + migration.CAMPAIGNS
    donations = prefix + migration.DONATIONS
    monkeypatch.setattr(migration, "CAMPAIGNS", campaigns)
    monkeypatch.setattr(migration, "DONATIONS", donations)
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        for table in (campaigns, donations):
            conn.exec_driver_sql(
                f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY, "
                "name VARCHAR(255)) ENGINE=InnoDB"
            )
        conn.exec_driver_sql(f"INSERT INTO {campaigns} VALUES ('c1', 'Engine fund')")
        conn.exec_driver_sql(
            f"INSERT INTO {donations} VALUES ('d1', 'Margaret Okafor'), ('d2', NULL)"
        )
        conn.commit()
    try:
        yield SimpleNamespace(
            engine=engine,
            campaigns=campaigns,
            donations=donations,
            migration=migration,
        )
    finally:
        with engine.connect() as conn:
            for table in (campaigns, donations):
                conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{table}`")
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _rows(scratch, table: str, columns: str) -> list[tuple]:
    with scratch.engine.connect() as conn:
        return [
            tuple(row)
            for row in conn.exec_driver_sql(
                f"SELECT {columns} FROM {table} ORDER BY id"
            )
        ]


@pytest.mark.integration
class TestTheMigration:
    def test_the_columns_it_adds_are_the_models(self, scratch):
        migration = scratch.migration
        assert migration.DISPLAY in FundraisingCampaign.__table__.columns
        for name, length in migration.REVIEW_COLUMNS:
            assert Donation.__table__.columns[name].type.length == length

    def test_rows_already_there_say_nothing_and_are_unreviewed(self, scratch):
        _run(scratch.engine, scratch.migration.upgrade)
        assert _rows(scratch, scratch.campaigns, "name, public_donor_display") == [
            ("Engine fund", "off")
        ]
        assert _rows(
            scratch, scratch.donations, "name, public_name, public_name_decision"
        ) == [("Margaret Okafor", None, None), (None, None, None)]

    def test_it_runs_twice_and_back_down_twice(self, scratch):
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.downgrade)
        _run(scratch.engine, scratch.migration.downgrade)
        assert _rows(scratch, scratch.campaigns, "*") == [("c1", "Engine fund")]
        assert _rows(scratch, scratch.donations, "*") == [
            ("d1", "Margaret Okafor"),
            ("d2", None),
        ]

    def test_a_database_without_the_tables_is_left_alone(self, scratch):
        with scratch.engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE `{scratch.campaigns}`")
            conn.exec_driver_sql(f"DROP TABLE `{scratch.donations}`")
            conn.commit()
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.downgrade)
