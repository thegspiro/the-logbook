"""The wording a donor asked to be shown under on the public website.

``donations.public_name_requested`` is typed by whoever records the gift.
Where set, it is the name offered for review in place of the gift's own,
and it reaches the website only through the same approval of exact text.
"""

import importlib.util
import uuid
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
import sqlalchemy as sa
from pydantic import ValidationError

from app.core.config import settings
from app.models.grant import Donation, Donor
from app.schemas.grant import DonationCreate, DonationResponse, DonationUpdate
from app.services.campaign_public_names import decide_name, list_names, offered_name
from app.services.donor_privacy import present_donation
from app.services.fundraising_service import FundraisingService
from tests.test_anonymous_donations import _donation as _anonymous_gift
from tests.test_public_site_donors import (
    _approve,
    _campaign,
    _campaign_page,
    _department,
    _gift,
    _run,
    _unsaved,
)


@pytest.mark.unit
class TestTheNameAGiftOffers:
    def test_the_wording_asked_for_is_offered_instead_of_the_gifts_name(self):
        donation = _unsaved(
            donor_name="John Smith", public_name_requested="  The Smith   Family "
        )
        assert offered_name(donation) == "The Smith Family"

    def test_it_is_offered_instead_of_a_linked_donors_name(self):
        donation = _unsaved(public_name_requested="Harbor Hardware staff")
        donation.donor = Donor(first_name="Luis", last_name="Ferreira")
        assert offered_name(donation) == "Harbor Hardware staff"

    def test_a_blank_wording_falls_back_to_the_gifts_name(self):
        donation = _unsaved(donor_name="John Smith", public_name_requested="   ")
        assert offered_name(donation) == "John Smith"

    def test_an_anonymous_gift_offers_none_whatever_was_asked(self):
        donation = _unsaved(public_name_requested="The Smith Family", is_anonymous=True)
        assert offered_name(donation) is None

    def test_an_anonymous_donors_gift_offers_none_whatever_was_asked(self):
        donation = _unsaved(public_name_requested="The Smith Family")
        donation.donor = Donor(first_name="John", is_anonymous=True)
        assert offered_name(donation) is None


@pytest.mark.unit
class TestTheSchemas:
    def test_a_gift_can_be_recorded_with_and_without_it(self):
        base = {
            "amount": "50.00",
            "donationDate": "2026-12-01T05:00:00Z",
            "paymentMethod": "check",
        }
        assert DonationCreate(**base).public_name_requested is None
        made = DonationCreate(**base, publicNameRequested="The Smith Family")
        assert made.public_name_requested == "The Smith Family"

    def test_it_is_no_longer_than_the_column(self):
        with pytest.raises(ValidationError):
            DonationUpdate(publicNameRequested="x" * 256)

    def test_an_update_tells_clearing_it_from_leaving_it_alone(self):
        assert "public_name_requested" not in DonationUpdate().model_dump(
            exclude_unset=True
        )
        cleared = DonationUpdate(publicNameRequested=None)
        assert cleared.model_dump(exclude_unset=True) == {"public_name_requested": None}

    def test_the_response_carries_it_in_camel_case(self):
        assert (
            "publicNameRequested" in DonationResponse.model_json_schema()["properties"]
        )


@pytest.mark.unit
class TestWhoIsShownIt:
    def test_a_view_only_member_is_not_shown_it_on_an_anonymous_gift(self):
        gift = _anonymous_gift(public_name_requested="The Quinn Family")
        assert present_donation(gift, False).public_name_requested is None
        assert present_donation(gift, True).public_name_requested == (
            "The Quinn Family"
        )

    def test_a_view_only_member_is_not_shown_it_on_a_named_gift_either(self):
        """The gift's own flag is not the only way to be anonymous: the linked
        donor may have asked, and this record does not say. Only the people
        who record gifts and review names have a use for the wording."""
        gift = _anonymous_gift(
            is_anonymous=False, public_name_requested="The Quinn Family"
        )
        assert present_donation(gift, False).public_name_requested is None
        assert present_donation(gift, True).public_name_requested == (
            "The Quinn Family"
        )


