"""
Database-backed tests for StorefrontService.

These are the paths that pure-logic tests cannot reach: the order-number
allocator, the SQL rollups (which previously truncated at one page), the
stock/limit enforcement, the payment ledger, and — most importantly —
cross-tenant isolation. They also exercise the storefront migration, since
the schema has to exist for any of this to run.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select

from app.api.v1.endpoints import storefront as storefront_endpoints
from app.core.utils import safe_error_detail
from app.models.notification import NotificationChannel, NotificationLog
from app.models.storefront import (
    StoreFulfillmentMethod,
    StoreOrderEvent,
    StoreOrderEventType,
    StoreOrderStatus,
    StoreOrderWindow,
    StorePaymentMethod,
    StorePaymentPolicy,
    StorePaymentStatus,
    StoreProduct,
    StoreProductStatus,
    StoreProductVariant,
    StoreWindowProduct,
    StoreWindowStatus,
)
from app.models.user import Organization, User
from app.schemas.storefront import (
    StoreDashboardResponse,
    StoreOrderPaymentReportRejection,
    StoreOrderResponse,
    StoreVendorOrderRequest,
    StoreVendorOrderResult,
)
from app.services.separation_of_duties import SeparationOfDutiesError
from app.services.storefront_service import StorefrontService
from app.utils.storefront_payments import build_payment_options

pytestmark = pytest.mark.integration


# ======================================================================
# Fixtures / helpers
# ======================================================================


async def _make_org(db, name="Storefront FD"):
    org = Organization(name=name, slug=f"store-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _make_member(db, org, first="Pat", last="Member"):
    suffix = uuid.uuid4().hex[:8]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"member-{suffix}",
        email=f"member-{suffix}@example.org",
        first_name=first,
        last_name=last,
    )
    db.add(user)
    await db.flush()
    return user


async def _enable_store(service, org, **overrides):
    """A store that has finished setting up — which is what most tests need.

    A brand-new store accepts cash only, since that is the one method that
    works before anything is configured. Tests here place Venmo orders, so the
    helper configures Venmo the way a department would.
    """
    payload = {
        "is_enabled": True,
        "allow_pickup": True,
        "accepted_payment_methods": ["venmo", "cash"],
        "venmo_handle": "FallsChurchFire",
    }
    payload.update(overrides)
    return await service.update_settings(org.id, payload)


async def _make_product(db, org, **overrides):
    fields = {
        "id": str(uuid.uuid4()),
        "organization_id": org.id,
        "name": "Job Shirt",
        "price": Decimal("45.00"),
        "status": StoreProductStatus.ACTIVE,
    }
    fields.update(overrides)
    product = StoreProduct(**fields)
    db.add(product)
    await db.flush()
    return product


async def _make_open_window(db, org, **overrides):
    fields = {
        "id": str(uuid.uuid4()),
        "organization_id": org.id,
        "name": "Fall apparel",
        "status": StoreWindowStatus.OPEN,
        "include_all_products": True,
        "notify_on_open": False,
    }
    fields.update(overrides)
    window = StoreOrderWindow(**fields)
    db.add(window)
    await db.flush()
    return window


def _cart(product_id, quantity=1, variant_id=None, text=None):
    return {
        "items": [
            {
                "product_id": product_id,
                "variant_id": variant_id,
                "quantity": quantity,
                "personalization_text": text,
            }
        ],
        "fulfillment_method": "pickup",
        "payment_method": StorePaymentMethod.VENMO,
    }


# ======================================================================
# Order placement
# ======================================================================


class TestOrderPlacement:
    async def test_places_an_order_and_prices_it_from_the_catalog(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)

        order = await service.create_order(org.id, member, _cart(product.id, 2))

        assert order.order_number.startswith("ORD-")
        assert order.subtotal == Decimal("90.00")
        assert order.total == Decimal("90.00")
        assert order.status == StoreOrderStatus.AWAITING_PAYMENT
        assert order.payment_status == StorePaymentStatus.UNPAID
        assert len(order.items) == 1
        assert order.items[0].unit_price == Decimal("45.00")

    async def test_order_numbers_do_not_repeat_within_an_org(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)

        numbers = {
            (await service.create_order(org.id, member, _cart(product.id))).order_number
            for _ in range(3)
        }
        assert len(numbers) == 3

    async def test_two_orgs_can_hold_the_same_order_number(self, db_session):
        service = StorefrontService(db_session)
        numbers = []
        for name in ("Org A", "Org B"):
            org = await _make_org(db_session, name)
            member = await _make_member(db_session, org)
            await _enable_store(service, org)
            product = await _make_product(db_session, org)
            await _make_open_window(db_session, org)
            order = await service.create_order(org.id, member, _cart(product.id))
            numbers.append(order.order_number)
        # Numbering is per-org, so both departments start at 0001.
        assert numbers[0] == numbers[1]

    async def test_rejects_an_order_when_the_store_is_offline(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await service.update_settings(org.id, {"is_enabled": False})
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)

        with pytest.raises(ValueError, match="not currently open"):
            await service.create_order(org.id, member, _cart(product.id))

    async def test_rejects_an_order_with_no_open_window(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org)

        with pytest.raises(ValueError, match="no open order window"):
            await service.create_order(org.id, member, _cart(product.id))

    async def test_a_draft_product_cannot_be_ordered(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, status=StoreProductStatus.DRAFT)
        await _make_open_window(db_session, org)

        with pytest.raises(ValueError, match="no longer available"):
            await service.create_order(org.id, member, _cart(product.id))

    async def test_applies_tax_only_to_taxable_lines(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org, tax_rate=Decimal("0.10"))
        taxable = await _make_product(
            db_session, org, name="Taxable", price=Decimal("100.00"), is_taxable=True
        )
        await _make_open_window(db_session, org)

        order = await service.create_order(org.id, member, _cart(taxable.id))
        assert order.tax_amount == Decimal("10.00")
        assert order.total == Decimal("110.00")

    async def test_tax_rounds_a_half_cent_up(self, db_session):
        # 7% of 1.50 is 0.105. Sales tax rounds a half cent up, and so does
        # the checkout preview, so the order must charge 0.11, not the 0.10
        # that rounding half to even gives.
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org, tax_rate=Decimal("0.07"))
        item = await _make_product(
            db_session, org, name="Patch", price=Decimal("1.50"), is_taxable=True
        )
        await _make_open_window(db_session, org)

        order = await service.create_order(org.id, member, _cart(item.id))
        assert order.tax_amount == Decimal("0.11")
        assert order.total == Decimal("1.61")


# ======================================================================
# Stock and per-member limits
# ======================================================================


class TestLimits:
    async def test_stock_cap_blocks_an_oversized_order(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(
            db_session, org, track_stock=True, stock_quantity=3
        )
        await _make_open_window(db_session, org)

        with pytest.raises(ValueError, match="remain available"):
            await service.create_order(org.id, member, _cart(product.id, 4))

    async def test_stock_is_consumed_across_separate_orders(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(
            db_session, org, track_stock=True, stock_quantity=3
        )
        await _make_open_window(db_session, org)

        await service.create_order(org.id, member, _cart(product.id, 2))
        with pytest.raises(ValueError, match="remain available"):
            await service.create_order(org.id, member, _cart(product.id, 2))

    async def test_cancelled_orders_release_their_stock(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(
            db_session, org, track_stock=True, stock_quantity=2
        )
        await _make_open_window(db_session, org)

        first = await service.create_order(org.id, member, _cart(product.id, 2))
        await service.cancel_order(
            first.id, org.id, str(member.id), notify_member=False
        )

        second = await service.create_order(org.id, member, _cart(product.id, 2))
        assert second.items[0].quantity == 2

    async def test_per_member_cap_counts_only_that_member(self, db_session):
        org = await _make_org(db_session)
        member_a = await _make_member(db_session, org)
        member_b = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, max_per_member=1)
        await _make_open_window(db_session, org)

        await service.create_order(org.id, member_a, _cart(product.id, 1))
        with pytest.raises(
            ValueError, match="already ordered the most allowed .*1 per member"
        ):
            await service.create_order(org.id, member_a, _cart(product.id, 1))

        # The other member's allowance is untouched.
        assert await service.create_order(org.id, member_b, _cart(product.id, 1))

    async def test_a_products_cap_spans_its_variants(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(
            db_session, org, requires_variant=True, max_per_member=2
        )
        for label in ("L", "XL"):
            db_session.add(
                StoreProductVariant(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    product_id=product.id,
                    label=label,
                )
            )
        await db_session.flush()
        await _make_open_window(db_session, org)

        refreshed = await service.get_product(product.id, org.id)
        variant_ids = [v.id for v in refreshed.variants]

        payload = {
            "items": [
                {"product_id": product.id, "variant_id": variant_ids[0], "quantity": 2},
                {"product_id": product.id, "variant_id": variant_ids[1], "quantity": 1},
            ],
            "fulfillment_method": "pickup",
        }
        # The cap is per product, not per variant: 2 + 1 exceeds it.
        with pytest.raises(ValueError, match="You can order 2 more .*2 per member"):
            await service.create_order(org.id, member, payload)

    async def test_offers_report_stock_apart_from_the_member_allowance(
        self, db_session
    ):
        """W67: ``available_quantity`` folds in the member's own allowance, and
        the storefront read it as stock — "Only 2 left" on an untracked item
        limited to 2 per member, "Sold out" once a member had ordered theirs.
        ``stock_available`` carries the stock and window caps alone."""
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        untracked = await _make_product(db_session, org, max_per_member=2)
        tracked = await _make_product(
            db_session,
            org,
            name="Challenge coin",
            max_per_member=2,
            track_stock=True,
            stock_quantity=10,
        )
        await _make_open_window(db_session, org)

        def offer(storefront, product):
            (match,) = [o for o in storefront["products"] if o["id"] == product.id]
            return match

        front = await service.get_storefront(org.id, member.id)
        assert offer(front, untracked)["available_quantity"] == 2
        assert offer(front, untracked)["stock_available"] is None
        assert offer(front, tracked)["stock_available"] == 10

        await service.create_order(org.id, member, _cart(untracked.id, 2))
        front = await service.get_storefront(org.id, member.id)
        # The member is at their limit; nothing is sold out.
        assert offer(front, untracked)["available_quantity"] == 0
        assert offer(front, untracked)["is_available"] is False
        assert offer(front, untracked)["stock_available"] is None

    async def test_variant_stock_spans_personalized_lines(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(
            db_session,
            org,
            requires_variant=True,
            personalization_enabled=True,
        )
        variant = StoreProductVariant(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            product_id=product.id,
            label="Large",
            stock_quantity=1,
        )
        db_session.add(variant)
        await db_session.flush()
        await _make_open_window(db_session, org)

        payload = {
            "items": [
                {
                    "product_id": product.id,
                    "variant_id": variant.id,
                    "quantity": 1,
                    "personalization_text": "SMITH",
                },
                {
                    "product_id": product.id,
                    "variant_id": variant.id,
                    "quantity": 1,
                    "personalization_text": "JONES",
                },
            ],
            "fulfillment_method": "pickup",
        }

        with pytest.raises(ValueError, match="Only 1 .* Large.* remain available"):
            await service.create_order(org.id, member, payload)

    async def test_variant_stock_accepts_uppercase_product_id(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, requires_variant=True)
        variant = StoreProductVariant(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            product_id=product.id,
            label="Large",
            stock_quantity=2,
        )
        db_session.add(variant)
        await db_session.flush()
        await _make_open_window(db_session, org)

        order = await service.create_order(
            org.id,
            member,
            {
                "items": [
                    {
                        "product_id": product.id.upper(),
                        "variant_id": variant.id,
                        "quantity": 1,
                    }
                ],
                "fulfillment_method": "pickup",
            },
        )

        assert order.items[0].product_id == product.id


class TestOrderMessages:
    async def test_member_message_creates_an_in_app_notification(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org, store_name="Station Store")
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        await service.add_order_message(
            order.id,
            org.id,
            None,
            "Your job shirt is ready for pickup.",
        )

        result = await db_session.execute(
            select(NotificationLog).where(
                NotificationLog.organization_id == org.id,
                NotificationLog.recipient_id == member.id,
                NotificationLog.category == "storefront",
            )
        )
        notification = result.scalar_one()
        assert notification.channel == NotificationChannel.IN_APP
        assert notification.subject == "Station Store: order update"
        assert notification.message == (
            f"Order {order.order_number}: Your job shirt is ready for pickup."
        )
        assert notification.action_url == "/store/orders"
        assert notification.notification_metadata == {
            "order_id": order.id,
            "order_number": order.order_number,
        }

    async def test_message_channels_can_be_selected_independently(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        service.notifications.send_order_update = AsyncMock()
        await _enable_store(service, org)
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        await service.add_order_message(
            order.id,
            org.id,
            None,
            "This should only appear in the app.",
            notify_email=False,
        )

        service.notifications.send_order_update.assert_not_awaited()
        result = await db_session.execute(
            select(NotificationLog).where(
                NotificationLog.organization_id == org.id,
                NotificationLog.category == "storefront",
            )
        )
        assert len(result.scalars().all()) == 1

        await service.add_order_message(
            order.id,
            org.id,
            None,
            "This should only be emailed.",
            notify_in_app=False,
        )

        service.notifications.send_order_update.assert_awaited_once()
        result = await db_session.execute(
            select(NotificationLog).where(
                NotificationLog.organization_id == org.id,
                NotificationLog.category == "storefront",
            )
        )
        assert len(result.scalars().all()) == 1

    async def test_internal_message_does_not_notify_member(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        await service.add_order_message(
            order.id,
            org.id,
            None,
            "Manager-only note",
            is_member_visible=False,
        )

        result = await db_session.execute(
            select(NotificationLog).where(
                NotificationLog.organization_id == org.id,
                NotificationLog.category == "storefront",
            )
        )
        assert result.scalars().all() == []


# ======================================================================
# Personalization
# ======================================================================


class TestPersonalization:
    async def test_adds_the_upcharge_and_stores_the_text(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(
            db_session,
            org,
            price=Decimal("45.00"),
            personalization_enabled=True,
            personalization_price=Decimal("8.00"),
            personalization_max_length=10,
        )
        await _make_open_window(db_session, org)

        order = await service.create_order(
            org.id, member, _cart(product.id, 1, text="SMITH")
        )
        assert order.items[0].personalization_text == "SMITH"
        assert order.items[0].unit_price == Decimal("53.00")

    async def test_text_is_discarded_when_the_product_does_not_offer_it(
        self, db_session
    ):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(
            db_session, org, personalization_enabled=False, price=Decimal("45.00")
        )
        await _make_open_window(db_session, org)

        order = await service.create_order(
            org.id, member, _cart(product.id, 1, text="SMITH")
        )
        # No upcharge is smuggled onto a product the department never
        # agreed to personalize.
        assert order.items[0].personalization_text is None
        assert order.items[0].unit_price == Decimal("45.00")

    async def test_rejects_text_over_the_limit(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(
            db_session,
            org,
            personalization_enabled=True,
            personalization_max_length=5,
        )
        await _make_open_window(db_session, org)

        with pytest.raises(ValueError, match="limited to 5 characters"):
            await service.create_order(
                org.id, member, _cart(product.id, 1, text="WAY TOO LONG")
            )

    async def test_required_personalization_is_enforced(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(
            db_session,
            org,
            personalization_enabled=True,
            personalization_required=True,
            personalization_label="a name",
        )
        await _make_open_window(db_session, org)

        with pytest.raises(ValueError, match="requires a name"):
            await service.create_order(org.id, member, _cart(product.id))

    async def test_different_texts_stay_separate_lines(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(
            db_session, org, personalization_enabled=True, personalization_max_length=20
        )
        window = await _make_open_window(db_session, org)

        payload = {
            "items": [
                {
                    "product_id": product.id,
                    "quantity": 1,
                    "personalization_text": "SMITH",
                },
                {
                    "product_id": product.id,
                    "quantity": 1,
                    "personalization_text": "JONES",
                },
            ],
            "fulfillment_method": "pickup",
        }
        order = await service.create_order(org.id, member, payload)
        assert len(order.items) == 2

        # The vendor sheet needs one row per name, never a merged count.
        tallies = await service._window_tallies(window.id, org.id)
        assert {t["personalization_text"] for t in tallies} == {"SMITH", "JONES"}


# ======================================================================
# Rollups (the paths that used to truncate at one page)
# ======================================================================


class TestRollups:
    async def test_window_summary_counts_every_order_past_the_page_size(
        self, db_session
    ):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("10.00"))
        window = await _make_open_window(db_session, org)

        order_count = 12
        for _ in range(order_count):
            member = await _make_member(db_session, org)
            await service.create_order(org.id, member, _cart(product.id))

        summary = await service.get_window_summary(window.id, org.id)
        assert summary["order_count"] == order_count
        assert summary["member_count"] == order_count
        assert summary["gross_sales"] == Decimal("120.00")
        assert summary["outstanding"] == Decimal("120.00")
        # One product, one variant-less line: a single merged tally row.
        assert len(summary["tallies"]) == 1
        assert summary["tallies"][0]["quantity"] == order_count

    async def test_summary_excludes_cancelled_orders(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("10.00"))
        window = await _make_open_window(db_session, org)

        keep = await service.create_order(org.id, member, _cart(product.id))
        drop = await service.create_order(org.id, member, _cart(product.id))
        await service.cancel_order(drop.id, org.id, str(member.id), notify_member=False)

        summary = await service.get_window_summary(window.id, org.id)
        assert summary["order_count"] == 1
        assert summary["gross_sales"] == Decimal("10.00")
        assert keep.id

    async def test_rollups_for_many_windows_come_back_in_one_call(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("10.00"))

        window_a = await _make_open_window(db_session, org, name="A")
        await service.create_order(org.id, member, _cart(product.id, 2))
        await service.close_window(window_a.id, org.id, notify_members=False)

        window_b = await _make_open_window(db_session, org, name="B")
        await service.create_order(org.id, member, _cart(product.id))

        rollups = await service.get_window_rollups(org.id, [window_a.id, window_b.id])
        assert rollups[window_a.id]["gross_sales"] == Decimal("20.00")
        assert rollups[window_b.id]["gross_sales"] == Decimal("10.00")

    async def test_a_window_with_no_orders_rolls_up_to_zero(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        window = await _make_open_window(db_session, org)

        rollups = await service.get_window_rollups(org.id, [window.id])
        assert rollups[window.id]["order_count"] == 0
        assert rollups[window.id]["gross_sales"] == Decimal("0.00")

    async def test_csv_export_covers_every_order(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("10.00"))
        await _make_open_window(db_session, org)

        for _ in range(7):
            member = await _make_member(db_session, org)
            await service.create_order(org.id, member, _cart(product.id))

        csv_text = await service.export_orders_csv(org.id)
        # Header plus one row per order line.
        assert len(csv_text.strip().splitlines()) == 8
        assert "Personalization" in csv_text.splitlines()[0]


# ======================================================================
# Payments
# ======================================================================


class TestPayments:
    async def test_recording_the_full_balance_marks_the_order_paid(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        # Separation of duties: the person recording the payment must not be
        # the order's own member, so a second officer acts here.
        officer = await _make_member(db_session, org, first="Casey", last="Officer")
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        updated = await service.record_payment(
            order.id, org.id, Decimal("45.00"), str(officer.id), notify_member=False
        )
        assert updated.payment_status == StorePaymentStatus.PAID
        assert updated.status == StoreOrderStatus.PAID
        assert updated.paid_at is not None

    async def test_a_partial_payment_leaves_a_balance(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        officer = await _make_member(db_session, org, first="Casey", last="Officer")
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        updated = await service.record_payment(
            order.id, org.id, Decimal("20.00"), str(officer.id), notify_member=False
        )
        assert updated.payment_status == StorePaymentStatus.PARTIAL
        assert updated.amount_paid == Decimal("20.00")

    async def test_cannot_record_a_payment_on_your_own_order(self, db_session):
        # Codex review (PR #1807): record_payment is the shared engine
        # mark_order_paid/waive_order_payment/refund_order all delegate to,
        # and it is also reachable directly via POST
        # /orders/{order_id}/payments -- so the SoD check belongs on this
        # method itself, not only on the mark-paid wrapper. Before this fix a
        # storefront.manage holder who also owned the order could settle it
        # through this route with no guard at all.
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        with pytest.raises(SeparationOfDutiesError):
            await service.record_payment(
                order.id, org.id, Decimal("45.00"), str(member.id), notify_member=False
            )

    async def test_reconciliation_may_record_a_payment_with_no_actor(self, db_session):
        # The automated PayPal/reconciliation path passes actor_id=None --
        # there is no human to conflict with, so it must stay exempt.
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        updated = await service.record_payment(
            order.id, org.id, Decimal("45.00"), None, notify_member=False
        )
        assert updated.payment_status == StorePaymentStatus.PAID

    async def test_cannot_settle_your_own_order_via_status_update(self, db_session):
        # security-review (SF-04, pass 4): update_order_status has its own
        # branch that settles the ledger when status flips to PAID --
        # payment_status, amount_paid and paid_at all move exactly as they do
        # in record_payment -- but it is a separate method from record_payment/
        # mark_order_paid/waive_order_payment and, before this fix, carried no
        # SoD check at all. A storefront.manage holder who also owned the
        # order could zero their own balance with POST
        # /orders/{order_id}/status ({"status": "paid"}), bypassing the guard
        # SF-6 already put on the other three settlement paths.
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        with pytest.raises(SeparationOfDutiesError):
            await service.update_order_status(
                order.id,
                org.id,
                StoreOrderStatus.PAID,
                str(member.id),
                notify_member=False,
            )

        # The guard fired before any mutation -- confirm nothing was left
        # half-applied on the in-memory object or persisted.
        unchanged = await service.get_order(order.id, org.id)
        assert unchanged is not None
        assert unchanged.status != StoreOrderStatus.PAID
        assert unchanged.payment_status != StorePaymentStatus.PAID
        assert unchanged.amount_paid == Decimal("0.00")

    async def test_an_officer_may_settle_someone_elses_order_via_status_update(
        self, db_session
    ):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        officer = await _make_member(db_session, org, first="Casey", last="Officer")
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        updated = await service.update_order_status(
            order.id,
            org.id,
            StoreOrderStatus.PAID,
            str(officer.id),
            notify_member=False,
        )
        assert updated.payment_status == StorePaymentStatus.PAID
        assert updated.amount_paid == Decimal("45.00")
        assert updated.paid_at is not None

    async def test_reconciliation_may_settle_via_status_update_with_no_actor(
        self, db_session
    ):
        # No production caller passes actor_id=None into update_order_status
        # today, but the exemption is part of the shared control (SF-6) and
        # must hold here too if one ever does.
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        updated = await service.update_order_status(
            order.id, org.id, StoreOrderStatus.PAID, None, notify_member=False
        )
        assert updated.payment_status == StorePaymentStatus.PAID

    async def test_a_member_report_never_settles_the_ledger(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        updated = await service.report_payment(
            order.id, org.id, str(member.id), StorePaymentMethod.VENMO, reference="abc"
        )
        assert updated.payment_status == StorePaymentStatus.PENDING_VERIFICATION
        # Self-reported means "please check", not "paid".
        assert updated.amount_paid == Decimal("0.00")

    async def test_member_can_change_payment_method_before_settlement(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org, accepted_payment_methods=["venmo", "cash"])
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        updated = await service.update_member_payment_method(
            order.id, org.id, str(member.id), StorePaymentMethod.CASH
        )

        assert updated.payment_method == StorePaymentMethod.CASH
        assert updated.payment_status == StorePaymentStatus.UNPAID

    async def test_member_cannot_choose_an_unaccepted_payment_method(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org, accepted_payment_methods=["venmo"])
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        with pytest.raises(ValueError, match="not accepted"):
            await service.update_member_payment_method(
                order.id, org.id, str(member.id), StorePaymentMethod.CASH
            )

    async def test_mark_paid_settles_the_whole_balance(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        # Separation of duties: the person recording the payment must not be the
        # order's own member, so a second officer acts here.
        officer = await _make_member(db_session, org, first="Casey", last="Officer")
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id, 2))

        updated = await service.mark_order_paid(
            order.id, org.id, str(officer.id), notify_member=False
        )
        assert updated.amount_paid == Decimal("90.00")
        assert updated.payment_status == StorePaymentStatus.PAID
        assert updated.status == StoreOrderStatus.PAID

    async def test_mark_paid_tops_up_a_partial_payment(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        officer = await _make_member(db_session, org, first="Casey", last="Officer")
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))
        await service.record_payment(
            order.id, org.id, Decimal("20.00"), str(officer.id), notify_member=False
        )

        updated = await service.mark_order_paid(
            order.id, org.id, str(officer.id), notify_member=False
        )
        # Pays the remaining 25, not another full 45.
        assert updated.amount_paid == Decimal("45.00")
        assert updated.payment_status == StorePaymentStatus.PAID

    async def test_mark_paid_on_a_settled_order_is_a_no_op(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        officer = await _make_member(db_session, org, first="Casey", last="Officer")
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))
        await service.mark_order_paid(
            order.id, org.id, str(officer.id), notify_member=False
        )

        again = await service.mark_order_paid(
            order.id, org.id, str(officer.id), notify_member=False
        )
        assert again.amount_paid == Decimal("45.00")

    async def test_a_cancelled_order_cannot_be_marked_paid(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))
        await service.cancel_order(
            order.id, org.id, str(member.id), notify_member=False
        )

        with pytest.raises(ValueError, match="cancelled order"):
            await service.mark_order_paid(
                order.id, org.id, str(member.id), notify_member=False
            )

    async def test_another_org_cannot_mark_an_order_paid(self, db_session):
        service = StorefrontService(db_session)
        org_a = await _make_org(db_session, "A")
        org_b = await _make_org(db_session, "B")
        member = await _make_member(db_session, org_a)
        await _enable_store(service, org_a)
        product = await _make_product(db_session, org_a)
        await _make_open_window(db_session, org_a)
        order = await service.create_order(org_a.id, member, _cart(product.id))

        with pytest.raises(ValueError, match="not found"):
            await service.mark_order_paid(order.id, org_b.id, None, notify_member=False)

    async def test_waiving_collects_nothing_but_clears_the_order(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        officer = await _make_member(db_session, org, first="Casey", last="Officer")
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        window = await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))

        waived = await service.waive_order_payment(
            order.id, org.id, str(officer.id), reason="Comped", notify_member=False
        )
        assert waived.payment_status == StorePaymentStatus.WAIVED
        assert waived.status == StoreOrderStatus.PAID
        # No money moved, so the rollup must not invent revenue.
        assert waived.amount_paid == Decimal("0.00")
        # A waiver settles the debt without turning it into collected revenue.
        assert (
            await service.mark_order_paid(
                order.id, org.id, str(officer.id), notify_member=False
            )
            == waived
        )
        bulk = await service.bulk_mark_paid(
            org.id, [order.id], str(officer.id), notify_members=False
        )
        assert bulk == {"updated": 0, "skipped": 1, "errors": []}
        with pytest.raises(ValueError, match="waived order"):
            await service.record_payment(
                order.id,
                org.id,
                Decimal("5.00"),
                str(officer.id),
                notify_member=False,
            )
        settings = await service.get_settings(org.id)
        assert service.build_payment_instructions(waived, settings) is None
        summary = await service.get_window_summary(window.id, org.id)
        assert summary["collected"] == Decimal("0.00")
        assert summary["gross_sales"] == Decimal("45.00")
        assert summary["outstanding"] == Decimal("0.00")

    async def test_bulk_mark_paid_settles_a_selection(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("10.00"))
        window = await _make_open_window(db_session, org)

        orders = []
        for _ in range(4):
            member = await _make_member(db_session, org)
            orders.append(await service.create_order(org.id, member, _cart(product.id)))

        result = await service.bulk_mark_paid(
            org.id,
            [o.id for o in orders],
            None,
            payment_method=StorePaymentMethod.VENMO,
            reference="statement-2026-08",
            notify_members=False,
        )
        assert result["updated"] == 4
        assert result["skipped"] == 0

        summary = await service.get_window_summary(window.id, org.id)
        assert summary["collected"] == Decimal("40.00")
        assert summary["outstanding"] == Decimal("0.00")

    async def test_bulk_mark_paid_skips_already_settled_orders(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("10.00"))
        await _make_open_window(db_session, org)

        member_a = await _make_member(db_session, org)
        paid = await service.create_order(org.id, member_a, _cart(product.id))
        await service.mark_order_paid(paid.id, org.id, None, notify_member=False)
        member_b = await _make_member(db_session, org)
        unpaid = await service.create_order(org.id, member_b, _cart(product.id))

        result = await service.bulk_mark_paid(
            org.id, [paid.id, unpaid.id], None, notify_members=False
        )
        # A mixed selection must not fail on the already-handled ones.
        assert result["updated"] == 1
        assert result["skipped"] == 1
        assert result["errors"] == []

    async def test_bulk_mark_paid_reports_unknown_ids(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        result = await service.bulk_mark_paid(
            org.id, ["does-not-exist"], None, notify_members=False
        )
        assert result["updated"] == 0
        assert result["skipped"] == 1
        assert result["errors"][0]["order_id"] == "does-not-exist"

    async def test_refund_cannot_exceed_what_was_paid(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        # A distinct officer refunds (separation of duties) so the test reaches
        # the amount check rather than the self-action guard.
        officer = await _make_member(db_session, org, first="Casey", last="Officer")
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))
        await service.record_payment(
            order.id, org.id, Decimal("45.00"), str(officer.id), notify_member=False
        )

        with pytest.raises(ValueError, match="cannot exceed"):
            await service.refund_order(
                order.id,
                org.id,
                str(officer.id),
                amount=Decimal("99.00"),
                notify_member=False,
            )


# ======================================================================
# Window lifecycle
# ======================================================================


class TestWindowLifecycle:
    async def test_scheduler_opens_and_closes_on_time(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        past = datetime.now(timezone.utc) - timedelta(minutes=5)
        window = await _make_open_window(
            db_session,
            org,
            status=StoreWindowStatus.SCHEDULED,
            opens_at=past - timedelta(hours=1),
            closes_at=None,
            auto_open=True,
        )

        assert await service.run_window_lifecycle(org.id) >= 1
        reloaded = await service.get_window(window.id, org.id)
        assert reloaded.status == StoreWindowStatus.OPEN

        reloaded.closes_at = past
        reloaded.auto_close = True
        await db_session.commit()

        await service.run_window_lifecycle(org.id)
        closed = await service.get_window(window.id, org.id)
        assert closed.status == StoreWindowStatus.CLOSED

    async def test_a_closed_window_stops_accepting_orders(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org)
        window = await _make_open_window(db_session, org)

        await service.close_window(window.id, org.id, notify_members=False)
        with pytest.raises(ValueError, match="no open order window"):
            await service.create_order(org.id, member, _cart(product.id))

    async def test_a_window_with_orders_cannot_be_deleted(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org)
        window = await _make_open_window(db_session, org)
        await service.create_order(org.id, member, _cart(product.id))

        with pytest.raises(ValueError, match="already has orders"):
            await service.delete_window(window.id, org.id)


# ======================================================================
# Multi-tenant isolation (CLAUDE.md pitfall #14)
# ======================================================================


class TestOrgIsolation:
    async def _two_orgs_with_an_order(self, db_session):
        service = StorefrontService(db_session)
        org_a = await _make_org(db_session, "Org A")
        org_b = await _make_org(db_session, "Org B")
        member = await _make_member(db_session, org_a)
        await _enable_store(service, org_a)
        product = await _make_product(db_session, org_a)
        await _make_open_window(db_session, org_a)
        order = await service.create_order(org_a.id, member, _cart(product.id))
        return service, org_a, org_b, order, product

    async def test_another_org_cannot_read_the_order(self, db_session):
        service, _org_a, org_b, order, _p = await self._two_orgs_with_an_order(
            db_session
        )
        assert await service.get_order(order.id, org_b.id) is None

    async def test_another_org_cannot_advance_the_order(self, db_session):
        service, _org_a, org_b, order, _p = await self._two_orgs_with_an_order(
            db_session
        )
        with pytest.raises(ValueError, match="not found"):
            await service.update_order_status(
                order.id,
                org_b.id,
                StoreOrderStatus.FULFILLED,
                None,
                notify_member=False,
            )

    async def test_another_org_cannot_record_a_payment(self, db_session):
        service, _org_a, org_b, order, _p = await self._two_orgs_with_an_order(
            db_session
        )
        with pytest.raises(ValueError, match="not found"):
            await service.record_payment(
                order.id, org_b.id, Decimal("10.00"), None, notify_member=False
            )

    async def test_another_org_cannot_read_the_product(self, db_session):
        service, _org_a, org_b, _order, product = await self._two_orgs_with_an_order(
            db_session
        )
        assert await service.get_product(product.id, org_b.id) is None

    async def test_a_window_cannot_offer_another_orgs_product(self, db_session):
        service, org_a, org_b, _order, product = await self._two_orgs_with_an_order(
            db_session
        )
        # Org B builds a window that points at Org A's catalog row.
        with pytest.raises(ValueError, match="Invalid product"):
            await service.create_window(
                org_b.id,
                {
                    "name": "Cross-tenant",
                    "include_all_products": False,
                    "offerings": [{"product_id": product.id, "sort_order": 0}],
                },
                None,
            )
        assert org_a.id != org_b.id

    async def test_another_orgs_orders_are_absent_from_the_export(self, db_session):
        service, _org_a, org_b, order, _p = await self._two_orgs_with_an_order(
            db_session
        )
        csv_text = await service.export_orders_csv(org_b.id)
        assert order.order_number not in csv_text

    async def test_a_member_only_sees_their_own_order(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)

        owner = await _make_member(db_session, org)
        other = await _make_member(db_session, org)
        order = await service.create_order(org.id, owner, _cart(product.id))

        assert await service.get_order(order.id, org.id, user_id=str(owner.id))
        assert await service.get_order(order.id, org.id, user_id=str(other.id)) is None


# ======================================================================
# Product photos
# ======================================================================


class TestProductImages:
    async def test_stores_and_replaces_a_photo(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        product = await _make_product(db_session, org)

        await service.set_product_image(
            product.id, org.id, b"first-bytes", "image/webp", None
        )
        stored = await service.get_product_image(product.id, org.id)
        assert stored.data == b"first-bytes"
        assert stored.byte_size == len(b"first-bytes")

        await service.set_product_image(
            product.id, org.id, b"second", "image/webp", None
        )
        replaced = await service.get_product_image(product.id, org.id)
        assert replaced.data == b"second"

    async def test_photos_are_org_scoped(self, db_session):
        service = StorefrontService(db_session)
        org_a = await _make_org(db_session, "A")
        org_b = await _make_org(db_session, "B")
        product = await _make_product(db_session, org_a)
        await service.set_product_image(
            product.id, org_a.id, b"bytes", "image/webp", None
        )

        assert await service.get_product_image(product.id, org_b.id) is None
        with pytest.raises(ValueError, match="not found"):
            await service.set_product_image(
                product.id, org_b.id, b"x", "image/webp", None
            )

    async def test_has_image_lookup_never_loads_the_bytes(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        with_photo = await _make_product(db_session, org, name="With")
        without = await _make_product(db_session, org, name="Without")
        await service.set_product_image(
            with_photo.id, org.id, b"bytes", "image/webp", None
        )

        found = await service.products_with_images(org.id, [with_photo.id, without.id])
        assert found == {with_photo.id}

    async def test_deleting_a_photo_falls_back_to_the_external_url(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        product = await _make_product(
            db_session, org, image_url="https://example.org/shirt.png"
        )
        await service.set_product_image(
            product.id, org.id, b"bytes", "image/webp", None
        )
        assert service.resolve_image_url(product, True).startswith(
            f"/api/v1/store/products/{product.id}/image"
        )

        await service.delete_product_image(product.id, org.id)
        assert await service.get_product_image(product.id, org.id) is None
        assert (
            service.resolve_image_url(product, False) == "https://example.org/shirt.png"
        )


class TestVendorOrderTotals:
    """The quartermaster's actual question: how many of each size do I buy?"""

    async def _window_with_personalized_orders(self, db_session, org, service):
        """Five members, one personalized shirt each, three distinct sizes."""
        product = await _make_product(
            db_session,
            org,
            price=Decimal("45.00"),
            personalization_enabled=True,
            personalization_required=True,
            requires_variant=True,
        )
        sizes = {}
        for label in ("M", "L", "XL"):
            variant = StoreProductVariant(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                product_id=product.id,
                label=label,
                price_delta=Decimal("0.00"),
            )
            db_session.add(variant)
            sizes[label] = variant
        await db_session.flush()
        window = await _make_open_window(db_session, org)

        for name, size, qty in [
            ("RIVERA", "L", 1),
            ("OKAFOR", "XL", 2),
            ("NGUYEN", "M", 1),
            ("FONTAINE", "L", 1),
            ("BRENNAN", "XL", 1),
        ]:
            member = await _make_member(db_session, org)
            await service.create_order(
                org.id,
                member,
                {
                    "items": [
                        {
                            "product_id": product.id,
                            "variant_id": sizes[size].id,
                            "quantity": qty,
                            "personalization_text": name,
                        }
                    ],
                    "fulfillment_method": "pickup",
                    "payment_method": StorePaymentMethod.VENMO,
                },
            )
        return product, window

    async def test_size_totals_merge_across_members(self, db_session):
        # Every line has a different name, so the per-name sheet cannot answer
        # "how many larges?" — that is what size_totals is for.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, window = await self._window_with_personalized_orders(
            db_session, org, service
        )

        summary = await service.get_window_summary(window.id, org.id)
        totals = {
            row["variant_label"]: row["quantity"] for row in summary["size_totals"]
        }

        assert totals == {"M": 1, "L": 2, "XL": 3}
        assert sum(totals.values()) == 6

    async def test_line_detail_still_lists_every_name(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, window = await self._window_with_personalized_orders(
            db_session, org, service
        )

        summary = await service.get_window_summary(window.id, org.id)
        names = {row["personalization_text"] for row in summary["tallies"]}

        # The embroidery list is the other half of the vendor hand-off.
        assert names == {"RIVERA", "OKAFOR", "NGUYEN", "FONTAINE", "BRENNAN"}
        assert len(summary["tallies"]) == 5

    async def test_cancelled_orders_drop_out_of_the_vendor_order(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, window = await self._window_with_personalized_orders(
            db_session, org, service
        )

        orders, _ = await service.list_orders(org.id, window_id=window.id)
        target = next(o for o in orders if o.items[0].personalization_text == "OKAFOR")
        await service.update_order_status(
            target.id, org.id, StoreOrderStatus.CANCELLED, None, notify_member=False
        )

        summary = await service.get_window_summary(window.id, org.id)
        totals = {
            row["variant_label"]: row["quantity"] for row in summary["size_totals"]
        }

        # OKAFOR's two XLs are gone; nobody should be buying shirts for a
        # cancelled order.
        assert totals == {"M": 1, "L": 2, "XL": 1}

    async def test_size_totals_do_not_leak_across_organizations(self, db_session):
        org_a = await _make_org(db_session, "Org A")
        org_b = await _make_org(db_session, "Org B")
        service = StorefrontService(db_session)
        await _enable_store(service, org_a)
        _, window = await self._window_with_personalized_orders(
            db_session, org_a, service
        )

        with pytest.raises(ValueError, match="not found"):
            await service.get_window_summary(window.id, org_b.id)


class TestOrderInputCoercion:
    async def test_string_fulfillment_method_is_stored_as_the_enum(self, db_session):
        # Scripts and importers pass the wire string; the API passes the enum.
        # Storing the string unconverted survives the commit (the session does
        # not expire on commit) and then fails on a later `.value` access.
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)

        order = await service.create_order(
            org.id,
            member,
            {
                "items": [{"product_id": product.id, "quantity": 1}],
                "fulfillment_method": "pickup",
                "payment_method": "venmo",
            },
        )

        assert order.fulfillment_method is StoreFulfillmentMethod.PICKUP
        assert order.payment_method is StorePaymentMethod.VENMO
        # The failure this guards against surfaced here, not at the write.
        assert await service.export_orders_csv(org.id)

    async def test_an_unknown_fulfillment_method_is_refused(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)

        with pytest.raises(ValueError, match="Unknown delivery option"):
            await service.create_order(
                org.id,
                member,
                {
                    "items": [{"product_id": product.id, "quantity": 1}],
                    "fulfillment_method": "teleport",
                },
            )


class TestPaymentPolicy:
    """Sam ordered two XL job shirts and hasn't paid. What happens to him?"""

    async def _sam_and_a_paid_member(self, db_session, org, service, policy):
        await service.update_settings(org.id, {"payment_policy": policy})
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        window = await _make_open_window(db_session, org)

        paid_member = await _make_member(db_session, org, first="Pat")
        paid_order = await service.create_order(
            org.id, paid_member, _cart(product.id, 1)
        )
        await service.mark_order_paid(paid_order.id, org.id, None, notify_member=False)

        sam = await _make_member(db_session, org, first="Sam")
        sam_order = await service.create_order(org.id, sam, _cart(product.id, 2))
        return window, sam_order, paid_order

    # -- No gate: the store behaves exactly as it did before this setting ---

    async def test_no_gate_sends_everything_to_the_vendor(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, _, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.NONE
        )

        summary = await service.get_window_summary(window.id, org.id)
        assert sum(row["quantity"] for row in summary["size_totals"]) == 3
        assert summary["held_totals"] == []
        assert summary["held_order_count"] == 0

    async def test_no_gate_lets_an_unpaid_order_be_collected(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, sam_order, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.NONE
        )

        done = await service.update_order_status(
            sam_order.id,
            org.id,
            StoreOrderStatus.FULFILLED,
            None,
            notify_member=False,
        )
        assert done.status == StoreOrderStatus.FULFILLED

    # -- Order it anyway, but he can't collect it --------------------------

    async def test_before_pickup_still_orders_sams_shirts(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, _, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_PICKUP
        )

        # The shirt gets made either way under this policy.
        summary = await service.get_window_summary(window.id, org.id)
        assert sum(row["quantity"] for row in summary["size_totals"]) == 3
        assert summary["held_totals"] == []

    async def test_before_pickup_blocks_handing_it_over(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, sam_order, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_PICKUP
        )

        with pytest.raises(ValueError, match="payment before pickup"):
            await service.update_order_status(
                sam_order.id,
                org.id,
                StoreOrderStatus.FULFILLED,
                None,
                notify_member=False,
            )

    async def test_before_pickup_allows_every_step_short_of_handover(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, sam_order, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_PICKUP
        )

        # Under this rule the shirt IS ordered, so it can be marked ordered and
        # put on the shelf. Only the handover waits.
        for status in (StoreOrderStatus.ORDERED, StoreOrderStatus.READY_FOR_PICKUP):
            moved = await service.update_order_status(
                sam_order.id, org.id, status, None, notify_member=False
            )
            assert moved.status == status

    async def test_before_vendor_order_also_blocks_marking_it_ordered(self, db_session):
        # The item was deliberately left off the vendor sheet, so claiming it
        # was ordered would put the record at odds with what the vendor got.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, sam_order, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_VENDOR_ORDER
        )

        with pytest.raises(ValueError, match="out of the vendor order"):
            await service.update_order_status(
                sam_order.id,
                org.id,
                StoreOrderStatus.ORDERED,
                None,
                notify_member=False,
            )

    async def test_before_vendor_order_still_allows_the_untouched_steps(
        self, db_session
    ):
        # Nothing reversible from the member's side is blocked — an unpaid
        # order can still be moved back to awaiting payment.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, sam_order, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_VENDOR_ORDER
        )

        moved = await service.update_order_status(
            sam_order.id,
            org.id,
            StoreOrderStatus.AWAITING_PAYMENT,
            None,
            notify_member=False,
        )
        assert moved.status == StoreOrderStatus.AWAITING_PAYMENT

    async def test_paying_lets_a_held_order_be_marked_ordered(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, sam_order, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_VENDOR_ORDER
        )

        await service.mark_order_paid(sam_order.id, org.id, None, notify_member=False)
        moved = await service.update_order_status(
            sam_order.id, org.id, StoreOrderStatus.ORDERED, None, notify_member=False
        )
        assert moved.status == StoreOrderStatus.ORDERED

    async def test_paying_releases_the_order(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, sam_order, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_PICKUP
        )

        await service.mark_order_paid(sam_order.id, org.id, None, notify_member=False)
        done = await service.update_order_status(
            sam_order.id,
            org.id,
            StoreOrderStatus.FULFILLED,
            None,
            notify_member=False,
        )
        assert done.status == StoreOrderStatus.FULFILLED

    async def test_waiving_the_balance_also_releases_it(self, db_session):
        # A comp or a replacement clears the gate without money moving.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, sam_order, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_PICKUP
        )

        await service.waive_order_payment(sam_order.id, org.id, None, reason="Comp")
        done = await service.update_order_status(
            sam_order.id,
            org.id,
            StoreOrderStatus.FULFILLED,
            None,
            notify_member=False,
        )
        assert done.status == StoreOrderStatus.FULFILLED

    # -- Sam gets nothing ---------------------------------------------------

    async def test_before_vendor_order_holds_sam_out_of_the_purchase_order(
        self, db_session
    ):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, _, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_VENDOR_ORDER
        )

        summary = await service.get_window_summary(window.id, org.id)
        # Only the member who paid gets a shirt ordered.
        assert sum(row["quantity"] for row in summary["size_totals"]) == 1
        # Sam's two are reported, not silently dropped — somebody has to chase
        # him before the order goes in.
        assert sum(row["quantity"] for row in summary["held_totals"]) == 2
        assert summary["held_order_count"] == 1

    async def test_held_orders_rejoin_the_purchase_order_once_paid(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, sam_order, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_VENDOR_ORDER
        )

        await service.mark_order_paid(sam_order.id, org.id, None, notify_member=False)

        summary = await service.get_window_summary(window.id, org.id)
        assert sum(row["quantity"] for row in summary["size_totals"]) == 3
        assert summary["held_totals"] == []
        assert summary["held_order_count"] == 0

    async def test_the_embroidery_list_matches_the_purchase_order(self, db_session):
        # The two hand-offs have to agree: no name on the stitching sheet for a
        # shirt that was never ordered.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, _, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_VENDOR_ORDER
        )

        summary = await service.get_window_summary(window.id, org.id)
        ordered = sum(row["quantity"] for row in summary["size_totals"])
        stitched = sum(row["quantity"] for row in summary["tallies"])
        assert ordered == stitched == 1

    async def test_the_policy_is_reported_with_the_summary(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, _, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_VENDOR_ORDER
        )

        summary = await service.get_window_summary(window.id, org.id)
        assert summary["payment_policy"] == StorePaymentPolicy.BEFORE_VENDOR_ORDER

    async def test_bulk_fulfill_reports_who_was_held_back(self, db_session):
        # Marking a whole window collected is one click; the ones that cannot
        # go have to come back named, not be silently skipped.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, sam_order, paid_order = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_PICKUP
        )

        result = await service.bulk_update_status(
            org.id,
            [paid_order.id, sam_order.id],
            StoreOrderStatus.FULFILLED,
            None,
            notify_members=False,
        )

        assert result["updated"] == 1
        assert result["skipped"] == 1
        assert result["errors"][0]["order_id"] == sam_order.id
        assert "payment before pickup" in result["errors"][0]["error"]

    async def test_the_export_marks_orders_held_from_the_vendor_order(self, db_session):
        # The CSV doubles as the treasurer's record, so it keeps every order —
        # but it must not read as a vendor sheet that quietly undoes the rule.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, _, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.BEFORE_VENDOR_ORDER
        )

        csv_text = await service.export_orders_csv(org.id, window_id=window.id)
        header = csv_text.splitlines()[0].split(",")
        held_col = header.index("Held From Vendor Order")
        rows = [line.split(",") for line in csv_text.splitlines()[1:]]

        assert [r[held_col] for r in rows].count("yes") == 1
        assert [r[held_col] for r in rows].count("no") == 1

    async def test_no_gate_marks_nothing_as_held(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, _, _ = await self._sam_and_a_paid_member(
            db_session, org, service, StorePaymentPolicy.NONE
        )

        csv_text = await service.export_orders_csv(org.id, window_id=window.id)
        header = csv_text.splitlines()[0].split(",")
        held_col = header.index("Held From Vendor Order")
        rows = [line.split(",") for line in csv_text.splitlines()[1:]]

        # Nothing is held under this rule, so the whole sheet goes to the vendor.
        assert {r[held_col] for r in rows} == {"no"}


class TestQuartermasterWorkflow:
    """The four things the job actually consists of."""

    async def _window_with_mixed_payments(self, db_session, org, service, policy):
        await service.update_settings(
            org.id,
            {
                "payment_policy": policy,
                # A department that takes cash and Zelle at drill as well as
                # the apps — which is most of them.
                "accepted_payment_methods": ["venmo", "cash", "zelle"],
                "venmo_handle": "ScenarioFD",
                "zelle_handle": "treasurer@example.org",
            },
        )
        product = await _make_product(db_session, org, price=Decimal("45.00"))
        window = await _make_open_window(db_session, org)

        placed = {}
        for name, method, pay in (
            ("cash", StorePaymentMethod.CASH, True),
            ("zelle", StorePaymentMethod.ZELLE, True),
            ("venmo", StorePaymentMethod.VENMO, False),
        ):
            member = await _make_member(db_session, org, first=name)
            order = await service.create_order(
                org.id,
                member,
                {
                    "items": [{"product_id": product.id, "quantity": 1}],
                    "fulfillment_method": "pickup",
                    "payment_method": method,
                },
            )
            if pay:
                await service.mark_order_paid(
                    order.id, org.id, None, payment_method=method, notify_member=False
                )
            placed[name] = order
        return window, placed

    # -- See all orders, and how each was paid -----------------------------

    async def test_orders_can_be_filtered_by_how_they_were_paid(self, db_session):
        # "Who paid by Zelle?" — every app settles separately, so the
        # quartermaster reconciles one payout at a time.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, placed = await self._window_with_mixed_payments(
            db_session, org, service, StorePaymentPolicy.NONE
        )

        zelle, total = await service.list_orders(
            org.id, window_id=window.id, payment_method="zelle"
        )
        assert total == 1
        assert zelle[0].id == placed["zelle"].id

        everything, all_total = await service.list_orders(org.id, window_id=window.id)
        assert all_total == 3
        assert len(everything) == 3

    async def test_the_method_filter_composes_with_payment_status(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, _ = await self._window_with_mixed_payments(
            db_session, org, service, StorePaymentPolicy.NONE
        )

        _, unpaid_venmo = await service.list_orders(
            org.id,
            window_id=window.id,
            payment_method="venmo",
            payment_status="unpaid",
        )
        assert unpaid_venmo == 1

    async def test_exclude_cancelled_matches_the_verification_queue(self, db_session):
        """The admin hub's headline and the list it links to must agree.

        `cancel_order` leaves `payment_status` untouched, so an order cancelled
        while awaiting verification keeps PENDING_VERIFICATION for ever — and
        recording a payment against a cancelled order is refused, so the row is
        work nobody can do. The hub's queue leaves it out of the count; without
        this filter the linked list still showed it.

        Narrower than `open_only`, deliberately: that also hides a *fulfilled*
        order awaiting verification, which is real money a department handing
        over before settlement is still owed — and which the queue does count.
        """
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org, price=Decimal("20.00"))
        window = await _make_open_window(db_session, org)

        orders = []
        for name in ("live", "cancelled", "fulfilled"):
            member = await _make_member(db_session, org, first=name)
            order = await service.create_order(
                org.id,
                member,
                {
                    "items": [{"product_id": product.id, "quantity": 1}],
                    "fulfillment_method": "pickup",
                    "payment_method": StorePaymentMethod.VENMO,
                },
            )
            order.payment_status = StorePaymentStatus.PENDING_VERIFICATION
            orders.append(order)
        await db_session.flush()

        await service.cancel_order(orders[1].id, org.id, None, reason="withdrew")
        orders[2].status = StoreOrderStatus.FULFILLED
        await db_session.flush()

        everything, all_total = await service.list_orders(
            org.id,
            window_id=window.id,
            payment_status=StorePaymentStatus.PENDING_VERIFICATION,
        )
        assert all_total == 3

        kept, total = await service.list_orders(
            org.id,
            window_id=window.id,
            payment_status=StorePaymentStatus.PENDING_VERIFICATION,
            exclude_cancelled=True,
        )
        assert total == 2
        kept_ids = {order.id for order in kept}
        assert orders[1].id not in kept_ids
        assert orders[2].id in kept_ids
        assert len(everything) == 3

        # open_only would have dropped the fulfilled one the queue counts.
        _, open_total = await service.list_orders(
            org.id,
            window_id=window.id,
            payment_status=StorePaymentStatus.PENDING_VERIFICATION,
            open_only=True,
        )
        assert open_total == 1

    # -- Record payment, in the method actually used -----------------------

    async def test_payment_can_be_recorded_under_a_different_method(self, db_session):
        # She chose Venmo at checkout and then handed over cash at drill. The
        # record has to say cash, or the treasurer's Venmo reconciliation is
        # short by one and nobody knows why.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, placed = await self._window_with_mixed_payments(
            db_session, org, service, StorePaymentPolicy.NONE
        )

        settled = await service.mark_order_paid(
            placed["venmo"].id,
            org.id,
            None,
            payment_method=StorePaymentMethod.CASH,
            reference="handed over at drill",
            notify_member=False,
        )

        assert settled.payment_status == StorePaymentStatus.PAID
        assert settled.payment_method == StorePaymentMethod.CASH
        assert settled.payment_reference == "handed over at drill"

    # -- Tell the vendor, and record that you did --------------------------

    async def test_recording_the_vendor_order_stamps_and_advances(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, _ = await self._window_with_mixed_payments(
            db_session, org, service, StorePaymentPolicy.NONE
        )
        await service.close_window(window.id, org.id, notify_members=False)

        result = await service.record_vendor_order(
            window.id,
            org.id,
            None,
            vendor_name="Galls",
            vendor_reference="PO-8842",
            expected_delivery_date=date(2026, 11, 14),
            notify_members=False,
        )

        assert result["window"].vendor_name == "Galls"
        assert result["window"].vendor_reference == "PO-8842"
        assert result["window"].vendor_ordered_at is not None
        assert result["window"].expected_delivery_date == date(2026, 11, 14)
        # Under no gate, everything that was ordered gets marked ordered.
        assert result["advanced"] == 3
        assert result["skipped"] == []

    async def test_the_vendor_order_skips_what_the_payment_rule_held_back(
        self, db_session
    ):
        # The unpaid order was not on the sheet the vendor received, so saying
        # it was ordered would be a lie the member discovers at pickup.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, placed = await self._window_with_mixed_payments(
            db_session, org, service, StorePaymentPolicy.BEFORE_VENDOR_ORDER
        )
        await service.close_window(window.id, org.id, notify_members=False)

        result = await service.record_vendor_order(
            window.id, org.id, None, vendor_name="Galls", notify_members=False
        )

        assert result["advanced"] == 2
        assert len(result["skipped"]) == 1
        assert result["skipped"][0]["order_id"] == placed["venmo"].id

        held = await service.get_order(placed["venmo"].id, org.id)
        assert held is not None
        assert held.status != StoreOrderStatus.ORDERED

    async def test_a_draft_window_has_nothing_to_order(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window = await _make_open_window(
            db_session, org, status=StoreWindowStatus.DRAFT
        )

        with pytest.raises(ValueError, match="Open the window"):
            await service.record_vendor_order(window.id, org.id, None)

    async def test_recording_a_vendor_order_is_org_scoped(self, db_session):
        org_a = await _make_org(db_session, "Org A")
        org_b = await _make_org(db_session, "Org B")
        service = StorefrontService(db_session)
        await _enable_store(service, org_a)
        window, _ = await self._window_with_mixed_payments(
            db_session, org_a, service, StorePaymentPolicy.NONE
        )

        with pytest.raises(ValueError, match="not found"):
            await service.record_vendor_order(window.id, org_b.id, None)

    # -- Then pickup --------------------------------------------------------

    async def test_the_window_walks_from_vendor_order_to_collected(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        window, placed = await self._window_with_mixed_payments(
            db_session, org, service, StorePaymentPolicy.NONE
        )
        await service.close_window(window.id, org.id, notify_members=False)
        await service.record_vendor_order(
            window.id, org.id, None, vendor_name="Galls", notify_members=False
        )

        ids = [o.id for o in placed.values()]
        ready = await service.bulk_update_status(
            org.id, ids, StoreOrderStatus.READY_FOR_PICKUP, None, notify_members=False
        )
        assert ready["updated"] == 3

        done = await service.bulk_update_status(
            org.id, ids, StoreOrderStatus.FULFILLED, None, notify_members=False
        )
        assert done["updated"] == 3

        collected = await service.get_order(placed["cash"].id, org.id)
        assert collected is not None
        assert collected.status == StoreOrderStatus.FULFILLED
        assert collected.fulfilled_at is not None

    async def test_a_held_order_cannot_be_marked_ready_for_pickup(self, db_session):
        # Worse than merely inaccurate: "ready for pickup" emails the member to
        # come and collect a shirt that was never bought.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, placed = await self._window_with_mixed_payments(
            db_session, org, service, StorePaymentPolicy.BEFORE_VENDOR_ORDER
        )

        with pytest.raises(ValueError, match="ready for pickup"):
            await service.update_order_status(
                placed["venmo"].id,
                org.id,
                StoreOrderStatus.READY_FOR_PICKUP,
                None,
                notify_member=False,
            )

    async def test_before_pickup_still_shelves_an_unpaid_order(self, db_session):
        # Under the weaker rule the goods do exist, so they reach the shelf —
        # only the handover waits.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        _, placed = await self._window_with_mixed_payments(
            db_session, org, service, StorePaymentPolicy.BEFORE_PICKUP
        )

        moved = await service.update_order_status(
            placed["venmo"].id,
            org.id,
            StoreOrderStatus.READY_FOR_PICKUP,
            None,
            notify_member=False,
        )
        assert moved.status == StoreOrderStatus.READY_FOR_PICKUP


