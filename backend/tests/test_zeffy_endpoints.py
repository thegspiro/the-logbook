"""Zeffy linking endpoints: tenancy, the dues permission, and what a link does.

Integration: the handlers are called directly against MySQL with a stand-in
user, so permission dependencies are not exercised here — the route table's
``require_permission`` coverage is policed by test_endpoint_auth_coverage.
"""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints import zeffy as endpoints
from app.models.finance import DuesFrequency, DuesSchedule, DuesStatus
from app.models.grant import CampaignType, Donation, FundraisingCampaign
from app.models.integration import Integration
from app.models.user import UserStatus
from app.models.zeffy import ZeffyLinkTarget, ZeffyPaymentState
from app.schemas.zeffy import (
    ZeffyDuesConfirm,
    ZeffyLinkUpsert,
    ZeffyMarkHandled,
    ZeffyPaymentResponse,
)
from app.services.zeffy_sync_service import ZeffySyncService
from tests.test_zeffy_sync_service import (
    PAID,
    _dues,
    _link,
    _member,
    _org,
    zeffy_payment,
)

pytestmark = [pytest.mark.integration]


def _user(
    org_id: str, user_id: str, permissions: tuple[str, ...] = ("fundraising.manage",)
) -> SimpleNamespace:
    return SimpleNamespace(
        id=user_id,
        organization_id=org_id,
        status=UserStatus.ACTIVE,
        rank=None,
        positions=[SimpleNamespace(permissions=list(permissions))],
    )


async def _connect(db: AsyncSession, org_id: str) -> Integration:
    integration = Integration(
        organization_id=org_id,
        integration_type="zeffy",
        name="Zeffy",
        category="Payments",
        status="connected",
        enabled=True,
        config={},
    )
    integration.set_secret("api_key", "key")
    db.add(integration)
    await db.flush()
    return integration


async def _campaign(db: AsyncSession, org_id: str) -> FundraisingCampaign:
    campaign = FundraisingCampaign(
        organization_id=org_id,
        name="Engine fund",
        campaign_type=CampaignType.EQUIPMENT,
        goal_amount=Decimal("10000"),
        start_date=date(2026, 1, 1),
    )
    db.add(campaign)
    await db.flush()
    return campaign


@pytest.fixture
async def scene(db_session: AsyncSession, setup_org_and_admin):
    org_id, user_id = setup_org_and_admin
    await _connect(db_session, org_id)
    return org_id, user_id, _user(org_id, user_id)


