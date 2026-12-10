"""Guards on editing a storage area (app review B3 pass 9).

INV2-41: a storage area could be filed under itself or one of its own
descendants. The tree builders root only areas with no parent in the result,
so the whole loop -- and everything under it -- vanished from the page with no
way back to undo it. Categories already refused this.

INV2-42: ``is_active: false`` on the edit route skipped the emptiness check
the delete route makes, so an area could be deactivated with items still in
it; and an explicit null on a required field reached the database and
answered 500.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.inventory import update_storage_area
from app.models.inventory import StorageArea, StorageLocationType
from app.schemas.inventory import StorageAreaUpdate
from app.services.inventory_service import InventoryService

pytestmark = [pytest.mark.integration]


@pytest.fixture(autouse=True)
def _no_audit_log():
    with patch("app.api.v1.endpoints.inventory.log_audit_event", new=AsyncMock()):
        yield


@pytest.fixture
async def org_user(db_session: AsyncSession):
    org_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Area Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"area-{org_id[:8]}"},
    )
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Lee', 'Park', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"lee{user_id[:6]}",
            "em": f"lee{user_id[:6]}@test.com",
        },
    )
    await db_session.flush()
    return SimpleNamespace(id=user_id, organization_id=org_id, username="qm")


async def _area(db: AsyncSession, org_id: str, name: str, parent=None):
    area = StorageArea(
        organization_id=org_id,
        name=name,
        storage_type=StorageLocationType.SHELF,
        parent_id=parent.id if parent else None,
        barcode=f"SA-{uuid.uuid4().hex[:8]}",
        is_active=True,
    )
    db.add(area)
    await db.flush()
    return area


async def _put(db, user, area, **body):
    return await update_storage_area(
        uuid.UUID(area.id), StorageAreaUpdate(**body), db=db, current_user=user
    )


class TestNoLoops:

    async def test_a_descendant_cannot_become_the_parent(self, db_session, org_user):
        station = await _area(db_session, org_user.organization_id, "Station 1")
        bay = await _area(db_session, org_user.organization_id, "Bay", station)
        shelf = await _area(db_session, org_user.organization_id, "Shelf A", bay)

        with pytest.raises(HTTPException) as exc:
            await _put(db_session, org_user, station, parent_id=uuid.UUID(shelf.id))

        assert exc.value.status_code == 400
        assert "inside itself" in exc.value.detail

    async def test_an_area_cannot_be_its_own_parent(self, db_session, org_user):
        bay = await _area(db_session, org_user.organization_id, "Bay")

        with pytest.raises(HTTPException) as exc:
            await _put(db_session, org_user, bay, parent_id=uuid.UUID(bay.id))

        assert exc.value.status_code == 400

    async def test_moving_under_an_unrelated_area_is_allowed(
        self, db_session, org_user
    ):
        station = await _area(db_session, org_user.organization_id, "Station 1")
        bay = await _area(db_session, org_user.organization_id, "Bay")

        response = await _put(
            db_session, org_user, bay, parent_id=uuid.UUID(station.id)
        )

        assert str(response["parent_id"]) == station.id


class TestDeactivateAndNulls:

    async def test_an_area_holding_items_is_not_deactivated(self, db_session, org_user):
        bay = await _area(db_session, org_user.organization_id, "Bay")
        svc = InventoryService(db_session)
        item, err = await svc.create_item(
            organization_id=uuid.UUID(org_user.organization_id),
            item_data={
                "name": "Axe",
                "condition": "good",
                "tracking_type": "individual",
                "storage_area_id": bay.id,
            },
            created_by=uuid.UUID(org_user.id),
        )
        assert err is None
        assert item is not None
        bay_id = bay.id

        with pytest.raises(HTTPException) as exc:
            await _put(db_session, org_user, bay, is_active=False)

        assert exc.value.status_code == 409
        still = await db_session.get(StorageArea, bay_id, populate_existing=True)
        assert still is not None
        assert still.is_active is True

    async def test_an_empty_area_is_deactivated(self, db_session, org_user):
        bay = await _area(db_session, org_user.organization_id, "Bay")

        response = await _put(db_session, org_user, bay, is_active=False)

        assert response["is_active"] is False

    async def test_a_null_name_is_a_400(self, db_session, org_user):
        bay = await _area(db_session, org_user.organization_id, "Bay")

        with pytest.raises(HTTPException) as exc:
            await _put(db_session, org_user, bay, name=None)

        assert exc.value.status_code == 400
