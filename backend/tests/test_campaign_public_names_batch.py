"""Deciding several donor names for the public website at once.

Pinned:

* a batch holds every gift to the rule a single decision does: the name must
  still read as the reviewer saw it. A gift that fails is left exactly as it
  was and reported, and the others are decided;
* a gift marked anonymous, refunded, filed under another campaign or in
  another department is never decided by a batch;
* the same batch sent twice changes nothing the second time;
* only names decided in the batch reach the page.
"""

import uuid
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.v1.endpoints import grants
from app.models.grant import PaymentStatus
from app.schemas.grant import CampaignPublicNamesDecision
from app.services import branding_service
from app.services.campaign_public_names import MAX_NAMES, decide_names, list_names
from tests.test_public_site_donors import _gift
from tests.test_public_site_fundraising import _campaign, _campaign_page, _department


@pytest.fixture(autouse=True)
def _no_cached_logo():
    branding_service.reset_branding_cache()
    yield
    branding_service.reset_branding_cache()


async def _three(db, **campaign: Any):
    org_id = await _department(db)
    made = await _campaign(db, org_id, **campaign)
    gifts = [
        await _gift(db, org_id, made.id, donor_name=name)
        for name in ("Ann Lee", "Bo Diaz", "Zoe Amos")
    ]
    return org_id, made, gifts


def _state(gift) -> tuple:
    return (gift.public_name, gift.public_name_decision)


@pytest.mark.integration
class TestABatch:
    async def test_it_decides_every_name_sent(self, db_session):
        org_id, campaign, gifts = await _three(db_session)
        decided, skipped = await decide_names(
            db_session,
            org_id,
            campaign.id,
            {gift.id: gift.donor_name for gift in gifts},
            "approved",
        )
        assert skipped == []
        assert sorted(row["name"] for row in decided) == [
            "Ann Lee",
            "Bo Diaz",
            "Zoe Amos",
        ]
        assert {row["status"] for row in decided} == {"approved"}
        listed = await list_names(db_session, org_id, campaign.id)
        assert {row["status"] for row in listed} == {"approved"}

    async def test_only_the_names_sent_are_decided(self, db_session):
        org_id, campaign, (ann, bo, zoe) = await _three(
            db_session, public_donor_display="names"
        )
        await decide_names(
            db_session,
            org_id,
            campaign.id,
            {ann.id: "Ann Lee", zoe.id: "Zoe Amos"},
            "approved",
        )
        assert _state(bo) == (None, None)
        body = await _campaign_page(db_session)
        assert "<li>Ann Lee</li>" in body
        assert "<li>Zoe Amos</li>" in body
        assert "Bo Diaz" not in body

    async def test_a_changed_name_is_skipped_and_the_rest_are_decided(self, db_session):
        org_id, campaign, (ann, bo, zoe) = await _three(
            db_session, public_donor_display="names"
        )
        bo.donor_name = "Seymour Butts"
        await db_session.flush()
        decided, skipped = await decide_names(
            db_session,
            org_id,
            campaign.id,
            {ann.id: "Ann Lee", bo.id: "Bo Diaz", zoe.id: "Zoe Amos"},
            "approved",
        )
        assert skipped == [bo.id]
        assert len(decided) == 2
        assert _state(bo) == (None, None)
        body = await _campaign_page(db_session)
        assert "Butts" not in body
        assert "Bo Diaz" not in body

    async def test_an_earlier_decision_on_a_skipped_gift_is_left_alone(
        self, db_session
    ):
        org_id, campaign, (ann, bo, _zoe) = await _three(db_session)
        await decide_names(
            db_session, org_id, campaign.id, {bo.id: "Bo Diaz"}, "declined"
        )
        _decided, skipped = await decide_names(
            db_session,
            org_id,
            campaign.id,
            {ann.id: "Ann Lee", bo.id: "Not what it says"},
            "approved",
        )
        assert skipped == [bo.id]
        assert _state(bo) == ("Bo Diaz", "declined")

    @pytest.mark.parametrize(
        "change",
        [
            {"is_anonymous": True},
            {"payment_status": PaymentStatus.REFUNDED},
            {"donor_name": None},
        ],
    )
    async def test_a_gift_that_no_longer_offers_a_name_is_skipped(
        self, db_session, change
    ):
        org_id, campaign, (ann, bo, _zoe) = await _three(db_session)
        for field, value in change.items():
            setattr(bo, field, value)
        await db_session.flush()
        decided, skipped = await decide_names(
            db_session,
            org_id,
            campaign.id,
            {ann.id: "Ann Lee", bo.id: "Bo Diaz"},
            "approved",
        )
        assert [row["name"] for row in decided] == ["Ann Lee"]
        assert skipped == [bo.id]
        assert _state(bo) == (None, None)

    async def test_a_gift_of_another_campaign_is_skipped(self, db_session):
        org_id, campaign, (ann, _bo, _zoe) = await _three(db_session)
        other = await _campaign(db_session, org_id, name="Memorial")
        elsewhere = await _gift(db_session, org_id, other.id, donor_name="Kim Roe")
        decided, skipped = await decide_names(
            db_session,
            org_id,
            campaign.id,
            {ann.id: "Ann Lee", elsewhere.id: "Kim Roe"},
            "approved",
        )
        assert [row["name"] for row in decided] == ["Ann Lee"]
        assert skipped == [elsewhere.id]
        assert _state(elsewhere) == (None, None)

    async def test_another_department_decides_nothing(self, db_session):
        org_id, campaign, gifts = await _three(db_session)
        decided, skipped = await decide_names(
            db_session,
            str(uuid.uuid4()),
            campaign.id,
            {gift.id: gift.donor_name for gift in gifts},
            "approved",
        )
        assert decided == []
        assert sorted(skipped) == sorted(gift.id for gift in gifts)
        assert {_state(gift) for gift in gifts} == {(None, None)}

    async def test_the_same_batch_twice_changes_nothing_the_second_time(
        self, db_session
    ):
        org_id, campaign, gifts = await _three(db_session)
        batch = {gift.id: gift.donor_name for gift in gifts}
        first, _ = await decide_names(
            db_session, org_id, campaign.id, batch, "approved"
        )
        before = [_state(gift) for gift in gifts]
        second, skipped = await decide_names(
            db_session, org_id, campaign.id, batch, "approved"
        )
        assert skipped == []
        assert [_state(gift) for gift in gifts] == before
        assert sorted(row["name"] for row in second) == sorted(
            row["name"] for row in first
        )

    async def test_declining_takes_approved_names_off_the_page(self, db_session):
        org_id, campaign, gifts = await _three(db_session, public_donor_display="names")
        batch = {gift.id: gift.donor_name for gift in gifts}
        await decide_names(db_session, org_id, campaign.id, batch, "approved")
        assert "With thanks to" in await _campaign_page(db_session)
        await decide_names(db_session, org_id, campaign.id, batch, "declined")
        assert "With thanks to" not in await _campaign_page(db_session)

    async def test_an_empty_batch_does_nothing(self, db_session):
        org_id, campaign, _gifts = await _three(db_session)
        assert await decide_names(db_session, org_id, campaign.id, {}, "approved") == (
            [],
            [],
        )


