"""Planner stock, size requests, reorders, put-away, reviews and assistants.

From the line-by-line review of inventory: each test is a case where a figure
or a refusal did not match the records, or a change left no trace.
"""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import select

from app.api.v1.endpoints import inventory as endpoints
from app.models.audit import AuditLog
from app.models.inventory import (
    InventoryCategory,
    InventoryItem,
    InventoryLot,
    InventoryVendor,
    ItemCondition,
    ItemIssuance,
    ItemStatus,
    ItemType,
    NFPAItemCompliance,
    ReorderRequest,
    ReorderStatus,
    ReturnRequest,
    ReturnRequestStatus,
    ReturnRequestType,
    StorageArea,
    StorageLocationType,
    TrackingType,
    WriteOffRequest,
    WriteOffStatus,
)
from app.models.location import Location
from app.models.nfc_tag import NfcCredentialType
from app.models.user import Organization, User
from app.schemas.inventory import (
    EquipmentKitCreate,
    EquipmentKitUpdate,
    InventoryVendorContactCreate,
    InventoryVendorContactUpdate,
    ItemVariantGroupCreate,
    NFPAComplianceCreate,
    StorageAreaCreate,
    StorageAreaUpdate,
)
from app.services import size_request_emails
from app.services.inventory_nfc_register_service import InventoryNfcRegisterService
from app.services.inventory_nfc_service import InventoryNfcService
from app.services.inventory_service import InventoryService

pytestmark = pytest.mark.integration


async def _add(db, row):
    db.add(row)
    await db.flush()
    return row


async def _org(db):
    slug = f"plan-{uuid.uuid4().hex[:8]}"
    # UTC, so the department's today is the date.today() the lots expire around.
    return await _add(db, Organization(name="Plan FD", slug=slug, timezone="UTC"))


async def _user(db, org, first="Jordan"):
    return await _add(
        db,
        User(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            username=f"m-{uuid.uuid4().hex[:8]}",
            email=f"{uuid.uuid4().hex[:8]}@example.test",
            first_name=first,
            last_name="Avery",
            password_hash="x",
        ),
    )


async def _category(db, org, item_type=ItemType.UNIFORM, **columns):
    return await _add(
        db,
        InventoryCategory(
            organization_id=org.id,
            name=f"Cat {uuid.uuid4().hex[:6]}",
            item_type=item_type,
            active=True,
            **columns,
        ),
    )


async def _item(db, org, name="Shirt", tracking=TrackingType.POOL, **columns):
    return await _add(
        db,
        InventoryItem(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name=name,
            tracking_type=tracking,
            **{"quantity": 1, "active": True, **columns},
        ),
    )


async def _lot(db, org, item, quantity, days=400):
    return await _add(
        db,
        InventoryLot(
            organization_id=org.id,
            inventory_item_id=item.id,
            lot_number=f"L-{uuid.uuid4().hex[:6]}",
            quantity=quantity,
            expiration_date=date.today() + timedelta(days=days),
        ),
    )


async def _shelf(db, org, name="Shelf", **columns):
    return await _add(
        db,
        StorageArea(
            organization_id=org.id,
            name=name,
            storage_type=StorageLocationType.SHELF,
            **{"is_active": True, **columns},
        ),
    )


async def _reorder(db, org, status, **columns):
    return await _add(
        db,
        ReorderRequest(
            organization_id=org.id,
            status=status,
            **{"item_name": "Gloves", "quantity_requested": 10, **columns},
        ),
    )


def _caller(user):
    return SimpleNamespace(
        id=user.id,
        organization_id=user.organization_id,
        username=user.username,
    )


async def _audited(db, event_type):
    rows = await db.execute(select(AuditLog).where(AuditLog.event_type == event_type))
    return list(rows.scalars().all())


