"""A checkout sent twice places one order (CLAUDE.md Pitfall #36).

When the connection dropped after the order was saved, submitting again placed
a second order and took the stock twice. The browser now repeats one
``client_request_id`` on every attempt, and a repeat gets the first order back.
"""

import asyncio
import uuid
from unittest.mock import AsyncMock, patch

import pytest
from pydantic import ValidationError
from sqlalchemy import func, select

from app.api.v1.endpoints.storefront import create_order as create_order_endpoint
from app.core.database import database_manager
from app.models.storefront import StoreOrder, StoreWindowStatus
from app.models.user import User
from app.schemas.storefront import StoreOrderCreate
from tests.test_storefront_stock_and_cancel import (
    _committed_store,
    _on,
    _on_hand,
    _remove_store,
    _store,
)


def _checkout(store, key, quantity=1):
    return {
        "window_id": store.window.id,
        "items": [
            {
                "product_id": store.product.id,
                "variant_id": store.medium.id,
                "quantity": quantity,
            }
        ],
        "fulfillment_method": "pickup",
        "payment_method": "cash",
        "client_request_id": key,
    }


def _key() -> str:
    return str(uuid.uuid4())


async def _order_count(db, store) -> int:
    return await db.scalar(
        select(func.count(StoreOrder.id)).where(
            StoreOrder.organization_id == store.org_id
        )
    )


@pytest.fixture
async def store(db_session):
    return await _store(db_session)


@pytest.mark.integration
class TestARepeatedCheckout:
    async def test_places_one_order_and_takes_the_stock_once(self, db_session, store):
        key = _key()
        first = await store.service.create_order(
            store.org_id, store.member, _checkout(store, key)
        )
        second = await store.service.create_order(
            store.org_id, store.member, _checkout(store, key)
        )

        assert second.id == first.id
        assert [item.quantity for item in second.items] == [1]
        assert await _order_count(db_session, store) == 1
        assert await _on_hand(db_session, store) == (4, 1, None)

    async def test_gets_its_order_after_the_last_unit_and_the_window_are_gone(
        self, db_session, store
    ):
        """The first attempt passed every check, and changed their answers."""
        key = _key()
        first = await store.service.create_order(
            store.org_id, store.member, _checkout(store, key, 2)
        )
        store.window.status = StoreWindowStatus.CLOSED
        await db_session.flush()

        second = await store.service.create_order(
            store.org_id, store.member, _checkout(store, key, 2)
        )

        assert second.id == first.id

    async def test_a_new_key_is_a_new_order(self, db_session, store):
        for _ in range(2):
            await store.service.create_order(
                store.org_id, store.member, _checkout(store, _key())
            )

        assert await _order_count(db_session, store) == 2
        assert await _on_hand(db_session, store) == (3, 0, None)

    async def test_another_members_key_never_returns_their_order(
        self, db_session, store
    ):
        key = _key()
        mine = await store.service.create_order(
            store.org_id, store.member, _checkout(store, key)
        )
        theirs = await store.service.create_order(
            store.org_id, store.other, _checkout(store, key)
        )

        assert theirs.id != mine.id
        assert theirs.user_id == str(store.other.id)

    async def test_after_a_cancel_the_same_checkout_is_a_new_order(
        self, db_session, store
    ):
        """Somebody who found the order under My Orders and cancelled it is
        ordering again, not asking for the cancelled one."""
        key = _key()
        first = await store.service.create_order(
            store.org_id, store.member, _checkout(store, key)
        )
        await store.service.cancel_order(first.id, store.org_id, None)

        second = await store.service.create_order(
            store.org_id, store.member, _checkout(store, key)
        )

        assert second.id != first.id
        assert second.status.value == "awaiting_payment"

    async def test_is_recorded_once_in_the_audit_log(self, db_session, store):
        payload = StoreOrderCreate.model_validate(_checkout(store, _key()))
        with patch(
            "app.api.v1.endpoints.storefront.log_audit_event", AsyncMock()
        ) as audit:
            first = await create_order_endpoint(
                payload, db=db_session, current_user=store.member
            )
            second = await create_order_endpoint(
                payload, db=db_session, current_user=store.member
            )

        assert second["id"] == first["id"]
        assert audit.await_count == 1


@pytest.mark.integration
@pytest.mark.usefixtures("_initialize_database")
@pytest.mark.parametrize("on_hand", [1, 2])
async def test_two_attempts_at_once_place_one_order(on_hand):
    """Separately committing sessions: the second waits behind the first and
    must find its order, even when that order took the last unit."""
    store = await _committed_store()
    key = _key()
    ready: list[bool] = []

    async def submit():
        session = database_manager.session_factory()
        try:
            member = await session.get(User, store.member.id)
            ready.append(True)
            while len(ready) < 2:
                await asyncio.sleep(0.01)
            order = await _on(store, session).service.create_order(
                store.org_id, member, _checkout(store, key)
            )
            return order.id, len(order.items)
        finally:
            await session.close()

    check = database_manager.session_factory()
    try:
        store.medium.stock_quantity = on_hand
        await check.merge(store.medium)
        await check.commit()

        first, second = await asyncio.gather(submit(), submit())

        assert first == second
        assert first[1] == 1
        assert await _order_count(check, store) == 1
        assert await _on_hand(check, store) == (4, on_hand - 1, None)
    finally:
        await _remove_store(check, store.org_id)


@pytest.mark.unit
class TestTheKeyOnTheRequest:
    ORDER = {"items": [{"productId": "p1", "quantity": 1}]}

    def test_is_read_from_its_wire_name(self):
        order = StoreOrderCreate.model_validate(
            {**self.ORDER, "clientRequestId": "abcd-1234"}
        )
        assert order.client_request_id == "abcd-1234"

    def test_may_be_left_out(self):
        assert StoreOrderCreate.model_validate(self.ORDER).client_request_id is None

    @pytest.mark.parametrize("key", ["", "short", "x" * 65, "has spaces in it"])
    def test_is_refused_when_malformed(self, key):
        with pytest.raises(ValidationError):
            StoreOrderCreate.model_validate({**self.ORDER, "clientRequestId": key})