class TestUpsertLink:
    async def test_linking_applies_the_payments_already_waiting(
        self, db_session, scene
    ):
        org_id, _, user = scene
        await ZeffySyncService(db_session).record_payment(
            org_id, "pay_1", zeffy_payment()
        )
        campaign = await _campaign(db_session, org_id)

        response = await endpoints.upsert_zeffy_link(
            "camp_1",
            ZeffyLinkUpsert(
                target_type=ZeffyLinkTarget.FUNDRAISING_CAMPAIGN,
                target_id=campaign.id,
                apply_from=PAID - timedelta(days=1),
            ),
            db=db_session,
            current_user=user,
        )

        assert response.target_name == "Engine fund"
        donations = (
            await db_session.scalars(
                select(Donation).where(Donation.organization_id == org_id)
            )
        ).all()
        assert len(donations) == 1

    async def test_with_no_start_date_only_new_payments_apply(self, db_session, scene):
        org_id, _, user = scene
        await ZeffySyncService(db_session).record_payment(
            org_id, "pay_1", zeffy_payment()
        )
        campaign = await _campaign(db_session, org_id)

        response = await endpoints.upsert_zeffy_link(
            "camp_1",
            ZeffyLinkUpsert(
                target_type=ZeffyLinkTarget.FUNDRAISING_CAMPAIGN,
                target_id=campaign.id,
            ),
            db=db_session,
            current_user=user,
        )

        assert response.apply_from > PAID
        listing = await endpoints.list_zeffy_payments(
            state=None, limit=50, offset=0, db=db_session, current_user=user
        )
        assert [p.state for p in listing.items] == [ZeffyPaymentState.BEFORE_START]

    async def test_another_departments_record_is_refused(self, db_session, scene):
        _, _, user = scene
        other_org = await _org(db_session)
        foreign = await _campaign(db_session, other_org)

        with pytest.raises(HTTPException) as caught:
            await endpoints.upsert_zeffy_link(
                "camp_1",
                ZeffyLinkUpsert(
                    target_type=ZeffyLinkTarget.FUNDRAISING_CAMPAIGN,
                    target_id=foreign.id,
                ),
                db=db_session,
                current_user=user,
            )
        assert caught.value.status_code == 400

    async def test_a_dues_link_needs_finance_manage(self, db_session, scene):
        org_id, user_id, user = scene
        schedule = DuesSchedule(
            organization_id=org_id,
            name="Annual dues",
            amount=Decimal("120"),
            frequency=DuesFrequency.ANNUAL,
            due_date=datetime.now(timezone.utc),
            created_by=user_id,
        )
        db_session.add(schedule)
        await db_session.flush()
        body = ZeffyLinkUpsert(
            target_type=ZeffyLinkTarget.DUES_SCHEDULE, target_id=schedule.id
        )

        with patch.object(endpoints, "user_has_permission", return_value=False):
            with pytest.raises(HTTPException) as caught:
                await endpoints.upsert_zeffy_link(
                    "camp_m", body, db=db_session, current_user=user
                )
        assert caught.value.status_code == 403

        with patch.object(endpoints, "user_has_permission", return_value=True):
            response = await endpoints.upsert_zeffy_link(
                "camp_m", body, db=db_session, current_user=user
            )
        assert response.target_id == schedule.id

    async def test_without_a_connection_nothing_is_linked(
        self, db_session, setup_org_and_admin
    ):
        org_id, user_id = setup_org_and_admin
        campaign = await _campaign(db_session, org_id)

        with pytest.raises(HTTPException) as caught:
            await endpoints.upsert_zeffy_link(
                "camp_1",
                ZeffyLinkUpsert(
                    target_type=ZeffyLinkTarget.FUNDRAISING_CAMPAIGN,
                    target_id=campaign.id,
                ),
                db=db_session,
                current_user=_user(org_id, user_id),
            )
        assert caught.value.status_code == 409

    async def test_an_earlier_start_rereads_the_campaign(self, db_session, scene):
        org_id, _, user = scene
        campaign = await _campaign(db_session, org_id)
        body = ZeffyLinkUpsert(
            target_type=ZeffyLinkTarget.FUNDRAISING_CAMPAIGN,
            target_id=campaign.id,
            apply_from=PAID,
        )
        await endpoints.upsert_zeffy_link(
            "camp_1", body, db=db_session, current_user=user
        )
        link = (await endpoints._links_by_campaign(db_session, org_id))["camp_1"]
        link.synced_through = PAID + timedelta(days=30)
        await db_session.flush()

        response = await endpoints.upsert_zeffy_link(
            "camp_1",
            body.model_copy(update={"apply_from": PAID - timedelta(days=365)}),
            db=db_session,
            current_user=user,
        )
        assert response.synced_through is None

    async def test_a_start_read_back_from_the_database_can_be_moved(
        self, db_session, scene
    ):
        # MySQL returns DATETIME without tzinfo while the request's date is
        # aware; comparing the two raised TypeError until both were read as UTC.
        org_id, _, user = scene
        campaign = await _campaign(db_session, org_id)
        body = ZeffyLinkUpsert(
            target_type=ZeffyLinkTarget.FUNDRAISING_CAMPAIGN,
            target_id=campaign.id,
            apply_from=PAID,
        )
        await endpoints.upsert_zeffy_link(
            "camp_1", body, db=db_session, current_user=user
        )
        link = (await endpoints._links_by_campaign(db_session, org_id))["camp_1"]
        link.synced_through = PAID + timedelta(days=30)
        link.sync_window_end = PAID + timedelta(days=40)
        link.sync_cursor = "pay_9"
        await db_session.flush()
        db_session.expire(link)

        response = await endpoints.upsert_zeffy_link(
            "camp_1",
            body.model_copy(update={"apply_from": PAID - timedelta(days=365)}),
            db=db_session,
            current_user=user,
        )

        assert response.synced_through is None
        await db_session.refresh(link)
        assert (link.sync_window_end, link.sync_cursor) == (None, None)