class TestPlannerStock:
    async def test_counts_only_what_can_be_issued(self, db_session):
        org = await _org(db_session)
        shirts = await _category(db_session, org)
        filed = {"category_id": shirts.id, "size": "M"}
        lots = await _item(db_session, org, quantity=0, **filed)
        await _lot(db_session, org, lots, 6)
        await _lot(db_session, org, lots, 9, days=-1)
        await _item(db_session, org, quantity=4, **filed)
        await _item(db_session, org, quantity=50, active=False, **filed)
        await _item(
            db_session, org, quantity=50, status=ItemStatus.IN_MAINTENANCE, **filed
        )
        await _item(
            db_session, org, quantity=50, condition=ItemCondition.DAMAGED, **filed
        )
        single = {"tracking": TrackingType.INDIVIDUAL, **filed}
        await _item(db_session, org, **single)
        await _item(db_session, org, condition=ItemCondition.DAMAGED, **single)

        service = InventoryService(db_session)
        stock, _, _ = await service._get_stock_and_cost_by_size(org.id, shirts.id)
        pools = await service._get_available_pool_items_by_size(org.id, shirts.id)

        # 6 in-date lot units, 4 counted in the column, 1 serialized.
        assert list(stock.values()) == [11]
        assert sorted(p["remaining"] for ps in pools.values() for p in ps) == [4, 6]


