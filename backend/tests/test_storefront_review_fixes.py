"""
What the store tells people about money, sizes and windows must be what the
records say (full review, 2026-12-23).

Database-backed: each rule lives in SQL or in the row a write leaves behind.
"""

import csv
import io
import uuid
from datetime import timedelta
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import storefront as storefront_endpoints
from app.api.v1.endpoints.storefront import _payment_event_payload
from app.core.database import get_db
from app.models.storefront import (
    StoreOrderEventType,
    StoreOrderStatus,
    StoreOrderWindow,
    StorePaymentEventStatus,
    StorePaymentMethod,
    StorePaymentPolicy,
    StorePaymentStatus,
    StoreProduct,
    StoreProductStatus,
    StoreProductVariant,
    StoreWindowStatus,
)
from app.models.user import Organization
from app.services.storefront_service import StorefrontService
from tests.minutes_support import _org, _user
from tests.test_storefront_reconciliation import (
    _capture,
    _make_member,
    _make_org,
    _placed_order,
)

pytestmark = pytest.mark.integration


async def _csv_rows(service, org_id):
    chunks = await service.stream_orders_csv(org_id)
    text = "".join([chunk async for chunk in chunks])
    return list(csv.DictReader(io.StringIO(text)))


async def _emailing(service, org_id):
    """Switch member mail on and record what is sent instead of sending it."""
    await service.update_settings(
        org_id, {"send_status_updates": True, "send_payment_receipts": True}
    )
    service.notifications._send = AsyncMock(return_value=1)
    return service.notifications._send


def _bodies(send):
    return [call.args[4] for call in send.await_args_list]


async def _product(db, org, sizes=(), **fields):
    product = StoreProduct(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Polo",
        price=Decimal("20.00"),
        status=StoreProductStatus.ACTIVE,
        **fields,
    )
    db.add(product)
    await db.flush()
    for index, (label, stock) in enumerate(sizes):
        db.add(
            StoreProductVariant(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                product_id=product.id,
                label=label,
                stock_quantity=stock,
                sort_order=index,
            )
        )
    await db.flush()
    return product


async def _window(db, org, status=StoreWindowStatus.OPEN, **fields):
    window = StoreOrderWindow(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Spring",
        status=status,
        include_all_products=True,
        **fields,
    )
    db.add(window)
    await db.flush()
    return window