@pytest.mark.integration
class TestRecordingIt:
    async def _recorded(self, db, **fields) -> tuple[str, Donation]:
        org_id = await _department(db)
        data = DonationCreate(
            amount="50.00",
            donationDate=datetime.now(timezone.utc),
            paymentMethod="check",
            donorName="John Smith",
            **fields,
        )
        donation = await FundraisingService(db).create_donation(
            org_id, data.model_dump(exclude_unset=True), None
        )
        return org_id, donation

    async def test_a_new_gift_stores_the_wording(self, db_session):
        _org, donation = await self._recorded(
            db_session, publicNameRequested="The Smith Family"
        )
        await db_session.refresh(donation)
        assert donation.public_name_requested == "The Smith Family"

    async def test_an_edit_sets_it_and_a_null_clears_it(self, db_session):
        org_id, donation = await self._recorded(db_session)
        service = FundraisingService(db_session)
        await service.update_donation(
            donation.id,
            org_id,
            DonationUpdate(publicNameRequested="The Smith Family").model_dump(
                exclude_unset=True
            ),
        )
        assert donation.public_name_requested == "The Smith Family"
        await service.update_donation(
            donation.id,
            org_id,
            DonationUpdate(notes="Thanked").model_dump(exclude_unset=True),
        )
        assert donation.public_name_requested == "The Smith Family"
        await service.update_donation(
            donation.id,
            org_id,
            DonationUpdate(publicNameRequested=None).model_dump(exclude_unset=True),
        )
        assert donation.public_name_requested is None


@pytest.mark.integration
class TestItIsReviewedLikeAnyName:
    async def _asked(self, db, wording="The Smith Family"):
        org_id = await _department(db)
        campaign = await _campaign(db, org_id, public_donor_display="names")
        gift = await _gift(
            db,
            org_id,
            campaign.id,
            donor_name="John Smith",
            public_name_requested=wording,
        )
        return org_id, campaign, gift

    async def test_the_review_list_offers_the_wording_and_not_the_gifts_name(
        self, db_session
    ):
        org_id, campaign, _gift_row = await self._asked(db_session)
        listed = await list_names(db_session, org_id, campaign.id)
        assert [(row["name"], row["status"]) for row in listed] == [
            ("The Smith Family", "pending")
        ]

    async def test_it_is_not_printed_until_somebody_approves_it(self, db_session):
        await self._asked(db_session)
        body = await _campaign_page(db_session)
        assert "Smith" not in body

    async def test_once_approved_the_page_prints_the_wording_only(self, db_session):
        org_id, _campaign_row, gift = await self._asked(db_session)
        await _approve(db_session, org_id, gift, "The Smith Family")
        body = await _campaign_page(db_session)
        assert "<li>The Smith Family</li>" in body
        assert "John Smith" not in body

    async def test_an_approval_of_the_gifts_own_name_does_not_publish_the_wording(
        self, db_session
    ):
        org_id = await _department(db_session)
        campaign = await _campaign(db_session, org_id, public_donor_display="names")
        gift = await _gift(db_session, org_id, campaign.id, donor_name="John Smith")
        await _approve(db_session, org_id, gift, "John Smith")
        gift.public_name_requested = "Seymour Butts"
        await db_session.flush()
        body = await _campaign_page(db_session)
        assert "Butts" not in body
        assert "John Smith" not in body
        with pytest.raises(ValueError, match="changed"):
            await decide_name(
                db_session, org_id, campaign.id, gift.id, "John Smith", "approved"
            )

    async def test_clearing_an_approved_wording_takes_it_off_the_page(self, db_session):
        org_id, _campaign_row, gift = await self._asked(db_session)
        await _approve(db_session, org_id, gift, "The Smith Family")
        gift.public_name_requested = None
        await db_session.flush()
        body = await _campaign_page(db_session)
        assert "Smith" not in body

    async def test_marking_the_gift_anonymous_takes_the_wording_off_the_page(
        self, db_session
    ):
        org_id, _campaign_row, gift = await self._asked(db_session)
        await _approve(db_session, org_id, gift, "The Smith Family")
        gift.is_anonymous = True
        await db_session.flush()
        assert "Smith" not in await _campaign_page(db_session)