@pytest.mark.integration
class TestTheEndpoint:
    def _user(self, org_id: str) -> Any:
        return SimpleNamespace(organization_id=org_id, id=str(uuid.uuid4()))

    def _body(self, gifts, decision="approved", **names: str):
        return CampaignPublicNamesDecision(
            decision=decision,
            names=[
                {"donationId": gift.id, "name": names.get(gift.id, gift.donor_name)}
                for gift in gifts
            ],
        )

    async def test_it_reports_what_was_decided_and_what_was_skipped(self, db_session):
        org_id, campaign, gifts = await _three(db_session)
        result = await grants.decide_campaign_public_names(
            uuid.UUID(campaign.id),
            self._body(gifts, **{gifts[1].id: "Someone Else"}),
            db_session,
            self._user(org_id),
        )
        assert sorted(row["name"] for row in result["decided"]) == [
            "Ann Lee",
            "Zoe Amos",
        ]
        assert result["skipped"] == [gifts[1].id]

    async def test_another_departments_campaign_answers_404(self, db_session):
        _org_id, campaign, gifts = await _three(db_session)
        with pytest.raises(HTTPException) as raised:
            await grants.decide_campaign_public_names(
                uuid.UUID(campaign.id),
                self._body(gifts),
                db_session,
                self._user(str(uuid.uuid4())),
            )
        assert raised.value.status_code == 404
        assert {_state(gift) for gift in gifts} == {(None, None)}


@pytest.mark.unit
class TestTheRequest:
    def _names(self, count: int) -> list[dict[str, str]]:
        return [{"donationId": str(uuid.uuid4()), "name": "A"} for _ in range(count)]

    def test_a_batch_needs_at_least_one_name(self):
        with pytest.raises(ValidationError):
            CampaignPublicNamesDecision(decision="approved", names=[])

    def test_a_batch_takes_as_many_names_as_the_list_can_hold_and_no_more(self):
        CampaignPublicNamesDecision(decision="approved", names=self._names(MAX_NAMES))
        with pytest.raises(ValidationError):
            CampaignPublicNamesDecision(
                decision="approved", names=self._names(MAX_NAMES + 1)
            )

    def test_the_decision_is_approve_or_decline(self):
        with pytest.raises(ValidationError):
            CampaignPublicNamesDecision(decision="pending", names=self._names(1))
