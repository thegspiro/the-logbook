"""
Medical Supplies domain isolation.

The medical page and the gear page share one catalog, so the only thing
keeping an EMS supply officer out of the uniform closet is that every route
on the medical router pins the domain server-side and re-checks the target of
every by-id write. These tests pin that: a permission grants access to a
domain, never to a row.

Mocked service and session — no DB — so they run in the sandbox.
"""

from datetime import date
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints import medical_supplies as ms
from app.models.inventory import MEDICAL_ITEM_TYPES, ItemType
from app.schemas.inventory import (
    InventoryCategoryCreate,
    InventoryCategoryUpdate,
    InventoryItemCreate,
    InventoryItemUpdate,
    InventoryLotBulkCreate,
    ItemRetireRequest,
)
from app.services.inventory_service import (
    ItemNameTakenOutsideDomainError,
    ItemOutsideDomainError,
)


@pytest.fixture(autouse=True)
def _department_today(monkeypatch):
    """The service asks the org for its date; answer with the same
    ``date.today()`` the fixtures here are built from."""
    for module in (
        "app.api.v1.endpoints.medical_supplies",
        "app.services.inventory_service",
    ):
        monkeypatch.setattr(
            f"{module}.resolve_org_today", AsyncMock(return_value=date.today())
        )


ORG = "org-1"
MEDICAL_CAT = "11111111-1111-1111-1111-111111111111"
GEAR_CAT = "22222222-2222-2222-2222-222222222222"
MEDICAL_ITEM = "33333333-3333-3333-3333-333333333333"
GEAR_ITEM = "44444444-4444-4444-4444-444444444444"


def _user():
    user = MagicMock()
    user.id = "u-1"
    user.username = "supply"
    user.organization_id = ORG
    return user


def _service(**overrides):
    """A service that knows which ids are medical and which are gear."""
    svc = AsyncMock()
    svc.category_in_domain = AsyncMock(
        side_effect=lambda cid, org, types: str(cid) == MEDICAL_CAT
    )
    svc.item_in_domain = AsyncMock(
        side_effect=lambda iid, org, types: str(iid) == MEDICAL_ITEM
    )
    svc.items_in_domain = AsyncMock(
        side_effect=lambda ids, org, types: {
            str(i) for i in ids if str(i) == MEDICAL_ITEM
        }
    )
    svc.lot_in_domain = AsyncMock(return_value=True)
    for name, value in overrides.items():
        setattr(svc, name, value)
    return svc


@pytest.fixture
def svc():
    """Patch the service class the router constructs, and silence audit."""
    service = _service()
    with patch.object(ms, "InventoryService", return_value=service), patch.object(
        ms, "log_audit_event", new=AsyncMock()
    ):
        yield service


class TestDomainConstant:
    def test_medical_domain_is_exactly_the_medical_type(self):
        """The router's whole isolation story rests on this set."""
        assert MEDICAL_ITEM_TYPES == frozenset({ItemType.MEDICAL})

    def test_medical_is_last_in_the_enum(self):
        """MySQL stores an ENUM as an ordinal.

        Inserting a member mid-list silently reclassifies every category
        already on file, so new members are appended.
        """
        assert list(ItemType)[-1] is ItemType.MEDICAL


