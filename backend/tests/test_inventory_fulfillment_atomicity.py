"""Fulfillment durability and lock contention against the real database."""

import asyncio
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, event, select

from app.core.database import database_manager
from app.models.inventory import (
    CheckOutRecord,
    EquipmentRequest,
    InventoryItem,
    InventoryNotificationQueue,
    ItemAssignment,
    ItemIssuance,
    ItemStatus,
    RequestStatus,
    TrackingType,
)
from app.models.user import Organization, User
from app.services.inventory_service import InventoryService

pytestmark = pytest.mark.integration

HOLDINGS = {
    "issuance": ItemIssuance,
    "checkout": CheckOutRecord,
    "assignment": ItemAssignment,
}


@pytest.fixture
async def approved_request(_initialize_database, fulfillment_type):
    org_id, user_id, item_id, request_id = (str(uuid4()) for _ in range(4))
    factory = database_manager.session_factory
    is_pool = fulfillment_type == "issuance"
    async with factory() as db:
        db.add(Organization(id=org_id, name="Fulfillment Test FD", slug=org_id))
        await db.flush()
        db.add(
            User(
                id=user_id,
                organization_id=org_id,
                username=f"qm-{user_id[:8]}",
                email=f"{user_id}@example.com",
                first_name="Test",
                last_name="Quartermaster",
                password_hash="hashed",
            )
        )
        db.add(
            InventoryItem(
                id=item_id,
                organization_id=org_id,
                name="Test stock",
                tracking_type=TrackingType.POOL if is_pool else TrackingType.INDIVIDUAL,
                quantity=5 if is_pool else 1,
            )
        )
        await db.flush()
        db.add(
            EquipmentRequest(
                id=request_id,
                organization_id=org_id,
                requester_id=user_id,
                item_name="Test stock",
                item_id=item_id,
                status=RequestStatus.APPROVED,
            )
        )
        await db.commit()

    try:
        yield request_id, org_id, user_id, item_id
    finally:
        async with factory() as db:
            for model in (
                InventoryNotificationQueue,
                *HOLDINGS.values(),
                EquipmentRequest,
            ):
                await db.execute(delete(model).where(model.organization_id == org_id))
            await db.execute(delete(InventoryItem).where(InventoryItem.id == item_id))
            await db.execute(delete(User).where(User.id == user_id))
            await db.execute(delete(Organization).where(Organization.id == org_id))
            await db.commit()


async def _fulfill(service, approval, fulfillment_type):
    request_id, org_id, user_id, _ = approval
    return await service.fulfill_equipment_request(
        request_id=UUID(request_id),
        organization_id=org_id,
        fulfilled_by=user_id,
        fulfillment_type=fulfillment_type,
    )


async def _assert_durable_state(approval, fulfillment_type, *, fulfilled):
    request_id, org_id, user_id, item_id = approval
    async with database_manager.session_factory() as db:
        req = await db.get(EquipmentRequest, request_id)
        item = await db.get(InventoryItem, item_id)
        model = HOLDINGS[fulfillment_type]
        holdings = list(
            await db.scalars(select(model).where(model.organization_id == org_id))
        )
        notifications = list(
            await db.scalars(
                select(InventoryNotificationQueue).where(
                    InventoryNotificationQueue.organization_id == org_id
                )
            )
        )
        if fulfilled:
            assert req.status == RequestStatus.FULFILLED
            assert req.fulfilled_by == user_id
            assert req.fulfilled_at is not None
            assert req.fulfillment_type == fulfillment_type
            (holding,) = holdings
            assert req.fulfillment_reference_id == holding.id
            assert holding.item_id == item_id
            assert holding.user_id == user_id
            (notification,) = notifications
            assert notification.item_id == item_id
            if fulfillment_type == "issuance":
                assert item.quantity == 4
            elif fulfillment_type == "checkout":
                assert item.status == ItemStatus.CHECKED_OUT
            else:
                assert item.status == ItemStatus.ASSIGNED
                assert item.assigned_to_user_id == user_id
        else:
            assert req.status == RequestStatus.APPROVED
            assert req.fulfilled_by is None
            assert req.fulfilled_at is None
            assert req.fulfillment_type is None
            assert req.fulfillment_reference_id is None
            assert not holdings
            assert not notifications
            assert item.quantity == (5 if fulfillment_type == "issuance" else 1)
            assert item.status == ItemStatus.AVAILABLE
            assert item.assigned_to_user_id is None