class TestStatusAndPayments:
    async def test_status_counts_payments_by_state(self, db_session, scene):
        org_id, _, user = scene
        service = ZeffySyncService(db_session)
        await service.record_payment(org_id, "pay_1", zeffy_payment("pay_1"))
        await service.record_payment(
            org_id, "pay_2", zeffy_payment("pay_2", status="pending")
        )

        status = await endpoints.get_zeffy_status(db=db_session, current_user=user)

        assert status.connected is True
        assert status.webhook_configured is False
        assert status.state_counts == {"unlinked": 1, "pending": 1}

    async def test_the_payer_email_is_never_returned(self, db_session, scene):
        org_id, _, user = scene
        await ZeffySyncService(db_session).record_payment(
            org_id, "pay_1", zeffy_payment()
        )
        listing = await endpoints.list_zeffy_payments(
            state=None, limit=50, offset=0, db=db_session, current_user=user
        )
        assert listing.total == 1
        assert "payer_email" not in ZeffyPaymentResponse.model_fields
        dumped = listing.model_dump(by_alias=True)
        assert "pat@example.org" not in str(dumped)
        assert dumped["items"][0]["payerName"] == "Pat Donor"

    async def test_an_anonymous_gifts_payer_is_hidden_from_a_view_only_caller(
        self, db_session, scene
    ):
        """GF2-28: ``/donations`` hides this donor from the same caller."""
        org_id, user_id, manager = scene
        campaign = await _campaign(db_session, org_id)
        service = ZeffySyncService(db_session)
        await _link(
            db_session, org_id, ZeffyLinkTarget.FUNDRAISING_CAMPAIGN, campaign.id
        )
        for payment_id in ("pay_named", "pay_anon"):
            await service.record_payment(org_id, payment_id, zeffy_payment(payment_id))

        async def rows(user):
            listing = await endpoints.list_zeffy_payments(
                state=None, limit=50, offset=0, db=db_session, current_user=user
            )
            return {row.zeffy_payment_id: row for row in listing.items}

        gift = await db_session.get(
            Donation, (await rows(manager))["pay_anon"].donation_id
        )
        # The receipt is made out to the payer, so it is not kept on the gift.
        assert "zeffy.example" not in (gift.notes or "")
        gift.is_anonymous = True
        await db_session.flush()

        seen = await rows(_user(org_id, user_id, ("fundraising.view",)))
        hidden, named = seen["pay_anon"], seen["pay_named"]
        assert (hidden.payer_name, hidden.receipt_url) == (None, None)
        assert hidden.payer_hidden is True
        assert named.payer_name == "Pat Donor"

        managed = await rows(manager)
        assert managed["pay_anon"].payer_name == "Pat Donor"

    async def test_another_departments_payments_are_not_listed(self, db_session, scene):
        _, _, user = scene
        other_org = await _org(db_session)
        await ZeffySyncService(db_session).record_payment(
            other_org, "pay_1", zeffy_payment()
        )
        listing = await endpoints.list_zeffy_payments(
            state=None, limit=50, offset=0, db=db_session, current_user=user
        )
        assert listing.total == 0