class TestCategoryDomainPinning:
    async def test_create_forces_the_medical_domain(self, svc):
        """A payload claiming to be a uniform category is still filed medical."""
        svc.create_category = AsyncMock(return_value=(MagicMock(id="c-9"), None))

        await ms.create_medical_category(
            InventoryCategoryCreate(name="Airway", item_type="uniform"),
            db=AsyncMock(),
            current_user=_user(),
        )

        stored = svc.create_category.await_args.kwargs["category_data"]
        assert stored["item_type"] == "medical"

    async def test_create_rejects_a_gear_parent(self, svc):
        with pytest.raises(HTTPException) as err:
            await ms.create_medical_category(
                InventoryCategoryCreate(
                    name="Airway", item_type="medical", parent_category_id=GEAR_CAT
                ),
                db=AsyncMock(),
                current_user=_user(),
            )
        assert err.value.status_code == 404

    async def test_update_refuses_to_reclassify_out_of_the_domain(self, svc):
        """Reclassifying would move the category's stock to the other page."""
        with pytest.raises(HTTPException) as err:
            await ms.update_medical_category(
                MEDICAL_CAT,
                InventoryCategoryUpdate(item_type="uniform"),
                db=AsyncMock(),
                current_user=_user(),
            )
        assert err.value.status_code == 400
        assert "cannot be reclassified" in err.value.detail

    async def test_update_of_a_gear_category_is_not_found(self, svc):
        """404, not 403 — a gear category does not exist to this officer."""
        with pytest.raises(HTTPException) as err:
            await ms.update_medical_category(
                GEAR_CAT,
                InventoryCategoryUpdate(name="Renamed"),
                db=AsyncMock(),
                current_user=_user(),
            )
        assert err.value.status_code == 404

    async def test_update_never_forwards_item_type(self, svc):
        """Even 'medical' is dropped rather than written back."""
        svc.update_category = AsyncMock(return_value=(MagicMock(), None))

        await ms.update_medical_category(
            MEDICAL_CAT,
            InventoryCategoryUpdate(item_type="medical", name="Airway"),
            db=AsyncMock(),
            current_user=_user(),
        )

        assert "item_type" not in svc.update_category.await_args.kwargs["update_data"]

    async def test_update_logs_an_audit_event(self, svc):
        """Creating a medical category audits; updating one silently didn't.

        `inventory.py`'s general `update_category` route audits every update
        — this router's medical-scoped equivalent is the higher-sensitivity
        path, not a lower one, so it should not be the one route that leaves
        no trail.
        """
        svc.update_category = AsyncMock(return_value=(MagicMock(), None))

        await ms.update_medical_category(
            MEDICAL_CAT,
            InventoryCategoryUpdate(name="Renamed"),
            db=AsyncMock(),
            current_user=_user(),
        )

        ms.log_audit_event.assert_awaited_once()
        assert (
            ms.log_audit_event.await_args.kwargs["event_type"]
            == "medical_category_updated"
        )

    async def test_update_audit_reports_metadata_not_the_db_column_name(self, svc):
        """`InventoryService.update_category` renames "metadata" to the DB
        column name "extra_data" in the *same* dict passed to it, in place.
        The audit event must still report what the caller actually changed
        ("metadata"), not the internal column name that rename leaves behind.
        """

        async def _rename_metadata_in_place(category_id, organization_id, update_data):
            if "metadata" in update_data:
                update_data["extra_data"] = update_data.pop("metadata")
            return MagicMock(), None

        svc.update_category = AsyncMock(side_effect=_rename_metadata_in_place)

        await ms.update_medical_category(
            MEDICAL_CAT,
            InventoryCategoryUpdate(metadata={"note": "restocked"}),
            db=AsyncMock(),
            current_user=_user(),
        )

        fields_updated = ms.log_audit_event.await_args.kwargs["event_data"][
            "fields_updated"
        ]
        assert "metadata" in fields_updated
        assert "extra_data" not in fields_updated