@pytest.mark.parametrize(
    ("fulfillment_type", "fault"),
    [
        ("issuance", "item read"),
        ("issuance", "holding write"),
        ("issuance", "link write"),
        ("assignment", "holding write"),
        ("assignment", "link write"),
        ("checkout", "holding write"),
        ("checkout", "link write"),
    ],
)
async def test_fulfillment_fault_rolls_back_and_can_retry(
    approved_request, fulfillment_type, fault, monkeypatch
):
    failure = f"injected {fault} failure"
    async with database_manager.session_factory() as db:
        service = InventoryService(db)
        if fault == "item read":

            async def fail_read(*args):
                raise RuntimeError(failure)

            monkeypatch.setattr(service, "get_item_by_id", fail_read)
        else:
            conn = (await db.connection()).sync_connection
            holding_table = HOLDINGS[fulfillment_type].__tablename__

            def fail_write(_conn, _cursor, statement, *_args):
                if fault == "holding write" and statement.startswith(
                    f"INSERT INTO {holding_table} "
                ):
                    raise RuntimeError(failure)
                if (
                    fault == "link write"
                    and statement.startswith("UPDATE equipment_requests ")
                    and "fulfillment_reference_id=" in statement
                ):
                    raise RuntimeError(failure)

            # Fail after SQL reaches the database, so a rollback has to undo it.
            event.listen(conn, "after_cursor_execute", fail_write)

        result, error = await _fulfill(service, approved_request, fulfillment_type)
        assert result is None
        assert error == failure
        await _assert_durable_state(approved_request, fulfillment_type, fulfilled=False)

    async with database_manager.session_factory() as db:
        result, error = await _fulfill(
            InventoryService(db), approved_request, fulfillment_type
        )
        assert error is None
        assert result.status == RequestStatus.FULFILLED
    await _assert_durable_state(approved_request, fulfillment_type, fulfilled=True)


@pytest.mark.parametrize("fulfillment_type", ["issuance"])
async def test_two_fulfillments_commit_one_holding_and_link(
    approved_request, fulfillment_type, monkeypatch
):
    factory = database_manager.session_factory
    first_claimed, second_started, release_first = (asyncio.Event() for _ in range(3))
    async with factory() as first_db, factory() as second_db:
        first = InventoryService(first_db)
        get_item = first.get_item_by_id
        second_execute = second_db.execute

        async def pause_after_claim(*args):
            first_claimed.set()
            await release_first.wait()
            return await get_item(*args)

        async def signal_competing_read(*args, **kwargs):
            second_started.set()
            return await second_execute(*args, **kwargs)

        monkeypatch.setattr(first, "get_item_by_id", pause_after_claim)
        monkeypatch.setattr(second_db, "execute", signal_competing_read)

        async with asyncio.TaskGroup() as tasks:
            winner = tasks.create_task(
                _fulfill(first, approved_request, fulfillment_type)
            )
            await first_claimed.wait()
            loser = tasks.create_task(
                _fulfill(
                    InventoryService(second_db), approved_request, fulfillment_type
                )
            )
            await second_started.wait()
            await _assert_durable_state(
                approved_request, fulfillment_type, fulfilled=False
            )
            assert not loser.done()
            release_first.set()

        assert winner.result()[1] is None
        assert loser.result() == (None, "Only approved requests can be fulfilled")

    await _assert_durable_state(approved_request, fulfillment_type, fulfilled=True)
