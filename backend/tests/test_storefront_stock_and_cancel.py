"""Stock is units on hand, and an order holding money is not a member's to cancel.

Owner decisions of 2026-12-16 (W67b-1, W67b-2): an order lowers the count and a
cancellation restores it, in every order window at once; a member cannot cancel
once money is recorded or reported; staff hear of any member's cancellation; and
the hub lists cancelled orders that still hold a payment.
"""

import asyncio
from decimal import Decimal
from types import SimpleNamespace

import pytest
from sqlalchemy import select, text

from app.core.database import database_manager
from app.models.notification import NotificationLog
from app.models.storefront import (
    StoreOrder,
    StoreOrderStatus,
    StoreOrderWindow,
    StorePaymentEventStatus,
    StorePaymentMethod,
    StoreProduct,
    StoreProductStatus,
    StoreProductVariant,
    StoreWindowStatus,
)
from app.models.user import Organization, Position, User
from app.services.storefront_service import StorefrontService
from tests.test_storefront_reconciliation import _capture, _make_member, _make_org

pytestmark = pytest.mark.integration


async def _window(db, org_id, name="Fall") -> StoreOrderWindow:
    window = StoreOrderWindow(
        organization_id=org_id,
        name=name,
        status=StoreWindowStatus.OPEN,
        include_all_products=True,
        notify_on_open=False,
    )
    db.add(window)
    await db.flush()
    return window


async def _store(db):
    org = await _make_org(db, "Stock FD")
    service = StorefrontService(db)
    await service.update_settings(
        org.id,
        {
            "is_enabled": True,
            "allow_pickup": True,
            "accepted_payment_methods": ["paypal", "cash"],
            "paypal_me_url": "https://paypal.me/fcfd",
            "send_order_confirmation": False,
            "notify_admins_on_order": False,
            "send_status_updates": False,
        },
    )
    product = StoreProduct(
        organization_id=org.id,
        name="Hoodie",
        price=Decimal("40"),
        status=StoreProductStatus.ACTIVE,
        track_stock=True,
        stock_quantity=5,
        requires_variant=True,
    )
    db.add(product)
    await db.flush()
    medium = StoreProductVariant(
        organization_id=org.id, product_id=product.id, label="M", stock_quantity=2
    )
    large = StoreProductVariant(
        organization_id=org.id, product_id=product.id, label="L"
    )
    db.add_all([medium, large])
    await db.flush()
    store = SimpleNamespace(
        org_id=org.id,
        service=service,
        product=product,
        medium=medium,
        large=large,
        window=await _window(db, org.id),
        member=await _make_member(db, org),
        other=await _make_member(db, org),
    )
    return store


@pytest.fixture
async def store(db_session):
    return await _store(db_session)


async def _buy(store, variant, quantity=1, *, window=None, member=None):
    return await store.service.create_order(
        store.org_id,
        member or store.member,
        {
            "window_id": (window or store.window).id,
            "items": [
                {
                    "product_id": store.product.id,
                    "variant_id": variant.id,
                    "quantity": quantity,
                }
            ],
            "fulfillment_method": "pickup",
            "payment_method": StorePaymentMethod.CASH,
        },
    )


async def _on_hand(db, store) -> tuple[int, int, int | None]:
    async def count(model, row_id):
        return await db.scalar(select(model.stock_quantity).where(model.id == row_id))

    return (
        await count(StoreProduct, store.product.id),
        await count(StoreProductVariant, store.medium.id),
        await count(StoreProductVariant, store.large.id),
    )