class TestItemDomainPinning:
    async def test_list_is_restricted_to_the_medical_domain(self, svc):
        svc.get_items = AsyncMock(return_value=([], 0))

        # Query-defaulted params are passed explicitly: calling the handler
        # directly skips FastAPI's dependency resolution, so the unresolved
        # Query objects would arrive as values.
        await ms.list_medical_items(
            status_filter=None,
            sort_order=None,
            skip=0,
            limit=100,
            db=AsyncMock(),
            current_user=_user(),
        )

        assert svc.get_items.await_args.kwargs["item_types"] == MEDICAL_ITEM_TYPES

    async def test_create_requires_a_medical_category(self, svc):
        with pytest.raises(HTTPException) as err:
            await ms.create_medical_item(
                InventoryItemCreate(name="Gauze 4x4", category_id=GEAR_CAT),
                db=AsyncMock(),
                current_user=_user(),
            )
        assert err.value.status_code == 404

    async def test_create_without_a_category_is_refused(self, svc):
        """An uncategorized item has no domain, so it cannot be created here."""
        with pytest.raises(HTTPException) as err:
            await ms.create_medical_item(
                InventoryItemCreate(name="Gauze 4x4"),
                db=AsyncMock(),
                current_user=_user(),
            )
        assert err.value.status_code == 404

    async def test_update_of_a_gear_item_is_not_found(self, svc):
        with pytest.raises(HTTPException) as err:
            await ms.update_medical_item(
                GEAR_ITEM,
                InventoryItemUpdate(name="Renamed"),
                db=AsyncMock(),
                current_user=_user(),
            )
        assert err.value.status_code == 404

    async def test_update_cannot_move_an_item_to_a_gear_category(self, svc):
        """Moving one item out is the same escape hatch as reclassifying."""
        with pytest.raises(HTTPException) as err:
            await ms.update_medical_item(
                MEDICAL_ITEM,
                InventoryItemUpdate(category_id=GEAR_CAT),
                db=AsyncMock(),
                current_user=_user(),
            )
        assert err.value.status_code == 404

    async def test_get_of_a_gear_item_is_not_found(self, svc):
        with pytest.raises(HTTPException) as err:
            await ms.get_medical_item(GEAR_ITEM, db=AsyncMock(), current_user=_user())
        assert err.value.status_code == 404

    async def test_an_explicit_null_category_is_refused(self, svc):
        """`{"category_id": null}` is the quiet way out of the domain.

        `exclude_unset` keeps the key, so a truthiness check read the null as
        "not supplied" and skipped the guard — clearing the column and
        stranding the item as uncategorized, where the medical page's filter
        cannot see it and the gear page's uncategorized rows can.
        """
        svc.update_item = AsyncMock(return_value=(MagicMock(), None))

        with pytest.raises(HTTPException) as err:
            await ms.update_medical_item(
                MEDICAL_ITEM,
                InventoryItemUpdate(category_id=None),
                db=AsyncMock(),
                current_user=_user(),
            )

        assert err.value.status_code == 400
        svc.update_item.assert_not_awaited()

    async def test_an_update_that_omits_the_category_still_saves(self, svc):
        """Omitted is not the same as null — it means "leave it alone"."""
        svc.update_item = AsyncMock(return_value=(MagicMock(), None))

        await ms.update_medical_item(
            MEDICAL_ITEM,
            InventoryItemUpdate(name="Renamed"),
            db=AsyncMock(),
            current_user=_user(),
        )

        assert "category_id" not in svc.update_item.await_args.kwargs["update_data"]

    async def test_update_logs_an_audit_event(self, svc):
        """Same gap as the category route: create audits, update didn't."""
        svc.update_item = AsyncMock(return_value=(MagicMock(), None))

        await ms.update_medical_item(
            MEDICAL_ITEM,
            InventoryItemUpdate(name="Renamed"),
            db=AsyncMock(),
            current_user=_user(),
        )

        ms.log_audit_event.assert_awaited_once()
        assert (
            ms.log_audit_event.await_args.kwargs["event_type"] == "medical_item_updated"
        )

    async def test_retire_of_a_gear_item_is_not_found(self, svc):
        """A caller holding only inventory.manage_medical has no route to a
        gear item at all -- retirement is domain-pinned like every other
        by-id write on this router."""
        with pytest.raises(HTTPException) as err:
            await ms.retire_medical_item(
                GEAR_ITEM,
                ItemRetireRequest(),
                db=AsyncMock(),
                current_user=_user(),
            )
        assert err.value.status_code == 404
        svc.retire_item.assert_not_awaited()

    async def test_retire_delegates_to_the_service_and_logs_an_audit_event(self, svc):
        """The route that closes MSUP-15's regression: a medical-only manager
        (inventory.manage_medical, no inventory.manage) had no way to retire
        an item once the generic PATCH stopped accepting `active`/RETIRED --
        the only retire route lived on the general inventory router behind
        inventory.manage alone."""
        svc.retire_item = AsyncMock(return_value=(True, None))

        result = await ms.retire_medical_item(
            MEDICAL_ITEM,
            ItemRetireRequest(notes="Expired, discarded"),
            db=AsyncMock(),
            current_user=_user(),
        )

        svc.retire_item.assert_awaited_once()
        assert svc.retire_item.await_args.kwargs["notes"] == "Expired, discarded"
        assert svc.retire_item.await_args.kwargs["required_item_types"] == (
            MEDICAL_ITEM_TYPES
        )
        assert result == {"message": "Item retired successfully"}
        ms.log_audit_event.assert_awaited_once()
        assert (
            ms.log_audit_event.await_args.kwargs["event_type"] == "medical_item_retired"
        )

    async def test_retire_surfaces_a_blocker_as_a_clean_400(self, svc):
        """retire_item's blocker checks (assigned/checked-out/pool-issued)
        still apply -- this route is a thin domain-pinned wrapper, not a
        second implementation."""
        svc.retire_item = AsyncMock(
            return_value=(False, "Cannot retire: item is currently assigned.")
        )

        with pytest.raises(HTTPException) as err:
            await ms.retire_medical_item(
                MEDICAL_ITEM,
                ItemRetireRequest(),
                db=AsyncMock(),
                current_user=_user(),
            )
        assert err.value.status_code == 400
        ms.log_audit_event.assert_not_awaited()