class TestSizeRequests:
    def _analysis(self, *users):
        return {
            "members": [
                {
                    "user_id": u.id,
                    "full_name": u.first_name,
                    "has_related_item": False,
                    "has_size_on_file": False,
                }
                for u in users
            ]
        }

    async def test_a_member_asked_this_week_is_not_asked_again(self, db_session):
        org = await _org(db_session)
        first, second = await _user(db_session, org), await _user(db_session, org)
        service = InventoryService(db_session)
        ask = {"size_field": "boot"}

        with patch.object(service, "analyze_impact", AsyncMock()) as analyze:
            analyze.return_value = self._analysis(first)
            assert (await service.request_member_sizes(org.id, ask))[
                "notified_count"
            ] == 1
            analyze.return_value = self._analysis(first, second)
            again = await service.request_member_sizes(org.id, ask)
            other = await service.request_member_sizes(org.id, {"size_field": "hat"})

        assert [m["user_id"] for m in again["members"]] == [second.id]
        assert again["already_asked_count"] == 1
        # A different size is a different question.
        assert other["notified_count"] == 2

    async def test_each_member_is_emailed_alone(self, db_session):
        org = await _org(db_session)
        people = [await _user(db_session, org), await _user(db_session, org)]
        muted = await _user(db_session, org)
        muted.notification_preferences = {"email_notifications": False}
        await db_session.flush()

        with patch(
            "app.services.email_service.EmailService.send_email",
            AsyncMock(return_value=(1, 0)),
        ) as send:
            sent = await size_request_emails.deliver(
                db_session,
                org.id,
                [p.id for p in [*people, muted]],
                "Boots size needed",
                "Your boots size isn't on file.",
            )

        assert sent == 2
        to = sorted(call.kwargs["to_emails"] for call in send.await_args_list)
        assert to == sorted([p.email] for p in people)
        assert "/inventory/my-equipment" in send.await_args.kwargs["html_body"]

    async def test_the_endpoint_queues_the_email(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        tasks = BackgroundTasks()
        payload = SimpleNamespace(model_dump=lambda: {"size_field": "boot"})
        with patch.object(
            InventoryService,
            "analyze_impact",
            AsyncMock(return_value=self._analysis(user)),
        ):
            await endpoints.request_member_sizes(
                payload, tasks, db_session, _caller(user)
            )

        assert [t.func for t in tasks.tasks] == [
            size_request_emails.send_size_request_emails
        ]
        assert tasks.tasks[0].args[1] == [user.id]


class TestReorders:
    async def test_a_short_delivery_can_be_closed(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        order = await _reorder(
            db_session, org, ReorderStatus.PARTIALLY_RECEIVED, quantity_received=7
        )

        closed, error = await InventoryService(db_session).transition_reorder_request(
            order.id,
            org.id,
            {"action": "close_short", "expected_version": order.version},
            user.id,
        )

        assert error is None
        assert closed.status == ReorderStatus.RECEIVED
        assert (closed.quantity_requested, closed.quantity_received) == (10, 7)
        assert closed.received_at is not None

    async def test_an_order_nothing_arrived_for_cannot_be_closed_short(
        self, db_session
    ):
        org = await _org(db_session)
        user = await _user(db_session, org)
        order = await _reorder(db_session, org, ReorderStatus.ORDERED)

        _, error = await InventoryService(db_session).transition_reorder_request(
            order.id,
            org.id,
            {"action": "close_short", "expected_version": order.version},
            user.id,
        )

        assert error == (
            "This request is ordered, so it cannot be closed as delivered short"
        )

    async def test_stock_is_not_received_onto_a_retired_item(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        item = await _item(
            db_session, org, name="Old glove", active=False, status=ItemStatus.RETIRED
        )
        order = await _reorder(db_session, org, ReorderStatus.ORDERED, item_id=item.id)

        received, error = await InventoryService(db_session).receive_reorder(
            order.id,
            org.id,
            {
                "quantity": 10,
                "unit_cost": Decimal("1"),
                "storage_location": "Shelf",
                "idempotency_key": "k",
                "expected_version": order.version,
            },
            user.id,
        )

        assert received is None
        assert error.startswith("Old glove is retired.")

    async def test_search_reads_the_vendor_and_the_order_number(self, db_session):
        org = await _org(db_session)
        vendor = await _add(
            db_session, InventoryVendor(organization_id=org.id, name="Galls")
        )
        a = await _reorder(db_session, org, ReorderStatus.ORDERED, vendor_id=vendor.id)
        b = await _reorder(
            db_session, org, ReorderStatus.ORDERED, purchase_order_number="PO-881"
        )
        await _reorder(db_session, org, ReorderStatus.ORDERED)
        service = InventoryService(db_session)

        by_vendor = await service.list_reorder_requests(org.id, search="gall")
        by_number = await service.list_reorder_requests(org.id, search="881")

        assert [r.id for r in by_vendor] == [a.id]
        assert [r.id for r in by_number] == [b.id]


class TestReviews:
    async def test_a_request_is_read_locked_before_it_is_decided(self, db_session):
        seen = {}

        async def execute(statement, *args, **kwargs):
            seen["sql"] = statement
            return SimpleNamespace(scalar_one_or_none=lambda: None)

        db = SimpleNamespace(execute=execute)
        with pytest.raises(HTTPException) as refused:
            await endpoints.review_equipment_request(
                uuid.uuid4(),
                SimpleNamespace(status="approved"),
                BackgroundTasks(),
                db,
                SimpleNamespace(organization_id="org"),
            )

        assert refused.value.status_code == 404
        assert seen["sql"]._for_update_arg is not None
        assert seen["sql"].get_execution_options()["populate_existing"] is True

    async def test_a_write_off_closes_the_return_notices_for_the_item(self, db_session):
        org = await _org(db_session)
        member, officer = await _user(db_session, org), await _user(db_session, org)
        item = await _item(db_session, org, tracking=TrackingType.INDIVIDUAL)
        notice = await _add(
            db_session,
            ReturnRequest(
                organization_id=org.id,
                requester_id=member.id,
                item_id=item.id,
                item_name=item.name,
                return_type=ReturnRequestType.ASSIGNMENT,
                quantity_returning=1,
                reported_condition=ItemCondition.GOOD,
                status=ReturnRequestStatus.REQUESTED,
            ),
        )
        write_off = await _add(
            db_session,
            WriteOffRequest(
                organization_id=org.id,
                item_id=item.id,
                item_name=item.name,
                item_value=Decimal("0.00"),
                reason="damaged_beyond_repair",
                description="Burned",
                status=WriteOffStatus.PENDING,
                requested_by=member.id,
            ),
        )
        service = InventoryService(db_session)
        (listed,) = await service.get_write_off_requests(org.id)
        # Worth nothing is a value; "not recorded" is a different statement.
        assert listed["item_value"] == 0.0

        _, error = await service.review_write_off(
            write_off.id,
            org.id,
            officer.id,
            "approved",
            review_notes="Agreed",
            acknowledgement=True,
            expected_item_status=listed["current_status"],
            expected_holder_signature=listed["holder_signature"],
        )

        assert error is None
        await db_session.refresh(notice)
        await db_session.refresh(item)
        assert notice.status == ReturnRequestStatus.DENIED
        assert notice.review_notes == "Closed because the item was written off."
        assert "[Write-off approved: damaged beyond repair] Burned" in item.notes


class TestItemHistory:
    async def test_a_partial_return_does_not_shrink_what_was_issued(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        item = await _item(db_session, org, quantity=10)
        service = InventoryService(db_session)
        issuance, error = await service.issue_from_pool(
            item.id, user.id, org.id, user.id, quantity=5
        )
        assert error is None
        issuance_id = issuance.id
        ok, error = await service.return_to_pool(
            issuance_id, org.id, user.id, quantity_returned=2
        )
        assert (ok, error) == (True, None)

        history = await service.get_item_history(item.id, org.id)

        (issued,) = [e for e in history if e["type"] == "issuance"]
        assert issued["summary"].startswith("Issued 5 to ")
        row = await db_session.get(ItemIssuance, issuance_id)
        assert row.quantity_issued == 3


class TestStoragePaths:
    async def test_the_path_names_the_room_the_shelf_is_in(self, db_session):
        org = await _org(db_session)
        rooms = [
            await _add(
                db_session,
                Location(organization_id=org.id, name=name, is_active=True),
            )
            for name in ("Supply Room", "Bay 2")
        ]
        rack = await _shelf(db_session, org, "Rack A", location_id=rooms[0].id)
        shelf = await _shelf(db_session, org, "Shelf 1", parent_id=rack.id)
        item = await _item(
            db_session, org, storage_area_id=shelf.id, location_id=rooms[1].id
        )

        paths = await InventoryService(db_session).storage_paths_for(org.id, [item.id])

        assert paths[item.id] == "Supply Room › Rack A › Shelf 1"

    async def test_the_flat_list_names_each_parent(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        rack = await _shelf(db_session, org, "Rack A")
        await _shelf(db_session, org, "Shelf 1", parent_id=rack.id)

        rows = await endpoints.list_storage_areas(
            None, None, True, db_session, _caller(user)
        )

        assert {r["name"]: r["parent_name"] for r in rows} == {
            "Rack A": None,
            "Shelf 1": "Rack A",
        }

    async def test_two_shelves_cannot_share_a_barcode(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        await _shelf(db_session, org, "Taken", barcode="AREA-1")
        other = await _shelf(db_session, org, "Other", barcode="AREA-2")

        with pytest.raises(HTTPException, match="already uses that barcode"):
            await endpoints.create_storage_area(
                StorageAreaCreate(
                    name="New", storage_type=StorageLocationType.SHELF, barcode="area-1"
                ),
                db_session,
                _caller(user),
            )
        with pytest.raises(HTTPException, match="already uses that barcode"):
            await endpoints.update_storage_area(
                uuid.UUID(other.id),
                StorageAreaUpdate(barcode="AREA-1"),
                db_session,
                _caller(user),
            )
        # Saving the form with its own barcode unchanged is not a clash.
        kept = await endpoints.update_storage_area(
            uuid.UUID(other.id),
            StorageAreaUpdate(barcode="AREA-2", name="Renamed"),
            db_session,
            _caller(user),
        )
        assert kept["name"] == "Renamed"


class TestPutAway:
    async def test_nothing_is_filed_on_a_deactivated_shelf(self, db_session):
        org = await _org(db_session)
        shelf = await _shelf(db_session, org, is_active=False)
        item = await _item(db_session, org)

        with pytest.raises(ValueError, match="no longer active"):
            await InventoryService(db_session).put_away_items(
                shelf.id, [item.id], org.id
            )

    async def test_a_held_item_that_is_gone_still_uses_up_its_shelf_tap(
        self, db_session
    ):
        org = await _org(db_session)
        gone = await _item(db_session, org, active=False)
        first = await _shelf(db_session, org, "First")
        second = await _shelf(db_session, org, "Second")

        replay = await InventoryNfcService(db_session).replay_put_away(
            organization_id=org.id,
            scanned_by=None,
            held_item_id=gone.id,
            taps=[{"storage_area_id": first.id}, {"storage_area_id": second.id}],
        )

        assert [r["outcome"] for r in replay["results"]] == ["refused", "shelf_opened"]
        assert "no longer in the active inventory" in replay["results"][0]["message"]
        assert replay["results"][1]["storage_area_name"] == "Second"

    async def test_a_tag_does_not_move_to_a_retired_item_or_shelf(self, db_session):
        org = await _org(db_session)
        item, retired = (
            await _item(db_session, org),
            await _item(db_session, org, active=False),
        )
        shelf = await _shelf(db_session, org)
        closed = await _shelf(db_session, org, is_active=False)
        nfc, register = (
            InventoryNfcService(db_session),
            InventoryNfcRegisterService(db_session),
        )
        linked = {
            "organization_id": org.id,
            "credential_type": NfcCredentialType.SERIAL,
            "label": None,
            "linked_by": None,
        }
        on_item = await nfc.link_tag(
            tag_uid="04A1B2C3D4E5F6", item_id=item.id, **linked
        )
        on_shelf = await nfc.link_tag(
            tag_uid="04A1B2C3D4E5F7", storage_area_id=shelf.id, **linked
        )

        with pytest.raises(ValueError, match="item is no longer active"):
            await register.move_tag(on_item["id"], org.id, item_id=retired.id)
        with pytest.raises(ValueError, match="area is no longer active"):
            await register.move_tag(on_shelf["id"], org.id, storage_area_id=closed.id)


class TestSetupAndNfpa:
    async def test_setup_counts_the_gear_the_workflow_sets_up(self, db_session):
        org = await _org(db_session)
        medical = await _category(db_session, org, ItemType.MEDICAL)
        gear = await _category(db_session, org)
        await _item(db_session, org, category_id=medical.id)
        await _item(db_session, org, category_id=gear.id, active=False)

        status = await InventoryService(db_session).get_setup_status(org.id)

        assert (status["categories"], status["items"]) == (1, 0)

    async def test_the_summary_leaves_retired_gear_out(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        for active, ensemble in ((True, "E1"), (False, "E2")):
            item = await _item(db_session, org, active=active)
            await _add(
                db_session,
                NFPAItemCompliance(
                    organization_id=org.id,
                    item_id=item.id,
                    ensemble_id=ensemble,
                    expected_retirement_date=date.today() + timedelta(days=10),
                    is_retired_by_age=False,
                ),
            )

        summary = await endpoints.get_nfpa_summary(db_session, _caller(user))
        due = await InventoryService(db_session).get_nfpa_retirement_due_items(org.id)

        assert summary["total_nfpa_items"] == 1
        assert summary["nearing_retirement"] == len(due) == 1
        assert summary["ensembles_count"] == 1

    async def test_an_uncategorized_item_takes_no_nfpa_record(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        item = await _item(db_session, org)

        with pytest.raises(HTTPException, match="NFPA tracking turned on"):
            await endpoints.create_nfpa_compliance(
                uuid.UUID(item.id), NFPAComplianceCreate(), db_session, _caller(user)
            )

    async def test_sizes_are_not_generated_where_a_serial_is_required(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        coats = await _category(db_session, org, requires_serial_number=True)

        with pytest.raises(HTTPException, match="requires a serial number"):
            await InventoryService(db_session).create_size_variants(
                org.id, user.id, "Coat", ["l"], category_id=coats.id
            )


class TestAudit:
    async def test_kits_and_variant_groups_are_logged_when_made_and_changed(
        self, db_session
    ):
        org = await _org(db_session)
        user = await _user(db_session, org)
        item = await _item(db_session, org)
        kit = await endpoints.create_equipment_kit(
            EquipmentKitCreate(
                name="Recruit",
                line_items=[{"item_id": item.id, "item_name": "Shirt", "quantity": 2}],
            ),
            db_session,
            _caller(user),
        )
        renamed = await endpoints.update_equipment_kit(
            kit.id, EquipmentKitUpdate(name="Recruit set"), db_session, _caller(user)
        )
        await endpoints.create_variant_group(
            ItemVariantGroupCreate(name="Polo"), db_session, _caller(user)
        )

        assert (kit.item_count, renamed.item_count) == (1, 1)
        for event in (
            "equipment_kit_created",
            "equipment_kit_updated",
            "variant_group_created",
        ):
            assert any(
                str(row.user_id) == user.id for row in await _audited(db_session, event)
            ), event

    async def test_vendor_contact_changes_are_logged(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        vendor = await _add(
            db_session, InventoryVendor(organization_id=org.id, name="Galls")
        )
        vendor_id, caller = uuid.UUID(vendor.id), _caller(user)
        contact = await endpoints.add_vendor_contact(
            vendor_id, InventoryVendorContactCreate(name="Sam"), db_session, caller
        )
        contact_id = uuid.UUID(str(contact.id))
        await endpoints.update_vendor_contact(
            vendor_id,
            contact_id,
            InventoryVendorContactUpdate(name="Sam Lee"),
            db_session,
            caller,
        )
        await endpoints.delete_vendor_contact(vendor_id, contact_id, db_session, caller)

        for action in ("added", "updated", "removed"):
            rows = await _audited(db_session, f"inventory_vendor_contact_{action}")
            assert any(str(row.user_id) == user.id for row in rows), action