class TestAcceptedMethodsAtCheckout:
    """The buttons are the UI half; this is the half a crafted request meets."""

    async def _store(self, db_session, org, service, accepted):
        await service.update_settings(
            org.id,
            {
                "is_enabled": True,
                "allow_pickup": True,
                "accepted_payment_methods": accepted,
                "venmo_handle": "FallsChurchFire",
                "cash_app_cashtag": "FallsChurchFire",
            },
        )
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)
        return product

    async def test_an_unaccepted_method_is_refused_at_checkout(self, db_session):
        # Cash App is configured but not ticked, so it is not on offer — and
        # hiding the button is not the only thing standing in the way.
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        product = await self._store(db_session, org, service, ["venmo"])

        with pytest.raises(ValueError, match="not accepted by this store"):
            await service.create_order(
                org.id,
                member,
                {
                    "items": [{"product_id": product.id, "quantity": 1}],
                    "fulfillment_method": "pickup",
                    "payment_method": StorePaymentMethod.CASH_APP,
                },
            )

    async def test_an_accepted_method_goes_through(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        product = await self._store(db_session, org, service, ["venmo", "cash_app"])

        order = await service.create_order(
            org.id,
            member,
            {
                "items": [{"product_id": product.id, "quantity": 1}],
                "fulfillment_method": "pickup",
                "payment_method": StorePaymentMethod.CASH_APP,
            },
        )
        assert order.payment_method == StorePaymentMethod.CASH_APP

    async def test_un_ticking_everything_falls_back_to_cash(self, db_session):
        # A store has to accept something. Cash is the floor because it is the
        # only method that works with nothing configured.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await self._store(db_session, org, service, ["venmo", "cash_app"])

        settings = await service.update_settings(
            org.id, {"accepted_payment_methods": []}
        )
        assert settings.accepted_payment_methods == ["cash"]

    async def test_cash_is_then_the_only_method_that_checks_out(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        product = await self._store(db_session, org, service, ["venmo"])
        await service.update_settings(org.id, {"accepted_payment_methods": []})

        order = await service.create_order(
            org.id,
            member,
            {
                "items": [{"product_id": product.id, "quantity": 1}],
                "fulfillment_method": "pickup",
                "payment_method": StorePaymentMethod.CASH,
            },
        )
        assert order.payment_method == StorePaymentMethod.CASH

        with pytest.raises(ValueError, match="not accepted by this store"):
            await service.create_order(
                org.id,
                member,
                {
                    "items": [{"product_id": product.id, "quantity": 1}],
                    "fulfillment_method": "pickup",
                    "payment_method": StorePaymentMethod.VENMO,
                },
            )

    async def test_a_brand_new_store_starts_on_cash(self, db_session):
        # Not Venmo/PayPal/check ticked-but-unconfigured, which showed the
        # quartermaster three methods that were on and did nothing.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)

        settings = await service.get_settings(org.id)
        assert settings.accepted_payment_methods == ["cash"]

    async def test_a_brand_new_store_can_be_paid_before_any_setup(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        settings = await service.get_settings(org.id)

        options = build_payment_options(settings, Decimal("45.00"), "ORD-1")
        # Cash needs no handle, so the floor is a method that actually works.
        assert [o["label"] for o in options] == ["Cash"]


# ======================================================================
# The admin console's own request path
# ======================================================================


class TestAdminDashboardEndpoint:
    """The store admin page's landing request, through the endpoint layer.

    The service tests above stop at the service, and the response payload is
    assembled in the endpoint — which is where the open window gets rendered
    through the full window payload, offerings and all. Nothing covered that
    seam, so a window query that did not eager-load its offerings 500'd the
    admin console for every department that had a window open, and the suite
    stayed green.
    """

    async def _store_with_an_open_window(self, db_session):
        org = await _make_org(db_session)
        admin = await _make_member(db_session, org, first="Ada", last="Admin")
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org)
        window = await _make_open_window(db_session, org)
        return org, admin, service, product, window

    async def test_the_dashboard_renders_with_an_open_window(self, db_session):
        org, admin, service, product, _ = await self._store_with_an_open_window(
            db_session
        )
        await service.create_order(org.id, admin, _cart(product.id, 2))

        payload = await storefront_endpoints.get_dashboard(
            db=db_session, current_user=admin
        )
        dashboard = StoreDashboardResponse.model_validate(payload)

        assert dashboard.active_window is not None
        assert dashboard.active_window.name == "Fall apparel"
        assert dashboard.new_order_count == 1

    async def test_the_open_window_carries_its_offerings(self, db_session):
        """The lazy load that raised MissingGreenlet, asserted directly."""
        org, _, service, product, window = await self._store_with_an_open_window(
            db_session
        )
        window.include_all_products = False
        db_session.add(
            StoreWindowProduct(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                window_id=window.id,
                product_id=product.id,
                sort_order=0,
            )
        )
        await db_session.flush()

        windows = await service.get_open_windows(org.id)

        assert [o.product.name for o in windows[0].offerings] == ["Job Shirt"]

    async def test_the_dashboard_renders_for_a_store_with_nothing_set_up(
        self, db_session
    ):
        org = await _make_org(db_session)
        admin = await _make_member(db_session, org)

        payload = await storefront_endpoints.get_dashboard(
            db=db_session, current_user=admin
        )
        dashboard = StoreDashboardResponse.model_validate(payload)

        assert dashboard.active_window is None
        assert dashboard.open_order_count == 0


class TestOrderStatusTransitions:
    """W67b-4: the status route moved an order anywhere, backwards included.

    Owner decision (2026-11-14): forward moves stay free; backward moves are
    corrections among Ordered / Ready for pickup / Fulfilled only; the payment
    states follow the ledger; Cancelled goes through cancel_order.
    """

    async def _ordered_order(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org, payment_policy=StorePaymentPolicy.NONE)
        member = await _make_member(db_session, org)
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))
        order = await service.update_order_status(
            order.id, org.id, StoreOrderStatus.ORDERED, None, notify_member=False
        )
        return service, org, order

    async def _event_count(self, db_session, order_id):
        rows = await db_session.execute(
            select(StoreOrderEvent).where(StoreOrderEvent.order_id == order_id)
        )
        return len(rows.scalars().all())

    async def test_setting_the_current_status_again_changes_nothing(self, db_session):
        service, org, order = await self._ordered_order(db_session)
        before = await self._event_count(db_session, order.id)
        service.notifications.send_order_update = AsyncMock()

        again = await service.update_order_status(
            order.id, org.id, StoreOrderStatus.ORDERED, None
        )

        assert again.status == StoreOrderStatus.ORDERED
        assert await self._event_count(db_session, order.id) == before
        service.notifications.send_order_update.assert_not_awaited()

    async def test_cancelled_through_the_status_route_is_a_real_cancellation(
        self, db_session
    ):
        service, org, order = await self._ordered_order(db_session)

        cancelled = await service.update_order_status(
            order.id,
            org.id,
            StoreOrderStatus.CANCELLED,
            None,
            message="The vendor discontinued it",
            notify_member=False,
        )

        assert cancelled.status == StoreOrderStatus.CANCELLED
        assert cancelled.cancelled_at is not None
        assert cancelled.cancellation_reason == "The vendor discontinued it"
        # Read from the table: the returned order's events were loaded before
        # the cancel, and the identity map hands back that collection.
        rows = await db_session.execute(
            select(StoreOrderEvent.event_type).where(
                StoreOrderEvent.order_id == order.id
            )
        )
        assert StoreOrderEventType.CANCELLED in rows.scalars().all()

    async def test_an_order_cannot_move_back_into_a_payment_state(self, db_session):
        service, org, order = await self._ordered_order(db_session)
        await service.update_order_status(
            order.id, org.id, StoreOrderStatus.FULFILLED, None, notify_member=False
        )

        for target in (
            StoreOrderStatus.AWAITING_PAYMENT,
            StoreOrderStatus.SUBMITTED,
            StoreOrderStatus.PAID,
        ):
            with pytest.raises(ValueError, match="cannot move back"):
                await service.update_order_status(
                    order.id, org.id, target, None, notify_member=False
                )

        current = await service.get_order(order.id, org.id)
        assert current.status == StoreOrderStatus.FULFILLED

    async def test_a_settled_order_cannot_be_marked_awaiting_payment(self, db_session):
        service, org, order = await self._ordered_order(db_session)
        # A settled order still at Submitted is unusual but reachable through
        # a waiver; the point is the ledger, not the stage.
        order.status = StoreOrderStatus.SUBMITTED
        order.payment_status = StorePaymentStatus.WAIVED
        await db_session.flush()

        with pytest.raises(ValueError, match="already settled"):
            await service.update_order_status(
                order.id,
                org.id,
                StoreOrderStatus.AWAITING_PAYMENT,
                None,
                notify_member=False,
            )

    async def test_a_fulfilment_mistake_can_be_corrected(self, db_session):
        service, org, order = await self._ordered_order(db_session)
        await service.update_order_status(
            order.id, org.id, StoreOrderStatus.FULFILLED, None, notify_member=False
        )

        corrected = await service.update_order_status(
            order.id,
            org.id,
            StoreOrderStatus.READY_FOR_PICKUP,
            None,
            notify_member=False,
        )

        assert corrected.status == StoreOrderStatus.READY_FOR_PICKUP
        # It is no longer fulfilled, so nothing may still say it was.
        assert corrected.fulfilled_at is None
        assert corrected.fulfilled_by is None
        assert all(item.fulfilled_quantity == 0 for item in corrected.items)

    async def test_bulk_skips_a_refused_move_and_reports_it(self, db_session):
        service, org, order = await self._ordered_order(db_session)
        # A refusal rolls back to release the order's lock, which expires
        # every loaded object, so keep the ids as plain strings.
        org_id, order_id = str(org.id), str(order.id)

        result = await service.bulk_update_status(
            org_id,
            [order_id],
            StoreOrderStatus.AWAITING_PAYMENT,
            None,
            notify_members=False,
        )

        assert result["updated"] == 0
        assert result["skipped"] == 1
        assert "cannot move back" in result["errors"][0]["error"]
        current = await service.get_order(order_id, org_id)
        assert current.status == StoreOrderStatus.ORDERED

    async def test_bulk_to_paid_goes_on_past_a_refused_order(self, db_session):
        # A move to PAID locks each order first; a refused one is rolled back
        # so its lock is released, and the next order is still processed.
        service, org, ordered = await self._ordered_order(db_session)
        member = await _make_member(db_session, org, first="Second")
        product = await _make_product(db_session, org, name="Cap")
        waiting = await service.create_order(org.id, member, _cart(product.id))
        org_id, ordered_id, waiting_id = str(org.id), str(ordered.id), str(waiting.id)

        result = await service.bulk_update_status(
            org_id,
            [ordered_id, waiting_id],
            StoreOrderStatus.PAID,
            None,
            notify_members=False,
        )

        assert result["updated"] == 1
        assert result["skipped"] == 1
        assert result["errors"][0]["order_id"] == ordered_id
        paid = await service.get_order(waiting_id, org_id)
        assert paid.status == StoreOrderStatus.PAID
        assert paid.payment_status == StorePaymentStatus.PAID


