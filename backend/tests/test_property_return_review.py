"""The return letter, reminders and departure clearance agree with the records.

From the line-by-line review of inventory.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select

from app.models.inventory import (
    CheckOutRecord,
    DepartureClearanceItem,
    InventoryItem,
    ItemCondition,
    ItemIssuance,
    PropertyReturnReminder,
    TrackingType,
)
from app.models.operational_rank import OperationalRank
from app.models.user import Organization, Position, User, UserStatus
from app.services.departure_clearance_service import DepartureClearanceService
from app.services.email_service import EmailService
from app.services.email_template_service import (
    build_items_list_html,
    build_items_list_text,
)
from app.services.property_return_reminder_service import (
    PropertyReturnReminderService,
)
from app.services.property_return_service import PropertyReturnService

pytestmark = pytest.mark.integration

EASTERN = ZoneInfo("America/New_York")


async def _setup(db, days_ago=35, **member_columns):
    org = Organization(
        name="Return FD",
        slug=f"return-{uuid.uuid4().hex[:8]}",
        timezone="America/New_York",
    )
    db.add(org)
    await db.flush()

    def user(first, **columns):
        return User(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            username=f"m-{uuid.uuid4().hex[:8]}",
            first_name=first,
            last_name="Avery",
            password_hash="x",
            **{"email": f"{uuid.uuid4().hex[:8]}@example.test", **columns},
        )

    member = user(
        "Jordan",
        status=UserStatus.DROPPED_VOLUNTARY,
        status_changed_at=datetime.now(timezone.utc) - timedelta(days=days_ago),
        **member_columns,
    )
    officer = user("Casey", rank="deputy_chief")
    position = Position(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Quartermaster",
        slug="quartermaster",
        permissions=[],
    )
    officer.positions.append(position)
    db.add_all([member, officer, position])
    await db.flush()
    return org, member, officer


async def _item(db, org, **columns):
    item = InventoryItem(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        active=True,
        **{"name": "Shirt", "tracking_type": TrackingType.POOL, **columns},
    )
    db.add(item)
    await db.flush()
    return item


async def _issue(db, org, member, item, quantity):
    db.add(
        ItemIssuance(
            organization_id=org.id,
            user_id=member.id,
            item_id=item.id,
            quantity_issued=quantity,
        )
    )
    await db.flush()


def _sending(*outcomes):
    """Stand in for the mail server: each call returns or raises the next outcome."""
    return patch.object(EmailService, "send_email", AsyncMock(side_effect=outcomes))


async def _run(db, org):
    return await PropertyReturnReminderService(db).process_reminders(org.id)


async def _reminders(db, org):
    rows = await db.execute(
        select(PropertyReturnReminder).where(
            PropertyReturnReminder.organization_id == org.id
        )
    )
    return rows.scalars().all()


class TestValues:
    async def test_issued_stock_is_worth_the_same_everywhere(self, db_session):
        org, member, officer = await _setup(db_session)
        shirt = await _item(
            db_session,
            org,
            quantity=38,
            quantity_issued=2,
            current_value=Decimal("25.00"),
        )
        await _issue(db_session, org, member, shirt, 2)

        letter, _html = await PropertyReturnService(db_session).generate_report(
            member.id, org.id, "dropped_voluntary", officer.id
        )
        listed = await PropertyReturnReminderService(db_session)._get_outstanding_items(
            member.id, org.id
        )
        clearance, error = await DepartureClearanceService(
            db_session
        ).initiate_clearance(member.id, org.id, officer.id)

        assert error is None
        assert letter["total_value"] == Decimal("50.00")
        assert listed["total_value"] == Decimal("50.00")
        assert clearance.total_value == Decimal("50.00")
        assert listed["items"][0]["name"] == "Shirt (x2)"

    async def test_a_value_of_zero_is_not_replaced_by_the_price(self, db_session):
        org, member, officer = await _setup(db_session)
        radio = await _item(
            db_session,
            org,
            tracking_type=TrackingType.INDIVIDUAL,
            current_value=Decimal("0.00"),
            purchase_price=Decimal("900.00"),
        )
        unvalued = await _item(
            db_session,
            org,
            tracking_type=TrackingType.INDIVIDUAL,
            current_value=None,
            purchase_price=Decimal("40.00"),
        )
        for item in (radio, unvalued):
            db_session.add(
                CheckOutRecord(
                    organization_id=org.id,
                    user_id=member.id,
                    item_id=item.id,
                    checked_out_by=officer.id,
                )
            )
        await db_session.flush()

        letter, _html = await PropertyReturnService(db_session).generate_report(
            member.id, org.id, "dropped_voluntary", officer.id
        )
        listed = await PropertyReturnReminderService(db_session)._get_outstanding_items(
            member.id, org.id
        )
        clearance, _error = await DepartureClearanceService(
            db_session
        ).initiate_clearance(member.id, org.id, officer.id)
        stored = await db_session.scalars(
            select(DepartureClearanceItem.item_value).where(
                DepartureClearanceItem.clearance_id == clearance.id
            )
        )

        assert letter["total_value"] == Decimal("40.00")
        assert listed["total_value"] == Decimal("40.00")
        assert sorted(stored.all()) == [Decimal("0.00"), Decimal("40.00")]


class TestReminder:
    async def _holding(self, db, **setup):
        org, member, officer = await _setup(db, **setup)
        item = await _item(db, org, quantity_issued=1, current_value=Decimal("25.00"))
        await _issue(db, org, member, item, 1)
        return org, member, officer

    async def test_it_goes_to_a_member_holding_only_issued_stock(self, db_session):
        org, member, _officer = await self._holding(db_session)

        with _sending((1, 0), (1, 0)) as send:
            report = await _run(db_session, org)

        assert report["reminders_sent"] == 1
        assert send.await_args_list[0].kwargs["to_emails"] == [member.email]
        assert "Shirt" in send.await_args_list[0].kwargs["html_body"]

    async def test_its_deadline_is_the_one_in_the_letter(self, db_session):
        org, member, officer = await self._holding(db_session)
        await DepartureClearanceService(db_session).initiate_clearance(
            member.id,
            org.id,
            officer.id,
            return_deadline_days=21,
            counted_from=member.status_changed_at,
        )
        due = member.status_changed_at.replace(tzinfo=timezone.utc) + timedelta(days=21)

        with _sending((1, 0), (1, 0)) as send:
            await _run(db_session, org)

        body = send.await_args_list[0].kwargs["text_body"]
        assert f"Return Deadline: {due.astimezone(EASTERN):%B %d, %Y}" in body

    async def test_without_a_clearance_the_default_period_is_used(self, db_session):
        org, member, _officer = await self._holding(db_session)
        due = member.status_changed_at.replace(tzinfo=timezone.utc) + timedelta(days=14)

        with _sending((1, 0), (1, 0)) as send:
            await _run(db_session, org)

        body = send.await_args_list[0].kwargs["text_body"]
        assert f"Return Deadline: {due.astimezone(EASTERN):%B %d, %Y}" in body

    async def test_the_officers_are_told_when_the_member_was_not_emailed(
        self, db_session
    ):
        org, member, _officer = await self._holding(db_session)

        with _sending((0, 1), (1, 0)) as send:
            report = await _run(db_session, org)

        summary = send.await_args_list[1].kwargs["html_body"]
        assert "was not sent to" in summary
        assert "the email could not be sent" in summary
        assert report["reminders_sent"] == 0
        assert report["members_not_emailed"] == 1
        (overdue,) = await PropertyReturnReminderService(
            db_session
        ).get_overdue_returns(org.id)
        assert overdue["user_id"] == member.id
        assert overdue["reminders_sent"] == []
        assert overdue["reminders_not_emailed"] == ["30_day"]

    async def test_a_failed_email_is_tried_again_without_a_second_summary(
        self, db_session
    ):
        org, member, _officer = await self._holding(db_session)
        with _sending((0, 1), (1, 0)):
            await _run(db_session, org)

        with _sending((1, 0)) as send:
            report = await _run(db_session, org)

        assert [c.kwargs["to_emails"] for c in send.await_args_list] == [[member.email]]
        assert report["reminders_sent"] == 1
        with _sending() as send:
            await _run(db_session, org)
        send.assert_not_awaited()
        (reminder,) = await _reminders(db_session, org)
        assert reminder.sent_to_member

    async def test_it_stops_trying_after_a_week(self, db_session):
        org, _member, _officer = await self._holding(db_session)
        with _sending((0, 1), (1, 0)):
            await _run(db_session, org)
        (reminder,) = await _reminders(db_session, org)
        reminder.sent_at = datetime.now(timezone.utc) - timedelta(days=8)
        await db_session.flush()

        with _sending() as send:
            await _run(db_session, org)

        send.assert_not_awaited()


class TestLetter:
    async def test_its_date_condition_and_signature(self, db_session):
        org, member, officer = await _setup(db_session)
        db_session.add(
            OperationalRank(
                organization_id=org.id,
                rank_code="deputy_chief",
                display_name="Deputy Chief of Operations",
            )
        )
        item = await _item(db_session, org, condition=ItemCondition.OUT_OF_SERVICE)
        await _issue(db_session, org, member, item, 1)
        left = date.today() - timedelta(days=40)

        _data, html = await PropertyReturnService(db_session).generate_report(
            member.id, org.id, "dropped_voluntary", officer.id, effective_date=left
        )

        today = f"{datetime.now(EASTERN):%B %d, %Y}"
        assert f"This document was generated on {today}" in html
        assert html.count(f"{left:%B %d, %Y}") == 1
        assert ">out of service</td>" in html
        assert "Deputy Chief of Operations" in html
        assert "deputy_chief" not in html

    async def test_the_email_list_words_the_condition(self):
        items = [{"name": "Coat", "condition": "out_of_service", "value": 1}]

        assert "Condition: Out Of Service" in build_items_list_html(items, 1, True)
        assert "Condition: Out Of Service" in build_items_list_text(items, 1, True)
