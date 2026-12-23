"""
INV-8: a scanned storage-area label resolves to its storage area.

Every storage area is assigned an ``SA-…`` barcode "so it can be scanned", but
``/inventory/lookup`` searched items only, so a shelf label returned nothing.
The lookup now also returns ``storage_areas`` — exact, case-insensitive,
active, in-org matches on the area barcode — alongside the item results.
"""

import uuid
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.dependencies import get_current_user
from app.api.v1.endpoints.inventory import lookup_item_by_code, router
from app.core.database import get_db
from app.core.permissions import DEFAULT_POSITIONS
from app.models.inventory import (
    InventoryItem,
    ItemStatus,
    StorageArea,
    StorageLocationType,
)
from app.models.user import Organization, User
from app.services.inventory_service import InventoryService

pytestmark = pytest.mark.integration


async def _make_org(db):
    org = Organization(name="Scan FD", slug=f"scan-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _make_area(db, org, name, barcode, is_active=True):
    area = StorageArea(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=name,
        storage_type=StorageLocationType.SHELF,
        barcode=barcode,
        is_active=is_active,
    )
    db.add(area)
    await db.flush()
    return area


def _viewer(org_id, *permissions, user_id=None):
    return SimpleNamespace(
        id=user_id or str(uuid.uuid4()),
        organization_id=org_id,
        positions=[SimpleNamespace(permissions=permissions)],
        rank=None,
    )


@pytest.fixture
async def assigned_radio(db_session):
    org = await _make_org(db_session)
    shelf = await _make_area(db_session, org, "Radio shelf", "SA-0008")
    holder = User(
        organization_id=org.id,
        username=f"holder-{uuid.uuid4().hex}",
        email=f"{uuid.uuid4().hex}@example.test",
        first_name="Jordan",
        last_name="Avery",
        password_hash="x",
    )
    db_session.add(holder)
    await db_session.flush()
    item = InventoryItem(
        organization_id=org.id,
        name="Assigned radio",
        barcode="RAD-ASSIGNED",
        status=ItemStatus.ASSIGNED,
        active=True,
        assigned_to_user_id=holder.id,
        storage_area_id=shelf.id,
    )
    db_session.add(item)
    await db_session.flush()
    return item


async def _lookup(db_session, viewer, code):
    app = FastAPI()
    app.include_router(router, prefix="/inventory")
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_current_user] = lambda: viewer
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        response = await client.get("/inventory/lookup", params={"code": code})
    assert response.status_code == 200, response.text
    return response.json()


class TestFindStorageAreasByCode:
    async def test_an_exact_label_resolves_to_its_area(self, db_session):
        org = await _make_org(db_session)
        shelf = await _make_area(db_session, org, "Glove shelf", "SA-0007")

        found = await InventoryService(db_session).find_storage_areas_by_code(
            "SA-0007", org.id
        )

        assert [a.id for a in found] == [shelf.id]

    async def test_matching_ignores_case_and_surrounding_space(self, db_session):
        org = await _make_org(db_session)
        shelf = await _make_area(db_session, org, "Glove shelf", "SA-0007")

        found = await InventoryService(db_session).find_storage_areas_by_code(
            "  sa-0007 ", org.id
        )

        assert [a.id for a in found] == [shelf.id]

    async def test_a_partial_code_matches_no_area(self, db_session):
        org = await _make_org(db_session)
        await _make_area(db_session, org, "Glove shelf", "SA-0007")

        found = await InventoryService(db_session).find_storage_areas_by_code(
            "SA-00", org.id
        )

        assert found == []

    async def test_inactive_and_other_department_areas_are_not_returned(
        self, db_session
    ):
        org = await _make_org(db_session)
        other = await _make_org(db_session)
        await _make_area(db_session, org, "Retired shelf", "SA-0009", False)
        await _make_area(db_session, other, "Their shelf", "SA-0010")
        service = InventoryService(db_session)

        assert await service.find_storage_areas_by_code("SA-0009", org.id) == []
        assert await service.find_storage_areas_by_code("SA-0010", org.id) == []