class TestStockIsUnitsOnHand:
    async def test_an_order_lowers_it_and_a_cancel_restores_it(self, db_session, store):
        order = await _buy(store, store.medium, 2)
        # An option with no count of its own stays uncounted.
        assert await _on_hand(db_session, store) == (3, 0, None)

        await store.service.cancel_order(order.id, store.org_id, None)
        assert await _on_hand(db_session, store) == (5, 2, None)

        # A second cancel is a no-op, not a second restock.
        await store.service.cancel_order(order.id, store.org_id, None)
        assert await _on_hand(db_session, store) == (5, 2, None)

    async def test_a_unit_sold_in_one_window_is_not_offered_in_the_next(
        self, db_session, store
    ):
        await _buy(store, store.medium, 2)
        spring = await _window(db_session, store.org_id, "Spring")

        with pytest.raises(ValueError, match="remain"):
            await _buy(store, store.medium, 1, window=spring, member=store.other)

        front = await store.service.get_storefront(
            store.org_id, user_id=str(store.other.id), window_id=spring.id
        )
        (offer,) = front["products"]
        assert offer["stock_available"] == 3
        assert {v["label"]: v["stock_available"] for v in offer["variants"]} == {
            "M": 0,
            "L": 3,
        }

    async def test_cancelling_a_window_restores_every_order_in_it(
        self, db_session, store
    ):
        await _buy(store, store.medium, 1)
        await _buy(store, store.large, 2, member=store.other)
        assert await _on_hand(db_session, store) == (2, 1, None)

        await store.service.cancel_window(store.window.id, store.org_id, None)
        assert await _on_hand(db_session, store) == (5, 2, None)

    async def test_an_untracked_product_keeps_no_count(self, db_session, store):
        store.product.track_stock = False
        await db_session.flush()
        await _buy(store, store.large, 1)
        assert await _on_hand(db_session, store) == (5, 2, None)

    async def test_a_cancel_returns_nothing_to_a_count_started_since(
        self, db_session, store
    ):
        """The order took nothing off either count, so the officer's figures,
        which were set with those units already spoken for, stand."""
        store.product.track_stock = False
        await db_session.flush()
        order = await _buy(store, store.large, 2)
        store.product.track_stock = True
        store.large.stock_quantity = 4
        await db_session.flush()

        await store.service.cancel_order(order.id, store.org_id, None)

        assert await _on_hand(db_session, store) == (5, 2, 4)

    async def test_a_cancel_returns_only_what_each_count_gave_up(
        self, db_session, store
    ):
        """The product was counted at checkout and the option was not."""
        order = await _buy(store, store.large, 2)
        assert await _on_hand(db_session, store) == (3, 2, None)
        store.large.stock_quantity = 4
        await db_session.flush()

        await store.service.cancel_order(order.id, store.org_id, None)

        assert await _on_hand(db_session, store) == (5, 2, 4)

    async def test_cancelling_an_order_already_handed_over_returns_nothing(
        self, db_session, store
    ):
        order = await _buy(store, store.medium, 2)
        order.status = StoreOrderStatus.FULFILLED
        await db_session.flush()

        await store.service.cancel_order(order.id, store.org_id, None)

        assert await _on_hand(db_session, store) == (3, 0, None)

    async def test_an_edit_that_leaves_the_count_out_does_not_change_it(
        self, db_session, store
    ):
        await _buy(store, store.medium, 1)
        await store.service.update_product(
            store.product.id,
            store.org_id,
            {
                "name": "Zip hoodie",
                "variants": [
                    {"id": store.medium.id, "label": "M"},
                    {"id": store.large.id, "label": "L", "stock_quantity": 7},
                ],
            },
        )
        assert await _on_hand(db_session, store) == (4, 1, 7)


