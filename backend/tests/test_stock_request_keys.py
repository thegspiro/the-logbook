"""One request key moves stock once (owner decision INV2-13).

A delivery, pool issue, partial return or kit issue whose answer was lost is
sent again by the browser with the same key. Each used to be applied twice.
"""

import asyncio
import uuid

import pytest
from pydantic import ValidationError
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import database_manager
from app.models.inventory import InventoryLot, InventoryStockRequest, ItemIssuance
from app.schemas.inventory import KitIssueRequest
from app.services.inventory_service import (
    InventoryService,
    StockRequestKeyReusedError,
)
from tests.test_equipment_kit_issue_atomic import (
    _kit,
    _on_hand,
    _pool_item,
    org_and_member,
)

__all__ = ["org_and_member"]


@pytest.mark.unit
def test_a_request_without_a_key_is_refused():
    with pytest.raises(ValidationError, match="idempotency_key"):
        KitIssueRequest(selections={})


async def _issue(svc, item, user_id, org_id, key, quantity=2):
    return await svc.issue_from_pool(
        uuid.UUID(item.id),
        uuid.UUID(user_id),
        org_id,
        user_id,
        quantity=quantity,
        idempotency_key=key,
    )


@pytest.mark.integration
class TestAResendMovesNoStock:
    async def test_a_pool_issue(self, db_session, org_and_member):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        gloves = await _pool_item(svc, org_id, user_id, "Gloves", 10)

        first, err = await _issue(svc, gloves, user_id, org_id, "tap-1")
        assert err is None
        again, err = await _issue(svc, gloves, user_id, org_id, "tap-1")

        assert err is None
        assert again.id == first.id
        assert svc.repeated_request is True
        assert await _on_hand(db_session, gloves.id) == 8

    async def test_a_second_issue_on_purpose_has_a_key_of_its_own(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        gloves = await _pool_item(svc, org_id, user_id, "Gloves", 10)

        await _issue(svc, gloves, user_id, org_id, "tap-1")
        await _issue(svc, gloves, user_id, org_id, "tap-2")

        assert await _on_hand(db_session, gloves.id) == 6

    async def test_a_partial_return(self, db_session, org_and_member):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        gloves = await _pool_item(svc, org_id, user_id, "Gloves", 10)
        issuance, _ = await _issue(svc, gloves, user_id, org_id, "out", quantity=6)
        issuance_id = uuid.UUID(issuance.id)

        for _ in range(2):
            ok, err = await svc.return_to_pool(
                issuance_id,
                org_id,
                user_id,
                quantity_returned=2,
                idempotency_key="back",
            )
            assert (ok, err) == (True, None)

        assert await _on_hand(db_session, gloves.id) == 6

    async def test_a_delivery(self, db_session, org_and_member):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        gauze = await _pool_item(svc, org_id, user_id, "Gauze", 0)

        lots = [
            await svc.add_lot(
                gauze.id,
                org_id,
                {"lot_number": "L1", "quantity": 5},
                created_by=user_id,
                idempotency_key="box-1",
            )
            for _ in range(2)
        ]

        assert lots[0].id == lots[1].id
        held = await db_session.scalar(
            select(func.sum(InventoryLot.quantity)).where(
                InventoryLot.inventory_item_id == gauze.id
            )
        )
        assert held == 5

    async def test_a_delivery_of_several_lines(self, db_session, org_and_member):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        gauze = await _pool_item(svc, org_id, user_id, "Gauze", 0)
        tape = await _pool_item(svc, org_id, user_id, "Tape", 0)

        async def deliver():
            lots = await svc.add_lots_bulk(
                org_id,
                [
                    {"inventory_item_id": gauze.id, "lot_number": "G1", "quantity": 5},
                    {"inventory_item_id": tape.id, "lot_number": "T1", "quantity": 7},
                ],
                created_by=user_id,
                idempotency_key="truck-1",
            )
            return {lot.id for lot in lots}

        assert await deliver() == await deliver()
        count = await db_session.scalar(
            select(func.count(InventoryLot.id)).where(
                InventoryLot.organization_id == org_id
            )
        )
        assert count == 2

    async def test_a_kit(self, db_session, org_and_member):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        polo = await _pool_item(svc, org_id, user_id, "Polo", 10)
        kit = await _kit(svc, org_id, user_id, [(polo, 3, False)])
        kit_id = uuid.UUID(kit.id)

        counts = [
            await svc.issue_kit_to_member(
                kit_id=kit_id,
                user_id=uuid.UUID(user_id),
                organization_id=uuid.UUID(org_id),
                issued_by=uuid.UUID(user_id),
                idempotency_key="kit-1",
            )
            for _ in range(2)
        ]

        assert counts == [(1, None), (1, None)]
        assert await _on_hand(db_session, polo.id) == 7

    async def test_a_bulk_issue_finishes_only_what_failed(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        gloves = await _pool_item(svc, org_id, user_id, "Gloves", 5)
        item_id, targets = uuid.UUID(gloves.id), [
            {"user_id": uuid.UUID(user_id), "quantity": 4},
            {"user_id": uuid.UUID(user_id), "quantity": 3},
        ]

        async def send():
            rows = await svc.bulk_issue_from_pool(
                item_id, targets, org_id, user_id, idempotency_key="crew-1"
            )
            return [bool(row["success"]) for row in rows]

        assert await send() == [True, False]
        await db_session.execute(
            text("UPDATE inventory_items SET quantity = 6 WHERE id = :i"),
            {"i": str(item_id)},
        )
        assert await send() == [True, True]

        assert await _on_hand(db_session, str(item_id)) == 3

    async def test_a_scanned_batch_out_and_back(self, db_session, org_and_member):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        gloves = await _pool_item(svc, org_id, user_id, "Gloves", 10)
        item_id = gloves.id
        member = uuid.UUID(user_id)

        for _ in range(2):
            out = await svc.distribute_items(
                member,
                org_id,
                user_id,
                [
                    {
                        "code": "Gloves",
                        "item_id": item_id,
                        "quantity": 6,
                        "operation": "permanent_assignment",
                    }
                ],
                idempotency_key="scan-out",
            )
            assert out["failed"] == 0
        assert await _on_hand(db_session, item_id) == 4

        for _ in range(2):
            back = await svc.batch_return(
                member,
                org_id,
                user_id,
                [{"code": "Gloves", "item_id": item_id, "quantity": 2}],
                idempotency_key="scan-back",
            )
            assert back["failed"] == 0
        assert await _on_hand(db_session, item_id) == 6


@pytest.mark.integration
class TestAScanReturnsWhatTheMemberHolds:
    async def _two_issues_of_one(self, svc, org_id, user_id):
        gloves = await _pool_item(svc, org_id, user_id, "Gloves", 5)
        for key in ("first", "second"):
            _, err = await _issue(svc, gloves, user_id, org_id, key, quantity=1)
            assert err is None
        return gloves.id

    def _back(self, svc, org_id, user_id, item_id, quantity):
        return svc.batch_return(
            uuid.UUID(user_id),
            org_id,
            user_id,
            [{"code": "Gloves", "item_id": item_id, "quantity": quantity}],
            idempotency_key="scan-back",
        )

    async def test_units_from_two_issues_come_back_in_one_scan(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        item_id = await self._two_issues_of_one(svc, org_id, user_id)
        assert await _on_hand(db_session, item_id) == 3

        # Sent twice, as a phone does when the first answer is lost.
        for _ in range(2):
            back = await self._back(svc, org_id, user_id, item_id, 2)
            assert back["results"][0]["error"] is None
        assert await _on_hand(db_session, item_id) == 5

    async def test_more_than_the_member_holds_takes_nothing_back(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        item_id = await self._two_issues_of_one(svc, org_id, user_id)

        back = await self._back(svc, org_id, user_id, item_id, 3)

        assert back["results"][0]["error"] == (
            "Cannot return 3 units; the member holds 2"
        )
        assert await _on_hand(db_session, item_id) == 3


@pytest.mark.integration
class TestAKeyBelongsToOneChange:
    async def test_the_same_key_for_another_item_is_refused(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        gloves = await _pool_item(svc, org_id, user_id, "Gloves", 10)
        gauze = await _pool_item(svc, org_id, user_id, "Gauze", 10)
        await _issue(svc, gloves, user_id, org_id, "tap-1")

        issuance, err = await _issue(svc, gauze, user_id, org_id, "tap-1")

        assert issuance is None
        assert "different stock change" in err
        assert await _on_hand(db_session, gauze.id) == 10

    async def test_and_for_another_delivery(self, db_session, org_and_member):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        gauze = await _pool_item(svc, org_id, user_id, "Gauze", 0)
        tape = await _pool_item(svc, org_id, user_id, "Tape", 0)
        lot = {"lot_number": "L1", "quantity": 5}
        await svc.add_lot(gauze.id, org_id, dict(lot), idempotency_key="box-1")

        with pytest.raises(StockRequestKeyReusedError):
            await svc.add_lot(tape.id, org_id, dict(lot), idempotency_key="box-1")

    async def test_a_refused_issue_leaves_its_key_free_to_try_again(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        gloves = await _pool_item(svc, org_id, user_id, "Gloves", 1)
        item_id = gloves.id
        _, err = await _issue(svc, gloves, user_id, org_id, "tap-1", quantity=2)
        assert err is not None
        kept = await db_session.scalar(
            select(func.count(InventoryStockRequest.id)).where(
                InventoryStockRequest.organization_id == org_id
            )
        )
        assert kept == 0

        gloves = await svc.get_item_by_id(uuid.UUID(item_id), org_id)
        issuance, err = await _issue(svc, gloves, user_id, org_id, "tap-1", quantity=1)

        assert err is None
        assert issuance is not None


@pytest.mark.integration
@pytest.mark.usefixtures("_initialize_database")
class TestTwoCopiesArrivingTogether:
    """On two real connections: the second waits for the first, then answers
    with what the first one made."""

    async def test_one_issue_is_made(self):
        org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
        async with database_manager.engine.connect() as conn:
            session = AsyncSession(bind=conn, expire_on_commit=False)
            await session.execute(
                text(
                    "INSERT INTO organizations (id, name, organization_type, slug, "
                    "timezone) VALUES (:id, 'Race', 'fire_department', :slug, 'UTC')"
                ),
                {"id": org_id, "slug": f"stock-race-{org_id[:8]}"},
            )
            await session.execute(
                text(
                    "INSERT INTO users (id, organization_id, username, first_name, "
                    "last_name, email, password_hash, status) VALUES (:id, :org, "
                    ":un, 'Sam', 'Ortiz', :em, 'x', 'active')"
                ),
                {
                    "id": user_id,
                    "org": org_id,
                    "un": f"race-{user_id[:8]}",
                    "em": f"race-{user_id[:8]}@test.com",
                },
            )
            item = await _pool_item(
                InventoryService(session), org_id, user_id, "Gloves", 10
            )
            await session.commit()
            await session.close()

        async def send() -> str:
            async with database_manager.engine.connect() as conn:
                session = AsyncSession(bind=conn, expire_on_commit=False)
                try:
                    issuance, err = await _issue(
                        InventoryService(session), item, user_id, org_id, "double-tap"
                    )
                    assert err is None, err
                    await session.commit()
                    return issuance.id
                finally:
                    await session.close()

        try:
            first, second = await asyncio.gather(send(), send())
            assert first == second
            async with database_manager.engine.connect() as conn:
                made = await conn.scalar(
                    select(func.count(ItemIssuance.id)).where(
                        ItemIssuance.organization_id == org_id
                    )
                )
            assert made == 1
        finally:
            async with database_manager.engine.connect() as conn:
                async with conn.begin():
                    for table in (
                        "inventory_stock_requests",
                        "inventory_notification_queue",
                        "item_issuances",
                        "inventory_items",
                        "users",
                    ):
                        await conn.execute(
                            text(f"DELETE FROM {table} WHERE organization_id = :o"),
                            {"o": org_id},
                        )
                    await conn.execute(
                        text("DELETE FROM organizations WHERE id = :o"), {"o": org_id}
                    )