class TestConfirmDues:
    """ADV2-11: a held membership payment, and the treasurer's confirmation."""

    async def _held(self, db_session, org_id, user_id):
        member_id = await _member(db_session, org_id, "dana@fd.test")
        schedule, dues = await _dues(db_session, org_id, user_id, member_id)
        await _link(db_session, org_id, ZeffyLinkTarget.DUES_SCHEDULE, schedule.id)
        await ZeffySyncService(db_session).record_payment(
            org_id, "pay_1", zeffy_payment(amount=15000, email="dana@fd.test")
        )
        return member_id, dues

    async def test_the_list_marks_what_a_treasurer_can_confirm(self, db_session, scene):
        org_id, user_id, user = scene
        await self._held(db_session, org_id, user_id)
        await ZeffySyncService(db_session).record_payment(
            org_id, "pay_2", zeffy_payment("pay_2", campaign_id="camp_other")
        )

        listing = await endpoints.list_zeffy_payments(
            state=None, limit=50, offset=0, db=db_session, current_user=user
        )

        flags = {
            i.zeffy_payment_id: i.awaiting_dues_confirmation for i in listing.items
        }
        assert flags == {"pay_1": True, "pay_2": False}
        assert listing.model_dump(by_alias=True)["items"][0].keys() >= {
            "awaitingDuesConfirmation"
        }

    async def test_the_match_suggests_the_email_and_lists_open_dues(
        self, db_session, scene
    ):
        org_id, user_id, user = scene
        member_id, dues = await self._held(db_session, org_id, user_id)

        match = await endpoints.get_zeffy_dues_match(
            "pay_1", db=db_session, current_user=user
        )

        assert match.net_amount == Decimal("150.00")
        assert match.suggested_user_id == member_id
        assert [(c.user_id, c.member_dues_id, c.balance) for c in match.candidates] == [
            (member_id, dues.id, Decimal("120.00"))
        ]
        assert "dana@fd.test" not in str(match.model_dump())

    async def test_an_overpayment_without_the_choice_is_400_and_moves_nothing(
        self, db_session, scene
    ):
        org_id, user_id, user = scene
        member_id, dues = await self._held(db_session, org_id, user_id)

        with pytest.raises(HTTPException) as caught:
            await endpoints.confirm_zeffy_dues_payment(
                "pay_1",
                ZeffyDuesConfirm(user_id=member_id),
                db=db_session,
                current_user=user,
            )

        assert caught.value.status_code == 400
        await db_session.refresh(dues)
        assert dues.amount_paid == Decimal("0.00")

    async def test_confirming_credits_the_dues_and_is_audited(self, db_session, scene):
        org_id, user_id, user = scene
        member_id, dues = await self._held(db_session, org_id, user_id)

        with patch.object(endpoints, "log_audit_event") as audit:
            response = await endpoints.confirm_zeffy_dues_payment(
                "pay_1",
                ZeffyDuesConfirm(user_id=member_id, excess_as_donation=True),
                db=db_session,
                current_user=user,
            )

        assert response.state == ZeffyPaymentState.APPLIED
        assert response.member_dues_id == dues.id
        await db_session.refresh(dues)
        assert dues.status == DuesStatus.PAID
        audit.assert_called_once()
        kwargs = audit.call_args.kwargs
        assert kwargs["event_type"] == "zeffy_dues_payment_confirmed"
        assert kwargs["user_id"] == user_id
        assert kwargs["event_data"]["target_user_id"] == member_id
        assert kwargs["event_data"]["excess_as_donation"] is True

    async def test_a_second_confirmation_is_409(self, db_session, scene):
        org_id, user_id, user = scene
        member_id, _ = await self._held(db_session, org_id, user_id)
        body = ZeffyDuesConfirm(user_id=member_id, excess_as_donation=True)
        with patch.object(endpoints, "log_audit_event"):
            await endpoints.confirm_zeffy_dues_payment(
                "pay_1", body, db=db_session, current_user=user
            )

            with pytest.raises(HTTPException) as caught:
                await endpoints.confirm_zeffy_dues_payment(
                    "pay_1", body, db=db_session, current_user=user
                )

        assert caught.value.status_code == 409

    async def test_another_departments_payment_is_404(self, db_session, scene):
        org_id, user_id, user = scene
        other_org = await _org(db_session)
        await ZeffySyncService(db_session).record_payment(
            other_org, "pay_x", zeffy_payment("pay_x")
        )

        for call in (
            endpoints.get_zeffy_dues_match("pay_x", db=db_session, current_user=user),
            endpoints.confirm_zeffy_dues_payment(
                "pay_x",
                ZeffyDuesConfirm(user_id=user_id),
                db=db_session,
                current_user=user,
            ),
        ):
            with pytest.raises(HTTPException) as caught:
                await call
            assert caught.value.status_code == 404