class TestAMemberCancelling:
    async def _cancel(self, store, order):
        return await store.service.cancel_order(
            order.id,
            store.org_id,
            str(store.member.id),
            reason="Wrong size",
            notify_member=False,
            user_id=str(store.member.id),
        )

    async def test_refused_once_a_payment_is_recorded(self, db_session, store):
        order = await _buy(store, store.large)
        await store.service.record_payment(
            order.id, store.org_id, Decimal("10"), None, notify_member=False
        )
        with pytest.raises(ValueError, match="cannot be cancelled here"):
            await self._cancel(store, order)

        # Staff still can, and then the order is listed until it is refunded.
        await store.service.cancel_order(order.id, store.org_id, None)
        listed, total = await store.service.list_orders(
            store.org_id, cancelled_with_money=True
        )
        assert ([o.id for o in listed], total) == ([order.id], 1)
        await store.service.refund_order(
            order.id, store.org_id, None, notify_member=False
        )
        assert (
            await store.service.list_orders(store.org_id, cancelled_with_money=True)
        )[1] == 0

    async def test_refused_while_a_reported_payment_waits(self, store):
        order = await _buy(store, store.large)
        await store.service.report_payment(
            order.id, store.org_id, str(store.member.id), StorePaymentMethod.CASH
        )
        with pytest.raises(ValueError, match="cannot be cancelled here"):
            await self._cancel(store, order)

    async def test_refused_while_a_captured_payment_waits_for_staff(self, store):
        order = await _buy(store, store.large)
        await store.service.record_external_payment(
            store.org_id, "paypal", _capture(order.order_number, Decimal("15.00"))
        )
        with pytest.raises(ValueError, match="cannot be cancelled here"):
            await self._cancel(store, order)

    async def test_an_unpaid_order_is_cancelled_and_staff_are_told(
        self, db_session, store, monkeypatch
    ):
        manager = await _make_member(db_session, SimpleNamespace(id=store.org_id))
        await db_session.refresh(manager, ["positions"])
        manager.positions.append(
            Position(
                organization_id=store.org_id,
                name="Quartermaster",
                slug="quartermaster",
                permissions=["storefront.manage"],
            )
        )
        await db_session.flush()
        sent: list[dict] = []

        class _Mailer:
            def __init__(self, organization=None):
                pass

            async def send_email(self, **kwargs):
                sent.append(kwargs)
                return len(kwargs["to_emails"]), 0

        monkeypatch.setattr(
            "app.services.storefront_notification_service.EmailService", _Mailer
        )
        order = await _buy(store, store.large)
        cancelled = await self._cancel(store, order)

        assert cancelled.status == StoreOrderStatus.CANCELLED
        bell = (
            await db_session.scalars(
                select(NotificationLog).where(
                    NotificationLog.organization_id == store.org_id,
                    NotificationLog.recipient_id == manager.id,
                )
            )
        ).all()
        assert [n.subject for n in bell] == [
            f"Store order {order.order_number} cancelled"
        ]
        (email,) = sent
        assert email["to_emails"] == [manager.email]
        assert "Wrong size" in email["html_body"]
        assert "Reason: Wrong size" in email["text_body"]


@pytest.mark.usefixtures("_initialize_database")
async def test_two_orders_for_the_last_unit_from_different_windows():
    """Real, separately committing sessions: the second order waits behind the
    first and must read the count it left (pitfall #27)."""
    setup = database_manager.session_factory()
    try:
        store = await _store(setup)
        store.medium.stock_quantity = 1
        spring = await _window(setup, store.org_id, "Spring")
        await setup.commit()
    finally:
        await setup.close()

    ready: list[bool] = []

    async def buy(window, member) -> bool:
        session = database_manager.session_factory()
        try:
            await session.execute(select(User).where(User.id == member.id))
            ready.append(True)
            while len(ready) < 2:
                await asyncio.sleep(0.01)
            mine = SimpleNamespace(
                **{**vars(store), "service": StorefrontService(session)}
            )
            await _buy(mine, store.medium, window=window, member=member)
            return True
        except ValueError:
            return False
        finally:
            await session.close()

    check = database_manager.session_factory()
    try:
        outcomes = await asyncio.gather(
            buy(store.window, store.member), buy(spring, store.other)
        )
        assert sorted(outcomes) == [False, True]
        assert (await _on_hand(check, store))[1] == 0
        orders = await check.scalars(
            select(StoreOrder.id).where(StoreOrder.organization_id == store.org_id)
        )
        assert len(orders.all()) == 1
    finally:
        await _remove_store(check, store.org_id)