class TestNoPriceBelowZero:
    """W67b-6: a size could take a line below zero, and a total of zero or
    less is created already paid."""

    async def test_a_product_with_an_option_below_zero_is_refused(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)

        with pytest.raises(ValueError, match="below zero"):
            await service.create_product(
                org.id,
                {
                    "name": "Patch",
                    "price": Decimal("3.00"),
                    "status": StoreProductStatus.ACTIVE,
                    "requires_variant": True,
                    "variants": [{"label": "Youth", "price_delta": Decimal("-5.00")}],
                },
                None,
            )

    async def test_a_cheaper_option_that_stays_at_or_above_zero_is_fine(
        self, db_session
    ):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)

        product = await service.create_product(
            org.id,
            {
                "name": "Patch",
                "price": Decimal("5.00"),
                "status": StoreProductStatus.ACTIVE,
                "variants": [{"label": "Youth", "price_delta": Decimal("-5.00")}],
            },
            None,
        )
        assert product.variants[0].price_delta == Decimal("-5.00")

    async def test_lowering_the_price_under_an_option_is_refused(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        product = await service.create_product(
            org.id,
            {
                "name": "Patch",
                "price": Decimal("8.00"),
                "status": StoreProductStatus.ACTIVE,
                "variants": [{"label": "Youth", "price_delta": Decimal("-5.00")}],
            },
            None,
        )

        with pytest.raises(ValueError, match="below zero"):
            await service.update_product(product.id, org.id, {"price": Decimal("3.00")})

    async def test_a_window_price_under_an_option_is_refused(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        product = await service.create_product(
            org.id,
            {
                "name": "Patch",
                "price": Decimal("8.00"),
                "status": StoreProductStatus.ACTIVE,
                "variants": [{"label": "Youth", "price_delta": Decimal("-5.00")}],
            },
            None,
        )

        with pytest.raises(ValueError, match="below zero"):
            await service.create_window(
                org.id,
                {
                    "name": "Clearance",
                    "include_all_products": False,
                    "offerings": [
                        {"product_id": product.id, "price_override": Decimal("2.00")}
                    ],
                },
                None,
            )

    async def test_an_order_line_below_zero_is_refused(self, db_session):
        # A price saved before the save-time check existed still reaches the
        # order path, which is the guard that cannot be bypassed.
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        member = await _make_member(db_session, org)
        product = await _make_product(
            db_session, org, price=Decimal("3.00"), requires_variant=True
        )
        youth = StoreProductVariant(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            product_id=product.id,
            label="Youth",
            price_delta=Decimal("-5.00"),
        )
        db_session.add(youth)
        await _make_open_window(db_session, org)
        await db_session.flush()

        with pytest.raises(ValueError, match="below zero"):
            await service.create_order(
                org.id, member, _cart(product.id, 7, variant_id=youth.id)
            )


class TestTypedOverpayment:
    """W67b-7, owner decision 2026-11-15: a payment staff type in is refused
    above the balance; a PayPal capture records what arrived."""

    async def _unpaid_order(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        member = await _make_member(db_session, org)
        product = await _make_product(db_session, org, price=Decimal("15.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))
        return service, org, order

    async def test_more_than_the_balance_is_refused(self, db_session):
        service, org, order = await self._unpaid_order(db_session)
        order_id, org_id = str(order.id), str(org.id)

        with pytest.raises(ValueError, match=r"more than the \$15.00 still owed"):
            await service.record_payment(
                order_id, org_id, Decimal("150.00"), None, notify_member=False
            )
        await db_session.rollback()

        current = await service.get_order(order_id, org_id)
        assert current.amount_paid == Decimal("0.00")

    async def test_a_payment_on_an_order_paid_in_full_is_refused(self, db_session):
        service, org, order = await self._unpaid_order(db_session)
        order_id, org_id = str(order.id), str(org.id)
        await service.record_payment(
            order_id, org_id, Decimal("15.00"), None, notify_member=False
        )

        with pytest.raises(ValueError, match="already paid in full"):
            await service.record_payment(
                order_id, org_id, Decimal("15.00"), None, notify_member=False
            )

    async def test_the_exact_balance_still_settles(self, db_session):
        service, org, order = await self._unpaid_order(db_session)
        await service.record_payment(
            order.id, org.id, Decimal("5.00"), None, notify_member=False
        )

        paid = await service.record_payment(
            order.id, org.id, Decimal("10.00"), None, notify_member=False
        )

        assert paid.amount_paid == Decimal("15.00")
        assert paid.payment_status == StorePaymentStatus.PAID


class TestPickupKeepsNoAddress:
    """W67b-9: a pickup order stored whatever address came with it."""

    async def test_a_pickup_order_stores_no_shipping_address(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org, allow_shipping=True)
        member = await _make_member(db_session, org)
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)

        order = await service.create_order(
            org.id,
            member,
            {
                **_cart(product.id),
                "fulfillment_method": StoreFulfillmentMethod.PICKUP,
                "shipping_address": "12 Elm St, Springfield",
            },
        )

        assert order.fulfillment_method == StoreFulfillmentMethod.PICKUP
        assert order.shipping_address is None

    async def test_a_shipped_order_keeps_its_address(self, db_session):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org, allow_shipping=True)
        member = await _make_member(db_session, org)
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)

        order = await service.create_order(
            org.id,
            member,
            {
                **_cart(product.id),
                "fulfillment_method": StoreFulfillmentMethod.SHIP,
                "shipping_address": "12 Elm St, Springfield",
            },
        )

        assert order.shipping_address == "12 Elm St, Springfield"


class TestShippedOrderWording:
    """W67b-18, owner decision 2026-11-17: a shipped order uses the same
    statuses, but reads "Ready to ship" and "Shipped" where a pickup order
    reads "Ready for pickup" and "Fulfilled"."""

    async def _order(self, db_session, fulfillment):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(
            service,
            org,
            allow_shipping=True,
            payment_policy=StorePaymentPolicy.NONE,
        )
        member = await _make_member(db_session, org)
        product = await _make_product(db_session, org)
        await _make_open_window(db_session, org)
        payload = {**_cart(product.id), "fulfillment_method": fulfillment}
        if fulfillment == StoreFulfillmentMethod.SHIP:
            payload["shipping_address"] = "12 Elm St"
        order = await service.create_order(org.id, member, payload)
        service.notifications.send_order_update = AsyncMock()
        return service, org, order

    async def _latest_message(self, db_session, order_id):
        rows = await db_session.execute(
            select(StoreOrderEvent.message)
            .where(StoreOrderEvent.order_id == order_id)
            .where(StoreOrderEvent.event_type == StoreOrderEventType.STATUS_CHANGED)
            .order_by(StoreOrderEvent.created_at.desc())
        )
        return rows.scalars().first()

    async def test_a_shipped_order_is_ready_to_ship_then_shipped(self, db_session):
        service, org, order = await self._order(db_session, StoreFulfillmentMethod.SHIP)

        await service.update_order_status(
            order.id, org.id, StoreOrderStatus.READY_FOR_PICKUP, None
        )
        sent = service.notifications.send_order_update.await_args
        assert sent.kwargs["status_label"] == "Ready to ship"
        assert await self._latest_message(db_session, order.id) == (
            "Status changed to Ready to ship"
        )

        await service.update_order_status(
            order.id, org.id, StoreOrderStatus.FULFILLED, None
        )
        sent = service.notifications.send_order_update.await_args
        assert sent.kwargs["status_label"] == "Shipped"

    async def test_a_pickup_order_keeps_its_wording(self, db_session):
        service, org, order = await self._order(
            db_session, StoreFulfillmentMethod.PICKUP
        )

        await service.update_order_status(
            order.id, org.id, StoreOrderStatus.READY_FOR_PICKUP, None
        )

        sent = service.notifications.send_order_update.await_args
        assert sent.kwargs["status_label"] == "Ready for pickup"


class TestWindowCancelAndFulfil:
    """W67b-12, owner decisions 2026-11-21. Cancelling a window cancels its open
    orders, unless one has money on it. A window is marked fulfilled only once
    closed and with every order fulfilled or cancelled."""

    async def _window_with_orders(self, db_session, count=2):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(service, org, payment_policy=StorePaymentPolicy.NONE)
        product = await _make_product(db_session, org, price=Decimal("15.00"))
        window = await _make_open_window(db_session, org)
        orders = []
        for index in range(count):
            member = await _make_member(db_session, org, first=f"M{index}")
            orders.append(await service.create_order(org.id, member, _cart(product.id)))
        service.notifications.send_order_cancelled = AsyncMock()
        return service, org, window, orders

    async def test_cancelling_a_window_cancels_its_open_orders(self, db_session):
        service, org, window, orders = await self._window_with_orders(db_session)

        cancelled = await service.cancel_window(window.id, org.id, None)

        assert cancelled.status == StoreWindowStatus.CANCELLED
        for order in orders:
            current = await service.get_order(order.id, org.id)
            assert current.status == StoreOrderStatus.CANCELLED
            assert current.cancellation_reason == "The order window was cancelled"
        assert service.notifications.send_order_cancelled.await_count == len(orders)

    async def test_a_window_with_money_on_an_order_is_not_cancelled(self, db_session):
        service, org, window, orders = await self._window_with_orders(db_session)
        paid = orders[0]
        await service.record_payment(
            paid.id, org.id, Decimal("5.00"), None, notify_member=False
        )

        with pytest.raises(ValueError, match=paid.order_number):
            await service.cancel_window(window.id, org.id, None)

        current_window = await service.get_window(window.id, org.id)
        assert current_window.status == StoreWindowStatus.OPEN
        for order in orders:
            current = await service.get_order(order.id, org.id)
            assert current.status != StoreOrderStatus.CANCELLED

    async def test_a_long_refusal_still_reaches_the_officer(self, db_session):
        # Joined whole, enough order numbers pushed the refusal past the detail
        # cap, and safe_error_detail replaced it with "An unexpected error
        # occurred", which names nothing to refund.
        service, org, window, orders = await self._window_with_orders(
            db_session, count=30
        )
        for order in orders:
            await service.record_payment(
                order.id, org.id, Decimal("1.00"), None, notify_member=False
            )

        with pytest.raises(ValueError, match="Refund or settle") as refused:
            await service.cancel_window(window.id, org.id, None)

        detail = safe_error_detail(refused.value)
        assert orders[0].order_number in detail
        assert "more" in detail
        assert "Refund or settle them" in detail

    async def test_cancelling_a_cancelled_window_again_changes_nothing(
        self, db_session
    ):
        service, org, window, orders = await self._window_with_orders(db_session)
        await service.cancel_window(window.id, org.id, None)
        sent = service.notifications.send_order_cancelled.await_count

        again = await service.cancel_window(window.id, org.id, None)

        assert again.status == StoreWindowStatus.CANCELLED
        assert service.notifications.send_order_cancelled.await_count == sent

    async def test_a_fulfilled_window_cannot_be_cancelled(self, db_session):
        service, org, window, orders = await self._window_with_orders(
            db_session, count=0
        )
        window.status = StoreWindowStatus.FULFILLED
        await db_session.flush()

        with pytest.raises(ValueError, match="fulfilled"):
            await service.cancel_window(window.id, org.id, None)

    async def test_an_open_window_cannot_be_marked_fulfilled(self, db_session):
        service, org, window, orders = await self._window_with_orders(
            db_session, count=0
        )

        with pytest.raises(ValueError, match="closed"):
            await service.fulfill_window(window.id, org.id)

    async def test_a_window_is_fulfilled_only_once_every_order_is_done(
        self, db_session
    ):
        service, org, window, orders = await self._window_with_orders(db_session)
        window.status = StoreWindowStatus.CLOSED
        await db_session.flush()

        with pytest.raises(ValueError, match="2 orders"):
            await service.fulfill_window(window.id, org.id)

        await service.update_order_status(
            orders[0].id, org.id, StoreOrderStatus.FULFILLED, None, notify_member=False
        )
        await service.cancel_order(orders[1].id, org.id, None, notify_member=False)

        done = await service.fulfill_window(window.id, org.id)
        assert done.status == StoreWindowStatus.FULFILLED

    async def test_a_checkout_that_chose_the_window_before_it_was_cancelled_is_refused(
        self, db_session
    ):
        # create_order picks its window from a read taken before any lock. A
        # window cancelled while the order waited for checkout's locks took
        # the order anyway, and it sat open in a cancelled window.
        service, org, window, _ = await self._window_with_orders(db_session, count=0)
        product = await _make_product(db_session, org, price=Decimal("10.00"))
        member = await _make_member(db_session, org)
        await service.cancel_window(window.id, org.id, None)
        chosen_before = await service.get_window(window.id, org.id)

        with patch.object(
            service, "get_open_windows", AsyncMock(return_value=[chosen_before])
        ):
            with pytest.raises(ValueError, match="not open"):
                await service.create_order(org.id, member, _cart(product.id))

    async def test_a_window_whose_orders_were_all_cancelled_still_has_orders(
        self, db_session
    ):
        # The windows list's order_count leaves cancelled orders out, so the
        # admin screen offered Delete on such a window and the delete refused.
        service, org, window, orders = await self._window_with_orders(
            db_session, count=1
        )
        await service.cancel_order(orders[0].id, org.id, None, notify_member=False)

        rollups = await service.get_window_rollups(org.id, [window.id])

        assert rollups[window.id]["order_count"] == 0
        assert rollups[window.id]["has_orders"] is True
        with pytest.raises(ValueError, match="already has orders"):
            await service.delete_window(window.id, org.id)

    async def test_a_window_that_never_took_an_order_has_none(self, db_session):
        service, org, window, _ = await self._window_with_orders(db_session, count=0)

        rollups = await service.get_window_rollups(org.id, [window.id])

        assert rollups[window.id]["has_orders"] is False
        await service.delete_window(window.id, org.id)
        assert await service.get_window(window.id, org.id, reload=True) is None

    async def test_no_payment_reminder_for_an_order_in_a_cancelled_window(
        self, db_session
    ):
        # A window cancelled before W67b-12 left its orders open; a member must
        # not be chased for goods that will never be ordered.
        service, org, window, orders = await self._window_with_orders(
            db_session, count=1
        )
        await service.update_settings(
            org.id, {"send_payment_reminders": True, "payment_reminder_days": 1}
        )
        order = orders[0]
        order.submitted_at = datetime.now(timezone.utc) - timedelta(days=10)
        window.status = StoreWindowStatus.CANCELLED
        await db_session.flush()
        service.notifications.send_payment_reminder = AsyncMock(return_value=True)

        sent = await service.run_payment_reminders(org.id)

        assert sent == 0
        service.notifications.send_payment_reminder.assert_not_awaited()


class TestVendorOrderRerun:
    """W67b-13. Recording the vendor order advanced only the first page of
    orders, moved orders already on the shelf back to Ordered, and emailed every
    member again each time it was recorded."""

    async def _window(self, db_session, count=3, policy=StorePaymentPolicy.NONE):
        org = await _make_org(db_session)
        service = StorefrontService(db_session)
        await _enable_store(
            service, org, payment_policy=policy, send_vendor_order_updates=True
        )
        product = await _make_product(db_session, org, price=Decimal("15.00"))
        window = await _make_open_window(db_session, org)
        orders = []
        for index in range(count):
            member = await _make_member(db_session, org, first=f"V{index}")
            orders.append(await service.create_order(org.id, member, _cart(product.id)))
        await service.close_window(window.id, org.id, notify_members=False)
        service.notifications.send_vendor_order_placed = AsyncMock(return_value=1)
        return service, org, window, orders

    async def test_every_order_is_advanced_not_only_the_first_page(self, db_session):
        service, org, window, orders = await self._window(db_session, count=3)

        with patch("app.services.storefront_service._EXPORT_PAGE_SIZE", 2):
            result = await service.record_vendor_order(
                window.id, org.id, None, notify_members=False
            )

        assert result["advanced"] == 3
        for order in orders:
            current = await service.get_order(order.id, org.id)
            assert current.status == StoreOrderStatus.ORDERED

    async def test_an_order_on_the_shelf_is_not_moved_back(self, db_session):
        service, org, window, orders = await self._window(db_session, count=2)
        await service.record_vendor_order(window.id, org.id, None, notify_members=False)
        await service.update_order_status(
            orders[0].id,
            org.id,
            StoreOrderStatus.READY_FOR_PICKUP,
            None,
            notify_member=False,
        )

        result = await service.record_vendor_order(
            window.id, org.id, None, vendor_reference="PO-2", notify_members=False
        )

        assert result["advanced"] == 0
        assert result["skipped"] == []
        shelved = await service.get_order(orders[0].id, org.id)
        assert shelved.status == StoreOrderStatus.READY_FOR_PICKUP

    async def test_recording_again_emails_nobody_a_second_time(self, db_session):
        service, org, window, orders = await self._window(db_session, count=2)
        notices = service.notifications.send_vendor_order_placed

        first = await service.record_vendor_order(window.id, org.id, None)
        second = await service.record_vendor_order(
            window.id, org.id, None, vendor_reference="corrected"
        )

        assert notices.await_count == 1
        assert first["notified"] == 1
        assert second["notified"] == 0

    async def test_recording_again_emails_nobody_without_advancing(self, db_session):
        service, org, window, _ = await self._window(db_session, count=2)
        notices = service.notifications.send_vendor_order_placed

        await service.record_vendor_order(window.id, org.id, None, advance_orders=False)
        second = await service.record_vendor_order(
            window.id, org.id, None, advance_orders=False
        )

        assert notices.await_count == 1
        assert second["notified"] == 0

    async def test_a_late_payer_is_ordered_and_told_on_the_next_recording(
        self, db_session
    ):
        service, org, window, orders = await self._window(
            db_session, count=2, policy=StorePaymentPolicy.BEFORE_VENDOR_ORDER
        )
        early, late = orders
        notices = service.notifications.send_vendor_order_placed
        await service.record_payment(early.id, org.id, None, None, notify_member=False)
        await service.record_vendor_order(window.id, org.id, None)
        await service.record_payment(late.id, org.id, None, None, notify_member=False)

        result = await service.record_vendor_order(window.id, org.id, None)

        assert result["advanced"] == 1
        assert notices.await_count == 2
        assert notices.await_args.args[2] == [late.customer_email]
        current = await service.get_order(late.id, org.id)
        assert current.status == StoreOrderStatus.ORDERED

    async def test_the_endpoint_response_serializes_after_advancing(self, db_session):
        # Advancing commits once per order, which expired the window the
        # response is built from; its offerings then lazy-loaded outside the
        # session's greenlet and the request failed with a 500.
        service, org, window, _ = await self._window(db_session, count=2)
        admin = await _make_member(db_session, org, first="Quartermaster")

        payload = await storefront_endpoints.record_vendor_order(
            window.id,
            StoreVendorOrderRequest(vendor_name="Galls", notify_members=False),
            db=db_session,
            current_user=admin,
        )
        result = StoreVendorOrderResult.model_validate(payload)

        assert result.advanced == 2
        assert result.window.vendor_name == "Galls"


class TestRejectPaymentReport:
    """W67b-14. A member's "I've sent payment" could only be verified. If the
    money never came, the order sat in pending verification for good: no
    reminders, and the member could not change the payment method."""

    async def _reported(self, db_session, accepted=("venmo", "cash")):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(
            service,
            org,
            accepted_payment_methods=list(accepted),
            payment_policy=StorePaymentPolicy.NONE,
        )
        product = await _make_product(db_session, org, price=Decimal("40.00"))
        await _make_open_window(db_session, org)
        order = await service.create_order(org.id, member, _cart(product.id))
        service.notifications.send_order_update = AsyncMock(return_value=1)
        return service, org, member, order

    async def _report(self, service, org, member, order):
        return await service.report_payment(
            order.id, org.id, str(member.id), StorePaymentMethod.VENMO, reference="v-1"
        )

    async def test_rejecting_returns_the_order_to_owing(self, db_session):
        service, org, member, order = await self._reported(db_session)
        await self._report(service, org, member, order)

        rejected = await service.reject_payment_report(
            order.id, org.id, None, reason="Nothing arrived in Venmo"
        )

        assert rejected.payment_status == StorePaymentStatus.UNPAID
        assert rejected.payment_reported_at is None
        assert rejected.payment_reference is None
        assert rejected.amount_paid == Decimal("0.00")
        assert any(
            e.is_member_visible and "Nothing arrived in Venmo" in e.message
            for e in rejected.events
        )
        service.notifications.send_order_update.assert_awaited_once()

    async def test_money_already_recorded_leaves_it_part_paid(self, db_session):
        service, org, member, order = await self._reported(db_session)
        await service.record_payment(
            order.id, org.id, Decimal("10.00"), None, notify_member=False
        )
        await self._report(service, org, member, order)

        rejected = await service.reject_payment_report(order.id, org.id, None)

        assert rejected.payment_status == StorePaymentStatus.PARTIAL
        assert rejected.amount_paid == Decimal("10.00")

    async def test_the_member_can_change_the_method_afterwards(self, db_session):
        service, org, member, order = await self._reported(db_session)
        await self._report(service, org, member, order)
        await service.reject_payment_report(order.id, org.id, None)

        changed = await service.update_member_payment_method(
            order.id, org.id, str(member.id), StorePaymentMethod.CASH
        )

        assert changed.payment_method == StorePaymentMethod.CASH

    async def test_reminders_resume_after_a_rejection(self, db_session):
        service, org, member, order = await self._reported(db_session)
        await self._report(service, org, member, order)
        stored = await service.get_order(order.id, org.id)
        stored.submitted_at = datetime.now(timezone.utc) - timedelta(days=30)
        await db_session.flush()
        service.notifications.send_payment_reminder = AsyncMock(return_value=1)
        assert await service.run_payment_reminders(org.id) == 0

        await service.reject_payment_report(order.id, org.id, None)

        assert await service.run_payment_reminders(org.id) == 1

    async def test_only_a_pending_report_can_be_rejected(self, db_session):
        service, org, _, order = await self._reported(db_session)

        with pytest.raises(ValueError, match="no payment report"):
            await service.reject_payment_report(order.id, org.id, None)

    async def test_a_second_rejection_changes_nothing(self, db_session):
        service, org, member, order = await self._reported(db_session)
        await self._report(service, org, member, order)
        await service.reject_payment_report(order.id, org.id, None)

        with pytest.raises(ValueError, match="no payment report"):
            await service.reject_payment_report(order.id, org.id, None)
        service.notifications.send_order_update.assert_awaited_once()

    async def test_without_notice_the_member_is_not_emailed(self, db_session):
        service, org, member, order = await self._reported(db_session)
        await self._report(service, org, member, order)

        await service.reject_payment_report(order.id, org.id, None, notify_member=False)

        service.notifications.send_order_update.assert_not_awaited()

    async def test_another_organization_cannot_reject_it(self, db_session):
        service, org, member, order = await self._reported(db_session)
        await self._report(service, org, member, order)
        other = await _make_org(db_session, "Other FD")

        with pytest.raises(ValueError, match="not found"):
            await service.reject_payment_report(order.id, other.id, None)
        current = await service.get_order(order.id, org.id)
        assert current.payment_status == StorePaymentStatus.PENDING_VERIFICATION

    async def test_the_endpoint_returns_the_order_owing_again(self, db_session):
        service, org, member, order = await self._reported(db_session)
        await self._report(service, org, member, order)

        payload = await storefront_endpoints.reject_payment_report(
            order.id,
            StoreOrderPaymentReportRejection(reason="No transfer found"),
            db=db_session,
            current_user=member,
        )
        response = StoreOrderResponse.model_validate(payload)

        assert response.payment_status == StorePaymentStatus.UNPAID
        assert response.payment_reported_at is None


class TestWindowDeadlines:
    """W67b-15 and W67b-16. A window's closing time was enforced only by the
    15-minute lifecycle job, a reopened window past its deadline was announced
    and then closed again, and a draft given an opening time never opened."""

    async def _store(self, db_session):
        org = await _make_org(db_session)
        member = await _make_member(db_session, org)
        service = StorefrontService(db_session)
        await _enable_store(service, org)
        product = await _make_product(db_session, org)
        service.notifications.send_window_opened = AsyncMock(return_value=1)
        service.notifications.send_window_closed = AsyncMock(return_value=1)
        return org, member, service, product

    def _past(self):
        return datetime.now(timezone.utc) - timedelta(minutes=5)

    def _future(self):
        return datetime.now(timezone.utc) + timedelta(days=3)

    # -- W67b-15 -------------------------------------------------------------

    async def test_no_order_is_taken_after_the_closing_time(self, db_session):
        org, member, service, product = await self._store(db_session)
        await _make_open_window(
            db_session, org, closes_at=self._past(), auto_close=True
        )

        with pytest.raises(ValueError, match="no open order window"):
            await service.create_order(org.id, member, _cart(product.id))

    async def test_the_store_stops_offering_a_window_past_its_closing_time(
        self, db_session
    ):
        org, member, service, _ = await self._store(db_session)
        await _make_open_window(
            db_session, org, closes_at=self._past(), auto_close=True
        )

        storefront = await service.get_storefront(org.id, str(member.id))

        assert storefront["window"] is None

    async def test_a_window_closed_by_hand_keeps_taking_orders_until_it_is(
        self, db_session
    ):
        # Turning off "close automatically" means the officer closes it; the
        # closing time is then only what members were told.
        org, member, service, product = await self._store(db_session)
        await _make_open_window(
            db_session, org, closes_at=self._past(), auto_close=False
        )

        order = await service.create_order(org.id, member, _cart(product.id))

        assert order.order_number

    async def test_the_dashboard_still_shows_it_until_it_is_closed(self, db_session):
        org, _, service, _ = await self._store(db_session)
        window = await _make_open_window(
            db_session, org, closes_at=self._past(), auto_close=True
        )

        dashboard = await service.get_dashboard(org.id)

        assert dashboard["active_window"].id == window.id

    # -- W67b-16: reopening past the deadline --------------------------------

    async def test_reopening_past_the_closing_time_is_refused(self, db_session):
        org, _, service, _ = await self._store(db_session)
        window = await _make_open_window(
            db_session,
            org,
            status=StoreWindowStatus.CLOSED,
            closes_at=self._past(),
            auto_close=True,
            notify_on_open=True,
        )

        with pytest.raises(ValueError, match="closing time has passed"):
            await service.open_window(window.id, org.id)

        current = await service.get_window(window.id, org.id)
        assert current.status == StoreWindowStatus.CLOSED
        service.notifications.send_window_opened.assert_not_awaited()

    async def test_moving_the_closing_time_later_lets_it_reopen(self, db_session):
        org, _, service, _ = await self._store(db_session)
        window = await _make_open_window(
            db_session,
            org,
            status=StoreWindowStatus.CLOSED,
            closes_at=self._past(),
            auto_close=True,
        )
        await service.update_window(window.id, org.id, {"closes_at": self._future()})

        reopened = await service.open_window(window.id, org.id, notify_members=False)
        await service.run_window_lifecycle(org.id)

        assert reopened.status == StoreWindowStatus.OPEN
        current = await service.get_window(window.id, org.id)
        assert current.status == StoreWindowStatus.OPEN
        service.notifications.send_window_closed.assert_not_awaited()

    async def test_a_window_closed_by_hand_can_reopen_past_its_time(self, db_session):
        org, _, service, _ = await self._store(db_session)
        window = await _make_open_window(
            db_session,
            org,
            status=StoreWindowStatus.CLOSED,
            closes_at=self._past(),
            auto_close=False,
        )

        reopened = await service.open_window(window.id, org.id, notify_members=False)

        assert reopened.status == StoreWindowStatus.OPEN

    async def test_the_scheduler_does_not_open_a_window_already_past_closing(
        self, db_session
    ):
        org, _, service, _ = await self._store(db_session)
        missed = await _make_open_window(
            db_session,
            org,
            name="Missed",
            status=StoreWindowStatus.SCHEDULED,
            opens_at=self._past() - timedelta(days=2),
            closes_at=self._past(),
            auto_open=True,
            auto_close=True,
        )
        due = await _make_open_window(
            db_session,
            org,
            name="Due",
            status=StoreWindowStatus.SCHEDULED,
            opens_at=self._past(),
            closes_at=self._future(),
            auto_open=True,
        )

        await service.run_window_lifecycle(org.id)

        assert (await service.get_window(missed.id, org.id)).status == (
            StoreWindowStatus.SCHEDULED
        )
        assert (await service.get_window(due.id, org.id)).status == (
            StoreWindowStatus.OPEN
        )

    # -- W67b-16: a draft given an opening time ------------------------------

    async def test_a_draft_given_an_opening_time_is_scheduled_and_opens(
        self, db_session
    ):
        org, _, service, _ = await self._store(db_session)
        window = await _make_open_window(
            db_session, org, status=StoreWindowStatus.DRAFT, auto_open=True
        )

        updated = await service.update_window(
            window.id, org.id, {"opens_at": self._past()}
        )
        assert updated.status == StoreWindowStatus.SCHEDULED

        await service.run_window_lifecycle(org.id)

        current = await service.get_window(window.id, org.id)
        assert current.status == StoreWindowStatus.OPEN

    async def test_clearing_the_opening_time_returns_it_to_draft(self, db_session):
        org, _, service, _ = await self._store(db_session)
        window = await _make_open_window(
            db_session,
            org,
            status=StoreWindowStatus.SCHEDULED,
            opens_at=self._future(),
        )

        updated = await service.update_window(window.id, org.id, {"opens_at": None})

        assert updated.status == StoreWindowStatus.DRAFT

    async def test_editing_an_open_window_leaves_its_status_alone(self, db_session):
        org, _, service, _ = await self._store(db_session)
        window = await _make_open_window(db_session, org, opens_at=self._past())

        updated = await service.update_window(window.id, org.id, {"opens_at": None})

        assert updated.status == StoreWindowStatus.OPEN