class TestMarkHandled:
    """Clearing a payment that needs review, once it has been dealt with."""

    async def _for_review(self, db_session, org_id):
        """A Zeffy gift whose donation was deleted in the Logbook."""
        campaign = await _campaign(db_session, org_id)
        await _link(
            db_session, org_id, ZeffyLinkTarget.FUNDRAISING_CAMPAIGN, campaign.id
        )
        service = ZeffySyncService(db_session)
        row = await service.record_payment(org_id, "pay_1", zeffy_payment())
        await db_session.execute(
            text("UPDATE zeffy_payments SET donation_id = NULL WHERE id = :i"),
            {"i": row.id},
        )
        await db_session.refresh(row)
        await service.record_payment(org_id, "pay_1", zeffy_payment())
        return row

    async def _handle(self, db_session, user, row, note="  Entered twice.  "):
        return await endpoints.mark_zeffy_payment_handled(
            row.zeffy_payment_id,
            ZeffyMarkHandled(
                note=note,
                reviewed_detail=row.state_detail,
                reviewed_refunded_amount=row.refunded_amount,
            ),
            db=db_session,
            current_user=user,
        )

    async def test_it_leaves_the_review_count_and_is_audited(self, db_session, scene):
        org_id, user_id, user = scene
        row = await self._for_review(db_session, org_id)

        with patch.object(endpoints, "log_audit_event") as audit:
            response = await self._handle(db_session, user, row)

        assert response.state == ZeffyPaymentState.HANDLED
        assert response.handled_note == "Entered twice."
        assert response.handled_by_name
        status = await endpoints.get_zeffy_status(db=db_session, current_user=user)
        assert status.state_counts == {"handled": 1}
        audit.assert_called_once()
        kwargs = audit.call_args.kwargs
        assert kwargs["event_type"] == "zeffy_payment_marked_handled"
        assert kwargs["user_id"] == user_id
        assert kwargs["organization_id"] == org_id
        assert kwargs["event_data"]["note"] == "Entered twice."
        assert kwargs["event_data"]["zeffy_payment_id"] == "pay_1"

    async def test_a_second_press_is_409(self, db_session, scene):
        org_id, _, user = scene
        row = await self._for_review(db_session, org_id)
        await self._handle(db_session, user, row)

        with pytest.raises(HTTPException) as caught:
            await self._handle(db_session, user, row)
        assert caught.value.status_code == 409

    async def test_another_departments_payment_is_404(self, db_session, scene):
        _, _, user = scene
        row = await self._for_review(db_session, await _org(db_session))

        with pytest.raises(HTTPException) as caught:
            await self._handle(db_session, user, row)
        assert caught.value.status_code == 404
        assert row.state == ZeffyPaymentState.NEEDS_REVIEW

    @pytest.mark.parametrize("note", ["", "   ", "x" * 501])
    def test_a_note_is_required_and_limited(self, note):
        with pytest.raises(ValidationError):
            ZeffyMarkHandled(
                note=note, reviewed_detail="Changed.", reviewed_refunded_amount=0
            )

    async def test_the_note_is_only_for_those_who_manage_the_money(
        self, db_session, scene
    ):
        org_id, user_id, user = scene
        row = await self._for_review(db_session, org_id)
        await self._handle(db_session, user, row)

        async def seen(*permissions):
            listing = await endpoints.list_zeffy_payments(
                state=ZeffyPaymentState.HANDLED,
                limit=50,
                offset=0,
                db=db_session,
                current_user=_user(org_id, user_id, permissions),
            )
            return listing.items[0]

        viewer = await seen("fundraising.view")
        assert viewer.handled_note is None
        assert viewer.handled_by_name
        assert viewer.handled_at
        assert (await seen("fundraising.manage")).handled_note == "Entered twice."
        treasurer = await seen("fundraising.view", "finance.manage")
        assert treasurer.handled_note == "Entered twice."
