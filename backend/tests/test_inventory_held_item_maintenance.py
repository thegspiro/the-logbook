"""Maintenance must not free gear a member still holds (app review B3 pass 9).

INV2-39: an open repair or a failed inspection moves an item to
IN_MAINTENANCE whoever holds it. "Return to service" then PATCHed it to
AVAILABLE with the assignment or checkout still open, and the item could be
handed to a second member -- two open holdings, one of which nothing closes.

INV2-40: an open repair on a retired item set it to IN_MAINTENANCE; only the
completion path guarded retirement.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.inventory import ItemStatus
from app.services.inventory_service import InventoryService

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def org_and_member(db_session: AsyncSession):
    org_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Held Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"held-{org_id[:8]}"},
    )
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Ana', 'Reyes', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"ana{user_id[:6]}",
            "em": f"ana{user_id[:6]}@test.com",
        },
    )
    await db_session.flush()
    return org_id, user_id


async def _helmet(svc: InventoryService, org_id: str, user_id: str):
    item, err = await svc.create_item(
        organization_id=uuid.UUID(org_id),
        item_data={
            "name": "Helmet",
            "condition": "good",
            "tracking_type": "individual",
        },
        created_by=uuid.UUID(user_id),
    )
    assert err is None
    assert item is not None
    return item


async def _open_repair(svc, org_id, user_id, item_id):
    record, err = await svc.create_maintenance_record(
        item_id=uuid.UUID(item_id),
        organization_id=uuid.UUID(org_id),
        maintenance_data={"maintenance_type": "repair", "is_completed": False},
        created_by=uuid.UUID(user_id),
    )
    assert err is None
    assert record is not None


class TestReturnToServiceWhileHeld:

    async def test_an_assigned_item_is_not_made_available(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        helmet = await _helmet(svc, org_id, user_id)
        _, err = await svc.assign_item_to_user(
            item_id=uuid.UUID(helmet.id),
            user_id=uuid.UUID(user_id),
            organization_id=uuid.UUID(org_id),
            assigned_by=uuid.UUID(user_id),
        )
        assert err is None
        await _open_repair(svc, org_id, user_id, helmet.id)

        item, err = await svc.update_item(
            uuid.UUID(helmet.id), uuid.UUID(org_id), {"status": "available"}
        )

        assert item is None
        assert err is not None
        assert "still with a member" in err

    async def test_a_checked_out_item_is_not_made_available(
        self, db_session, org_and_member
    ):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        helmet = await _helmet(svc, org_id, user_id)
        _, err = await svc.checkout_item(
            item_id=helmet.id,
            user_id=user_id,
            organization_id=org_id,
            checked_out_by=user_id,
            expected_return_at=datetime.now(timezone.utc) + timedelta(days=1),
        )
        assert err is None
        await _open_repair(svc, org_id, user_id, helmet.id)

        item, err = await svc.update_item(
            uuid.UUID(helmet.id), uuid.UUID(org_id), {"status": "available"}
        )

        assert item is None
        assert err is not None
        assert "still with a member" in err

    async def test_an_unheld_item_returns_to_service(self, db_session, org_and_member):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        helmet = await _helmet(svc, org_id, user_id)
        await _open_repair(svc, org_id, user_id, helmet.id)

        item, err = await svc.update_item(
            uuid.UUID(helmet.id), uuid.UUID(org_id), {"status": "available"}
        )

        assert err is None
        assert item is not None
        assert item.status == ItemStatus.AVAILABLE


class TestOpenRepairOnARetiredItem:

    async def test_status_stays_retired(self, db_session, org_and_member):
        org_id, user_id = org_and_member
        svc = InventoryService(db_session)
        helmet = await _helmet(svc, org_id, user_id)
        ok, err = await svc.retire_item(
            uuid.UUID(helmet.id), uuid.UUID(org_id), retired_by=uuid.UUID(user_id)
        )
        assert err is None, err

        await _open_repair(svc, org_id, user_id, helmet.id)

        item = await svc.get_item_by_id(helmet.id, uuid.UUID(org_id))
        assert item is not None
        assert item.status == ItemStatus.RETIRED