class TestSummaryCounts:
    """The tiles must agree with the table underneath them.

    The on-hand-vs-reorder-point logic itself (lots vs. plain `quantity`) is
    exercised at the service level in `test_inventory_lot_stock_levels.py`;
    these tests only pin that the router delegates to that scan, scoped to
    the medical domain, rather than re-deriving it from a possibly-capped
    item list.
    """

    @pytest.fixture(autouse=True)
    def _no_truck_stock(self):
        # The truck-stock half of the summary has its own integration tests
        # (test_medical_supplies_truck_stock.py); here it is simply empty.
        with patch.object(
            ms.EquipmentCheckService,
            "apparatus_expiring_stock",
            AsyncMock(return_value=[]),
        ):
            yield

    async def test_low_stock_comes_from_the_uncapped_domain_scoped_scan(self, svc):
        """`low_stock` must equal the alert scan's count, not a page of items.

        `medical_supply_summary` used to compute `low_stock` by walking a
        `get_items` page capped well below what a large department could
        have on file, silently undercounting past the cap. Delegating to
        `get_low_stock_items_for_alerts` (which filters on `reorder_point IS
        NOT NULL` before loading any rows) has no page to be capped at.
        """
        svc.get_items = AsyncMock(return_value=([], 0))
        svc.get_expiring_lots = AsyncMock(return_value=[])
        svc.get_low_stock_items_for_alerts = AsyncMock(
            return_value=[(MagicMock(), 0, True) for _ in range(3)]
        )

        result = await ms.medical_supply_summary(
            expiring_within_days=30, db=AsyncMock(), current_user=_user()
        )

        assert result["low_stock"] == 3
        assert (
            svc.get_low_stock_items_for_alerts.await_args.kwargs["item_types"]
            == MEDICAL_ITEM_TYPES
        )

    async def test_total_items_does_not_depend_on_the_low_stock_scan(self, svc):
        """The two counts come from independent queries, not one shared page."""
        svc.get_items = AsyncMock(return_value=([], 42))
        svc.get_expiring_lots = AsyncMock(return_value=[])
        svc.get_low_stock_items_for_alerts = AsyncMock(return_value=[])

        result = await ms.medical_supply_summary(
            expiring_within_days=30, db=AsyncMock(), current_user=_user()
        )

        assert result["total_items"] == 42
        assert result["low_stock"] == 0