@pytest.mark.integration
class TestAGiftMovedToAnotherDonor:
    """A review approves a name for the person it was read against. Once the
    gift is another donor's, that approval is about somebody else."""

    async def _approved(self, db):
        org_id = await _department(db)
        campaign = await _campaign(db, org_id, public_donor_display="names")
        first = Donor(organization_id=org_id, first_name="Sam", last_name="Lee")
        second = Donor(organization_id=org_id, first_name="Ana", last_name="Ruiz")
        db.add_all([first, second])
        await db.flush()
        gift = await _gift(
            db,
            org_id,
            campaign.id,
            donor_id=first.id,
            donor_name=None,
            public_name_requested="The Lee Family",
        )
        await _approve(db, org_id, gift, "The Lee Family")
        return org_id, campaign, gift, second

    async def test_the_name_goes_back_to_review(self, db_session):
        org_id, campaign, gift, second = await self._approved(db_session)
        assert "The Lee Family" in await _campaign_page(db_session)
        await FundraisingService(db_session).update_donation(
            gift.id,
            org_id,
            {"donor_id": second.id, "public_name_requested": "The Lee Family"},
        )
        db_session.expire_all()
        assert "Lee" not in await _campaign_page(db_session)
        listed = await list_names(db_session, org_id, campaign.id)
        assert [(row["name"], row["status"]) for row in listed] == [
            ("The Lee Family", "pending")
        ]

    async def test_a_save_that_keeps_the_donor_keeps_the_approval(self, db_session):
        org_id, _campaign_row, gift, _second = await self._approved(db_session)
        await FundraisingService(db_session).update_donation(
            gift.id,
            org_id,
            {"donor_id": uuid.UUID(gift.donor_id), "notes": "Thanked by letter."},
        )
        db_session.expire_all()
        assert "The Lee Family" in await _campaign_page(db_session)


def _migration():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    path = next(versions.glob("*_d80173a8e14e_*.py"))
    spec = importlib.util.spec_from_file_location("_public_name_requested", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def scratch(monkeypatch):
    migration = _migration()
    table = f"t{uuid.uuid4().hex[:6]}_{migration.DONATIONS}"
    monkeypatch.setattr(migration, "DONATIONS", table)
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY, "
            "donor_name VARCHAR(255), public_name VARCHAR(255), "
            "public_name_decision VARCHAR(10)) ENGINE=InnoDB"
        )
        conn.exec_driver_sql(
            f"INSERT INTO {table} VALUES "
            "('d1', 'Margaret Okafor', 'Margaret Okafor', 'approved'), "
            "('d2', NULL, NULL, NULL)"
        )
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine, table=table, migration=migration)
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS `{table}`")
            conn.commit()
        engine.dispose()


def _rows(scratch, columns: str) -> list[tuple]:
    with scratch.engine.connect() as conn:
        return [
            tuple(row)
            for row in conn.exec_driver_sql(
                f"SELECT {columns} FROM {scratch.table} ORDER BY id"
            )
        ]


@pytest.mark.integration
class TestTheMigration:
    def test_the_column_it_adds_is_the_models(self, scratch):
        migration = scratch.migration
        column = Donation.__table__.columns[migration.COLUMN]
        assert column.type.length == migration.LENGTH
        assert column.nullable

    def test_gifts_already_there_ask_for_nothing_and_keep_their_review(self, scratch):
        _run(scratch.engine, scratch.migration.upgrade)
        assert _rows(
            scratch, "public_name_requested, public_name, public_name_decision"
        ) == [(None, "Margaret Okafor", "approved"), (None, None, None)]

    def test_it_runs_twice_and_back_down_twice(self, scratch):
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.downgrade)
        _run(scratch.engine, scratch.migration.downgrade)
        assert _rows(scratch, "*") == [
            ("d1", "Margaret Okafor", "Margaret Okafor", "approved"),
            ("d2", None, None, None),
        ]

    def test_a_database_without_the_table_is_left_alone(self, scratch):
        with scratch.engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE `{scratch.table}`")
            conn.commit()
        _run(scratch.engine, scratch.migration.upgrade)
        _run(scratch.engine, scratch.migration.downgrade)