async def _remove_store(check, org_id) -> None:
    await check.rollback()
    for table in (
        "notification_logs",
        "store_payment_events",
        "store_order_events",
        "store_order_items",
        "store_orders",
        "store_order_windows",
        "store_product_variants",
        "store_products",
        "store_settings",
        "users",
    ):
        await check.execute(
            text(f"DELETE FROM {table} WHERE organization_id = :org"),
            {"org": org_id},
        )
    await check.delete(await check.get(Organization, org_id))
    await check.commit()
    await check.close()


async def _committed_store() -> SimpleNamespace:
    setup = database_manager.session_factory()
    try:
        store = await _store(setup)
        await setup.commit()
        return store
    finally:
        await setup.close()


def _on(store, session) -> SimpleNamespace:
    return SimpleNamespace(**{**vars(store), "service": StorefrontService(session)})


@pytest.mark.usefixtures("_initialize_database")
async def test_a_window_cancelled_behind_a_checkout_restores_its_stock():
    """The cancelling request's snapshot is older than the order it cancels."""
    store = await _committed_store()
    cancelling = database_manager.session_factory()
    buying = database_manager.session_factory()
    check = database_manager.session_factory()
    try:
        await cancelling.execute(select(User).where(User.id == store.member.id))
        order = await _buy(_on(store, buying), store.medium, 2)

        await _on(store, cancelling).service.cancel_window(
            store.window.id, store.org_id, None
        )

        status = await check.scalar(
            select(StoreOrder.status).where(StoreOrder.id == order.id)
        )
        assert status == StoreOrderStatus.CANCELLED
        assert await _on_hand(check, store) == (5, 2, None)
    finally:
        await cancelling.close()
        await buying.close()
        await _remove_store(check, store.org_id)


@pytest.mark.usefixtures("_initialize_database")
@pytest.mark.parametrize("being_settled", [False, True])
async def test_a_member_cancel_sees_a_payment_newer_than_its_snapshot(being_settled):
    """A capture matched after the request began, or being settled right now."""
    store = await _committed_store()
    cancelling = database_manager.session_factory()
    paying = database_manager.session_factory()
    check = database_manager.session_factory()
    try:
        order = await _buy(_on(store, paying), store.large)
        await cancelling.execute(select(User).where(User.id == store.member.id))
        service = _on(store, paying).service
        event = await service.record_external_payment(
            store.org_id,
            "paypal",
            _capture(order.order_number, Decimal("40.00")),
            auto_apply=False,
        )
        if being_settled:
            await service.get_payment_event(event.id, store.org_id, for_update=True)

        with pytest.raises(ValueError, match="cannot be cancelled here"):
            await _on(store, cancelling).service.cancel_order(
                order.id,
                store.org_id,
                str(store.member.id),
                notify_member=False,
                user_id=str(store.member.id),
            )
    finally:
        await cancelling.close()
        await paying.close()
        await _remove_store(check, store.org_id)


@pytest.mark.usefixtures("_initialize_database")
async def test_a_payment_that_waits_for_a_cancel_is_not_matched_to_it():
    """The webhook read the order as open; by the time it writes, it is not."""
    store = await _committed_store()
    cancelling = database_manager.session_factory()
    paying = database_manager.session_factory()
    check = database_manager.session_factory()
    try:
        order = await _buy(_on(store, cancelling), store.large)
        # The cancel holds the order's lock and has not committed yet.
        held = await _on(store, cancelling).service.get_order(
            order.id, store.org_id, for_update=True
        )
        webhook = asyncio.create_task(
            _on(store, paying).service.record_external_payment(
                store.org_id,
                "paypal",
                _capture(order.order_number, Decimal("40.00")),
                auto_apply=False,
            )
        )
        await asyncio.sleep(0.5)
        held.status = StoreOrderStatus.CANCELLED
        await cancelling.commit()

        event = await webhook
        assert event.status == StorePaymentEventStatus.AMBIGUOUS
    finally:
        await cancelling.close()
        await paying.close()
        await _remove_store(check, store.org_id)