class TestCreateIfAbsentDomainPinning:
    """The checklist builder's create-and-link path for medical stock."""

    async def test_a_gear_category_is_refused(self, svc):
        svc.create_item_if_absent = AsyncMock()

        with pytest.raises(HTTPException) as err:
            await ms.create_medical_item_if_absent(
                InventoryItemCreate(name="Gauze 4x4", category_id=GEAR_CAT),
                db=AsyncMock(),
                current_user=_user(),
            )

        assert err.value.status_code == 404
        svc.create_item_if_absent.assert_not_awaited()

    async def test_a_missing_category_is_refused(self, svc):
        """Without one the row would be filed as gear — the bug this fixes."""
        svc.create_item_if_absent = AsyncMock()

        with pytest.raises(HTTPException) as err:
            await ms.create_medical_item_if_absent(
                InventoryItemCreate(name="Gauze 4x4"),
                db=AsyncMock(),
                current_user=_user(),
            )

        assert err.value.status_code == 404
        svc.create_item_if_absent.assert_not_awaited()

    async def test_the_service_is_scoped_to_the_medical_domain(self, svc):
        created = MagicMock(id=MEDICAL_ITEM, name="Gauze 4x4")
        svc.create_item_if_absent = AsyncMock(return_value=(created, True, None))

        with patch.object(ms, "InventoryItemCreateIfAbsentResult") as result:
            await ms.create_medical_item_if_absent(
                InventoryItemCreate(
                    name="Gauze 4x4", category_id=MEDICAL_CAT, tracking_type="pool"
                ),
                db=AsyncMock(),
                current_user=_user(),
            )

        kwargs = svc.create_item_if_absent.await_args.kwargs
        assert kwargs["item_types"] == MEDICAL_ITEM_TYPES
        assert str(kwargs["item_data"]["category_id"]) == MEDICAL_CAT
        result.assert_called_once_with(item=created, created=True)

    async def test_an_existing_medical_row_is_not_audited_as_created(self, svc):
        existing = MagicMock(id=MEDICAL_ITEM, name="Gauze 4x4")
        svc.create_item_if_absent = AsyncMock(return_value=(existing, False, None))

        with patch.object(ms, "InventoryItemCreateIfAbsentResult") as result:
            await ms.create_medical_item_if_absent(
                InventoryItemCreate(
                    name="Gauze 4x4", category_id=MEDICAL_CAT, tracking_type="pool"
                ),
                db=AsyncMock(),
                current_user=_user(),
            )

        result.assert_called_once_with(item=existing, created=False)
        ms.log_audit_event.assert_not_awaited()

    async def test_a_name_filed_as_gear_is_a_conflict(self, svc):
        """Refused rather than linked, and the gear row is not described."""
        svc.create_item_if_absent = AsyncMock(
            side_effect=ItemNameTakenOutsideDomainError("Tourniquet")
        )

        with pytest.raises(HTTPException) as err:
            await ms.create_medical_item_if_absent(
                InventoryItemCreate(
                    name="Tourniquet", category_id=MEDICAL_CAT, tracking_type="pool"
                ),
                db=AsyncMock(),
                current_user=_user(),
            )

        assert err.value.status_code == 409
        assert "outside Medical Supplies" in err.value.detail
        assert GEAR_ITEM not in err.value.detail

    async def test_a_service_error_is_a_bad_request(self, svc):
        svc.create_item_if_absent = AsyncMock(
            return_value=(None, False, "Every item needs a name")
        )

        with pytest.raises(HTTPException) as err:
            await ms.create_medical_item_if_absent(
                InventoryItemCreate(name="x", category_id=MEDICAL_CAT),
                db=AsyncMock(),
                current_user=_user(),
            )

        assert err.value.status_code == 400


class TestLotDomainPinning:
    async def test_lots_of_a_gear_item_are_not_listed(self, svc):
        with pytest.raises(HTTPException) as err:
            await ms.list_medical_item_lots(
                GEAR_ITEM, db=AsyncMock(), current_user=_user()
            )
        assert err.value.status_code == 404

    async def test_a_delivery_is_checked_in_full_before_anything_is_written(self, svc):
        """One gear line rejects the whole shipment.

        A partially-received delivery is worse than a rejected one: the
        officer cannot tell which lines landed without recounting.
        """
        svc.add_lots_bulk = AsyncMock(return_value=[])

        with pytest.raises(HTTPException) as err:
            await ms.receive_medical_delivery(
                InventoryLotBulkCreate(
                    idempotency_key="k-1",
                    entries=[
                        {"inventory_item_id": MEDICAL_ITEM, "quantity": 5},
                        {"inventory_item_id": GEAR_ITEM, "quantity": 5},
                    ],
                ),
                db=AsyncMock(),
                current_user=_user(),
            )

        assert err.value.status_code == 404
        svc.add_lots_bulk.assert_not_awaited()
        svc.items_in_domain.assert_awaited_once()

    async def test_an_all_medical_delivery_is_written(self, svc):
        svc.add_lots_bulk = AsyncMock(return_value=[])

        await ms.receive_medical_delivery(
            InventoryLotBulkCreate(
                idempotency_key="k-1",
                entries=[{"inventory_item_id": MEDICAL_ITEM, "quantity": 5}],
            ),
            db=AsyncMock(),
            current_user=_user(),
        )

        svc.add_lots_bulk.assert_awaited_once()

    async def test_a_delivery_checks_domain_in_one_query_not_one_per_line(self, svc):
        """A 200-line delivery must cost one query, not two hundred.

        `items_in_domain` replaced a per-entry `item_in_domain` loop for
        exactly this reason — pin the call shape so it can't regress.
        """
        svc.add_lots_bulk = AsyncMock(return_value=[])

        await ms.receive_medical_delivery(
            InventoryLotBulkCreate(
                idempotency_key="k-1",
                entries=[
                    {"inventory_item_id": MEDICAL_ITEM, "quantity": 5},
                    {"inventory_item_id": MEDICAL_ITEM, "quantity": 3},
                ],
            ),
            db=AsyncMock(),
            current_user=_user(),
        )

        svc.items_in_domain.assert_awaited_once()
        svc.item_in_domain.assert_not_awaited()

    async def test_expiring_lots_are_scoped_to_the_domain(self, svc):
        svc.get_expiring_lots = AsyncMock(return_value=[])

        await ms.list_expiring_medical_lots(
            days_ahead=30, db=AsyncMock(), current_user=_user()
        )

        assert (
            svc.get_expiring_lots.await_args.kwargs["item_types"] == MEDICAL_ITEM_TYPES
        )

    async def test_a_gear_lot_cannot_be_deleted(self, svc):
        svc.lot_in_domain = AsyncMock(return_value=False)
        svc.delete_lot = AsyncMock(return_value=True)

        with pytest.raises(HTTPException) as err:
            await ms.delete_medical_lot("lot-9", db=AsyncMock(), current_user=_user())

        assert err.value.status_code == 404
        svc.delete_lot.assert_not_awaited()

    async def test_clearing_lot_quantity_is_a_clean_400(self, svc):
        """update_lot now raises ValueError against a null NOT NULL field
        (see test_inventory_service.py::TestUpdateLot); this router must
        convert that to a 400, not let it fall through to an unhandled
        500."""
        from app.schemas.inventory import InventoryLotUpdate

        svc.update_lot = AsyncMock(
            side_effect=ValueError("Field 'quantity' cannot be cleared")
        )

        with pytest.raises(HTTPException) as err:
            await ms.update_medical_lot(
                "lot-1",
                InventoryLotUpdate(quantity=None),
                db=AsyncMock(),
                current_user=_user(),
            )

        assert err.value.status_code == 400


