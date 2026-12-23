"""What a member without ``inventory.manage`` learns from the item endpoints.

The item list, detail and barcode lookup hide who holds an item. These cover
the endpoints that returned the same record without hiding it, and the request
endpoint's rank and position rule, which has to be the catalog's.
"""

import uuid
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import BackgroundTasks, HTTPException

from app.api.v1.endpoints import inventory as endpoints
from app.api.v1.endpoints import inventory_nfc as nfc_endpoints
from app.models.inventory import (
    InventoryItem,
    ItemStatus,
    NFPAExposureRecord,
    TrackingType,
)
from app.models.user import Organization, User, UserStatus
from app.schemas.inventory import EquipmentRequestCreate
from app.schemas.inventory_nfc import (
    InventoryNfcResolveAnyRequest,
    InventoryNfcResolveRequest,
)
from app.services.inventory_service import InventoryService


async def _org(db) -> Organization:
    org = Organization(name="Privacy FD", slug=f"privacy-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _member(db, org, name: str, rank: str | None = None) -> User:
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"{name}-{uuid.uuid4().hex[:6]}",
        first_name=name,
        last_name="Member",
        email=f"{uuid.uuid4().hex[:10]}@example.com",
        password_hash="x",
        status=UserStatus.ACTIVE,
        rank=rank,
    )
    db.add(user)
    await db.flush()
    await db.refresh(user, ["positions"])
    return user


async def _item(db, org, **fields) -> InventoryItem:
    item = InventoryItem(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        **{
            "name": "Air pack",
            "tracking_type": TrackingType.INDIVIDUAL,
            "quantity": 1,
            **fields,
        },
    )
    db.add(item)
    await db.flush()
    return item


@pytest.mark.integration
class TestMaintenanceListsHideTheHolder:
    async def test_a_member_does_not_see_who_holds_what_is_due(self, db_session):
        org = await _org(db_session)
        holder = await _member(db_session, org, "holder")
        viewer = await _member(db_session, org, "viewer")
        await _item(
            db_session,
            org,
            assigned_to_user_id=holder.id,
            next_inspection_due=date.today() + timedelta(days=3),
        )

        (seen,) = await endpoints.get_maintenance_due(
            days_ahead=30, db=db_session, current_user=viewer
        )
        assert seen.assigned_to_user_id is None

        (own,) = await endpoints.get_maintenance_due(
            days_ahead=30, db=db_session, current_user=holder
        )
        assert str(own.assigned_to_user_id) == holder.id

    async def test_nor_who_holds_what_was_never_inspected(self, db_session):
        org = await _org(db_session)
        holder = await _member(db_session, org, "holder")
        viewer = await _member(db_session, org, "viewer")
        await _item(
            db_session,
            org,
            assigned_to_user_id=holder.id,
            inspection_interval_days=365,
        )

        (seen,) = await endpoints.get_never_inspected(
            limit=200, db=db_session, current_user=viewer
        )
        assert seen.assigned_to_user_id is None


@pytest.mark.integration
class TestExposureListHidesTheMember:
    async def test_only_the_exposed_member_sees_their_own_id(self, db_session):
        org = await _org(db_session)
        exposed = await _member(db_session, org, "exposed")
        viewer = await _member(db_session, org, "viewer")
        item = await _item(db_session, org)
        db_session.add(
            NFPAExposureRecord(
                item_id=item.id,
                organization_id=org.id,
                exposure_type="structure_fire",
                exposure_date=date.today(),
                user_id=exposed.id,
            )
        )
        await db_session.flush()

        async def ids(user):
            records = await endpoints.list_exposure_records(
                item_id=uuid.UUID(item.id), db=db_session, current_user=user
            )
            return [r.user_id and str(r.user_id) for r in records]

        assert await ids(viewer) == [None]
        assert await ids(exposed) == [exposed.id]