class TestLookupEndpoint:
    async def test_a_shelf_label_comes_back_as_a_storage_area(self, db_session):
        org = await _make_org(db_session)
        shelf = await _make_area(db_session, org, "Glove shelf", "SA-0007")
        user = _viewer(org.id, "inventory.view")

        response = await lookup_item_by_code(
            code="SA-0007", limit=20, db=db_session, current_user=user
        )

        assert response.results == []
        assert response.total == 0
        assert len(response.storage_areas) == 1
        hit = response.storage_areas[0]
        assert str(hit.id) == shelf.id
        assert hit.name == "Glove shelf"
        assert hit.barcode == "SA-0007"
        assert hit.storage_type == "shelf"

    async def test_an_item_scan_carries_no_storage_areas(self, db_session):
        org = await _make_org(db_session)
        await _make_area(db_session, org, "Glove shelf", "SA-0007")
        db_session.add(
            InventoryItem(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                name="Radio",
                barcode="RAD-1",
                active=True,
            )
        )
        await db_session.flush()
        user = _viewer(org.id, "inventory.view")

        response = await lookup_item_by_code(
            code="RAD-1", limit=20, db=db_session, current_user=user
        )

        assert [r.item.name for r in response.results] == ["Radio"]
        assert response.storage_areas == []


class TestLookupHolderVisibility:
    @pytest.mark.parametrize("caller", ["member", "self", "manager"])
    async def test_holder_visibility(self, db_session, assigned_radio, caller):
        radio = assigned_radio
        permissions = list(DEFAULT_POSITIONS["member"]["permissions"])
        if caller == "manager":
            permissions.append("inventory.manage")
        viewer = _viewer(
            radio.organization_id,
            *permissions,
            user_id=radio.assigned_to_user_id if caller == "self" else None,
        )

        payload = await _lookup(db_session, viewer, radio.barcode)

        assert payload["total"] == 1
        (hit,) = payload["results"]
        assert hit["item"]["id"] == radio.id
        assert hit["matched_field"] == "barcode"
        assert hit["matched_value"] == radio.barcode
        assert hit["item"]["assigned_to_user_id"] == (
            None if caller == "member" else radio.assigned_to_user_id
        )
        assert hit["item"]["assigned_to_name"] is None

    async def test_another_organization_gets_no_match(self, db_session, assigned_radio):
        other = await _make_org(db_session)
        viewer = _viewer(other.id, "inventory.view", "inventory.manage")

        payload = await _lookup(db_session, viewer, assigned_radio.barcode)

        assert payload == {"results": [], "total": 0, "storage_areas": []}

    async def test_check_submitter_gets_item_and_storage_area_without_holder(
        self, db_session, assigned_radio
    ):
        radio = assigned_radio
        viewer = _viewer(
            radio.organization_id, "inventory.view", "inventory.check_submit"
        )

        payload = await _lookup(db_session, viewer, radio.barcode)

        (hit,) = payload["results"]
        item = hit["item"]
        assert item["id"] == radio.id
        assert item["name"] == radio.name
        assert item["storage_area_id"] == radio.storage_area_id
        assert item["assigned_to_user_id"] is None
        assert item["assigned_to_name"] is None


class TestExactCodeFirst:
    """A short code is part of many longer ones; its own item comes first."""

    async def test_the_item_whose_code_it_is_leads_and_survives_the_limit(
        self, db_session
    ):
        org = await _make_org(db_session)
        for n in range(6):
            db_session.add(
                InventoryItem(
                    organization_id=org.id, name=f"Ladder {n}", barcode=f"123{n}"
                )
            )
        await db_session.flush()
        db_session.add(
            InventoryItem(organization_id=org.id, name="Radio", asset_tag="123")
        )
        await db_session.flush()

        found = await InventoryService(db_session).search_by_code(
            "123", org.id, limit=2
        )

        assert found[0][0].name == "Radio"
        assert len(found) == 2