class TestEveryWriteRechecksUnderTheLock:
    """MSUP-25: each medical write hands the domain to the locked mutation.

    The preflight alone was the whole check; a reclassification between it
    and the mutation went through. The service re-validates under its own
    lock only when told which domain to hold the item to.
    """

    async def test_item_update(self, svc):
        from app.schemas.inventory import InventoryItemUpdate

        svc.update_item = AsyncMock(return_value=(MagicMock(), None))
        await ms.update_medical_item(
            MEDICAL_ITEM,
            InventoryItemUpdate(name="Gauze"),
            db=AsyncMock(),
            current_user=_user(),
        )
        assert svc.update_item.await_args.kwargs["required_item_types"] == (
            MEDICAL_ITEM_TYPES
        )

    async def test_lot_add_update_and_delete(self, svc):
        from app.schemas.inventory import InventoryLotCreate, InventoryLotUpdate

        svc.add_lot = AsyncMock(return_value=MagicMock())
        svc.update_lot = AsyncMock(return_value=MagicMock())
        svc.delete_lot = AsyncMock(return_value=True)

        await ms.add_medical_item_lot(
            MEDICAL_ITEM,
            InventoryLotCreate(idempotency_key="k-1", quantity=1),
            db=AsyncMock(),
            current_user=_user(),
        )
        await ms.update_medical_lot(
            "lot-1",
            InventoryLotUpdate(quantity=2, expected_quantity=1),
            db=AsyncMock(),
            current_user=_user(),
        )
        await ms.delete_medical_lot("lot-1", db=AsyncMock(), current_user=_user())

        for call in (svc.add_lot, svc.update_lot, svc.delete_lot):
            assert call.await_args.kwargs["required_item_types"] == MEDICAL_ITEM_TYPES

    async def test_a_delivery_that_raced_out_of_the_domain_is_not_found(self, svc):
        svc.add_lots_bulk = AsyncMock(side_effect=ItemOutsideDomainError())

        with pytest.raises(HTTPException) as err:
            await ms.receive_medical_delivery(
                InventoryLotBulkCreate(
                    idempotency_key="k-1",
                    entries=[{"inventory_item_id": MEDICAL_ITEM, "quantity": 5}],
                ),
                db=AsyncMock(),
                current_user=_user(),
            )

        assert err.value.status_code == 404
        assert svc.add_lots_bulk.await_args.kwargs["required_item_types"] == (
            MEDICAL_ITEM_TYPES
        )