@pytest.mark.unit
class TestTappedTagHidesTheHolder:
    """A tap answers like a scanned barcode, so it hides what the barcode hides."""

    @staticmethod
    def _viewer():
        return SimpleNamespace(
            id=str(uuid.uuid4()),
            organization_id=str(uuid.uuid4()),
            positions=[SimpleNamespace(permissions=["inventory.view"])],
            rank=None,
        )

    @staticmethod
    def _service():
        now = endpoints.datetime.now(endpoints.timezone.utc)
        item = InventoryItem(
            id=str(uuid.uuid4()),
            organization_id=str(uuid.uuid4()),
            name="Helmet",
            assigned_to_user_id=str(uuid.uuid4()),
            assigned_date=now,
            condition="good",
            status="assigned",
            tracking_type="individual",
            quantity=1,
            quantity_issued=0,
            unit_of_measure="each",
            apparatus_only=False,
            active=True,
            created_at=now,
            updated_at=now,
        )
        tag = SimpleNamespace(id="tag-1", uid_preview="1180")
        service = MagicMock()
        service.resolve = AsyncMock(return_value=(tag, item))
        service.resolve_any = AsyncMock(
            return_value=SimpleNamespace(tag=tag, item=item, storage_area=None)
        )
        return service

    @pytest.mark.parametrize(
        ("handler", "body"),
        [
            (
                nfc_endpoints.resolve_inventory_nfc_tag,
                InventoryNfcResolveRequest(serial_number="04A2245B7C1180"),
            ),
            (
                nfc_endpoints.resolve_any_inventory_nfc_tag,
                InventoryNfcResolveAnyRequest(serial_number="04A2245B7C1180"),
            ),
        ],
    )
    async def test_the_holder_is_left_out(self, handler, body):
        with patch.object(nfc_endpoints, "require_inventory_nfc", AsyncMock()):
            with patch.object(
                nfc_endpoints, "InventoryNfcService", return_value=self._service()
            ):
                response = await handler(
                    data=body, db=AsyncMock(), current_user=self._viewer()
                )
        assert response.item.name == "Helmet"
        assert response.item.assigned_to_user_id is None


@pytest.mark.integration
class TestRequestFollowsTheItemsRestrictions:
    async def _ask(self, db, user, item):
        with patch.object(endpoints, "log_audit_event", AsyncMock()):
            return await endpoints.create_equipment_request(
                request_data=EquipmentRequestCreate(
                    item_name=item.name,
                    item_id=uuid.UUID(item.id),
                    requested_duration="ongoing",
                ),
                background_tasks=BackgroundTasks(),
                db=db,
                current_user=user,
            )

    async def test_a_position_restriction_alone_is_enforced(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org, "member")
        item = await _item(db_session, org, restricted_to_positions=["quartermaster"])
        with pytest.raises(HTTPException) as refused:
            await self._ask(db_session, member, item)
        assert refused.value.status_code == 403

    async def test_a_rank_restriction_alone_is_enforced(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org, "member")
        item = await _item(db_session, org, min_rank_order=1)
        with pytest.raises(HTTPException) as refused:
            await self._ask(db_session, member, item)
        assert refused.value.status_code == 403

    async def test_a_retired_item_cannot_be_requested(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org, "member")
        item = await _item(db_session, org, active=False, status=ItemStatus.RETIRED)
        with pytest.raises(HTTPException) as refused:
            await self._ask(db_session, member, item)
        assert refused.value.status_code == 404

    async def test_a_rank_counts_as_the_position_of_its_name(self, db_session):
        """A Chief has the rank and normally no position row called fire_chief."""
        org = await _org(db_session)
        chief = await _member(db_session, org, "chief", rank="fire_chief")
        item = await _item(db_session, org, restricted_to_positions=["fire_chief"])
        assert await InventoryService(db_session).member_clears_restrictions(
            item, org.id, chief
        )
        assert (await self._ask(db_session, chief, item))["status"] == "pending"
