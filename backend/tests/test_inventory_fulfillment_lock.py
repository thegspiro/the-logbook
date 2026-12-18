"""Unit guards for the locking read and conditional fulfillment claim."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

from sqlalchemy.dialects import mysql
from sqlalchemy.engine import CursorResult

from app.models.inventory import RequestStatus
from app.services.inventory_service import InventoryService


async def test_fulfillment_request_select_is_row_locked():
    captured = []

    async def capture_execute(statement, *args, **kwargs):
        captured.append(statement)
        result = MagicMock()
        # Return no request — the service exits right after this first query,
        # which is the only statement under test.
        result.scalar_one_or_none.return_value = None
        return result

    db = MagicMock()
    db.execute = AsyncMock(side_effect=capture_execute)
    db.rollback = AsyncMock()
    service = InventoryService(db)

    req, error = await service.fulfill_equipment_request(
        request_id=uuid4(),
        organization_id=uuid4(),
        fulfilled_by=uuid4(),
        fulfillment_type="checkout",
    )

    assert req is None
    assert error == "Request not found"
    assert len(captured) == 1

    sql = str(captured[0].compile(dialect=mysql.dialect()))
    assert "FOR UPDATE" in sql.upper()


async def test_fulfillment_aborts_when_claim_lost_to_concurrent_call():
    # The initial locked SELECT sees the request as APPROVED...
    req = SimpleNamespace(
        status=RequestStatus.APPROVED,
        item_id=str(uuid4()),
        quantity=1,
        requester_id=str(uuid4()),
        request_type="assignment",
    )
    select_result = MagicMock()
    select_result.scalar_one_or_none.return_value = req

    # ...but the atomic APPROVED -> FULFILLED claim matches zero rows because a
    # concurrent fulfill already claimed it.
    claim_result = MagicMock(spec=CursorResult)
    claim_result.rowcount = 0

    db = MagicMock()
    db.execute = AsyncMock(side_effect=[select_result, claim_result])
    db.commit = AsyncMock()
    db.rollback = AsyncMock()
    service = InventoryService(db)

    out, error = await service.fulfill_equipment_request(
        request_id=uuid4(),
        organization_id=uuid4(),
        fulfilled_by=uuid4(),
        fulfillment_type="assignment",
    )

    # Must abort before any issuance rather than double-issue.
    assert out is None
    assert error == "Only approved requests can be fulfilled"
    assert db.execute.await_count == 2  # locked select + the failed claim only
    db.commit.assert_not_awaited()
    db.rollback.assert_awaited_once()