class TestWhatIsOwed:
    async def test_every_order_left_off_the_vendor_sheet_is_counted(self, db_session):
        """The held sizes included a reported payment, the count did not."""
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        await service.update_settings(
            org.id, {"payment_policy": StorePaymentPolicy.BEFORE_VENDOR_ORDER}
        )
        await service.report_payment(
            order.id, org.id, order.user_id, StorePaymentMethod.PAYPAL
        )

        summary = await service.get_window_summary(order.window_id, org.id)

        assert sum(row["quantity"] for row in summary["held_totals"]) == 1
        assert summary["held_order_count"] == 1

    async def test_the_export_shows_nothing_due_on_a_waived_order(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        await service.waive_order_payment(order.id, org.id, None, notify_member=False)

        (row,) = await _csv_rows(service, org.id)
        assert row["Balance Due"] == "0.00"

    async def test_the_export_shows_nothing_due_on_an_overpaid_order(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        await service.record_payment(
            order.id, org.id, Decimal("60.00"), None, allow_overpayment=True
        )

        (row,) = await _csv_rows(service, org.id)
        assert row["Balance Due"] == "0.00"

    async def test_a_payment_matched_to_a_waived_order_shows_no_balance(
        self, db_session
    ):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        await service.waive_order_payment(order.id, org.id, None, notify_member=False)
        event = await service.record_external_payment(
            org.id, "paypal", _capture(order.order_number, Decimal("40.00"))
        )
        event = await service.get_payment_event(event.id, org.id, for_update=True)

        assert _payment_event_payload(event)["matched_order_balance"] == Decimal("0")

    async def test_a_refunded_member_is_not_asked_to_pay_again(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        await service.record_payment(order.id, org.id, None, None, notify_member=False)
        send = await _emailing(service, org.id)

        refunded = await service.refund_order(order.id, org.id, None)

        (body,) = _bodies(send)
        assert "Balance due" not in body
        settings = await service.get_settings(org.id)
        assert service.build_payment_instructions(refunded, settings) is None
        summary = await service.get_window_summary(order.window_id, org.id)
        assert summary["outstanding"] == Decimal("0.00")

    async def test_refunding_a_cancelled_order_does_not_ask_for_payment(
        self, db_session
    ):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        await service.record_payment(order.id, org.id, None, None, notify_member=False)
        await service.cancel_order(order.id, org.id, None, notify_member=False)
        send = await _emailing(service, org.id)

        await service.refund_order(order.id, org.id, None, amount=Decimal("20.00"))

        (body,) = _bodies(send)
        assert "Balance due" not in body


class TestWhatTheMemberIsTold:
    async def test_a_refund_with_a_reason_still_states_the_amount(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        await service.record_payment(order.id, org.id, None, None, notify_member=False)
        send = await _emailing(service, org.id)

        refunded = await service.refund_order(
            order.id, org.id, None, amount=Decimal("5.00"), reason="Wrong colour"
        )

        (body,) = _bodies(send)
        assert "$5.00" in body
        assert "Wrong colour" in body
        entry = next(
            e for e in refunded.events if e.event_type == StoreOrderEventType.REFUNDED
        )
        assert "$5.00" in entry.message
        assert "Wrong colour" in entry.message

    async def test_a_waiver_with_a_reason_still_says_nothing_is_due(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        send = await _emailing(service, org.id)

        waived = await service.waive_order_payment(
            order.id, org.id, None, reason="Retirement gift"
        )

        (body,) = _bodies(send)
        assert "No payment is due on this order." in body
        assert "Retirement gift" in body
        assert any(
            "Payment waived by the department" in (e.message or "")
            and "Retirement gift" in (e.message or "")
            for e in waived.events
        )

    async def test_a_reported_payment_names_the_method_as_the_screen_does(
        self, db_session
    ):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        reported = await service.report_payment(
            order.id, org.id, order.user_id, StorePaymentMethod.PAYPAL
        )

        assert any(
            e.message == "Member reported payment via PayPal" for e in reported.events
        )


class TestStatusChanges:
    async def test_marking_paid_by_status_records_who_and_how_much(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        treasurer = await _make_member(db_session, org)

        paid = await service.update_order_status(
            order.id, org.id, StoreOrderStatus.PAID, treasurer.id, notify_member=False
        )

        assert paid.payment_status == StorePaymentStatus.PAID
        assert paid.payment_verified_by == treasurer.id
        (entry,) = [
            e
            for e in paid.events
            if e.event_type == StoreOrderEventType.PAYMENT_RECORDED
        ]
        assert "$45.00" in entry.message


class TestCatalogEdits:
    async def test_removing_every_option_from_a_product_that_needs_one(
        self, db_session
    ):
        """Such a product silently left the store; creating one is refused."""
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        product = await _product(
            db_session, org, sizes=[("Small", None)], requires_variant=True
        )
        product = await service.get_product(product.id, org.id, reload=True)

        with pytest.raises(ValueError, match="must define at least one variant"):
            await service.update_product(product.id, org.id, {"variants": []})

    async def test_requiring_personalization_that_is_switched_off(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        product = await _product(db_session, org, personalization_enabled=True)

        with pytest.raises(ValueError, match="Personalization must be enabled"):
            await service.update_product(
                product.id,
                org.id,
                {"personalization_enabled": False, "personalization_required": True},
            )

    async def test_a_removed_size_can_be_added_back(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        product = await _product(db_session, org, sizes=[("S", None), ("M", None)])
        product = await service.get_product(product.id, org.id, reload=True)
        small, medium = (
            next(v for v in product.variants if v.label == label)
            for label in ("S", "M")
        )
        medium_id = medium.id
        keep = {"id": small.id, "label": "S", "price_delta": Decimal("0")}
        await service.update_product(product.id, org.id, {"variants": [keep]})

        updated = await service.update_product(
            product.id,
            org.id,
            {"variants": [keep, {"label": "M", "price_delta": Decimal("2.00")}]},
        )

        active = {v.label: v for v in updated.variants if v.is_active}
        assert set(active) == {"S", "M"}
        assert active["M"].id == medium_id
        assert active["M"].price_delta == Decimal("2.00")


class TestStorefrontOffers:
    async def test_an_item_with_every_size_sold_out_is_not_available(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _product(
            db_session, org, sizes=[("S", 0), ("M", 0)], requires_variant=True
        )
        window = await _window(db_session, org)

        (offer,) = await service._build_offers(org.id, window, None)

        assert offer["is_available"] is False


class TestVendorOrder:
    async def test_corrected_vendor_details_can_be_cleared(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        window = await _window(db_session, org, status=StoreWindowStatus.CLOSED)
        await service.record_vendor_order(
            window.id,
            org.id,
            None,
            vendor_name="Acme",
            vendor_reference="PO-1",
            notify_members=False,
        )

        result = await service.record_vendor_order(
            window.id,
            org.id,
            None,
            vendor_name="Acme",
            vendor_reference="",
            notify_members=False,
        )

        assert result["window"].vendor_name == "Acme"
        assert result["window"].vendor_reference is None

    async def test_correcting_the_details_keeps_the_day_it_was_ordered(
        self, db_session
    ):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        window = await _window(db_session, org, status=StoreWindowStatus.CLOSED)
        first = await service.record_vendor_order(
            window.id, org.id, None, vendor_name="Acme", notify_members=False
        )
        ordered_at = first["window"].vendor_ordered_at.replace(
            year=first["window"].vendor_ordered_at.year - 1
        )
        first["window"].vendor_ordered_at = ordered_at
        await db_session.commit()

        result = await service.record_vendor_order(
            window.id, org.id, None, vendor_name="Acme Inc", notify_members=False
        )

        assert result["window"].vendor_ordered_at == ordered_at


class TestPaymentEvents:
    async def test_a_payment_applied_meanwhile_cannot_be_dismissed(
        self, db_session, monkeypatch
    ):
        """The dismissal must decide on the row as it is under the lock."""
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        event = await service.record_external_payment(org.id, "paypal", _capture())
        assert event.status != StorePaymentEventStatus.APPLIED
        locked = []
        real = service.get_payment_event

        async def spy(*args, **kwargs):
            locked.append(kwargs.get("for_update", False))
            return await real(*args, **kwargs)

        monkeypatch.setattr(service, "get_payment_event", spy)
        await service.ignore_payment_event(event.id, org.id, None)

        assert locked[0] is True

    async def test_an_unmatched_payment_is_applied_by_order_number(self, db_session):
        """The number is the only name for an order that any screen shows."""
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        event = await service.record_external_payment(org.id, "paypal", _capture())
        assert event.matched_order_id is None

        applied = await service.apply_payment_event(
            event.id, org.id, None, order_id=f" {order.order_number.lower()} "
        )

        assert applied.matched_order_id == order.id

    async def test_the_payers_contact_details_are_not_kept_in_plain_text(
        self, db_session
    ):
        """``payer_email`` is encrypted; the stored payload undid that."""
        org = await _make_org(db_session)
        raw = {
            "id": "WH-1",
            "resource": {
                "amount": {"value": "45.00"},
                "payer": {
                    "email_address": "pat@example.org",
                    "name": {"given_name": "Pat"},
                    "address": {"address_line_1": "12 Elm St"},
                    "phone": {"phone_number": {"national_number": "7035550100"}},
                },
                "shipping": {"address": {"address_line_1": "12 Elm St"}},
            },
        }

        event = await StorefrontService(db_session).record_external_payment(
            org.id, "paypal", _capture(), raw_payload=raw
        )

        assert event.payer_email == "pat@example.org"
        assert event.raw_payload == {
            "id": "WH-1",
            "resource": {
                "amount": {"value": "45.00"},
                "payer": {"name": {"given_name": "Pat"}},
                "shipping": {},
            },
        }
        assert raw["resource"]["payer"]["email_address"] == "pat@example.org"

    async def test_a_payment_in_another_currency_is_not_added_to_the_order(
        self, db_session
    ):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        event = await service.record_external_payment(
            org.id, "paypal", _capture(order.order_number, currency="EUR")
        )
        assert event.status != StorePaymentEventStatus.APPLIED

        with pytest.raises(ValueError, match="in EUR"):
            await service.apply_payment_event(event.id, org.id, None)

    async def test_another_departments_order_number_is_not_found(self, db_session):
        org = await _make_org(db_session)
        other = await _make_org(db_session)
        service = StorefrontService(db_session)
        theirs = await _placed_order(db_session, other, service)
        theirs.order_number = "ORD-2026-9999"
        await db_session.flush()
        event = await service.record_external_payment(org.id, "paypal", _capture())

        with pytest.raises(ValueError, match="Order not found"):
            await service.apply_payment_event(
                event.id, org.id, None, order_id="ORD-2026-9999"
            )


class TestWindowNotices:
    @pytest.mark.parametrize(("enabled", "notices"), [(True, 1), (False, 0)])
    async def test_ordering_is_announced_only_while_the_store_is_on(
        self, db_session, enabled, notices
    ):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await service.update_settings(
            org.id, {"is_enabled": enabled, "send_window_opened": True}
        )
        service.notifications.send_window_opened = AsyncMock(return_value=3)
        window = await _window(
            db_session, org, status=StoreWindowStatus.DRAFT, notify_on_open=True
        )

        opened = await service.open_window(window.id, org.id)

        assert opened.status == StoreWindowStatus.OPEN
        assert service.notifications.send_window_opened.await_count == notices


class TestOrderExport:
    async def test_the_export_holds_the_orders_the_list_is_showing(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        paid = await _placed_order(db_session, org, service)
        await _placed_order(db_session, org, service)
        await service.record_payment(paid.id, org.id, None, None, notify_member=False)

        chunks = await service.stream_orders_csv(
            org.id,
            payment_status=StorePaymentStatus.PAID,
            payment_method=StorePaymentMethod.PAYPAL,
            search=paid.order_number,
            submitted_within_hours=24,
            open_only=True,
        )
        text = "".join([chunk async for chunk in chunks])

        rows = list(csv.DictReader(io.StringIO(text)))
        assert [row["Order Number"] for row in rows] == [paid.order_number]


class TestStoreSettings:
    async def test_members_must_have_a_way_to_receive_an_order(self, db_session):
        """With both off, checkout still offered pickup and then refused it."""
        org = await _make_org(db_session)
        service = StorefrontService(db_session)

        with pytest.raises(ValueError, match="pickup or shipping"):
            await service.update_settings(
                org.id, {"allow_pickup": False, "allow_shipping": False}
            )


class TestStaffAlertForAReportedPayment:
    async def test_it_says_a_payment_was_reported(self, db_session, monkeypatch):
        """It was the new-order alert word for word, sent a second time."""
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        await service.update_settings(
            org.id,
            {
                "notify_admins_on_order": True,
                "notify_emails": ["quartermaster@example.org"],
            },
        )
        bell = AsyncMock()
        monkeypatch.setattr("app.services.officer_alert_copies.add_in_app_copies", bell)
        service.notifications._send = AsyncMock(return_value=1)

        await service.report_payment(
            order.id,
            org.id,
            order.user_id,
            StorePaymentMethod.PAYPAL,
            reference="TX-9",
        )

        assert "reported a payment" in bell.await_args.kwargs["message"]
        sent = service.notifications._send.await_args
        assert "reported a payment by PayPal" in sent.args[4]
        assert "TX-9" in sent.kwargs["context"]["member_notes_html"]


@pytest.fixture
async def store_admin(db_session, monkeypatch):
    """The store's endpoints as a manager, with the audit events they write."""
    org_id = await _org(db_session, "Audit FD")
    manager = await _user(db_session, org_id, "Manager", ["storefront.manage"])
    events = AsyncMock()
    monkeypatch.setattr(storefront_endpoints, "log_audit_event", events)
    app = FastAPI()
    app.include_router(storefront_endpoints.router, prefix="/store")

    async def _current_user():
        await db_session.refresh(manager, ["positions"])
        return manager

    app.dependency_overrides[get_current_user] = _current_user
    app.dependency_overrides[get_db] = lambda: db_session
    async with AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=True),
        base_url="http://test",
    ) as client:
        yield org_id, client, events


class TestVendorOrderDetails:
    async def test_a_null_detail_is_cleared_and_an_omitted_one_is_kept(
        self, store_admin
    ):
        _org_id, client, _events = store_admin
        created = await client.post("/store/windows", json={"name": "Spring"})
        url = f"/store/windows/{created.json()['id']}"
        await client.post(f"{url}/open", json={"notifyMembers": False})
        await client.post(
            f"{url}/vendor-order",
            json={
                "vendorName": "Acme",
                "vendorReference": "PO-1",
                "expectedDeliveryDate": "2027-03-01",
                "notifyMembers": False,
            },
        )

        # The delivery slipped with no new date, and the reference was wrong.
        response = await client.post(
            f"{url}/vendor-order",
            json={
                "vendorReference": None,
                "expectedDeliveryDate": None,
                "notifyMembers": False,
            },
        )

        window = response.json()["window"]
        assert window["vendorName"] == "Acme"
        assert window["vendorReference"] is None
        assert window["expectedDeliveryDate"] is None


class TestAuditTrail:
    async def test_catalog_and_window_changes_are_recorded(self, store_admin):
        _org_id, client, events = store_admin

        product = await client.post("/store/products", json={"name": "Cap", "price": 9})
        product_url = f"/store/products/{product.json()['id']}"
        await client.put(product_url, json={"price": 12})
        await client.delete(product_url)
        window = await client.post("/store/windows", json={"name": "Spring"})
        window_url = f"/store/windows/{window.json()['id']}"
        await client.put(window_url, json={"name": "Spring sale"})
        await client.delete(window_url)
        other = await client.post("/store/windows", json={"name": "Autumn"})
        await client.post(f"/store/windows/{other.json()['id']}/cancel")

        assert [c.kwargs["event_type"] for c in events.await_args_list] == [
            "store_product_created",
            "store_product_updated",
            "store_product_archived",
            "store_window_created",
            "store_window_updated",
            "store_window_deleted",
            "store_window_created",
            "store_window_cancelled",
        ]
        price_change = events.await_args_list[1].kwargs["event_data"]
        assert price_change["price"] == "12.00"

    async def test_settling_an_order_by_status_is_recorded(
        self, store_admin, db_session
    ):
        org_id, client, events = store_admin
        service = StorefrontService(db_session)
        org = await db_session.get(Organization, org_id)
        orders = [await _placed_order(db_session, org, service) for _ in range(3)]

        for path, body in [
            (f"{orders[0].id}/status", {"status": "paid", "notifyMember": False}),
            ("bulk-status", {"orderIds": [orders[1].id], "status": "ordered"}),
            (f"{orders[2].id}/cancel", {"reason": "Duplicate"}),
        ]:
            response = await client.post(f"/store/orders/{path}", json=body)
            assert response.status_code == 200, response.text

        assert [c.kwargs["event_type"] for c in events.await_args_list] == [
            "store_order_status_changed",
            "store_orders_bulk_status_changed",
            "store_order_cancelled",
        ]


class TestPaymentReminder:
    async def test_a_reminder_that_did_not_go_out_is_tried_again(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        order = await _placed_order(db_session, org, service)
        await service.update_settings(org.id, {"send_payment_reminders": True})
        order.submitted_at = order.submitted_at - timedelta(days=30)
        await db_session.commit()
        service.notifications.send_payment_reminder = AsyncMock(side_effect=[0, 1])

        assert await service.run_payment_reminders(org.id) == 0
        assert await service.run_payment_reminders(org.id) == 1
        assert await service.run_payment_reminders(org.id) == 0
