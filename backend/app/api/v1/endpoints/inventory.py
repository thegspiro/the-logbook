"""
Inventory API Endpoints

Endpoints for inventory management including categories, items, assignments,
checkouts, maintenance, and reporting.
"""

import math
import re
from collections.abc import AsyncGenerator, Iterable
from datetime import datetime, timezone
from typing import Annotated, Any, Dict, List, Optional
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
)
from fastapi import File as FastAPIFile
from fastapi import (
    HTTPException,
    Query,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from sqlalchemy import String, Text, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    AtStation,
    _collect_user_permissions,
    _has_permission,
    get_current_user,
    in_station_browser,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.config import settings
from app.core.database import async_session_factory, get_db
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.core.station_areas import station_allows
from app.core.utils import generate_uuid, safe_error_detail, sanitize_error_message
from app.core.websocket_manager import ws_manager
from app.models.inventory import (
    MEDICAL_ITEM_TYPES,
    AssignmentType,
    CheckOutRecord,
    DepartureClearance,
    EquipmentRequest,
    InventoryCategory,
    InventoryItem,
    InventoryVendor,
    IssuanceAllowance,
    ItemCondition,
    ItemIssuance,
    ItemStatus,
    ItemType,
    NFPAExposureRecord,
    NFPAItemCompliance,
    RequestStatus,
    ReturnRequestStatus,
    StorageArea,
    WriteOffStatus,
)
from app.models.location import Location
from app.models.user import Position, User
from app.schemas.column_bounds import INT32_MAX
from app.schemas.inventory import (
    AllowanceCheckResponse,
    BatchReturnRequest,
    BatchReturnResponse,
    BulkIssuanceRequest,
    BulkIssuanceResponse,
    BulkIssuanceResultItem,
    CategoryPresetApplyRequest,
    CategoryPresetApplyResponse,
    CategoryPresetResponse,
    ChargeManagementResponse,
    CheckInRequest,
    CheckOutCreate,
    CheckoutExtendRequest,
    CheckOutRecordResponse,
    ClearanceLineItemResponse,
    CompleteClearanceRequest,
    DepartureClearanceCreate,
    DepartureClearanceResponse,
    DistributeItemsRequest,
    DistributeItemsResponse,
    EquipmentKitCreate,
    EquipmentKitDetailResponse,
    EquipmentKitResponse,
    EquipmentKitUpdate,
    EquipmentRequestCreate,
    EquipmentRequestFulfill,
    EquipmentRequestReview,
    ExpiringLotResponse,
    FulfillmentOptionsResponse,
    ImpactPlanCreate,
    ImpactPlannerIssueRequest,
    ImpactPlannerIssueResponse,
    ImpactPlannerOptionsResponse,
    ImpactPlannerReorderRequest,
    ImpactPlannerReorderResponse,
    ImpactPlannerRequest,
    ImpactPlannerRequestSizesResponse,
    ImpactPlannerResponse,
    ImpactPlanResponse,
    ImpactPlanUpdate,
    InventoryCategoryCreate,
    InventoryCategoryResponse,
    InventoryCategoryUpdate,
    InventoryItemBulkCreate,
    InventoryItemBulkResult,
    InventoryItemCreate,
    InventoryItemCreateIfAbsentResult,
    InventoryItemPinResponse,
    InventoryItemResponse,
    InventoryItemUpdate,
    InventoryLotBulkCreate,
    InventoryLotCreate,
    InventoryLotResponse,
    InventoryLotUpdate,
    InventorySetupStatus,
    InventorySummary,
    InventoryTransferRequest,
    InventoryTransferResponse,
    InventoryVendorContactCreate,
    InventoryVendorContactResponse,
    InventoryVendorContactUpdate,
    InventoryVendorCreate,
    InventoryVendorResponse,
    InventoryVendorUpdate,
    IssuanceAllowanceCreate,
    IssuanceAllowanceResponse,
    IssuanceAllowanceUpdate,
    IssuanceChargeListItem,
    IssuanceChargeRequest,
    ItemAssignmentCreate,
    ItemAssignmentResponse,
    ItemGroupCount,
    ItemIssuanceCreate,
    ItemIssuanceResponse,
    ItemIssuanceReturnRequest,
    ItemPinReorder,
    ItemRetireRequest,
    ItemsListResponse,
    ItemVariantGroupCreate,
    ItemVariantGroupDetailResponse,
    ItemVariantGroupResponse,
    ItemVariantGroupUpdate,
    KitIssuePlanResponse,
    KitIssueRequest,
    KitProductOptionResponse,
    LabelGenerateRequest,
    LabelMarkPrintedRequest,
    LabelMarkPrintedResponse,
    LabelPresetUpdate,
    LabelSetupResponse,
    LabelSetupSave,
    LocationInventorySummary,
    LowStockItem,
    MaintenanceRecordCreate,
    MaintenanceRecordResponse,
    MaintenanceRecordUpdate,
    MembersInventoryListResponse,
    MemberSizePreferencesCreate,
    MemberSizePreferencesResponse,
    NFPAComplianceCreate,
    NFPAComplianceResponse,
    NFPAComplianceUpdate,
    NFPAExposureDeconComplete,
    NFPAExposureRecordCreate,
    NFPAExposureRecordResponse,
    NFPASummaryResponse,
    PutAwayRequest,
    PutAwayResponse,
    ReorderCorrectionRequest,
    ReorderReceiptCreate,
    ReorderRequestCreate,
    ReorderRequestResponse,
    ReorderRequestUpdate,
    ReorderTransitionRequest,
    RequestableCatalogResponse,
    ResolveClearanceItemRequest,
    ReturnRequestCreate,
    ReturnRequestResponse,
    ReturnRequestReview,
    ScanLookupListResponse,
    ScanLookupResponse,
    SizeVariantCreate,
    SizeVariantCreateResponse,
    StockMovementListResponse,
    StorageAreaCreate,
    StorageAreaResponse,
    StorageAreaScanHit,
    StorageAreaUpdate,
    UnassignItemRequest,
    UnlinkedVendorName,
    UserInventoryResponse,
    VendorAttachNameRequest,
    VendorAttachNameResult,
    VendorMergeRequest,
    VendorMergeResult,
    WriteOffRequestCreate,
    WriteOffRequestResponse,
    WriteOffReview,
)
from app.services.departure_clearance_service import DepartureClearanceService
from app.services.document_provenance import report_number_for
from app.services.equipment_request_notifications import (
    send_equipment_request_notice,
)
from app.services.inventory_request_notifications import (
    send_gear_request_submitted,
    send_return_notice_submitted,
)
from app.services.inventory_service import (
    InventoryService,
    IssuanceChargeChangedError,
    LotHoldsUnitsError,
    LotQuantityChangedError,
    LotReceivedAgainstReorderError,
    StockRequestKeyReusedError,
    StorageAreaNotEmptyError,
    is_pool_without_stock,
)
from app.services.label_printer_service import LabelPrinterService
from app.services.label_service import UNSET, LabelService
from app.services.organization_service import OrganizationService
from app.services.size_request_emails import send_size_request_emails
from app.services.upload_scanning import reject_if_malicious
from app.utils import label_renderer
from app.utils.counted import counted
from app.utils.csv_export import for_excel, stream_for_excel
from app.utils.item_aliases import normalize_aliases
from app.utils.model_updates import reject_null_for_required
from app.utils.org_scoping import assert_in_org
from app.utils.org_timezone import resolve_org_today
from app.utils.upload_limits import read_upload_limited
from app.utils.websocket_origin import is_websocket_origin_allowed

router = APIRouter()

MAX_INVENTORY_CSV_BYTES = 10 * 1024 * 1024


def _is_quartermaster(current_user: User) -> bool:
    """Whether the caller may see which member holds a given item.

    See ``_require_self_or_quartermaster`` for why ``inventory.view`` cannot
    answer this question.
    """
    return _has_permission("inventory.manage", _collect_user_permissions(current_user))


def _redact_holder(
    payload: InventoryItemResponse,
    current_user: User,
    can_see_holders: bool,
) -> InventoryItemResponse:
    """Strip the holder's identity from an item the caller may not trace.

    The item catalog stays open to every member — they browse it to find gear
    and to search for a replacement — but *who* carries a given coat or radio
    is quartermaster business, the same rule the per-member routes enforce.
    Without this, `GET /items?assigned_to=<uuid>` reconstructs a colleague's
    kit from the catalog, which is the disclosure the per-member guard exists
    to prevent. A member always sees their own name on their own gear.
    """
    if can_see_holders:
        return payload
    if payload.assigned_to_user_id is not None and str(
        payload.assigned_to_user_id
    ) == str(current_user.id):
        return payload
    payload.assigned_to_user_id = None
    payload.assigned_to_name = None
    return payload


def _require_self_or_quartermaster(user_id: UUID, current_user: User) -> None:
    """Guard a per-member inventory read.

    ``inventory.view`` is part of the baseline Member position — every member
    holds it so they can browse the catalog and their own gear — so it says
    nothing about whether the caller may read a *colleague's* kit. Which
    turnout coat, radio or SCBA mask a named member carries, and what
    condition it is in, is quartermaster business; gating these routes on
    ``inventory.view`` left them readable by the whole department. Cross-member
    reads therefore require ``inventory.manage``.
    """
    if str(user_id) == str(current_user.id):
        return
    if _has_permission("inventory.manage", _collect_user_permissions(current_user)):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Not authorized to view this member's inventory",
    )


async def _publish_inventory_event(org_id: str, action: str, data: dict | None = None):
    """Publish a real-time inventory event to WebSocket clients."""
    try:
        await ws_manager.publish_event(
            org_id,
            {
                "type": "inventory_changed",
                "action": action,
                "data": data or {},
            },
        )
    except Exception:
        # Real-time delivery is best-effort, but failures still need to be
        # visible to operators instead of disappearing silently.
        from loguru import logger

        logger.exception(
            "Failed to publish inventory WebSocket event org={} action={}",
            org_id,
            action,
        )


async def _planner_contact_visibility(db, organization_id) -> dict:
    """Resolve member contact visibility from the organization's settings.

    Mirrors the member-list endpoint so the impact planner honours the same
    privacy toggles (enabled + per-field) rather than exposing contact info
    on permission alone. Returns an empty dict (no contact) when disabled or
    if settings can't be loaded.
    """
    try:
        settings = await OrganizationService(db).get_organization_settings(
            organization_id
        )
        vis = settings.contact_info_visibility
        if not vis.enabled:
            return {}
        return {
            "show_email": vis.show_email,
            "show_phone": vis.show_phone,
            "show_mobile": vis.show_mobile,
        }
    except Exception:
        return {}


# ============================================
# Category Endpoints
# ============================================


@router.get("/categories", response_model=list[InventoryCategoryResponse])
async def list_categories(
    item_type: str | None = None,
    active_only: bool = True,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    List all inventory categories

    **Authentication required**
    **Requires permission: inventory.view**
    """
    item_type_enum: ItemType | None = None
    if item_type:
        try:
            item_type_enum = ItemType(item_type)
        except ValueError:
            # No category can carry a type the enum does not define, so an
            # unknown filter value matches nothing rather than erroring.
            return []
    service = InventoryService(db)
    categories = await service.get_categories(
        organization_id=current_user.organization_id,
        item_type=item_type_enum,
        # Medical supplies have their own page and their own officer; listing
        # them here too would put the same stock under two owners and let a
        # gear-only quartermaster edit an EMS category by accident.
        exclude_item_types=MEDICAL_ITEM_TYPES,
        active_only=active_only,
    )
    await service.flag_duplicate_category_names(
        current_user.organization_id, categories
    )
    return categories


@router.post(
    "/categories",
    response_model=InventoryCategoryResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_category(
    category: InventoryCategoryCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create a new inventory category

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    new_category, error = await service.create_category(
        organization_id=current_user.organization_id,
        category_data=category.model_dump(),
        created_by=current_user.id,
    )

    if error or new_category is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or ""),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_category_created",
        event_category="inventory",
        severity="info",
        event_data={
            "category_id": str(new_category.id),
            "category_name": new_category.name,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return new_category


@router.patch("/categories/{category_id}", response_model=InventoryCategoryResponse)
async def update_category(
    category_id: UUID,
    update_data: InventoryCategoryUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Update an inventory category

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    updated_category, error = await service.update_category(
        category_id=category_id,
        organization_id=current_user.organization_id,
        update_data=update_data.model_dump(exclude_unset=True),
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_category_updated",
        event_category="inventory",
        severity="info",
        event_data={
            "category_id": str(category_id),
            "fields_updated": list(update_data.model_dump(exclude_unset=True).keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return updated_category


@router.get("/categories/{category_id}", response_model=InventoryCategoryResponse)
async def get_category(
    category_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Get a specific category by ID

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    category = await service.get_category_by_id(
        category_id=category_id,
        organization_id=current_user.organization_id,
    )

    if not category:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Category not found",
        )

    return category


@router.delete("/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_category(
    category_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Delete (deactivate) an inventory category. Blocked while active items
    still reference it.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    success, error = await service.delete_category(
        category_id=category_id,
        organization_id=current_user.organization_id,
    )
    if not success:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or ""),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_category_deleted",
        event_category="inventory",
        severity="info",
        event_data={"category_id": str(category_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )


# ============================================
# Guided Setup Endpoints
# ============================================


@router.get("/setup/status", response_model=InventorySetupStatus)
async def get_setup_status(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Counts of the records the guided setup workflow walks through.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    return await service.get_setup_status(organization_id=current_user.organization_id)


@router.get("/setup/category-presets", response_model=list[CategoryPresetResponse])
async def list_category_presets(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    List the starter categories the setup workflow offers, each flagged with
    whether the organization already has a category by that name.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    return await service.get_category_presets(
        organization_id=current_user.organization_id
    )


@router.post(
    "/setup/category-presets",
    response_model=CategoryPresetApplyResponse,
    status_code=status.HTTP_201_CREATED,
)
async def apply_category_presets(
    request: CategoryPresetApplyRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create the named starter categories. Presets whose name already exists in
    the organization are skipped rather than duplicated, so the call is safe to
    repeat.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    created, skipped, error = await service.apply_category_presets(
        organization_id=current_user.organization_id,
        keys=request.keys,
        created_by=current_user.id,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error),
        )

    if created:
        await log_audit_event(
            db=db,
            event_type="inventory_category_presets_applied",
            event_category="inventory",
            severity="info",
            event_data={
                "category_ids": [str(category.id) for category in created],
                "category_names": [category.name for category in created],
                "skipped": skipped,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

    return CategoryPresetApplyResponse(
        created=[
            InventoryCategoryResponse.model_validate(category, from_attributes=True)
            for category in created
        ],
        skipped=skipped,
    )


# ============================================
# Item Endpoints
# ============================================


def _item_response(item: InventoryItem) -> InventoryItemResponse:
    """Serialize an item, resolving the linked vendor's name when it is loaded.

    ``__dict__`` rather than attribute access: an item that was fetched without
    the vendor eager-loaded would otherwise trigger a lazy load, which raises
    under asyncio. A missing key just means "no name to show", and the UI falls
    back to the legacy free-text ``vendor``.
    """
    payload: InventoryItemResponse = InventoryItemResponse.model_validate(item)
    vendor = item.__dict__.get("vendor_record")
    if vendor is not None:
        payload.vendor_name = vendor.name
    return payload


def _catalog_item(item: InventoryItem, current_user: User) -> InventoryItemResponse:
    """An item as this caller may see it: without its holder, unless they manage
    inventory or the item is their own."""
    return _redact_holder(
        _item_response(item), current_user, _is_quartermaster(current_user)
    )


async def _low_stock_item_ids(
    service: InventoryService,
    organization_id: Any,
    low_stock: bool,
    low_stock_categories: bool,
) -> list[str] | None:
    """The item ids the two low-stock filters narrow a listing to, or None.

    Each filter reuses the scan behind the link that opens it, so the list holds
    exactly what was counted: ``low_stock`` is the alert email's per-item
    reorder-point scan, ``low_stock_categories`` the dashboard tile's
    per-category threshold scan. A second definition of "low" here would let
    the list and its source disagree. Both together intersect. An empty list
    must reach the query as an empty list: None means "no narrowing".
    """
    narrowed: list[str] | None = None
    if low_stock:
        low_rows = await service.get_low_stock_items_for_alerts(
            organization_id, exclude_item_types=MEDICAL_ITEM_TYPES
        )
        narrowed = [str(item.id) for item, _on_hand, _from_lots in low_rows]
    if low_stock_categories:
        in_low_categories = await service.item_ids_in_low_stock_categories(
            organization_id, exclude_item_types=MEDICAL_ITEM_TYPES
        )
        if narrowed is None:
            narrowed = in_low_categories
        else:
            keep = set(in_low_categories)
            narrowed = [item_id for item_id in narrowed if item_id in keep]
    return narrowed


@router.get("/items", response_model=ItemsListResponse)
async def list_items(
    category_id: UUID | None = None,
    status: str | None = None,
    condition: str | None = None,
    item_type: str | None = None,
    assigned_to: UUID | None = None,
    location_id: UUID | None = None,
    unassigned_location: bool = False,
    storage_area_id: UUID | None = None,
    vendor_id: UUID | None = None,
    search: str | None = None,
    size: str | None = None,
    color: str | None = None,
    style: str | None = None,
    active_only: bool = True,
    label_printed: bool | None = None,
    sort_by: str | None = None,
    sort_order: str | None = Query(None, pattern="^(asc|desc)$"),
    group_by: str | None = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    fuzzy: bool = False,
    low_stock: bool = False,
    low_stock_categories: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    List inventory items with filtering, sorting, and pagination

    ``low_stock=true`` narrows to the gear and uniform items at or below their
    reorder point — the set the daily low-stock alert email lists.
    ``low_stock_categories=true`` narrows to the items filed under a category
    at or below its low-stock threshold — the categories the dashboard's Low
    stock tile counts.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)

    # Filtering the catalog by holder is the same cross-member read the
    # per-member routes guard; without this a member reconstructs a
    # colleague's kit from an endpoint every member can reach.
    if assigned_to is not None:
        _require_self_or_quartermaster(assigned_to, current_user)

    # Convert status string to enum if provided
    status_enum = None
    if status:
        try:
            status_enum = ItemStatus(status)
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid status: {status}",
            )

    # Convert condition string to enum if provided
    condition_enum = None
    if condition:
        try:
            condition_enum = ItemCondition(condition)
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid condition: {condition}",
            )

    # Convert item_type string to enum if provided
    item_type_enum = None
    if item_type:
        try:
            item_type_enum = ItemType(item_type)
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid item_type: {item_type}",
            )

    # An unrecognized grouping degrades to an ungrouped list rather than
    # 400ing: a hand-edited or stale URL should show the items, not an error
    # page, and the response says which grouping was actually applied by
    # whether `groups` comes back populated.
    grouping = group_by if group_by in InventoryService.GROUPABLE else None

    low_stock_ids = await _low_stock_item_ids(
        service, current_user.organization_id, low_stock, low_stock_categories
    )

    items, total = await service.get_items(
        organization_id=current_user.organization_id,
        category_id=category_id,
        status=status_enum,
        condition=condition_enum,
        item_type=item_type_enum,
        # Gear and uniforms only — medical stock is listed on its own page.
        exclude_item_types=MEDICAL_ITEM_TYPES,
        assigned_to=assigned_to,
        location_id=location_id,
        unassigned_location=unassigned_location,
        storage_area_id=storage_area_id,
        vendor_id=vendor_id,
        search=search,
        size=size,
        color=color,
        style=style,
        active_only=active_only,
        label_printed=label_printed,
        sort_by=sort_by,
        sort_order=sort_order,
        # The caller's own shortlist, never a query parameter: pins are
        # personal, and reading another member's is not a feature.
        pinned_for_user_id=current_user.id,
        group_by=grouping,
        skip=skip,
        limit=limit,
        fuzzy=fuzzy,
        item_ids=low_stock_ids,
    )

    # Counted over the whole filtered set rather than the page above, so a
    # collapsed group header states a total instead of however much loaded.
    groups = (
        await service.get_item_group_counts(
            organization_id=current_user.organization_id,
            group_by=grouping,
            category_id=category_id,
            status=status_enum,
            condition=condition_enum,
            item_type=item_type_enum,
            exclude_item_types=MEDICAL_ITEM_TYPES,
            assigned_to=assigned_to,
            location_id=location_id,
            unassigned_location=unassigned_location,
            storage_area_id=storage_area_id,
            vendor_id=vendor_id,
            search=search,
            size=size,
            color=color,
            style=style,
            active_only=active_only,
            label_printed=label_printed,
            item_ids=low_stock_ids,
        )
        if grouping
        else []
    )

    can_see_holders = _is_quartermaster(current_user)
    return ItemsListResponse(
        items=[
            _redact_holder(_item_response(item), current_user, can_see_holders)
            for item in items
        ],
        total=total,
        skip=skip,
        limit=limit,
        groups=[ItemGroupCount(**g) for g in groups],
    )


@router.get("/items/colors", response_model=List[str])
async def list_item_colors(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
) -> List[str]:
    """Every colour this organization stocks, for the list screen's filter.

    The filter used to build its options from the items already loaded, so a
    colour that first appears past the current page could not be selected, and
    picking one narrowed the response to that colour — which was the only thing
    the dropdown had to rebuild itself from, so it collapsed to a single option
    and there was no way to switch colours without clearing the filter first.

    Colour is free text by design (a department stocks what its supplier sells),
    so unlike sizes and styles it has no constant to render from. Gated on
    ``inventory.view`` like every other catalog read on this router — it was
    previously ``get_current_user``, which let an authenticated member without
    that permission read the values `GET /items` itself would deny them.

    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    return await service.get_item_colors(current_user.organization_id)


@router.post(
    "/items", response_model=InventoryItemResponse, status_code=status.HTTP_201_CREATED
)
async def create_item(
    item: InventoryItemCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create a new inventory item

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    new_item, error = await service.create_item(
        organization_id=current_user.organization_id,
        item_data=item.model_dump(exclude_unset=True),
        created_by=current_user.id,
    )

    if error or new_item is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or ""),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_item_created",
        event_category="inventory",
        severity="info",
        event_data={
            "item_id": str(new_item.id),
            "item_name": new_item.name,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "item_created",
        {"item_id": str(new_item.id), "item_name": new_item.name},
    )

    return new_item


@router.post(
    "/items/bulk",
    response_model=InventoryItemBulkResult,
    status_code=status.HTTP_201_CREATED,
)
async def create_items_bulk(
    data: InventoryItemBulkCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create many inventory items in one pass.

    Names already in the catalog are skipped and reported, not rejected, so a
    list can be re-pasted after it grows. Any validation failure writes
    nothing.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    try:
        items, skipped = await service.create_items_bulk(
            organization_id=current_user.organization_id,
            entries=[e.model_dump(exclude_unset=True) for e in data.entries],
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(str(e)),
        )

    if items:
        await log_audit_event(
            db=db,
            event_type="inventory_items_bulk_created",
            event_category="inventory",
            severity="info",
            event_data={"count": len(items), "skipped": len(skipped)},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await _publish_inventory_event(
            str(current_user.organization_id),
            "items_bulk_created",
            {"count": len(items)},
        )

    return InventoryItemBulkResult(
        created=len(items),
        skipped=skipped,
        item_ids=[item.id for item in items],
    )


@router.post(
    "/items/create-if-absent", response_model=InventoryItemCreateIfAbsentResult
)
async def create_item_if_absent(
    item: InventoryItemCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create a catalog item, or return the one already carrying the name.

    Declared above `/items/{item_id}` so the literal path wins the match.

    For create-and-link screens. The gear list they search excludes medical
    types and returns one page, so "no match on screen" is not "not in the
    catalog", and a caller that checks from the browser and then posts leaves
    seconds in which somebody else files the same name. Both roads end at one
    item stored as two rows, its checklist links and replacement lots split
    between them. Deciding it here, in one request, is what keeps the answer
    and the write together.

    `created` reports which happened, so the caller can say whether it added
    the item or found it.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    new_item, created, error = await service.create_item_if_absent(
        organization_id=current_user.organization_id,
        item_data=item.model_dump(exclude_unset=True),
        created_by=current_user.id,
    )

    if error or not new_item:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or "Could not create the item"),
        )

    if created:
        await log_audit_event(
            db=db,
            event_type="inventory_item_created",
            event_category="inventory",
            severity="info",
            event_data={"item_id": str(new_item.id), "item_name": new_item.name},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await _publish_inventory_event(
            str(current_user.organization_id),
            "item_created",
            {"item_id": str(new_item.id), "item_name": new_item.name},
        )

    return InventoryItemCreateIfAbsentResult(item=new_item, created=created)


# Rows fetched per database page while the export streams. Small enough that
# the response starts flowing before the whole catalogue is materialized, large
# enough that a department-sized export is a handful of queries.
_EXPORT_PAGE_SIZE = 500

_EXPORT_COLUMNS = [
    "Name",
    "Category",
    "Serial Number",
    "Asset Tag",
    "Barcode",
    "Status",
    "Condition",
    "Storage Location",
    "Station",
    "Manufacturer",
    "Model Number",
    "Quantity",
    # Lot-stocked consumables carry their real count here; the Quantity
    # column above is not maintained for them, and an export that shows
    # only it disagrees with every screen.
    "Ready Lot Stock",
    "Tracking Type",
    "Purchase Date",
    "Purchase Price",
    "Vendor",
    "Warranty Expiration",
    "Notes",
    # The area an item is put away in, as its path. "Storage Location" above is
    # the older typed-in text, blank for an item put away in an area.
    "Storage Area",
]


def _export_item_row(item: InventoryItem, area_paths: Dict[str, str]) -> List[Any]:
    """One CSV row for an item, in ``_EXPORT_COLUMNS`` order."""
    # The tracked vendor is the answer when the item has one; the legacy
    # free-text column is only a fallback for rows never linked.
    linked_vendor = item.__dict__.get("vendor_record")
    return [
        item.name,
        item.category.name if item.category else "",
        item.serial_number or "",
        item.asset_tag or "",
        item.barcode or "",
        (item.status.value if hasattr(item.status, "value") else str(item.status)),
        (
            item.condition.value
            if hasattr(item.condition, "value")
            else str(item.condition)
        ),
        item.storage_location or "",
        item.station or "",
        item.manufacturer or "",
        item.model_number or "",
        item.quantity,
        (
            getattr(item, "lot_stock", None)
            if getattr(item, "is_lot_stocked", False)
            else ""
        ),
        (
            item.tracking_type.value
            if hasattr(item.tracking_type, "value")
            else str(item.tracking_type)
        ),
        str(item.purchase_date) if item.purchase_date else "",
        str(item.purchase_price) if item.purchase_price is not None else "",
        (linked_vendor.name if linked_vendor is not None else item.vendor) or "",
        str(item.warranty_expiration) if item.warranty_expiration else "",
        item.notes or "",
        area_paths.get(str(item.storage_area_id), "") if item.storage_area_id else "",
    ]


@router.get("/items/export")
async def export_items_csv(
    category_id: UUID | None = None,
    status: str | None = None,
    condition: str | None = None,
    item_type: str | None = None,
    location_id: UUID | None = None,
    unassigned_location: bool = False,
    storage_area_id: UUID | None = None,
    vendor_id: UUID | None = None,
    search: str | None = None,
    size: str | None = None,
    color: str | None = None,
    style: str | None = None,
    active_only: bool = True,
    label_printed: bool | None = None,
    sort_by: str | None = None,
    sort_order: str | None = Query(None, pattern="^(asc|desc)$"),
    low_stock: bool = False,
    low_stock_categories: bool = False,
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Export inventory items as CSV.

    Takes the same filter and sort surface as ``GET /items`` and applies the
    same medical-stock exclusion, because a file that disagrees with the list
    it was exported from is read as the truth and acted on. Pinning and
    grouping are not accepted: both are on-screen ordering a spreadsheet
    reapplies for itself.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    import io

    from starlette.responses import StreamingResponse

    from app.utils.csv_export import SafeCsvWriter

    def _enum_filter(enum_cls: Any, raw: str | None, field: str) -> Any:
        if not raw:
            return None
        try:
            return enum_cls(raw)
        except ValueError:
            # Rejected rather than ignored: silently dropping an unrecognized
            # filter exports the whole catalogue under a filename that says
            # otherwise.
            raise HTTPException(
                status_code=400,
                detail=f"Invalid {field}: {raw}",
            )

    status_enum = _enum_filter(ItemStatus, status, "status")
    condition_enum = _enum_filter(ItemCondition, condition, "condition")
    item_type_enum = _enum_filter(ItemType, item_type, "item_type")

    # Resolved before the generator starts: nothing may be read off the
    # request-scoped session once the body is streaming (see below).
    organization_id = current_user.organization_id

    async def _rows() -> AsyncGenerator[str, None]:
        # This generator opens its own session. Since FastAPI 0.106 the exit
        # code of a `yield` dependency runs BEFORE the response body is sent,
        # so the `Depends(get_db)` session is already closed by the time a
        # StreamingResponse is consumed -- reusing it fails at runtime, and
        # only for this endpoint.
        buffer = io.StringIO()
        # SafeCsvWriter neutralizes spreadsheet formula injection in free-text
        # cells.
        writer = SafeCsvWriter(buffer)

        def drain() -> str:
            text = buffer.getvalue()
            buffer.seek(0)
            buffer.truncate(0)
            return text

        writer.writerow(_EXPORT_COLUMNS)
        yield drain()

        # One session, held for the whole response, deliberately. It means a
        # pooled connection (10 + 20 overflow) stays checked out while the
        # server writes each chunk to a possibly slow client -- the cost of
        # exporting the whole catalogue as ONE snapshot. A session per page
        # would release the connection at every yield and make the file
        # non-atomic instead: an item added or deleted mid-export shifts the
        # OFFSET, so a row is silently skipped or repeated in a file somebody
        # is reconciling stock against. Consistency wins; the pool is the
        # accepted risk.
        async with async_session_factory() as db:
            service = InventoryService(db)
            low_stock_ids = await _low_stock_item_ids(
                service, organization_id, low_stock, low_stock_categories
            )
            areas = await service.storage_area_index(str(organization_id))
            area_paths = {
                area_id: " › ".join(area["path"]) for area_id, area in areas.items()
            }
            skip = 0
            while True:
                # get_items_page, not get_items: the latter COUNTs the whole
                # filtered set before every page and this loop discards the
                # total each time -- which, with no row cap left, is one
                # catalogue-wide count per 500 rows.
                items = await service.get_items_page(
                    organization_id=organization_id,
                    category_id=category_id,
                    status=status_enum,
                    condition=condition_enum,
                    item_type=item_type_enum,
                    # Gear and uniforms only -- medical stock is listed, and
                    # exported, from its own page.
                    exclude_item_types=MEDICAL_ITEM_TYPES,
                    location_id=location_id,
                    unassigned_location=unassigned_location,
                    storage_area_id=storage_area_id,
                    vendor_id=vendor_id,
                    search=search,
                    size=size,
                    color=color,
                    style=style,
                    active_only=active_only,
                    label_printed=label_printed,
                    sort_by=sort_by,
                    sort_order=sort_order,
                    item_ids=low_stock_ids,
                    skip=skip,
                    limit=_EXPORT_PAGE_SIZE,
                )
                if not items:
                    return
                for item in items:
                    writer.writerow(_export_item_row(item, area_paths))
                yield drain()
                # A short page is the last page. Every sort carries an id
                # tiebreaker, so offset paging cannot repeat or skip a row.
                if len(items) < _EXPORT_PAGE_SIZE:
                    return
                skip += _EXPORT_PAGE_SIZE

    return StreamingResponse(
        stream_for_excel(_rows()),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=inventory_export.csv"},
    )


_IMPORT_TEMPLATE_HEADER = [
    "Name",
    "Category",
    "Item Type",
    "Serial Number",
    "Asset Tag",
    "Status",
    "Condition",
    "Tracking Type",
    "Quantity",
    "Manufacturer",
    "Model Number",
    "Purchase Date",
    "Purchase Price",
    "Purchase Order",
    "Vendor",
    "Warranty Expiration",
    "Storage Location",
    "Station",
    "Size",
    "Color",
    "Description",
    "Notes",
    "Also Called",
]


def _medical_template_row(
    name: str,
    category: str,
    quantity: str,
    description: str,
    *,
    size: str = "",
    notes: str = "",
    storage: str = "Medical Cabinet",
    also_called: str = "",
) -> Dict[str, str]:
    """A counted (pool) medical supply row, with the columns that never vary."""
    return {
        "Name": name,
        "Category": category,
        "Item Type": "medical",
        "Status": "available",
        "Condition": "good",
        "Tracking Type": "pool",
        "Quantity": quantity,
        "Storage Location": storage,
        "Station": "Station 1",
        "Size": size,
        "Description": description,
        "Notes": notes,
        "Also Called": also_called,
    }


# The "Category" cells below are NAMES, matched case-insensitively against the
# categories a department has already created; an unmatched name imports the
# row with no category, and an uncategorized item reads as gear, not medical.
# The medical rows use generic names a department can rename in the file to
# match its own. No medications: those vary by protocol and include controlled
# substances, so a sample is the wrong place for them.
_IMPORT_TEMPLATE_ROWS: List[Dict[str, str]] = [
    {
        "Name": "Motorola APX 8000",
        "Category": "Portable Radios",
        "Item Type": "electronics",
        "Serial Number": "SN-88432",
        "Asset Tag": "AT-1001",
        "Status": "available",
        "Condition": "good",
        "Tracking Type": "individual",
        "Quantity": "1",
        "Manufacturer": "Motorola",
        "Model Number": "APX 8000",
        "Purchase Date": "2024-06-15",
        "Purchase Price": "5500.00",
        "Purchase Order": "PO-2024-0042",
        "Vendor": "Radio Systems Inc",
        "Warranty Expiration": "2027-06-15",
        "Storage Location": "Apparatus Bay - Rack A",
        "Station": "Station 1",
        "Color": "Black",
        "Description": "VHF/UHF portable radio",
    },
    {
        "Name": "Nitrile Gloves (Box)",
        "Category": "Infection Control",
        "Item Type": "medical",
        "Status": "available",
        "Condition": "good",
        "Tracking Type": "pool",
        "Quantity": "50",
        "Manufacturer": "Kimberly-Clark",
        "Model Number": "KC-200L",
        "Purchase Date": "2025-01-10",
        "Purchase Price": "12.99",
        "Vendor": "MedSupply Co",
        "Storage Location": "EMS Room - Cabinet B",
        "Station": "Station 1",
        "Size": "Large",
        "Color": "Blue",
        "Description": "Box of 200 nitrile exam gloves",
        "Notes": "Reorder when below 10 boxes",
    },
    _medical_template_row(
        "Bag Valve Mask, Adult",
        "Airway & Breathing",
        "2",
        "Adult BVM with reservoir and mask",
        size="Adult",
        storage="Airway Bag",
        also_called="BVM; Ambu bag",
    ),
    _medical_template_row(
        "Oropharyngeal Airway Set",
        "Airway & Breathing",
        "2",
        "OPA, assorted sizes",
        size="Assorted",
        storage="Airway Bag",
        also_called="OPA; Oral airway",
    ),
    _medical_template_row(
        "Nasopharyngeal Airway Set",
        "Airway & Breathing",
        "2",
        "NPA, assorted sizes",
        size="Assorted",
        storage="Airway Bag",
        also_called="NPA; Nasal trumpet",
    ),
    _medical_template_row(
        "Oxygen Mask, Non-Rebreather",
        "Airway & Breathing",
        "10",
        "Adult non-rebreather mask with tubing",
        size="Adult",
        also_called="NRB; NRB mask",
    ),
    _medical_template_row(
        "Nasal Cannula",
        "Airway & Breathing",
        "10",
        "Adult nasal cannula with tubing",
        size="Adult",
    ),
    _medical_template_row(
        "Tourniquet",
        "Bleeding Control & Trauma",
        "6",
        "Windlass-style tourniquet",
        storage="Trauma Bag",
    ),
    _medical_template_row(
        "Trauma Shears",
        "Bleeding Control & Trauma",
        "4",
        "Bandage and clothing shears",
        storage="Trauma Bag",
    ),
    _medical_template_row(
        "Cervical Collar, Adjustable",
        "Bleeding Control & Trauma",
        "4",
        "Adjustable extrication collar",
        size="Adult",
    ),
    _medical_template_row(
        "Gauze Pads, 4x4 Sterile",
        "Dressings & Bandages",
        "50",
        "Sterile 4x4 inch gauze pads",
        storage="Trauma Bag",
    ),
    _medical_template_row(
        "Trauma Dressing",
        "Dressings & Bandages",
        "6",
        "Multi-trauma dressing, 10 x 30 inch",
        storage="Trauma Bag",
    ),
    {
        "Name": "Pulse Oximeter",
        "Category": "Diagnostics",
        "Item Type": "medical",
        "Serial Number": "SN-PO-1001",
        "Asset Tag": "AT-2001",
        "Status": "available",
        "Condition": "good",
        "Tracking Type": "individual",
        "Quantity": "1",
        "Storage Location": "Medical Cabinet",
        "Station": "Station 1",
        "Description": "Fingertip pulse oximeter",
        "Notes": "Tracked one by one because it has a serial number",
    },
    _medical_template_row(
        "Glucometer Test Strips",
        "Diagnostics",
        "4",
        "Box of 50 test strips",
        notes="Lot numbers and expiration dates are added after import",
    ),
    _medical_template_row(
        "Biohazard Waste Bags",
        "Infection Control",
        "20",
        "Red biohazard bags",
    ),
]


@router.get("/items/import-template")
async def download_import_template(
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Download a sample CSV template for inventory import."""
    import io

    from starlette.responses import StreamingResponse

    from app.utils.csv_export import SafeCsvWriter

    output = io.StringIO()
    writer = SafeCsvWriter(output)
    writer.writerow(_IMPORT_TEMPLATE_HEADER)
    for row in _IMPORT_TEMPLATE_ROWS:
        writer.writerow([row.get(column, "") for column in _IMPORT_TEMPLATE_HEADER])
    output.seek(0)
    return StreamingResponse(
        iter([for_excel(output.getvalue())]),
        media_type="text/csv",
        headers={
            "Content-Disposition": "attachment; filename=inventory_import_template.csv"
        },
    )


# ---------------------------------------------------------------------------
# CSV import helpers
# ---------------------------------------------------------------------------

_CSV_COLUMN_TO_FIELD = {
    "name": "name",
    "description": "description",
    "serial number": "serial_number",
    "serial_number": "serial_number",
    "serialnumber": "serial_number",
    "asset tag": "asset_tag",
    "asset_tag": "asset_tag",
    "assettag": "asset_tag",
    "status": "status",
    "condition": "condition",
    "tracking type": "tracking_type",
    "tracking_type": "tracking_type",
    "trackingtype": "tracking_type",
    "quantity": "quantity",
    "manufacturer": "manufacturer",
    "model number": "model_number",
    "model_number": "model_number",
    "modelnumber": "model_number",
    "purchase date": "purchase_date",
    "purchase_date": "purchase_date",
    "purchasedate": "purchase_date",
    "purchase price": "purchase_price",
    "purchase_price": "purchase_price",
    "purchaseprice": "purchase_price",
    "purchase order": "purchase_order",
    "purchase_order": "purchase_order",
    "purchaseorder": "purchase_order",
    "vendor": "vendor",
    "warranty expiration": "warranty_expiration",
    "warranty_expiration": "warranty_expiration",
    "warrantyexpiration": "warranty_expiration",
    "storage location": "storage_location",
    "storage_location": "storage_location",
    "storagelocation": "storage_location",
    "station": "station",
    "size": "size",
    "color": "color",
    "notes": "notes",
    "item type": "item_type",
    "item_type": "item_type",
    "itemtype": "item_type",
    "type": "item_type",
    "also called": "also_called",
    "also_called": "also_called",
    "alsocalled": "also_called",
    "aliases": "also_called",
}

# Alternate names share one cell. Semicolons are the documented separator
# because a spreadsheet user reaches for them first; commas also work, as in
# the item form's "Also called" box, so a name cannot itself contain either.
_ALIAS_SEPARATOR = re.compile(r"[;,]")

_VALID_STATUSES = {
    "available",
    "assigned",
    "checked_out",
    "in_maintenance",
    "lost",
    "stolen",
    "retired",
}
_VALID_CONDITIONS = {
    "excellent",
    "good",
    "fair",
    "poor",
    "damaged",
    "out_of_service",
    "retired",
}
_VALID_TRACKING = {"individual", "pool"}
_VALID_ITEM_TYPES = {
    "uniform",
    "ppe",
    "tool",
    "equipment",
    "vehicle",
    "electronics",
    "consumable",
    "other",
    "medical",
}


def _validate_csv_headers(
    fieldnames: list[str],
) -> tuple[Dict[str, str], Optional[str]]:
    """Normalize CSV headers and locate the required 'Name' column.

    Returns ``(header_map, name_col)`` where *header_map* maps raw column
    names to their lowercased/stripped form and *name_col* is the raw column
    name that maps to ``"name"``, or ``None`` if it is missing.
    """
    header_map: Dict[str, str] = {}
    name_col: Optional[str] = None
    for raw_name in fieldnames:
        normalized = raw_name.strip().lower()
        header_map[raw_name] = normalized
        if normalized == "name" and name_col is None:
            name_col = raw_name
    return header_map, name_col


def _resolve_category(
    name: Optional[str], cat_by_name: Dict[str, str]
) -> Optional[str]:
    """Return the category ID for *name* (case-insensitive), or ``None``."""
    if not name:
        return None
    return cat_by_name.get(name.strip().lower())


def _coerce_csv_row(
    row: Dict[str, Any],
    row_num: int,
) -> tuple[Dict[str, Any], Optional[str], list[Dict[str, Any]], bool]:
    """Convert a raw CSV row dict into typed item fields.

    Returns ``(item_data, category_name_raw, row_errors, fatal)`` where
    *fatal* is ``True`` when a validation error means the row should be
    skipped entirely (mirrors the original ``break`` behaviour).
    """
    item_data: Dict[str, Any] = {}
    category_name_raw: Optional[str] = None
    row_errors: list[Dict[str, Any]] = []
    fatal = False

    # DictReader files the cells past the last column under None. They belong to
    # no column, so an unquoted comma has probably shifted the row.
    if any(isinstance(v, list) and any(c.strip() for c in v) for v in row.values()):
        row_errors.append(
            {
                "row": row_num,
                "error": (
                    "This row has more values than there are columns. Put a value "
                    "with a comma in it inside quotes."
                ),
            }
        )
        return item_data, category_name_raw, row_errors, True

    for raw_col, value in row.items():
        if not isinstance(value, str) or not value.strip():
            continue
        value = value.strip()
        normalized = raw_col.strip().lower()

        if normalized in ("category", "category_name", "categoryname"):
            category_name_raw = value
            continue

        field = _CSV_COLUMN_TO_FIELD.get(normalized)
        if not field:
            continue

        if field == "quantity":
            try:
                quantity = int(value)
            except ValueError:
                row_errors.append(
                    {
                        "row": row_num,
                        "error": f"Invalid quantity value: '{value}'",
                    }
                )
                # Not a value to guess at: left out, the row was filed as 1.
                fatal = True
                break
            # The item response requires a quantity of 0 or more. A negative
            # one written here saved, and then every item list that included
            # the row failed validation with a 500 — the whole Items page.
            if quantity < 0:
                row_errors.append(
                    {
                        "row": row_num,
                        "error": f"Quantity cannot be negative: '{value}'",
                    }
                )
                fatal = True
                break
            if quantity > _CSV_MAX_QUANTITY:
                row_errors.append(
                    {"row": row_num, "error": f"Quantity is too large: '{value}'"}
                )
                fatal = True
                break
            item_data[field] = quantity
            continue

        if field == "purchase_price":
            try:
                price = float(value.replace("$", "").replace(",", ""))
                if not math.isfinite(price):
                    raise ValueError(value)
            except ValueError:
                row_errors.append(
                    {
                        "row": row_num,
                        "error": f"Invalid purchase price: '{value}'",
                    }
                )
                fatal = True
                break
            # Same bound, same consequence as quantity above.
            if price < 0:
                row_errors.append(
                    {
                        "row": row_num,
                        "error": f"Purchase price cannot be negative: '{value}'",
                    }
                )
                fatal = True
                break
            if price >= _CSV_MAX_PRICE:
                row_errors.append(
                    {"row": row_num, "error": f"Purchase price is too large: '{value}'"}
                )
                fatal = True
                break
            item_data[field] = price
            continue

        if field == "status":
            val = value.lower().replace(" ", "_")
            if val not in _VALID_STATUSES:
                row_errors.append(
                    {
                        "row": row_num,
                        "error": (
                            f"Invalid status: '{value}'. Must be one of: "
                            f"{', '.join(sorted(_VALID_STATUSES))}"
                        ),
                    }
                )
                fatal = True
                break
            item_data[field] = val
            continue

        if field == "condition":
            val = value.lower().replace(" ", "_")
            if val not in _VALID_CONDITIONS:
                row_errors.append(
                    {
                        "row": row_num,
                        "error": (
                            f"Invalid condition: '{value}'. "
                            f"Must be one of: "
                            f"{', '.join(sorted(_VALID_CONDITIONS))}"
                        ),
                    }
                )
                fatal = True
                break
            item_data[field] = val
            continue

        if field == "tracking_type":
            val = value.lower()
            if val not in _VALID_TRACKING:
                row_errors.append(
                    {
                        "row": row_num,
                        "error": (
                            f"Invalid tracking type: '{value}'. "
                            f"Must be 'individual' or 'pool'"
                        ),
                    }
                )
                fatal = True
                break
            item_data[field] = val
            continue

        if field == "also_called":
            try:
                # The item's own name is dropped by the settling pass below,
                # once the whole row (and so its Name) has been read.
                aliases = normalize_aliases(_ALIAS_SEPARATOR.split(value))
                if aliases:
                    item_data[field] = aliases
            except ValueError as exc:
                row_errors.append({"row": row_num, "error": f"Also Called: {exc}"})
                fatal = True
                break
            continue

        if field == "item_type":
            val = value.lower().replace(" ", "_")
            if val not in _VALID_ITEM_TYPES:
                row_errors.append(
                    {
                        "row": row_num,
                        "error": (
                            f"Invalid item type: '{value}'. "
                            f"Must be one of: "
                            f"{', '.join(sorted(_VALID_ITEM_TYPES))}"
                        ),
                    }
                )
                fatal = True
                break
            # item_type lives on the category, not the item
            continue

        item_data[field] = value

    # An alias that is the item's own name adds nothing, and Name may sit after
    # Also Called in the header, so this waits until the row has been read.
    if "also_called" in item_data:
        aliases = normalize_aliases(item_data["also_called"], item_data.get("name"))
        if aliases:
            item_data["also_called"] = aliases
        else:
            del item_data["also_called"]

    if not fatal:
        too_long = _past_its_column(item_data)
        if too_long:
            row_errors.append({"row": row_num, "error": too_long})
            fatal = True

    return item_data, category_name_raw, row_errors, fatal


# The column's own range: INT for quantity, NUMERIC(10, 2) for the price. A
# value past either reached the database in the real import and came back as
# its error, while the dry run, which writes nothing, passed the row.
_CSV_MAX_QUANTITY = 2_147_483_647
_CSV_MAX_PRICE = 100_000_000
# MySQL's TEXT holds 65,535 bytes, not characters.
_TEXT_MAX_BYTES = 65_535


def _past_its_column(item_data: Dict[str, Any]) -> Optional[str]:
    """The refusal for the first text value its column cannot hold, if any.

    Read from the model, so a column whose length changes moves the bound with
    it. Checked while the row is read, which the dry run and the real import
    share, so the preview refuses what the import would.
    """
    columns = InventoryItem.__table__.c
    for field, value in item_data.items():
        if not isinstance(value, str) or field not in columns:
            continue
        column_type = columns[field].type
        label = field.replace("_", " ").capitalize()
        if isinstance(column_type, Text):
            if len(value.encode("utf-8")) > _TEXT_MAX_BYTES:
                return f"{label} is too long to store"
        elif isinstance(column_type, String) and column_type.length:
            if len(value) > column_type.length:
                return f"{label} is longer than {column_type.length} characters"
    return None


# The identifiers the import keeps (barcodes are dropped and re-issued), with
# the label create_item's uniqueness check uses for each.
_IMPORT_UNIQUE_IDENTIFIERS = (
    ("serial_number", "Serial number"),
    ("asset_tag", "Asset tag"),
)


def _item_type_ignored(
    row: Dict[str, Any], category: Optional[InventoryCategory]
) -> Optional[str]:
    """The warning for an Item Type the row's category does not have.

    The type belongs to the category, so the cell decides nothing once the row
    has one, and a sheet that disagrees with it should say so.
    """
    if category is None:
        return None
    for raw_col, value in row.items():
        field = _CSV_COLUMN_TO_FIELD.get((raw_col or "").strip().lower())
        if field != "item_type" or not isinstance(value, str) or not value.strip():
            continue
        actual = ItemType(category.item_type).value
        if value.strip().lower().replace(" ", "_") != actual:
            return (
                f"Item Type '{value.strip()}' was not used: the category "
                f"'{category.name}' is {actual.replace('_', ' ')}"
            )
    return None


def _repeated_in_file(
    item_data: Dict[str, Any], row_num: int, seen: Dict[str, int]
) -> Optional[str]:
    """The dry run's refusal of an identifier an earlier row of the file used.

    Records this row's identifiers when it passes, so a later repeat is caught.
    """
    # Case aside, because the database's own check ignores it.
    for column, label in _IMPORT_UNIQUE_IDENTIFIERS:
        value = item_data.get(column)
        if value and f"{column}:{value.casefold()}" in seen:
            first = seen[f"{column}:{value.casefold()}"]
            return f"{label} '{value}' is already used by row {first} of this file"
    for column, _label in _IMPORT_UNIQUE_IDENTIFIERS:
        value = item_data.get(column)
        if value:
            seen[f"{column}:{value.casefold()}"] = row_num
    return None


@router.post("/items/import")
async def import_items_csv(
    file: UploadFile = FastAPIFile(...),
    # Annotated so the Python default is a real False: a caller that invokes
    # this function directly (the import tests do) would otherwise receive the
    # Query object, which is truthy, and silently run a dry run.
    dry_run: Annotated[
        bool,
        Query(
            description=(
                "Check every row and return the same report without creating "
                "anything, for the import preview."
            ),
        ),
    ] = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Import inventory items from a CSV file.

    The CSV should contain a header row with columns matching the template
    (download via GET /items/import-template). The 'Name' column is required.
    The 'Barcode' column is intentionally excluded — barcodes are auto-generated.
    Categories are matched by name (case-insensitive); unmatched category names
    are reported as warnings but the row is still imported without a category.

    With ``dry_run=true`` nothing is written: each row goes through the checks
    ``create_item`` makes (``validate_new_item``) instead of being created, and
    ``imported`` counts the rows that would import. The preview shows that
    report, so a row the import will refuse is flagged before Import, not
    after it (workflow review W43-5).

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    import csv
    import io

    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise CodedHTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file type. Please upload a CSV file.",
            error_code=ErrorCode.UPLD_TYPE_NOT_ALLOWED,
        )

    try:
        raw = await read_upload_limited(file, MAX_INVENTORY_CSV_BYTES)
        try:
            content = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            content = raw.decode("latin-1")
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="CSV file exceeds the 10MB limit.",
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Failed to read the uploaded file.",
        )
    # Parsed in memory and never stored, but a file entering the platform all
    # the same: scanned before it is parsed. Outside the try above, whose
    # catch-all would turn a malware refusal or a retryable scanner outage
    # into a generic 400.
    await reject_if_malicious(
        db, raw, upload_kind="inventory_import", detected_mime=None, user=current_user
    )

    reader = csv.DictReader(io.StringIO(content))
    if not reader.fieldnames:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="CSV file is empty or has no header row.",
        )

    header_map, name_col = _validate_csv_headers(list(reader.fieldnames))
    if not name_col:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="CSV must contain a 'Name' column.",
        )

    service = InventoryService(db)
    categories = await service.get_categories(
        organization_id=current_user.organization_id, active_only=True
    )
    cat_by_name: Dict[str, str] = {
        cat.name.strip().lower(): str(cat.id) for cat in categories
    }
    cat_by_id = {str(cat.id): cat for cat in categories}
    # A "Vendor" cell that names a vendor already on file is linked to it, so an
    # import lands in the same purchase history as items entered by hand. An
    # unrecognized name stays in the free-text column rather than silently
    # creating vendors nobody reviewed.
    #
    # Deactivated vendors are included deliberately. Deactivating one keeps
    # every existing link — purchase history for equipment still in service is
    # the reason the record exists — so an import naming one must link too.
    # Excluding them also left the warning below advising "add this vendor" for
    # a name that vendor creation rejects as an inactive duplicate: a dead end.
    vendors = await service.list_vendors(
        organization_id=current_user.organization_id, active_only=False
    )
    vendor_by_name: Dict[str, str] = {
        vendor.name.strip().lower(): str(vendor.id) for vendor in vendors
    }

    imported = 0
    failed = 0
    errors: List[Dict[str, Any]] = []
    warnings: List[str] = []
    # Names that matched no vendor, reported once at the end: a spreadsheet
    # with one misspelling usually carries it on every row, and a warning per
    # row would bury the others under the response cap.
    #
    # Keyed by the same case-folded value the matching uses, so "Gals", "gals"
    # and "GALS" collapse to one entry — they are one name to Attach, and
    # listing three would imply three pieces of work. The value keeps the first
    # spelling seen, so the reader sees a name as it appears in their file.
    unmatched_vendors: Dict[str, str] = {}

    rows = list(reader)
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="CSV file contains no data rows.",
        )

    # A dry run writes nothing, so a serial number or asset tag repeated within
    # the file never meets its first use in the database. The real import
    # refuses the repeat, because the earlier row has been created by then; the
    # dry run has to remember what the file already used to refuse it too.
    seen_in_file: Dict[str, int] = {}

    for row_num, row in enumerate(rows, start=2):
        item_data, category_name_raw, row_errors, fatal = _coerce_csv_row(row, row_num)
        errors.extend(row_errors)

        if fatal:
            failed += 1
            continue

        if not item_data.get("name"):
            errors.append(
                {"row": row_num, "error": "Missing required 'Name' column value"}
            )
            failed += 1
            continue

        cat_id = _resolve_category(category_name_raw, cat_by_name)
        if category_name_raw and not cat_id:
            warnings.append(
                f"Row {row_num}: Category '{category_name_raw}' "
                f"not found — item imported without category"
            )
        if cat_id:
            item_data["category_id"] = cat_id
            ignored = _item_type_ignored(row, cat_by_id.get(cat_id))
            if ignored:
                warnings.append(f"Row {row_num}: {ignored}")

        vendor_raw = (item_data.get("vendor") or "").strip()
        unmatched_key = ""
        if vendor_raw:
            vendor_id = vendor_by_name.get(vendor_raw.lower())
            if vendor_id:
                item_data["vendor_id"] = vendor_id
            else:
                unmatched_key = vendor_raw.lower()

        item_data.pop("barcode", None)

        # A stock list entering counts is a different contract from a single
        # catalog row created by hand: a pool line with no quantity is a
        # mis-parsed spreadsheet, not an out-of-stock item. `create_item` used
        # to enforce this for every caller and no longer does, so the rule
        # lives with the callers that want it — here and in
        # `create_items_bulk`, the two list-oriented paths.
        if is_pool_without_stock(item_data):
            errors.append(
                {
                    "row": row_num,
                    "error": "Pool items must have a quantity of 1 or more",
                }
            )
            failed += 1
            continue

        if dry_run:
            error = await service.validate_new_item(
                current_user.organization_id, item_data
            )
            if not error:
                error = _repeated_in_file(item_data, row_num, seen_in_file)
            if error:
                errors.append({"row": row_num, "error": error})
                failed += 1
            else:
                imported += 1
                if unmatched_key:
                    unmatched_vendors.setdefault(unmatched_key, vendor_raw)
            continue

        new_item, error = await service.create_item(
            organization_id=current_user.organization_id,
            item_data=item_data,
            created_by=current_user.id,
        )

        if error:
            # create_item's catch-all returns str(e): a value past a column's
            # length reaches here as the driver's DataError, SQL included.
            errors.append({"row": row_num, "error": sanitize_error_message(error)})
            failed += 1
        else:
            imported += 1
            # Recorded only now. Rows the CSV parse accepted are still
            # rejected after it — a duplicate serial by create_item, a pool
            # item with no quantity by the check just above — and a name
            # banked before that is known would send the reader to Attach for
            # rows that were never written.
            if unmatched_key:
                unmatched_vendors.setdefault(unmatched_key, vendor_raw)

    if imported > 0 and not dry_run:
        await log_audit_event(
            db=db,
            event_type="inventory_items_imported",
            event_category="inventory",
            severity="info",
            event_data={
                "imported": imported,
                "failed": failed,
                "total_rows": len(rows),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await _publish_inventory_event(
            str(current_user.organization_id),
            "items_imported",
            {"count": imported},
        )

    # Say so at import time. These rows keep the typed-in name and no vendor
    # link, which is a silent way to refill the very list the vendor cleanup
    # screen exists to drain — one misspelled column in a 200-row sheet used
    # to import clean and surface weeks later as 200 unlinked rows.
    if unmatched_vendors:
        # Sorted by the fold key so ordering does not depend on which spelling
        # the file happened to use first; displayed as that spelling.
        shown = [unmatched_vendors[key] for key in sorted(unmatched_vendors)]
        listed = ", ".join(f'"{name}"' for name in shown[:10])
        if len(shown) > 10:
            listed += f", and {len(shown) - 10} more"
        # Leads the list rather than trailing it: warnings are truncated at 50
        # below, and a sheet messy enough to fill that quota is exactly the one
        # whose vendor names need reporting.
        warnings.insert(
            0,
            f"{counted(len(shown), 'vendor name')} did not match a vendor on file and "
            f"{'was' if len(shown) == 1 else 'were'} left as free text: {listed}. Add them on the Vendors screen, "
            f"or use Attach there to link every row already carrying the name.",
        )

    return {
        "imported": imported,
        "failed": failed,
        "total_rows": len(rows),
        "errors": errors[:50],
        "warnings": warnings[:50],
        "dry_run": dry_run,
    }


# =====================================================================
# Pinned shortlist
#
# Registered ahead of /items/{item_id} so "pins" is matched as a literal
# segment rather than swallowed as an item id.
# =====================================================================


@router.get("/items/pins", response_model=List[InventoryItemPinResponse])
async def list_item_pins(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """The calling member's pinned items, front of the list first."""
    service = InventoryService(db)
    return await service.list_pins(current_user.organization_id, current_user.id)


@router.put("/items/pins/order", response_model=List[InventoryItemPinResponse])
async def reorder_item_pins(
    data: ItemPinReorder,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """Rewrite the order of the calling member's pinned items."""
    service = InventoryService(db)
    try:
        return await service.reorder_pins(
            current_user.organization_id, current_user.id, data.ordered_item_ids
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))


@router.post(
    "/items/{item_id}/pin",
    response_model=InventoryItemPinResponse,
    status_code=status.HTTP_201_CREATED,
)
async def pin_item(
    item_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """Add an item to the calling member's shortlist, at the end of it."""
    service = InventoryService(db)
    try:
        return await service.pin_item(
            current_user.organization_id, current_user.id, item_id
        )
    except ValueError as e:
        # "Item not found" is the cross-tenant case as well as the missing-row
        # case, and deliberately reads the same either way: a 404 that only
        # appears for ids in another organization confirms those ids exist.
        message = str(e)
        status_code = 404 if message == "Item not found" else 400
        raise HTTPException(status_code=status_code, detail=safe_error_detail(e))


@router.delete("/items/{item_id}/pin", status_code=status.HTTP_200_OK)
async def unpin_item(
    item_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """Remove an item from the calling member's shortlist."""
    service = InventoryService(db)
    removed = await service.unpin_item(
        current_user.organization_id, current_user.id, item_id
    )
    if not removed:
        raise HTTPException(status_code=404, detail="Item is not pinned")
    return {"ok": True}


@router.get("/items/{item_id}", response_model=InventoryItemResponse)
async def get_item(
    item_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Get a specific item by ID with full details

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    item = await service.get_item_by_id(
        item_id=item_id,
        organization_id=current_user.organization_id,
        attach_lot_stock=True,
    )

    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Item not found",
        )

    payload = _item_response(item)
    if item.assigned_to_user:
        # The detail page's Assignment card prints who holds the item; without
        # a name it showed the raw user id.
        payload.assigned_to_name = item.assigned_to_user.display_name
    is_quartermaster = _is_quartermaster(current_user)
    if is_quartermaster and item.label_printed_by:
        # Org-scoped like every by-id read, though the id came from our row.
        printer = await db.scalar(
            select(User).where(
                User.id == str(item.label_printed_by),
                User.organization_id == str(current_user.organization_id),
            )
        )
        payload.label_printed_by_name = printer.display_name if printer else None
    return _redact_holder(payload, current_user, is_quartermaster)


@router.get("/items/{item_id}/history")
async def get_item_history(
    item_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Get unified activity history for an item.

    Returns a chronologically sorted list of all assignments, checkouts,
    pool issuances, and maintenance events.

    Gated on inventory.manage: the history is an item's chain of custody,
    naming every member who has held it, which the baseline member-level
    inventory.view must not open up.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)

    # Verify item exists and belongs to user's org
    item = await service.get_item_by_id(
        item_id=item_id,
        organization_id=current_user.organization_id,
    )
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Item not found",
        )

    events = await service.get_item_history(
        item_id=item_id,
        organization_id=current_user.organization_id,
    )
    return {"events": events}


@router.patch("/items/{item_id}", response_model=InventoryItemResponse)
async def update_item(
    item_id: UUID,
    update_data: InventoryItemUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Update an inventory item

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    updated_item, error = await service.update_item(
        item_id=item_id,
        organization_id=current_user.organization_id,
        update_data=update_data.model_dump(exclude_unset=True),
        updated_by=str(current_user.id),
    )

    if error or updated_item is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or ""),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_item_updated",
        event_category="inventory",
        severity="info",
        event_data={
            "item_id": str(item_id),
            "fields_updated": list(
                update_data.model_dump(
                    exclude_unset=True, exclude={"expected_quantity"}
                ).keys()
            ),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "item_updated",
        {"item_id": str(item_id)},
    )

    return _item_response(updated_item)


@router.post("/items/{item_id}/retire", status_code=status.HTTP_200_OK)
async def retire_item(
    item_id: UUID,
    retire_data: ItemRetireRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Retire an item (soft delete)

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    success, error = await service.retire_item(
        item_id=item_id,
        organization_id=current_user.organization_id,
        notes=retire_data.notes,
        retired_by=current_user.id,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_item_deleted",
        event_category="inventory",
        severity="info",
        event_data={
            "item_id": str(item_id),
            "action": "retired",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "item_retired",
        {"item_id": str(item_id)},
    )

    return {"message": "Item retired successfully"}


# ============================================
# Assignment Endpoints
# ============================================


@router.post("/items/{item_id}/assign", response_model=ItemAssignmentResponse)
async def assign_item(
    item_id: UUID,
    assignment_data: ItemAssignmentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Assign an item to a user

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    # The body repeats the item id the URL already names. Acting on the body's
    # while ignoring the URL's let POST /items/A/assign hand item B to a member.
    if assignment_data.item_id != item_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="item_id in the request body does not match the item in the URL",
        )

    service = InventoryService(db)

    # Convert assignment_type string to enum
    try:
        assignment_type = AssignmentType(assignment_data.assignment_type)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid assignment type: '{assignment_data.assignment_type}'",
        )

    assignment, error = await service.assign_item_to_user(
        item_id=assignment_data.item_id,
        user_id=assignment_data.user_id,
        organization_id=current_user.organization_id,
        assigned_by=current_user.id,
        assignment_type=assignment_type,
        reason=assignment_data.assignment_reason,
        expected_return_date=assignment_data.expected_return_date,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_item_assigned",
        event_category="inventory",
        severity="info",
        event_data={
            "item_id": str(assignment_data.item_id),
            "user_id": str(assignment_data.user_id),
            "assignment_type": assignment_data.assignment_type,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "item_assigned",
        {
            "item_id": str(assignment_data.item_id),
            "user_id": str(assignment_data.user_id),
        },
    )

    return assignment


@router.post("/items/{item_id}/unassign", status_code=status.HTTP_200_OK)
async def unassign_item(
    item_id: UUID,
    unassign_data: UnassignItemRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Unassign an item from its current user

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)

    return_condition = None
    if unassign_data.return_condition:
        try:
            return_condition = ItemCondition(unassign_data.return_condition)
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid return condition: '{unassign_data.return_condition}'",
            )

    success, error = await service.unassign_item(
        item_id=item_id,
        organization_id=current_user.organization_id,
        returned_by=current_user.id,
        return_condition=return_condition,
        return_notes=unassign_data.return_notes,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_item_unassigned",
        event_category="inventory",
        severity="info",
        event_data={"item_id": str(item_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "item_unassigned",
        {"item_id": str(item_id)},
    )

    return {"message": "Item unassigned successfully"}


@router.get("/users/{user_id}/assignments", response_model=list[ItemAssignmentResponse])
async def get_user_assignments(
    user_id: UUID,
    active_only: bool = True,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get all assignments for a user

    Members can view their own assignments. Quartermasters
    (inventory.manage) can view any member's.

    **Authentication required**
    """
    _require_self_or_quartermaster(user_id, current_user)

    service = InventoryService(db)
    assignments = await service.get_user_assignments(
        user_id=user_id,
        organization_id=current_user.organization_id,
        active_only=active_only,
        skip=skip,
        limit=limit,
    )
    return assignments


# ============================================
# Pool Item Issuance Endpoints
# ============================================


@router.post(
    "/items/{item_id}/issue",
    response_model=ItemIssuanceResponse,
    status_code=status.HTTP_201_CREATED,
)
async def issue_from_pool(
    item_id: UUID,
    issuance_data: ItemIssuanceCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Issue units from a pool-tracked item to a member.

    Decrements the item's on-hand quantity and creates an issuance record.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    issuance, error = await service.issue_from_pool(
        item_id=item_id,
        user_id=issuance_data.user_id,
        organization_id=current_user.organization_id,
        issued_by=current_user.id,
        quantity=issuance_data.quantity,
        reason=issuance_data.issue_reason,
        override_allowance=issuance_data.override_allowance,
        idempotency_key=issuance_data.idempotency_key,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error),
        )

    if service.repeated_request:
        return issuance

    await log_audit_event(
        db=db,
        event_type="inventory_pool_issued",
        event_category="inventory",
        severity="info",
        event_data={
            "item_id": str(item_id),
            "user_id": str(issuance_data.user_id),
            "quantity": issuance_data.quantity,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "pool_issued",
        {"item_id": str(item_id), "user_id": str(issuance_data.user_id)},
    )

    return issuance


@router.post("/issuances/{issuance_id}/return", status_code=status.HTTP_200_OK)
async def return_to_pool(
    issuance_id: UUID,
    return_data: ItemIssuanceReturnRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Return issued units back to the pool.

    Increments the item's on-hand quantity and closes the issuance record.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    return_condition = None
    if return_data.return_condition:
        try:
            return_condition = ItemCondition(return_data.return_condition)
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid return condition: '{return_data.return_condition}'",
            )

    service = InventoryService(db)
    success, error = await service.return_to_pool(
        issuance_id=issuance_id,
        organization_id=current_user.organization_id,
        returned_by=current_user.id,
        return_condition=return_condition,
        return_notes=return_data.return_notes,
        quantity_returned=return_data.quantity_returned,
        idempotency_key=return_data.idempotency_key,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error),
        )

    if service.repeated_request:
        return {"message": "Items returned to pool successfully"}

    await log_audit_event(
        db=db,
        event_type="inventory_pool_returned",
        event_category="inventory",
        severity="info",
        event_data={"issuance_id": str(issuance_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "pool_returned",
        {"issuance_id": str(issuance_id)},
    )

    return {"message": "Items returned to pool successfully"}


@router.get("/items/{item_id}/issuances", response_model=list[ItemIssuanceResponse])
async def get_item_issuances(
    item_id: UUID,
    active_only: bool = True,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Get issuance records for a pool item (who has been issued units).

    Gated on inventory.manage: the records name the members holding units,
    which the baseline member-level inventory.view must not open up.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    issuances = await service.get_item_issuances(
        item_id=item_id,
        organization_id=current_user.organization_id,
        active_only=active_only,
        skip=skip,
        limit=limit,
    )
    return issuances


@router.get("/users/{user_id}/issuances", response_model=list[ItemIssuanceResponse])
async def get_user_issuances(
    user_id: UUID,
    active_only: bool = True,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get all pool items issued to a specific user.

    Members can view their own issuances. Quartermasters
    (inventory.manage) can view any member's.

    **Authentication required**
    """
    _require_self_or_quartermaster(user_id, current_user)

    service = InventoryService(db)
    issuances = await service.get_user_issuances(
        user_id=user_id,
        organization_id=current_user.organization_id,
        active_only=active_only,
        skip=skip,
        limit=limit,
    )
    return issuances


# ============================================
# Check-Out/Check-In Endpoints
# ============================================


@router.post(
    "/checkout",
    response_model=CheckOutRecordResponse,
    status_code=status.HTTP_201_CREATED,
)
async def checkout_item(
    checkout_data: CheckOutCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Check out an item to a user

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    checkout, error = await service.checkout_item(
        item_id=checkout_data.item_id,
        user_id=checkout_data.user_id,
        organization_id=current_user.organization_id,
        checked_out_by=current_user.id,
        expected_return_at=checkout_data.expected_return_at,
        reason=checkout_data.checkout_reason,
    )

    if error or checkout is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or ""),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_item_checked_out",
        event_category="inventory",
        severity="info",
        event_data={
            "item_id": str(checkout_data.item_id),
            "user_id": str(checkout_data.user_id),
            "checkout_id": str(checkout.id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "item_checked_out",
        {"item_id": str(checkout_data.item_id), "user_id": str(checkout_data.user_id)},
    )

    return checkout


@router.post("/checkout/{checkout_id}/checkin", status_code=status.HTTP_200_OK)
async def checkin_item(
    checkout_id: UUID,
    checkin_data: CheckInRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Check in an item

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)

    try:
        return_condition = ItemCondition(checkin_data.return_condition)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid return condition: '{checkin_data.return_condition}'",
        )

    success, error = await service.checkin_item(
        checkout_id=checkout_id,
        organization_id=current_user.organization_id,
        checked_in_by=current_user.id,
        return_condition=return_condition,
        damage_notes=checkin_data.damage_notes,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_item_checked_in",
        event_category="inventory",
        severity="info",
        event_data={"checkout_id": str(checkout_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "item_checked_in",
        {"checkout_id": str(checkout_id)},
    )

    return {"message": "Item checked in successfully"}


@router.patch("/checkout/{checkout_id}/extend", status_code=status.HTTP_200_OK)
async def extend_checkout(
    checkout_id: UUID,
    extend_data: CheckoutExtendRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Extend a checkout's expected return date.

    Members can extend their own checkouts.
    Quartermasters (inventory.manage) can extend any checkout in their org.

    **Authentication required**
    """
    result = await db.execute(
        select(CheckOutRecord).where(
            CheckOutRecord.id == str(checkout_id),
            CheckOutRecord.organization_id == str(current_user.organization_id),
        )
    )
    checkout = result.scalar_one_or_none()

    if not checkout:
        raise HTTPException(status_code=404, detail="Checkout not found")

    if checkout.is_returned:
        raise HTTPException(status_code=400, detail="Cannot extend a returned checkout")

    # Authorization: own checkout or inventory.manage. Use the shared permission
    # resolver so rank-default permissions (and wildcards) are honored, matching
    # the rest of this module — a hand-rolled scan of role.permissions misses
    # permissions granted via the member's rank.
    is_own = str(checkout.user_id) == str(current_user.id)
    can_manage = _has_permission(
        "inventory.manage", _collect_user_permissions(current_user)
    )
    if not is_own and not can_manage:
        raise HTTPException(
            status_code=403, detail="Not authorized to extend this checkout"
        )

    checkout.expected_return_at = extend_data.expected_return_at
    # The new date is in the future, so the daily task's flag no longer holds.
    checkout.is_overdue = False
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="inventory_checkout_extended",
        event_category="inventory",
        severity="info",
        event_data={
            "checkout_id": str(checkout_id),
            "new_return_date": extend_data.expected_return_at.isoformat(),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "checkout_extended",
        {"checkout_id": str(checkout_id)},
    )

    return {
        "message": "Checkout extended successfully",
        "expected_return_at": extend_data.expected_return_at.isoformat(),
    }


def _build_checkout_response(record: CheckOutRecord) -> dict:
    """Build the standard dict response for a CheckOutRecord."""
    return {
        "checkout_id": record.id,
        "item_id": record.item_id,
        "item_name": record.item.name if record.item else "Unknown",
        "user_id": record.user_id,
        "user_name": record.user.display_name if record.user else "Unknown",
        "checked_out_at": (
            record.checked_out_at.isoformat() if record.checked_out_at else None
        ),
        "expected_return_at": (
            record.expected_return_at.isoformat() if record.expected_return_at else None
        ),
        # Derived rather than read off the stored column; see
        # InventoryService.checkout_is_overdue.
        "is_overdue": InventoryService.checkout_is_overdue(record),
        "checkout_reason": record.checkout_reason,
    }


@router.get("/checkout/active")
async def get_active_checkouts(
    user_id: UUID | None = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Get all active (not returned) checkouts

    Gated on inventory.manage: each record names the member holding the item,
    and the user_id filter would otherwise single a colleague out. A member
    reads their own outstanding items from /users/{id}/inventory.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    checkouts = await service.get_active_checkouts(
        organization_id=current_user.organization_id,
        user_id=user_id,
        skip=skip,
        limit=limit,
    )
    return {
        "checkouts": [_build_checkout_response(c) for c in checkouts],
        "total": await service.count_checkouts(current_user.organization_id, user_id),
        "skip": skip,
        "limit": limit,
    }


@router.get("/checkout/overdue")
async def get_overdue_checkouts(
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Get all overdue checkouts

    Gated on inventory.manage: the list names members and what they are late
    returning, which the baseline member-level inventory.view must not open up.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    checkouts = await service.get_overdue_checkouts(
        organization_id=current_user.organization_id,
        skip=skip,
        limit=limit,
    )
    return {
        "checkouts": [_build_checkout_response(c) for c in checkouts],
        "total": await service.count_checkouts(
            current_user.organization_id, overdue_only=True
        ),
        "skip": skip,
        "limit": limit,
    }


# ============================================
# Maintenance Endpoints
# ============================================


@router.post(
    "/maintenance",
    response_model=MaintenanceRecordResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_maintenance_record(
    maintenance_data: MaintenanceRecordCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create a maintenance record

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    maintenance, error = await service.create_maintenance_record(
        item_id=maintenance_data.item_id,
        organization_id=current_user.organization_id,
        maintenance_data=maintenance_data.model_dump(
            exclude={"item_id"}, exclude_unset=True
        ),
        created_by=current_user.id,
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_maintenance_created",
        event_category="inventory",
        severity="info",
        event_data={
            "item_id": str(maintenance_data.item_id),
            "maintenance_type": maintenance_data.maintenance_type,
            "is_completed": maintenance_data.is_completed,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return maintenance


@router.patch(
    "/items/{item_id}/maintenance/{record_id}", response_model=MaintenanceRecordResponse
)
async def update_maintenance_record(
    item_id: UUID,
    record_id: UUID,
    update_data: MaintenanceRecordUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Update a maintenance record

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    updated_record, error = await service.update_maintenance_record(
        record_id=record_id,
        item_id=item_id,
        organization_id=current_user.organization_id,
        update_data=update_data.model_dump(exclude_unset=True),
    )

    if error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_maintenance_updated",
        event_category="inventory",
        severity="info",
        event_data={
            "item_id": str(item_id),
            "record_id": str(record_id),
            "fields_updated": list(update_data.model_dump(exclude_unset=True).keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return updated_record


@router.get(
    "/items/{item_id}/maintenance", response_model=list[MaintenanceRecordResponse]
)
async def get_item_maintenance_history(
    item_id: UUID,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    open_only: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Get maintenance history for an item

    ``open_only=true`` returns only records not yet completed, oldest first.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    maintenance_records = await service.get_item_maintenance_history(
        item_id=item_id,
        organization_id=current_user.organization_id,
        skip=skip,
        limit=limit,
        open_only=open_only,
    )
    responses = []
    for record in maintenance_records:
        payload = MaintenanceRecordResponse.model_validate(record)
        if record.technician:
            payload.performed_by_name = record.technician.display_name
        responses.append(payload)
    return responses


def _hidden_item_types(user: User) -> Iterable[ItemType]:
    """The item types a gear list leaves out for this caller."""
    if user_has_permission(user, "inventory.view_medical"):
        return ()
    return MEDICAL_ITEM_TYPES


@router.get("/maintenance/due", response_model=list[InventoryItemResponse])
async def get_maintenance_due(
    days_ahead: int = Query(30, ge=1, le=365),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Get items with maintenance due within specified days

    Medical items are listed only for a holder of inventory.view_medical.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    items = await service.get_maintenance_due(
        organization_id=current_user.organization_id,
        days_ahead=days_ahead,
        exclude_item_types=_hidden_item_types(current_user),
    )
    return [_catalog_item(item, current_user) for item in items]


@router.get("/maintenance/never-inspected", response_model=list[InventoryItemResponse])
async def get_never_inspected(
    limit: int = Query(200, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Get active items that need inspecting and have never been inspected

    Medical items are listed only for a holder of inventory.view_medical.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    items = await service.get_never_inspected(
        organization_id=current_user.organization_id,
        limit=limit,
        exclude_item_types=_hidden_item_types(current_user),
    )
    return [_catalog_item(item, current_user) for item in items]


# ============================================
# Reporting & Analytics Endpoints
# ============================================


@router.get("/summary", response_model=InventorySummary)
async def get_inventory_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Get inventory summary statistics.

    Admins (inventory.manage or settings.manage) see org-wide totals, with
    medical stock counted only for a holder of inventory.view_medical.
    Regular users see only their personally checked-out and assigned items.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)

    user_perms = _collect_user_permissions(current_user)
    is_admin = _has_permission("inventory.manage", user_perms) or _has_permission(
        "settings.manage", user_perms
    )

    if is_admin:
        summary = await service.get_inventory_summary(
            organization_id=current_user.organization_id,
            exclude_item_types=(
                None
                if user_has_permission(current_user, "inventory.view_medical")
                else MEDICAL_ITEM_TYPES
            ),
        )
    else:
        summary = await service.get_user_inventory_summary(
            organization_id=current_user.organization_id,
            user_id=str(current_user.id),
        )
    return summary


@router.get("/summary/by-location", response_model=list[LocationInventorySummary])
async def get_summary_by_location(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Get inventory summary grouped by location.

    Only admins (inventory.manage or settings.manage) see the department's
    per-location totals. Regular users receive an empty list — matching
    `/summary`, which returns a member their own holdings, and `/low-stock`,
    which returns them nothing. This endpoint was the one of the three that
    never branched, so a member's inventory page reported their own three items
    in its header and the department's entire stock and valuation in the panel
    directly beneath it.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    user_perms = _collect_user_permissions(current_user)
    is_admin = _has_permission("inventory.manage", user_perms) or _has_permission(
        "settings.manage", user_perms
    )

    if not is_admin:
        return []

    service = InventoryService(db)
    return await service.get_summary_by_location(
        organization_id=current_user.organization_id,
        # The same carve-out GET /items applies. This panel sits above that
        # listing and each card filters it, so counting a domain the listing
        # drops produces a card whose rows the page cannot show.
        exclude_item_types=MEDICAL_ITEM_TYPES,
    )


@router.get("/low-stock", response_model=list[LowStockItem])
async def get_low_stock_alerts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Get categories with low stock alerts.

    Only admins (inventory.manage or settings.manage) see low-stock alerts.
    Regular users receive an empty list.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    user_perms = _collect_user_permissions(current_user)
    is_admin = _has_permission("inventory.manage", user_perms) or _has_permission(
        "settings.manage", user_perms
    )

    if not is_admin:
        return []

    service = InventoryService(db)
    # Medical supplies are named only to a holder of the medical permission, the
    # way every other inventory list treats them.
    low_stock = await service.get_low_stock_items(
        organization_id=current_user.organization_id,
        exclude_item_types=(
            None
            if _has_permission("inventory.view_medical", user_perms)
            else MEDICAL_ITEM_TYPES
        ),
    )
    return low_stock


@router.get("/members-summary", response_model=MembersInventoryListResponse)
async def get_members_inventory_summary(
    search: str | None = Query(
        None, description="Search by name, username, or membership number"
    ),
    include_user_id: str | None = Query(
        None,
        alias="userId",
        description=(
            "Keep this member in the result whatever their status, so a link "
            "naming a departed member's outstanding gear resolves"
        ),
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    List all active members with their inventory item counts.

    Returns permanent assignment, checkout, issuance, and overdue counts
    for every member. Used by the Quartermaster's Members tab. Gated on
    inventory.manage: the roster names who holds which gear, which the
    baseline member-level inventory.view must not open up.

    ``userId`` additionally keeps that one member in the result even if they
    are no longer active — a departure clearance exists precisely because
    somebody left, and the active-only default hid the member the clearance
    queue links to. The filter is still org-scoped, so naming another
    department's member returns nothing rather than their gear.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    members = await service.get_members_inventory_summary(
        organization_id=current_user.organization_id,
        search=search,
        include_user_id=include_user_id,
    )
    return MembersInventoryListResponse(members=members, total=len(members))


# ============================================
# Impact Planner Endpoints
# ============================================


@router.get("/impact-planner/options", response_model=ImpactPlannerOptionsResponse)
async def get_impact_planner_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Get the filter options for the inventory impact planner.

    Returns the distinct ranks, stations, positions, member statuses,
    membership types, inventory categories, and garment size fields that can
    be used to scope an impact analysis.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    return await service.get_impact_planner_options(
        organization_id=current_user.organization_id,
    )


@router.get("/impact-planner/plans", response_model=list[ImpactPlanResponse])
async def list_impact_plans(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    List saved impact-planner scenarios.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    return await service.list_impact_plans(current_user.organization_id)


@router.post(
    "/impact-planner/plans",
    response_model=ImpactPlanResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_impact_plan(
    payload: ImpactPlanCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Save an impact-planner scenario (its filter set) for later re-use.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    data = {
        "name": payload.name,
        "description": payload.description,
        "filters": payload.filters.model_dump(mode="json"),
    }
    plan = await service.create_impact_plan(
        organization_id=current_user.organization_id,
        data=data,
        created_by=current_user.id,
    )
    await db.commit()
    return plan


@router.patch("/impact-planner/plans/{plan_id}", response_model=ImpactPlanResponse)
async def update_impact_plan(
    plan_id: UUID,
    payload: ImpactPlanUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Update a saved impact-planner scenario.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    data = payload.model_dump(exclude_unset=True)
    if "filters" in data and payload.filters is not None:
        data["filters"] = payload.filters.model_dump(mode="json")
    try:
        plan, error = await service.update_impact_plan(
            plan_id=plan_id,
            organization_id=current_user.organization_id,
            data=data,
        )
    except ValueError as e:
        # A null on a required field (name) is refused, not dropped (INV2-46).
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if error:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=error)
    await db.commit()
    return plan


@router.delete(
    "/impact-planner/plans/{plan_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_impact_plan(
    plan_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Delete a saved impact-planner scenario.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    deleted = await service.delete_impact_plan(plan_id, current_user.organization_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Impact plan not found"
        )
    await db.commit()


@router.post("/impact-planner", response_model=ImpactPlannerResponse)
async def analyze_inventory_impact(
    payload: ImpactPlannerRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Analyze how many members a prospective new issue would impact.

    Given a set of member filters (rank, station, status, membership type,
    position) the planner returns the matching members, the size each needs
    (when a size field is chosen), whether they already hold a comparable
    item (when a related category is chosen), and a per-size breakdown for
    purchase planning.

    Member contact details honour the organization's contact-visibility
    settings (the same toggles used by the member list).

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    contact_visibility = await _planner_contact_visibility(
        db, current_user.organization_id
    )

    service = InventoryService(db)
    try:
        return await service.analyze_impact(
            organization_id=current_user.organization_id,
            filters=payload.model_dump(),
            contact_visibility=contact_visibility,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post(
    "/impact-planner/reorder",
    response_model=ImpactPlannerReorderResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_reorder_from_impact_plan(
    payload: ImpactPlannerReorderRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create reorder requests from an impact plan's per-size shortfall.

    Re-runs the analysis server-side and creates one pending reorder request
    per size that has a shortfall, scoped to the plan's stock category. The
    request must include a size field and a stock category.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    reorder_meta = {
        "vendor": payload.vendor,
        "vendor_id": payload.vendor_id,
        "urgency": payload.urgency,
        "notes": payload.notes,
    }
    filters = payload.model_dump(exclude={"vendor", "vendor_id", "urgency", "notes"})
    try:
        result = await service.create_reorder_from_plan(
            organization_id=current_user.organization_id,
            filters=filters,
            reorder_meta=reorder_meta,
            requested_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )

    await db.commit()

    await log_audit_event(
        db=db,
        event_type="reorder_requests_created_from_plan",
        event_category="inventory",
        severity="info",
        event_data={
            "resource_type": "reorder_request",
            "created_count": result["created_count"],
            "total_quantity": result["total_quantity"],
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    return result


@router.post("/impact-planner/issue", response_model=ImpactPlannerIssueResponse)
async def bulk_issue_from_impact_plan(
    payload: ImpactPlannerIssueRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Bulk-issue on-hand pool stock to the members a plan says still need it.

    One unit of a matching-size pool item from the stock category is issued
    to each targeted member; members with no size on file, no matching stock,
    or a blocked issuance are skipped and reported. Requires a size field and
    a stock category.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    filters = payload.model_dump(exclude={"reason"})
    try:
        result = await service.bulk_issue_from_plan(
            organization_id=current_user.organization_id,
            filters=filters,
            issued_by=current_user.id,
            reason=payload.reason,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )

    await db.commit()

    await log_audit_event(
        db=db,
        event_type="inventory_bulk_issued_from_plan",
        event_category="inventory",
        severity="info",
        event_data={
            "resource_type": "item_issuance",
            "issued_count": result["issued_count"],
            "skipped_count": result["skipped_count"],
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    # Notify live inventory views (member/items pages) that stock moved,
    # matching the single pool-issue endpoint.
    if result["issued_count"] > 0:
        await _publish_inventory_event(
            str(current_user.organization_id),
            "bulk_issued_from_plan",
            {"issued_count": result["issued_count"]},
        )

    return result


@router.post(
    "/impact-planner/request-sizes",
    response_model=ImpactPlannerRequestSizesResponse,
)
async def request_member_sizes(
    payload: ImpactPlannerRequest,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Ask members with no size on file to submit their equipment sizes.

    Sends an email and an in-app notification to each member who needs the
    item but has no size on record, so the next plan run can size and cost
    them. A member asked in the last week is not asked again. Requires a size
    field.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    try:
        result = await service.request_member_sizes(
            organization_id=current_user.organization_id,
            filters=payload.model_dump(),
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )

    await db.commit()

    await log_audit_event(
        db=db,
        event_type="inventory_size_request_sent",
        event_category="inventory",
        severity="info",
        event_data={
            "resource_type": "notification",
            "notified_count": result["notified_count"],
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )
    background_tasks.add_task(
        send_size_request_emails,
        str(current_user.organization_id),
        [str(member["user_id"]) for member in result["members"]],
        result["subject"],
        result["message"],
    )

    return result


@router.post("/impact-planner/pdf")
async def export_impact_plan_pdf(
    payload: ImpactPlannerRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
    at_station: AtStation = False,
):
    """
    Export the impact plan as a print-ready PDF for procurement.

    Member contact details honour the organization's contact-visibility
    settings (the same toggles used by the member list).

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    from fastapi.responses import StreamingResponse

    contact_visibility = (
        {}
        if at_station
        else await _planner_contact_visibility(db, current_user.organization_id)
    )

    service = InventoryService(db)
    report_number = await report_number_for(db, current_user.organization_id)
    try:
        pdf_buf = await service.generate_impact_plan_pdf(
            organization_id=current_user.organization_id,
            filters=payload.model_dump(),
            contact_visibility=contact_visibility,
            report_number=report_number,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )

    # The plan lists members with their contact details, so the export is
    # recorded like any other disclosure of member data.
    await log_audit_event(
        db=db,
        event_type="inventory_impact_plan_exported",
        event_category="inventory",
        severity="info",
        # The number is printed on every page, so a page traces back here.
        event_data={"format": "pdf", "report_number": report_number},
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    headers = {"Content-Disposition": 'attachment; filename="impact-plan.pdf"'}
    return StreamingResponse(pdf_buf, media_type="application/pdf", headers=headers)


@router.get("/users/{user_id}/inventory", response_model=UserInventoryResponse)
async def get_user_inventory(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get user's complete inventory (for dashboard)

    Users can view their own inventory.
    Quartermasters (inventory.manage) can view any user's inventory.

    **Authentication required**
    """
    _require_self_or_quartermaster(user_id, current_user)

    service = InventoryService(db)
    inventory = await service.get_user_inventory(
        user_id=user_id,
        organization_id=current_user.organization_id,
    )
    return inventory


# ============================================
# Barcode Scan & Quick-Action Endpoints
# ============================================


@router.get("/lookup", response_model=ScanLookupListResponse)
async def lookup_item_by_code(
    code: str = Query(
        ...,
        min_length=1,
        max_length=255,
        description="Barcode, serial number, asset tag, or item name",
    ),
    limit: int = Query(20, ge=1, le=50, description="Maximum results to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Search inventory items by barcode, serial number, asset tag, or name.

    ``storage_areas`` lists active storage areas whose label barcode is exactly
    the code, so a scanned shelf label resolves to its shelf.

    Supports partial matching — type part of a barcode, serial number,
    asset tag, or item name to see all matching items. Searches barcode
    first, then serial number, then asset tag, then name.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    matches = await service.search_by_code(
        code=code,
        organization_id=current_user.organization_id,
        limit=limit,
    )

    can_see_holders = _is_quartermaster(current_user)
    results = [
        ScanLookupResponse(
            item=_redact_holder(_item_response(item), current_user, can_see_holders),
            matched_field=matched_field,
            matched_value=matched_value,
        )
        for item, matched_field, matched_value in matches
    ]
    areas = await service.find_storage_areas_by_code(
        code=code, organization_id=current_user.organization_id
    )

    return ScanLookupListResponse(
        results=results,
        total=len(results),
        storage_areas=[StorageAreaScanHit.model_validate(area) for area in areas],
    )


@router.post("/distribute-items", response_model=DistributeItemsResponse)
async def distribute_items_endpoint(
    request: DistributeItemsRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Distribute multiple scanned items to a member in one operation.

    The quartermaster scans multiple barcodes, building a list, then submits
    the distribution. Each item is processed based on its tracking type and
    explicit requested operation:
    - **Individual + available** → ongoing assignment or temporary loan
    - **Pool item** → units issued from the pool
    - Items that are already assigned or unavailable will fail individually

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    result = await service.distribute_items(
        user_id=request.user_id,
        organization_id=current_user.organization_id,
        performed_by=current_user.id,
        items=[item.model_dump() for item in request.items],
        reason=request.reason,
        idempotency_key=request.idempotency_key,
    )

    if result["successful"] > 0:
        await log_audit_event(
            db=db,
            event_type="inventory_distribute_items",
            event_category="inventory",
            severity="info",
            event_data={
                "user_id": str(request.user_id),
                "total_scanned": result["total_scanned"],
                "successful": result["successful"],
                "failed": result["failed"],
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        await _publish_inventory_event(
            str(current_user.organization_id),
            "distribute_items",
            {"user_id": str(request.user_id), "successful": result["successful"]},
        )

    return result


@router.post("/transfer", response_model=InventoryTransferResponse)
async def transfer_inventory_item(
    request: InventoryTransferRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Explicitly transfer custody; stale confirmations fail rather than overwrite.

    An item returned poor or damaged is quarantined instead of handed on: the
    response says ``quarantined`` and carries no ``new_record_id``.
    """
    service = InventoryService(db)
    result, error = await service.transfer_item_holding(
        **request.model_dump(),
        organization_id=current_user.organization_id,
        performed_by=current_user.id,
    )
    if error:
        # The service's catch-all returns str(exc), which can carry SQL.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=sanitize_error_message(error),
        )
    return result


@router.post("/batch-return", response_model=BatchReturnResponse)
async def batch_return_items(
    request: BatchReturnRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Return multiple scanned items from a member in one operation.

    The quartermaster scans each item the member is turning in, building
    a list, then submits the batch. Each item is matched to its current
    assignment, checkout, or pool issuance and the appropriate return
    operation is performed.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    result = await service.batch_return(
        user_id=request.user_id,
        organization_id=current_user.organization_id,
        performed_by=current_user.id,
        items=[item.model_dump() for item in request.items],
        notes=request.notes,
        idempotency_key=request.idempotency_key,
    )

    if result["successful"] > 0:
        await log_audit_event(
            db=db,
            event_type="inventory_batch_return",
            event_category="inventory",
            severity="info",
            event_data={
                "user_id": str(request.user_id),
                "total_scanned": result["total_scanned"],
                "successful": result["successful"],
                "failed": result["failed"],
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

        await _publish_inventory_event(
            str(current_user.organization_id),
            "batch_return",
            {"user_id": str(request.user_id), "successful": result["successful"]},
        )

    return result


# ============================================
# Barcode Label Generation
# ============================================


@router.get("/labels/formats")
async def get_label_formats(
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Return available label format presets for barcode label printing.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    formats = []
    for key, fmt in label_renderer.LABEL_FORMATS.items():
        entry = {
            "id": key,
            "description": fmt["description"],
            "type": fmt["type"],
            "auto_rotate": fmt.get("auto_rotate", False),
        }
        if fmt["type"] == "thermal":
            entry["width"] = fmt["width"]
            entry["height"] = fmt["height"]
        formats.append(entry)
    formats.append(
        {
            "id": "custom",
            "description": "Custom label size (specify width and height in inches)",
            "type": "thermal",
        }
    )
    return {"formats": formats}


@router.post("/labels/generate")
async def generate_barcode_labels(
    request: LabelGenerateRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Generate a PDF of barcode labels for the specified inventory items.

    Returns a PDF file with printable Code128 or QR labels.

    Manage-gated, not view-gated: the caller names arbitrary item ids and gets
    back a document describing them, so on `inventory.view` — which every
    seeded member holds — this was a way to read out the catalogue that
    survived closing the catalogue page itself. Labelling stock is
    quartermaster work in any case.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    from fastapi.responses import StreamingResponse

    service = InventoryService(db)
    try:
        pdf_buf, auto_populated = await service.generate_barcode_labels(
            item_ids=request.item_ids,
            organization_id=current_user.organization_id,
            label_format=request.label_format,
            custom_width=request.custom_width,
            custom_height=request.custom_height,
            auto_rotate=request.auto_rotate,
            extra_lines=request.extra_lines,
            symbology=request.symbology,
            start_position=request.start_position,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )

    filename = f"inventory-labels-{request.label_format}.pdf"
    headers = {"Content-Disposition": f"attachment; filename={filename}"}
    if auto_populated > 0:
        headers["X-Barcodes-Auto-Populated"] = str(auto_populated)
    return StreamingResponse(
        pdf_buf,
        media_type="application/pdf",
        headers=headers,
    )


@router.post("/labels/mark-printed", response_model=LabelMarkPrintedResponse)
async def mark_labels_printed(
    request: LabelMarkPrintedRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Record that barcode labels printed correctly for the given items.

    The print page calls this only after the quartermaster confirms the batch
    came out, so an item leaves the "needs a label" list only when a label
    exists. Same gate as ``/labels/generate``, the step it follows.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    marked = await service.mark_labels_printed(
        item_ids=request.item_ids,
        organization_id=current_user.organization_id,
        user_id=current_user.id,
    )
    return LabelMarkPrintedResponse(marked=marked)


# ============================================
# Departure Clearance Endpoints
# ============================================


def _clearance_row(
    clearance: DepartureClearance, at_station: bool
) -> DepartureClearanceResponse:
    """A clearance as sent. A shared station takes the gear back without saying
    why the member left, which is between them and the officers."""
    row = DepartureClearanceResponse.model_validate(clearance)
    if at_station:
        row.departure_type = None
        row.notes = None
    return row


@router.post(
    "/clearances",
    response_model=DepartureClearanceResponse,
    status_code=status.HTTP_201_CREATED,
)
async def initiate_departure_clearance(
    clearance_data: DepartureClearanceCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
    at_station: AtStation = False,
):
    """
    Initiate a departure clearance for a member who is leaving.

    Snapshots all outstanding items (permanent assignments, active checkouts,
    unreturned pool issuances) into clearance line items that can be
    individually resolved as the member turns in gear.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = DepartureClearanceService(db)
    clearance, error = await service.initiate_clearance(
        user_id=str(clearance_data.user_id),
        organization_id=str(current_user.organization_id),
        initiated_by=str(current_user.id),
        departure_type=clearance_data.departure_type,
        return_deadline_days=clearance_data.return_deadline_days,
        notes=clearance_data.notes,
    )

    if error or clearance is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or ""),
        )

    await log_audit_event(
        db=db,
        event_type="departure_clearance_initiated",
        event_category="inventory",
        severity="warning",
        event_data={
            "clearance_id": str(clearance.id),
            "member_user_id": str(clearance_data.user_id),
            "total_items": clearance.total_items,
            "total_value": float(clearance.total_value),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return _clearance_row(clearance, at_station)


@router.get("/clearances", response_model=dict)
async def list_departure_clearances(
    status_filter: str | None = Query(None, alias="status"),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
    at_station: AtStation = False,
):
    """
    List all departure clearances for the organization.

    Optionally filter by status: initiated, in_progress, completed, closed_incomplete.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = DepartureClearanceService(db)
    summaries, total = await service.list_clearances(
        organization_id=str(current_user.organization_id),
        status_filter=status_filter,
        skip=skip,
        limit=limit,
    )
    if at_station:
        for summary in summaries:
            summary["departure_type"] = None
    return {
        "clearances": summaries,
        "total": total,
        "skip": skip,
        "limit": limit,
    }


@router.get("/clearances/{clearance_id}", response_model=DepartureClearanceResponse)
async def get_departure_clearance(
    clearance_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
    at_station: AtStation = False,
):
    """
    Get a departure clearance with all line items.

    Returns another member's full line-item detail (item names, serials,
    values, disposition) by id, so this is quartermaster business like its
    siblings (initiate/list/resolve/complete), not a `.view`-level read —
    matching the self-or-quartermaster gate already applied to
    `/users/{user_id}/clearance`.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = DepartureClearanceService(db)
    clearance = await service.get_clearance(
        clearance_id=str(clearance_id),
        organization_id=str(current_user.organization_id),
    )

    if not clearance:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clearance not found",
        )

    member = (
        await db.execute(
            select(User.first_name, User.last_name).where(
                User.id == clearance.user_id,
                User.organization_id == str(current_user.organization_id),
            )
        )
    ).first()
    response = _clearance_row(clearance, at_station)
    if member:
        response.member_name = (
            f"{member.first_name or ''} {member.last_name or ''}".strip() or None
        )
    return response


@router.get("/users/{user_id}/clearance", response_model=DepartureClearanceResponse)
async def get_user_departure_clearance(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Get the active departure clearance for a specific member.

    Members can view their own clearance. Quartermasters
    (inventory.manage) can view any member's clearance.

    **Authentication required**
    """
    _require_self_or_quartermaster(user_id, current_user)

    service = DepartureClearanceService(db)
    clearance = await service.get_clearance_for_user(
        user_id=str(user_id),
        organization_id=str(current_user.organization_id),
    )

    if not clearance:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No active departure clearance found for this member",
        )

    return _clearance_row(clearance, at_station)


def _loss_decided_elsewhere() -> HTTPException:
    """Letting gear go is a loss the department accepts, like a write-off."""
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Writing gear off or closing a clearance with gear still out is not "
        "done at a shared station. Use your own phone or computer.",
    )


@router.post(
    "/clearances/{clearance_id}/items/{item_id}/resolve",
    response_model=ClearanceLineItemResponse,
)
async def resolve_clearance_item(
    clearance_id: UUID,
    item_id: UUID,
    resolve_data: ResolveClearanceItemRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
    at_station: AtStation = False,
):
    """
    Resolve a single clearance line item.

    Dispositions:
    - **returned** — item physically returned in acceptable condition
    - **returned_damaged** — item returned but damaged
    - **written_off** — item lost or unreturnable, written off
    - **waived** — department chose not to require return

    For 'returned' and 'returned_damaged', the underlying inventory
    operation (unassign, check-in, or pool return) is performed
    automatically.

    A shared station takes returns only.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    if at_station and resolve_data.disposition in ("written_off", "waived"):
        raise _loss_decided_elsewhere()
    service = DepartureClearanceService(db)
    line_item, error = await service.resolve_line_item(
        clearance_item_id=str(item_id),
        clearance_id=str(clearance_id),
        organization_id=str(current_user.organization_id),
        resolved_by=str(current_user.id),
        disposition=resolve_data.disposition,
        return_condition=resolve_data.return_condition,
        resolution_notes=resolve_data.resolution_notes,
    )

    if error or line_item is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or ""),
        )

    await log_audit_event(
        db=db,
        event_type="clearance_item_resolved",
        event_category="inventory",
        severity="info",
        event_data={
            "clearance_id": str(clearance_id),
            "clearance_item_id": str(item_id),
            "item_name": line_item.item_name,
            "disposition": resolve_data.disposition,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return line_item


@router.post(
    "/clearances/{clearance_id}/complete", response_model=DepartureClearanceResponse
)
async def complete_departure_clearance(
    clearance_id: UUID,
    complete_data: CompleteClearanceRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
    at_station: AtStation = False,
):
    """
    Complete (close) a departure clearance.

    If all line items are resolved, the clearance is marked as 'completed'.
    If items are still pending and force_close is True, the clearance is
    marked as 'closed_incomplete' (e.g. items written off by leadership).

    After completion, the auto-archive check runs — if the member has
    dropped status and no remaining outstanding items, they are
    automatically archived.

    A shared station closes only a clearance with nothing outstanding.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    if at_station and complete_data.force_close:
        raise _loss_decided_elsewhere()
    service = DepartureClearanceService(db)
    clearance, error = await service.complete_clearance(
        clearance_id=str(clearance_id),
        organization_id=str(current_user.organization_id),
        completed_by=str(current_user.id),
        force_close=complete_data.force_close,
        notes=complete_data.notes,
    )

    if error or clearance is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or ""),
        )

    await log_audit_event(
        db=db,
        event_type="departure_clearance_completed",
        event_category="inventory",
        severity="warning",
        event_data={
            "clearance_id": str(clearance_id),
            "status": clearance.status.value,
            "items_cleared": clearance.items_cleared,
            "items_outstanding": clearance.items_outstanding,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return _clearance_row(clearance, at_station)


# ============================================
# Equipment Request Endpoints
# ============================================


@router.get("/requestable-catalog", response_model=RequestableCatalogResponse)
async def get_requestable_catalog(
    search: str | None = Query(None, description="Free-text search across the catalog"),
    category_id: UUID | None = Query(None, description="Limit to one category"),
    limit: int = Query(60, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    The gear a member can request, grouped into products with their sizes.

    Distinct from ``GET /items``, which is the quartermaster's flat catalog.
    A member picking gear needs one row per product with the sizes behind it,
    a search that also matches the category and variant-group names, and
    out-of-stock variants left in so an unmet need can be recorded.

    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    products = await service.get_requestable_catalog(
        organization_id=current_user.organization_id,
        user=current_user,
        search=search,
        category_id=category_id,
        limit=limit,
    )
    categories = await service.get_requestable_categories(
        current_user.organization_id, current_user
    )
    return RequestableCatalogResponse(products=products, categories=categories)


@router.post("/requests", status_code=status.HTTP_201_CREATED)
async def create_equipment_request(
    request_data: EquipmentRequestCreate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Create an equipment request, and tell the quartermaster.

    Any authenticated member can submit a request for checkout, issuance, or purchase.
    An item restricted by rank or position is refused to a member who meets neither.
    """
    if request_data.item_id:
        # Scoped to the caller's org: a cross-tenant item_id must not be stored.
        # A retired item is off the shelf for good, so there is nothing to ask for.
        item = await db.scalar(
            select(InventoryItem).where(
                InventoryItem.id == str(request_data.item_id),
                InventoryItem.organization_id == str(current_user.organization_id),
                InventoryItem.active.is_(True),
            )
        )
        if item is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Referenced item not found",
            )
        # The rule the request catalog and the kiosk apply. This endpoint used to
        # carry its own copy, which counted a restriction the item does not have
        # as one the member meets: an item limited to a rank alone, or to a
        # position alone, was open to everyone.
        if not await InventoryService(db).member_clears_restrictions(
            item, current_user.organization_id, current_user
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This item is restricted based on rank or position requirements",
            )

    # XC-1: the item above is resolved in-org, but a category-only request
    # names its category directly, and the fulfil path compares the chosen
    # item's category against it — a foreign id would make every item read as
    # the wrong category.
    try:
        await assert_in_org(
            db,
            InventoryCategory,
            request_data.category_id,
            current_user.organization_id,
            allow_none=True,
            label="category",
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )

    req = EquipmentRequest(
        id=generate_uuid(),
        organization_id=str(current_user.organization_id),
        requester_id=str(current_user.id),
        item_name=request_data.item_name,
        item_id=str(request_data.item_id) if request_data.item_id else None,
        category_id=str(request_data.category_id) if request_data.category_id else None,
        quantity=request_data.quantity,
        # Keep the legacy transaction-oriented field populated for older
        # integrations; requested_duration is the authoritative member intent.
        request_type=(
            "checkout" if request_data.requested_duration == "temporary" else "issuance"
        ),
        requested_duration=request_data.requested_duration,
        requested_size=(request_data.requested_size or "").strip() or None,
        priority=request_data.priority,
        reason=request_data.reason,
    )
    db.add(req)
    await db.commit()
    await db.refresh(req)

    await log_audit_event(
        db=db,
        event_type="equipment_request_created",
        event_category="inventory",
        severity="info",
        event_data={
            "request_id": str(req.id),
            "item_name": req.item_name,
            "requested_duration": request_data.requested_duration,
            "requested_size": req.requested_size,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    background_tasks.add_task(
        send_gear_request_submitted, str(current_user.organization_id), str(req.id)
    )

    return {
        "id": req.id,
        "item_name": req.item_name,
        "status": "pending",
        "message": "Request submitted successfully",
    }


@router.get("/requests")
async def list_equipment_requests(
    status_filter: str | None = Query(None, alias="status"),
    mine_only: bool = Query(False),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List equipment requests.

    Members see their own requests. Admins with inventory.manage see all org requests.
    """
    from sqlalchemy.orm import selectinload

    query = (
        select(EquipmentRequest)
        .where(EquipmentRequest.organization_id == str(current_user.organization_id))
        .options(
            selectinload(EquipmentRequest.requester),
            selectinload(EquipmentRequest.reviewer),
            selectinload(EquipmentRequest.item),
            selectinload(EquipmentRequest.category),
        )
    )

    can_manage = _has_permission(
        "inventory.manage", _collect_user_permissions(current_user)
    )
    if mine_only or not can_manage:
        query = query.where(EquipmentRequest.requester_id == str(current_user.id))

    if status_filter:
        query = query.where(EquipmentRequest.status == status_filter)

    count_query = select(func.count()).select_from(query.order_by(None).subquery())
    total = int((await db.execute(count_query)).scalar_one())

    query = query.order_by(EquipmentRequest.created_at.desc()).offset(skip).limit(limit)

    result = await db.execute(query)
    requests = result.scalars().all()

    # Hang the ready-lot figures on the referenced items before reading their
    # availability. `quantity` and stock lots are separate ledgers and only one
    # is live for a given item, so without this a consumable held as dated
    # stock reports the stale column -- and the quartermaster's number would
    # disagree with the member's for exactly the items where it matters.
    await InventoryService(db)._attach_lot_stock(
        str(current_user.organization_id),
        list({r.item.id: r.item for r in requests if r.item}.values()),
    )
    restriction_names = await InventoryService(db).restriction_namer(
        str(current_user.organization_id), [r.item for r in requests if r.item]
    )

    return {
        "requests": [
            {
                "id": r.id,
                "requester_id": r.requester_id,
                "requester_name": r.requester.display_name if r.requester else None,
                "item_name": r.item_name,
                "item_id": r.item_id,
                "category_id": r.category_id,
                "category_name": r.category.name if r.category else None,
                "requested_item": (
                    {
                        "tracking_type": (
                            r.item.tracking_type.value
                            if hasattr(r.item.tracking_type, "value")
                            else r.item.tracking_type
                        ),
                        "status": (
                            r.item.status.value
                            if hasattr(r.item.status, "value")
                            else r.item.status
                        ),
                        # The same count the member's request form shows, from
                        # the same method: this figure decides whether the
                        # review screen offers "Approve & fulfill now", and
                        # the ledger quantity alone counts stock that
                        # `issue_from_pool` refuses -- offering a fulfilment
                        # that then fails.
                        "available_quantity": InventoryService._requestable_available(
                            r.item
                        ),
                        "size": InventoryService._item_stock_size_value(r.item),
                        "min_rank_order": r.item.min_rank_order,
                        "restricted_to_positions": r.item.restricted_to_positions,
                        **restriction_names(r.item),
                    }
                    if r.item
                    else None
                ),
                "quantity": r.quantity,
                "request_type": (
                    r.request_type
                    if isinstance(r.request_type, str)
                    else r.request_type.value
                ),
                "requested_duration": r.requested_duration,
                "requested_size": r.requested_size,
                "priority": (
                    r.priority if isinstance(r.priority, str) else r.priority.value
                ),
                "reason": r.reason,
                "status": r.status if isinstance(r.status, str) else r.status.value,
                "reviewed_by": r.reviewed_by,
                "reviewer_name": r.reviewer.display_name if r.reviewer else None,
                "reviewed_at": r.reviewed_at.isoformat() if r.reviewed_at else None,
                "review_notes": r.review_notes,
                "fulfilled_by": r.fulfilled_by,
                "fulfilled_at": r.fulfilled_at.isoformat() if r.fulfilled_at else None,
                "fulfillment_type": r.fulfillment_type,
                "fulfillment_reference_id": r.fulfillment_reference_id,
                "created_at": r.created_at.isoformat() if r.created_at else None,
                "updated_at": r.updated_at.isoformat() if r.updated_at else None,
            }
            for r in requests
        ],
        "total": total,
        "skip": skip,
        "limit": limit,
    }


@router.get(
    "/requests/{request_id}/fulfillment-options",
    response_model=FulfillmentOptionsResponse,
)
async def get_request_fulfillment_options(
    request_id: UUID,
    search: str | None = Query(
        None, description="Filter by name, serial, tag, barcode"
    ),
    include_incompatible: bool = Query(
        False,
        description="Browse the whole gear catalog for a deliberate substitution",
    ),
    limit: int = Query(200, ge=1, le=500),
    quantity: int | None = Query(None, ge=1, le=INT32_MAX),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    The rows this request may be fulfilled with, judged server-side.

    Distinct from ``GET /items``: the picker needs each row's issuable count
    and stock size decided by the same code that will accept or reject the
    fulfilment, plus the three answers about the request itself — which row to
    preselect, whether the requested size is on the shelf, and whether it can
    be fulfilled at all. Deriving those in the browser needs a copy of the
    size-alias table and the unissuable status/condition sets, and both copies
    drifted from this service before the endpoint existed.

    **Requires permission: inventory.manage**
    """
    result = await InventoryService(db).get_fulfillment_options(
        request_id=request_id,
        organization_id=current_user.organization_id,
        search=search,
        include_incompatible=include_incompatible,
        limit=limit,
        quantity=quantity,
    )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Request not found"
        )
    return FulfillmentOptionsResponse(**result)


@router.put("/requests/{request_id}/review")
async def review_equipment_request(
    request_id: UUID,
    review_data: EquipmentRequestReview,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Review (approve/deny) an equipment request, and tell the requester
    unless ``notify_member`` is false.

    **Requires permission: inventory.manage**
    """
    result = await db.execute(
        select(EquipmentRequest)
        .where(
            EquipmentRequest.id == str(request_id),
            EquipmentRequest.organization_id == str(current_user.organization_id),
        )
        # Two officers can open the same request. Without the lock both pass
        # the pending check, and the member is told yes and no.
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    req = result.scalar_one_or_none()

    if not req:
        raise HTTPException(status_code=404, detail="Request not found")

    current_status = req.status if isinstance(req.status, str) else req.status.value
    if current_status != "pending":
        raise HTTPException(
            status_code=400, detail="Only pending requests can be reviewed"
        )

    if review_data.status not in ("approved", "denied"):
        raise HTTPException(
            status_code=400, detail="Status must be 'approved' or 'denied'"
        )

    req.status = RequestStatus(review_data.status)
    req.reviewed_by = str(current_user.id)
    req.reviewed_at = datetime.now(timezone.utc)
    req.review_notes = review_data.review_notes

    await db.commit()

    await log_audit_event(
        db=db,
        event_type="equipment_request_reviewed",
        event_category="inventory",
        severity="info",
        event_data={
            "request_id": str(request_id),
            "decision": review_data.status,
            "review_notes": review_data.review_notes,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    if review_data.notify_member:
        background_tasks.add_task(
            send_equipment_request_notice,
            str(current_user.organization_id),
            str(req.id),
            review_data.status,
        )

    return {
        "id": req.id,
        "status": review_data.status,
        "message": f"Request {review_data.status}",
    }


@router.put("/requests/{request_id}/fulfill")
async def fulfill_equipment_request(
    request_id: UUID,
    fulfill_data: EquipmentRequestFulfill,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Fulfill an approved equipment request by issuing, checking out, or
    assigning the relevant item to the requester, then marking the request
    fulfilled and telling the requester.

    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    req, error = await service.fulfill_equipment_request(
        request_id=request_id,
        organization_id=current_user.organization_id,
        fulfilled_by=current_user.id,
        item_id=fulfill_data.item_id,
        quantity=fulfill_data.quantity,
        expected_return_at=fulfill_data.expected_return_at,
        override_allowance=fulfill_data.override_allowance,
        fulfillment_type=fulfill_data.fulfillment_type,
        substitution_override_reason=fulfill_data.substitution_override_reason,
    )

    if error or req is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or ""),
        )

    await log_audit_event(
        db=db,
        event_type="equipment_request_fulfilled",
        event_category="inventory",
        severity="info",
        event_data={
            "request_id": str(request_id),
            "fulfillment_type": req.fulfillment_type,
            "fulfillment_reference_id": req.fulfillment_reference_id,
            "substitution_override_reason": fulfill_data.substitution_override_reason,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    background_tasks.add_task(
        send_equipment_request_notice,
        str(current_user.organization_id),
        str(req.id),
        "fulfilled",
    )

    return {
        "id": req.id,
        "status": "fulfilled",
        "fulfillment_type": req.fulfillment_type,
        "fulfillment_reference_id": req.fulfillment_reference_id,
        "message": "Request fulfilled",
    }


def _build_storage_area_response(
    area: StorageArea,
    item_count: int = 0,
    children: list | None = None,
    location_name: str | None = None,
    parent_name: str | None = None,
) -> dict:
    """Build the standard dict response for a StorageArea."""
    return {
        "id": area.id,
        "organization_id": area.organization_id,
        "name": area.name,
        "label": area.label,
        "description": area.description,
        "storage_type": (
            area.storage_type.value
            if hasattr(area.storage_type, "value")
            else area.storage_type
        ),
        "parent_id": area.parent_id,
        "location_id": area.location_id,
        "barcode": area.barcode,
        "sort_order": area.sort_order or 0,
        "is_active": area.is_active,
        "created_at": area.created_at,
        "updated_at": area.updated_at,
        "created_by": area.created_by,
        "children": children if children is not None else [],
        "item_count": item_count,
        "location_name": location_name,
        "parent_name": parent_name,
    }


# ============================================
# Storage Area Endpoints
# ============================================


@router.get("/storage-areas", response_model=list[StorageAreaResponse])
async def list_storage_areas(
    location_id: str | None = Query(None, description="Filter by room/location"),
    parent_id: str | None = Query(None, description="Filter by parent storage area"),
    flat: bool = Query(False, description="Return flat list instead of tree"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    List storage areas, optionally filtered by location or parent.
    Returns a hierarchical tree by default, or flat list if flat=true.
    """
    from sqlalchemy import func as sqlfunc

    query = (
        select(StorageArea)
        .where(StorageArea.organization_id == str(current_user.organization_id))
        .where(StorageArea.is_active == True)  # noqa: E712
        .order_by(StorageArea.sort_order, StorageArea.name)
    )

    if location_id:
        query = query.where(StorageArea.location_id == location_id)
    if parent_id:
        query = query.where(StorageArea.parent_id == parent_id)

    count_result = await db.execute(
        select(
            InventoryItem.storage_area_id, sqlfunc.count(InventoryItem.id).label("cnt")
        )
        .where(InventoryItem.organization_id == str(current_user.organization_id))
        .where(InventoryItem.active == True)  # noqa: E712
        .where(InventoryItem.storage_area_id.isnot(None))
        .group_by(InventoryItem.storage_area_id)
    )
    item_counts = {row.storage_area_id: row.cnt for row in count_result.all()}

    # Load locations for names
    loc_result = await db.execute(
        select(Location.id, Location.name).where(
            Location.organization_id == str(current_user.organization_id)
        )
    )
    loc_names = {row.id: row.name for row in loc_result.all()}

    parent_result = await db.execute(
        select(StorageArea.id, StorageArea.name).where(
            StorageArea.organization_id == str(current_user.organization_id)
        )
    )
    area_names = {row.id: row.name for row in parent_result.all()}

    def build_response(area: StorageArea) -> dict:
        return _build_storage_area_response(
            area,
            item_count=item_counts.get(area.id, 0),
            location_name=(
                loc_names.get(area.location_id) if area.location_id else None
            ),
            parent_name=area_names.get(area.parent_id) if area.parent_id else None,
        )

    # Use the same filtered row set for flat and tree responses. Previously the
    # tree branch discarded `location_id` and `parent_id` by re-querying every
    # area in the organization.
    result = await db.execute(query)
    areas = result.scalars().all()

    if flat:
        return [build_response(a) for a in areas]

    # Build the requested hierarchy. When a filtered row's parent is outside
    # the result set, that row becomes a root of the returned subtree.
    area_map = {a.id: build_response(a) for a in areas}

    # Attach children to parents
    roots = []
    for a in areas:
        resp = area_map[a.id]
        if a.parent_id and a.parent_id in area_map:
            area_map[a.parent_id]["children"].append(resp)
        else:
            roots.append(resp)

    return roots


# Two shelves with one barcode, and a scan opens whichever comes back first.
_AREA_BARCODE_TAKEN = "Another storage area or item already uses that barcode"


@router.post(
    "/storage-areas",
    response_model=StorageAreaResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_storage_area(
    data: StorageAreaCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Create a new storage area.

    A barcode is always assigned: an explicit one when the caller supplies it
    (imports, relabelling an existing shelf), otherwise the next code in the
    organization's storage-area series. Areas are meant to be scannable, so
    this is not left to whoever remembers to fill the field in.
    """
    # XC-1: the room and parent area come from the client, so both have to be
    # confirmed in-org before they are stored — otherwise an area can be filed
    # under another organization's room and the tree reads that room's name back.
    #
    # Ahead of the barcode, deliberately: allocating one advances the
    # organization's running counter, so validating afterwards would burn a
    # number out of the series on every rejected request.
    try:
        await assert_in_org(
            db,
            Location,
            data.location_id,
            current_user.organization_id,
            allow_none=True,
            label="room",
        )
        await assert_in_org(
            db,
            StorageArea,
            data.parent_id,
            current_user.organization_id,
            allow_none=True,
            label="parent storage area",
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )

    service = InventoryService(db)
    barcode = (data.barcode or "").strip() or None
    if barcode is None:
        barcode = await service.next_storage_area_barcode(current_user.organization_id)
    elif await service.storage_area_barcode_in_use(
        str(current_user.organization_id), barcode
    ):
        raise HTTPException(status_code=400, detail=_AREA_BARCODE_TAKEN)

    area = StorageArea(
        id=generate_uuid(),
        organization_id=str(current_user.organization_id),
        name=data.name,
        label=data.label,
        description=data.description,
        storage_type=data.storage_type,
        parent_id=str(data.parent_id) if data.parent_id else None,
        location_id=str(data.location_id) if data.location_id else None,
        barcode=barcode,
        sort_order=data.sort_order,
        created_by=str(current_user.id),
    )
    db.add(area)
    await db.commit()
    await db.refresh(area)

    await log_audit_event(
        db=db,
        event_type="storage_area_created",
        event_category="inventory",
        severity="info",
        event_data={
            "storage_area_id": str(area.id),
            "name": area.name,
            "storage_type": data.storage_type,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return _build_storage_area_response(area)


async def _assert_area_not_under_itself(
    db: AsyncSession, area_id: str, parent_id: str, organization_id: str
) -> None:
    """Refuse a parent that is the area itself or one of its descendants (INV2-41).

    The tree builders root only areas with no parent in the result, so a loop
    takes every area in it, and everything under them, off the page. Walks up
    from the proposed parent; ``seen`` stops on a loop already stored.
    """
    current: Optional[str] = parent_id
    seen: set[str] = set()
    while current and current not in seen:
        if current == area_id:
            raise ValueError(
                "A storage area cannot be placed inside itself or one of the "
                "areas inside it"
            )
        seen.add(current)
        current = (
            await db.execute(
                select(StorageArea.parent_id).where(
                    StorageArea.id == current,
                    StorageArea.organization_id == organization_id,
                )
            )
        ).scalar_one_or_none()


@router.put("/storage-areas/{area_id}", response_model=StorageAreaResponse)
async def update_storage_area(
    area_id: UUID,
    data: StorageAreaUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Update a storage area"""
    result = await db.execute(
        select(StorageArea)
        .where(StorageArea.id == str(area_id))
        .where(StorageArea.organization_id == str(current_user.organization_id))
    )
    area = result.scalar_one_or_none()
    if not area:
        raise HTTPException(status_code=404, detail="Storage area not found")

    # XC-1: same as create — a re-filed room or parent must still be in-org.
    try:
        if "location_id" in data.model_fields_set:
            await assert_in_org(
                db,
                Location,
                data.location_id,
                current_user.organization_id,
                allow_none=True,
                label="room",
            )
        if "parent_id" in data.model_fields_set:
            await assert_in_org(
                db,
                StorageArea,
                data.parent_id,
                current_user.organization_id,
                allow_none=True,
                label="parent storage area",
            )
            if data.parent_id is not None:
                await _assert_area_not_under_itself(
                    db, area.id, str(data.parent_id), area.organization_id
                )
        # INV2-42: an explicit null on a NOT NULL column (name, storage_type,
        # is_active) answered 500 at commit.
        reject_null_for_required(area, data.model_dump(exclude_unset=True))
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )

    ALLOWED_AREA_FIELDS = {
        "name",
        "label",
        "description",
        "storage_type",
        "parent_id",
        "location_id",
        "barcode",
        "sort_order",
        "is_active",
    }
    update_data = data.model_dump(exclude_unset=True)
    # INV2-42: deactivating goes through the same emptiness check as DELETE,
    # below, rather than a bare write that left items filed in a hidden area.
    deactivate = update_data.get("is_active") is False and area.is_active
    for field, value in update_data.items():
        if field not in ALLOWED_AREA_FIELDS:
            continue
        if field == "is_active" and deactivate:
            continue
        if field in ("parent_id", "location_id") and value is not None:
            value = str(value)
        if field == "barcode":
            # A storage area always keeps a barcode. Clearing the field is not
            # an option the UI offers, and a blank arriving from an older
            # client must not strip the code already printed on the shelf.
            value = (value or "").strip() or None
            if value is None or value == area.barcode:
                continue
            if await InventoryService(db).storage_area_barcode_in_use(
                area.organization_id, value, exclude_area_id=area.id
            ):
                raise HTTPException(status_code=400, detail=_AREA_BARCODE_TAKEN)
        setattr(area, field, value)

    # Areas created before barcodes were mandatory pick one up on first edit.
    if not area.barcode:
        service = InventoryService(db)
        area.barcode = await service.next_storage_area_barcode(
            current_user.organization_id
        )

    if deactivate:
        try:
            await InventoryService(db).deactivate_storage_area(
                area.id, area.organization_id
            )
        except StorageAreaNotEmptyError as e:
            await db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
            )
    else:
        await db.commit()
    await db.refresh(area)

    await log_audit_event(
        db=db,
        event_type="storage_area_updated",
        event_category="inventory",
        severity="info",
        event_data={
            "storage_area_id": str(area_id),
            "fields_updated": list(data.model_dump(exclude_unset=True).keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return _build_storage_area_response(area)


@router.post("/storage-areas/{area_id}/put-away", response_model=PutAwayResponse)
async def put_away_items(
    area_id: UUID,
    request: PutAwayRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    File scanned items under a storage area (put-away).

    The quartermaster scans a shelf label, then the items going onto it. Items
    a member holds, or whose record says lost, stolen or retired, are skipped
    with a reason rather than moved, so a shelf scan never rewrites a custody
    or loss record. Ids outside the organization are counted, never touched.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    try:
        result = await service.put_away_items(
            area_id=area_id,
            item_ids=request.item_ids,
            organization_id=current_user.organization_id,
            # A barcode put-away counts as seeing each item (Items Not Seen).
            barcode_scanned_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if result is None:
        raise HTTPException(status_code=404, detail="Storage area not found")

    if result["moved"]:
        await log_audit_event(
            db=db,
            event_type="inventory_items_put_away",
            event_category="inventory",
            severity="info",
            event_data={
                "storage_area_id": str(area_id),
                "item_ids": [str(i) for i in result["moved"]],
                "skipped": len(result["skipped"]),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    return result


@router.delete("/storage-areas/{area_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_storage_area(
    area_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Delete (deactivate) a storage area.

    Refused (409) while it holds active items or active nested areas.
    """
    try:
        area = await InventoryService(db).deactivate_storage_area(
            str(area_id), str(current_user.organization_id)
        )
    except StorageAreaNotEmptyError as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
        )
    if not area:
        raise HTTPException(status_code=404, detail="Storage area not found")

    await log_audit_event(
        db=db,
        event_type="storage_area_deleted",
        event_category="inventory",
        severity="info",
        event_data={
            "storage_area_id": str(area_id),
            "name": area.name,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


# ============================================
# Vendor Endpoints
# ============================================


def _vendor_response(
    vendor: InventoryVendor,
    stats: dict | None = None,
    *,
    include_financials: bool,
) -> InventoryVendorResponse:
    """Serialize a vendor with its contacts and purchasing totals.

    ``include_financials`` is keyword-only and has no default on purpose: the
    commercial fields below leave the building the moment a call site forgets
    it, and a wrong default is silent. Callers state the caller's clearance.
    """
    payload: InventoryVendorResponse = InventoryVendorResponse.model_validate(vendor)
    if stats:
        payload.item_count = stats.get("item_count", 0)
        payload.open_reorder_count = stats.get("open_reorder_count", 0)
        payload.total_purchase_value = stats.get("total_purchase_value")
    if not include_financials:
        # `inventory.view` is a broad, member-level grant — it answers "who do
        # we buy this from and how do I reach them". What we pay, on what terms,
        # and under which account is a purchasing matter, so it rides with
        # `inventory.manage` (which can read these by editing the vendor
        # anyway). Contact details, address and the item/reorder counts stay:
        # they are the point of the directory.
        payload.account_number = None
        payload.payment_terms = None
        payload.total_purchase_value = None
    return payload


@router.get("/vendors", response_model=list[InventoryVendorResponse])
async def list_vendors(
    search: str | None = Query(None, description="Search name, account, or contact"),
    active_only: bool = Query(True, description="Exclude deactivated vendors"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    List vendors for the organization, preferred ones first.

    Account numbers, payment terms and spend totals are returned only to
    callers holding ``inventory.manage``; everyone else gets the directory.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    vendors = await service.list_vendors(
        organization_id=current_user.organization_id,
        search=search,
        active_only=active_only,
    )
    stats = await service.get_vendor_stats(
        current_user.organization_id, [v.id for v in vendors]
    )
    financials = _has_permission(
        "inventory.manage", _collect_user_permissions(current_user)
    )
    return [
        _vendor_response(v, stats.get(v.id), include_financials=financials)
        for v in vendors
    ]


@router.get("/vendors/unlinked-names", response_model=list[UnlinkedVendorName])
async def list_unlinked_vendor_names(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Supplier names typed onto items and reorder requests that were never
    attached to a vendor — the rows with nothing behind the name.

    Declared before ``/vendors/{vendor_id}`` on purpose: routes match in
    order, and the id route would otherwise swallow this path and reject
    "unlinked-names" as a malformed UUID.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    return await service.list_unlinked_vendor_names(current_user.organization_id)


@router.get("/vendors/{vendor_id}", response_model=InventoryVendorResponse)
async def get_vendor(
    vendor_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Get one vendor with its contacts and purchasing totals.

    Account numbers, payment terms and spend totals are returned only to
    callers holding ``inventory.manage``; everyone else gets the directory.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    vendor = await service.get_vendor(vendor_id, current_user.organization_id)
    if not vendor:
        raise HTTPException(status_code=404, detail="Vendor not found")
    stats = await service.get_vendor_stats(current_user.organization_id, [vendor.id])
    return _vendor_response(
        vendor,
        stats.get(vendor.id),
        include_financials=_has_permission(
            "inventory.manage", _collect_user_permissions(current_user)
        ),
    )


@router.post(
    "/vendors",
    response_model=InventoryVendorResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_vendor(
    data: InventoryVendorCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create a vendor, optionally with its contacts in the same call.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    vendor, error = await service.create_vendor(
        organization_id=current_user.organization_id,
        data=data.model_dump(exclude_unset=True),
        created_by=current_user.id,
    )
    if error or vendor is None:
        raise HTTPException(status_code=400, detail=sanitize_error_message(error or ""))

    await log_audit_event(
        db=db,
        event_type="inventory_vendor_created",
        event_category="inventory",
        severity="info",
        event_data={"vendor_id": str(vendor.id), "name": vendor.name},
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    # Reached only through `inventory.manage`, so nothing is withheld.
    return _vendor_response(vendor, include_financials=True)


@router.patch("/vendors/{vendor_id}", response_model=InventoryVendorResponse)
async def update_vendor(
    vendor_id: UUID,
    data: InventoryVendorUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Update a vendor's details.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    vendor, error = await service.update_vendor(
        vendor_id=vendor_id,
        organization_id=current_user.organization_id,
        data=data.model_dump(exclude_unset=True),
    )
    if error or vendor is None:
        status_code = 404 if error == "Vendor not found" else 400
        raise HTTPException(
            status_code=status_code, detail=sanitize_error_message(error or "")
        )

    await log_audit_event(
        db=db,
        event_type="inventory_vendor_updated",
        event_category="inventory",
        severity="info",
        event_data={
            "vendor_id": str(vendor_id),
            "fields_updated": list(data.model_dump(exclude_unset=True).keys()),
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    stats = await service.get_vendor_stats(current_user.organization_id, [vendor.id])
    # Reached only through `inventory.manage`, so nothing is withheld.
    return _vendor_response(vendor, stats.get(vendor.id), include_financials=True)


@router.delete("/vendors/{vendor_id}", status_code=status.HTTP_204_NO_CONTENT)
async def deactivate_vendor(
    vendor_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Deactivate a vendor. Items and reorders keep their link, so the purchase
    history of equipment still in service stays readable.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    success, error = await service.deactivate_vendor(
        vendor_id, current_user.organization_id
    )
    if not success:
        status_code = 404 if error == "Vendor not found" else 400
        raise HTTPException(
            status_code=status_code, detail=sanitize_error_message(error or "")
        )

    await log_audit_event(
        db=db,
        event_type="inventory_vendor_deactivated",
        event_category="inventory",
        severity="info",
        event_data={"vendor_id": str(vendor_id)},
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )


async def _audit_vendor_contact(
    db: AsyncSession,
    current_user: User,
    action: str,
    vendor_id: UUID,
    contact_id: UUID | str,
    **details: Any,
) -> None:
    await log_audit_event(
        db=db,
        event_type=f"inventory_vendor_contact_{action}",
        event_category="inventory",
        severity="info",
        event_data={
            "vendor_id": str(vendor_id),
            "contact_id": str(contact_id),
            **details,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )


@router.post(
    "/vendors/{vendor_id}/contacts",
    response_model=InventoryVendorContactResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_vendor_contact(
    vendor_id: UUID,
    data: InventoryVendorContactCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Add a named contact to a vendor.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    contact, error = await service.add_vendor_contact(
        vendor_id=vendor_id,
        organization_id=current_user.organization_id,
        data=data.model_dump(exclude_unset=True),
    )
    if error:
        status_code = 404 if error == "Vendor not found" else 400
        raise HTTPException(
            status_code=status_code, detail=sanitize_error_message(error)
        )
    payload = InventoryVendorContactResponse.model_validate(contact)
    await _audit_vendor_contact(db, current_user, "added", vendor_id, payload.id)
    return payload


@router.patch(
    "/vendors/{vendor_id}/contacts/{contact_id}",
    response_model=InventoryVendorContactResponse,
)
async def update_vendor_contact(
    vendor_id: UUID,
    contact_id: UUID,
    data: InventoryVendorContactUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Update a vendor contact.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    existing = await service.get_vendor_contact(
        contact_id, current_user.organization_id
    )
    if existing is None or existing.vendor_id != str(vendor_id):
        raise HTTPException(status_code=404, detail="Contact not found")

    contact, error = await service.update_vendor_contact(
        contact_id=contact_id,
        organization_id=current_user.organization_id,
        data=data.model_dump(exclude_unset=True),
    )
    if error:
        status_code = 404 if error == "Contact not found" else 400
        raise HTTPException(
            status_code=status_code, detail=sanitize_error_message(error)
        )
    payload = InventoryVendorContactResponse.model_validate(contact)
    await _audit_vendor_contact(
        db,
        current_user,
        "updated",
        vendor_id,
        contact_id,
        fields_updated=sorted(data.model_dump(exclude_unset=True)),
    )
    return payload


@router.delete(
    "/vendors/{vendor_id}/contacts/{contact_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_vendor_contact(
    vendor_id: UUID,
    contact_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Remove a contact from a vendor.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    existing = await service.get_vendor_contact(
        contact_id, current_user.organization_id
    )
    if existing is None or existing.vendor_id != str(vendor_id):
        raise HTTPException(status_code=404, detail="Contact not found")

    error = await service.delete_vendor_contact(
        contact_id, current_user.organization_id
    )
    if error:
        status_code = 404 if error == "Contact not found" else 400
        raise HTTPException(
            status_code=status_code, detail=sanitize_error_message(error)
        )
    await _audit_vendor_contact(db, current_user, "removed", vendor_id, contact_id)


@router.post(
    "/vendors/{vendor_id}/attach-name",
    response_model=VendorAttachNameResult,
)
async def attach_vendor_name(
    vendor_id: UUID,
    data: VendorAttachNameRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Point every item and reorder request carrying a typed-in supplier name at
    this vendor. Rows already linked to some other vendor are left alone.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    result, error = await service.attach_vendor_name(
        vendor_id=vendor_id,
        organization_id=current_user.organization_id,
        name=data.name,
    )
    if error or result is None:
        status_code = 404 if error == "Vendor not found" else 400
        raise HTTPException(
            status_code=status_code, detail=sanitize_error_message(error or "")
        )

    await log_audit_event(
        db=db,
        event_type="inventory_vendor_name_attached",
        event_category="inventory",
        severity="info",
        event_data={
            "vendor_id": str(vendor_id),
            "name": data.name,
            "items_linked": result["items_linked"],
            "reorders_linked": result["reorders_linked"],
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    return VendorAttachNameResult(**result)


@router.post("/vendors/{vendor_id}/merge", response_model=VendorMergeResult)
async def merge_vendors(
    vendor_id: UUID,
    data: VendorMergeRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Fold one vendor into another — the same supplier entered twice. Items,
    reorder requests and contacts move to the vendor in the path, and the
    merged duplicate is removed so its name is free again.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    result, error = await service.merge_vendors(
        target_id=vendor_id,
        source_id=data.source_vendor_id,
        organization_id=current_user.organization_id,
    )
    if error or result is None:
        status_code = 404 if error and error.endswith("not found") else 400
        raise HTTPException(
            status_code=status_code, detail=sanitize_error_message(error or "")
        )

    await log_audit_event(
        db=db,
        event_type="inventory_vendors_merged",
        event_category="inventory",
        severity="info",
        event_data={
            "vendor_id": str(vendor_id),
            "merged_vendor_id": str(data.source_vendor_id),
            "merged_name": result["merged_name"],
            "items_moved": result["items_moved"],
            "reorders_moved": result["reorders_moved"],
            "contacts_moved": result["contacts_moved"],
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    return VendorMergeResult(**result)


# ============================================
# Write-Off Endpoints
# ============================================


@router.post("/write-offs", response_model=WriteOffRequestResponse)
async def create_write_off_request(
    data: WriteOffRequestCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create a write-off request for an inventory item.

    Write-off reasons: lost, damaged_beyond_repair, obsolete, stolen, other.
    The request is created in 'pending' status and must be approved by a
    supervisor before the item is retired from inventory. Refused for a pool
    item, one already lost, stolen or retired, and one with a request pending.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    result, error = await service.create_write_off_request(
        item_id=str(data.item_id),
        organization_id=str(current_user.organization_id),
        requested_by=str(current_user.id),
        reason=data.reason,
        description=data.description,
    )

    if error or result is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or ""),
        )

    await log_audit_event(
        db=db,
        event_type="write_off_requested",
        event_category="inventory",
        severity="warning",
        event_data={
            "write_off_id": result["id"],
            "item_name": result["item_name"],
            "reason": data.reason,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return result


@router.get("/write-offs", response_model=list[WriteOffRequestResponse])
async def list_write_off_requests(
    write_off_status: WriteOffStatus | None = Query(None, alias="status"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    List write-off requests for the organization.

    Optionally filter by status: pending, approved, denied.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    return await service.get_write_off_requests(
        organization_id=str(current_user.organization_id),
        status_filter=write_off_status.value if write_off_status else None,
    )


@router.put("/write-offs/{write_off_id}/review")
async def review_write_off_request(
    write_off_id: UUID,
    review_data: WriteOffReview,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Approve or deny a write-off request.

    On approval, the item is automatically marked as lost/stolen or retired
    depending on the write-off reason, and leaves the active inventory. The
    member who filed the request cannot approve it.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    result, error = await service.review_write_off(
        write_off_id=str(write_off_id),
        organization_id=str(current_user.organization_id),
        reviewed_by=str(current_user.id),
        decision=review_data.status,
        review_notes=review_data.review_notes,
        acknowledgement=review_data.acknowledgement,
        expected_item_status=review_data.expected_item_status,
        expected_holder_signature=review_data.expected_holder_signature,
    )

    if error or result is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or ""),
        )

    await log_audit_event(
        db=db,
        event_type=f"write_off_{review_data.status}",
        event_category="inventory",
        severity="warning",
        event_data={
            "write_off_id": str(write_off_id),
            "item_name": result["item_name"],
            "decision": review_data.status,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "write_off_reviewed",
        {"write_off_id": str(write_off_id), "decision": review_data.status},
    )

    return result


# ============================================
# NFPA 1851/1852 Compliance Endpoints
# ============================================


@router.get("/items/{item_id}/nfpa-compliance", response_model=NFPAComplianceResponse)
async def get_nfpa_compliance(
    item_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """Get NFPA compliance record for an item."""
    result = await db.execute(
        select(NFPAItemCompliance).where(
            NFPAItemCompliance.item_id == str(item_id),
            NFPAItemCompliance.organization_id == str(current_user.organization_id),
        )
    )
    record = result.scalar_one_or_none()
    if not record:
        raise HTTPException(
            status_code=404, detail="No NFPA compliance record found for this item"
        )
    return record


@router.post(
    "/items/{item_id}/nfpa-compliance",
    response_model=NFPAComplianceResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_nfpa_compliance(
    item_id: UUID,
    data: NFPAComplianceCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Create NFPA compliance record for an item. Requires NFPA tracking on the item's category."""
    # Verify item exists and belongs to this org
    item_result = await db.execute(
        select(InventoryItem).where(
            InventoryItem.id == str(item_id),
            InventoryItem.organization_id == str(current_user.organization_id),
        )
    )
    item = item_result.scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")

    # Verify category has NFPA tracking enabled
    if not item.category_id:
        raise HTTPException(
            status_code=400,
            detail="Give this item a category with NFPA tracking turned on first",
        )
    nfpa_enabled = await db.scalar(
        select(InventoryCategory.nfpa_tracking_enabled).where(
            InventoryCategory.id == str(item.category_id),
            InventoryCategory.organization_id == str(current_user.organization_id),
        )
    )
    if not nfpa_enabled:
        raise HTTPException(
            status_code=400,
            detail="NFPA tracking is not enabled for this item's category",
        )

    # Check for existing record
    existing = await db.execute(
        select(NFPAItemCompliance.id).where(NFPAItemCompliance.item_id == str(item_id))
    )
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=409,
            detail="NFPA compliance record already exists for this item",
        )

    record = NFPAItemCompliance(
        id=generate_uuid(),
        item_id=str(item_id),
        organization_id=str(current_user.organization_id),
        created_by=str(current_user.id),
        **data.model_dump(exclude_unset=True),
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)

    await log_audit_event(
        db=db,
        event_type="nfpa_compliance_created",
        event_category="inventory",
        severity="info",
        event_data={"item_id": str(item_id), "item_name": item.name},
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return record


@router.patch("/items/{item_id}/nfpa-compliance", response_model=NFPAComplianceResponse)
async def update_nfpa_compliance(
    item_id: UUID,
    data: NFPAComplianceUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Update NFPA compliance record for an item."""
    result = await db.execute(
        select(NFPAItemCompliance).where(
            NFPAItemCompliance.item_id == str(item_id),
            NFPAItemCompliance.organization_id == str(current_user.organization_id),
        )
    )
    record = result.scalar_one_or_none()
    if not record:
        raise HTTPException(
            status_code=404, detail="No NFPA compliance record found for this item"
        )

    update_data = data.model_dump(exclude_unset=True)
    try:
        reject_null_for_required(record, update_data)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    for field, value in update_data.items():
        setattr(record, field, value)

    await db.commit()
    await db.refresh(record)

    await log_audit_event(
        db=db,
        event_type="nfpa_compliance_updated",
        event_category="inventory",
        severity="info",
        event_data={
            "item_id": str(item_id),
            "fields_updated": list(update_data.keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return record


@router.delete(
    "/items/{item_id}/nfpa-compliance", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_nfpa_compliance(
    item_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Remove NFPA compliance record from an item."""
    result = await db.execute(
        select(NFPAItemCompliance).where(
            NFPAItemCompliance.item_id == str(item_id),
            NFPAItemCompliance.organization_id == str(current_user.organization_id),
        )
    )
    record = result.scalar_one_or_none()
    if not record:
        raise HTTPException(
            status_code=404, detail="No NFPA compliance record found for this item"
        )

    await db.delete(record)
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="nfpa_compliance_deleted",
        event_category="inventory",
        severity="warning",
        event_data={"item_id": str(item_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )


# --- Exposure Records ---


@router.get(
    "/items/{item_id}/exposures", response_model=list[NFPAExposureRecordResponse]
)
async def list_exposure_records(
    item_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """List exposure records for an NFPA-tracked item."""
    result = await db.execute(
        select(NFPAExposureRecord)
        .where(
            NFPAExposureRecord.item_id == str(item_id),
            NFPAExposureRecord.organization_id == str(current_user.organization_id),
        )
        .order_by(NFPAExposureRecord.exposure_date.desc())
    )
    records = [
        NFPAExposureRecordResponse.model_validate(record)
        for record in result.scalars().all()
    ]
    if not _is_quartermaster(current_user):
        # The gear's exposure is the gear's business; which member was wearing it
        # is not the whole department's.
        for record in records:
            if str(record.user_id) != str(current_user.id):
                record.user_id = None
    return records


@router.post(
    "/items/{item_id}/exposures",
    response_model=NFPAExposureRecordResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_exposure_record(
    item_id: UUID,
    data: NFPAExposureRecordCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Log a hazardous exposure event for an NFPA-tracked item."""
    # Verify item exists and belongs to this org
    item_result = await db.execute(
        select(InventoryItem).where(
            InventoryItem.id == str(item_id),
            InventoryItem.organization_id == str(current_user.organization_id),
        )
    )
    item = item_result.scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")

    # XC-1: the exposed member is client-supplied and is the person whose
    # exposure history this row becomes part of, so it must be one of ours.
    try:
        await assert_in_org(
            db,
            User,
            data.user_id,
            current_user.organization_id,
            allow_none=True,
            label="member",
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )

    record = NFPAExposureRecord(
        id=generate_uuid(),
        item_id=str(item_id),
        organization_id=str(current_user.organization_id),
        created_by=str(current_user.id),
        exposure_type=data.exposure_type,
        exposure_date=data.exposure_date,
        incident_number=data.incident_number,
        description=data.description,
        decon_required=data.decon_required,
        decon_completed=data.decon_completed,
        decon_completed_date=data.decon_completed_date,
        decon_method=data.decon_method,
        user_id=str(data.user_id) if data.user_id else None,
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)

    await log_audit_event(
        db=db,
        event_type="nfpa_exposure_recorded",
        event_category="inventory",
        severity="info",
        event_data={
            "item_id": str(item_id),
            "item_name": item.name,
            "exposure_type": data.exposure_type,
            "exposure_date": str(data.exposure_date),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return record


@router.post(
    "/items/{item_id}/exposures/{exposure_id}/decon",
    response_model=NFPAExposureRecordResponse,
)
async def complete_exposure_decon(
    item_id: UUID,
    exposure_id: UUID,
    data: NFPAExposureDeconComplete,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Record that the decontamination an exposure called for was done.

    An exposure is logged when it happens and the gear is cleaned later, so
    this is the ordinary way a pending one is closed.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    org_id = str(current_user.organization_id)
    record = (
        await db.execute(
            select(NFPAExposureRecord)
            .where(
                NFPAExposureRecord.id == str(exposure_id),
                NFPAExposureRecord.item_id == str(item_id),
                NFPAExposureRecord.organization_id == org_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if not record:
        raise HTTPException(status_code=404, detail="Exposure record not found")

    problem = None
    if not record.decon_required:
        problem = "This exposure did not require decontamination."
    elif record.decon_completed:
        problem = "Decontamination is already recorded for this exposure."
    elif data.decon_completed_date < record.exposure_date:
        problem = "The decontamination date cannot be before the exposure."
    elif data.decon_completed_date > await resolve_org_today(db, org_id):
        problem = "The decontamination date cannot be in the future."
    if problem:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=problem)

    record.decon_completed = True
    record.decon_completed_date = data.decon_completed_date
    if data.decon_method:
        record.decon_method = data.decon_method
    await db.commit()
    await db.refresh(record)

    await log_audit_event(
        db=db,
        event_type="nfpa_exposure_decon_completed",
        event_category="inventory",
        severity="info",
        event_data={
            "item_id": str(item_id),
            "exposure_id": str(exposure_id),
            "decon_completed_date": str(data.decon_completed_date),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return record


# --- NFPA Dashboard ---


@router.get("/nfpa/summary", response_model=NFPASummaryResponse)
async def get_nfpa_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """Get NFPA compliance dashboard summary."""
    from sqlalchemy import func as sa_func

    org_id = str(current_user.organization_id)
    today = await resolve_org_today(db, org_id)
    from datetime import timedelta

    retirement_warning_date = today + timedelta(days=180)
    # Retired gear is on none of the lists these totals sit above.
    active_items = select(InventoryItem.id).where(
        InventoryItem.organization_id == org_id,
        InventoryItem.active.is_(True),
    )

    # Total NFPA items
    total_result = await db.execute(
        select(sa_func.count(NFPAItemCompliance.id)).where(
            NFPAItemCompliance.organization_id == org_id,
            NFPAItemCompliance.item_id.in_(active_items),
        )
    )
    total_nfpa = total_result.scalar() or 0

    # Nearing retirement (within 180 days)
    nearing_result = await db.execute(
        select(sa_func.count(NFPAItemCompliance.id)).where(
            NFPAItemCompliance.organization_id == org_id,
            NFPAItemCompliance.expected_retirement_date != None,  # noqa: E711
            NFPAItemCompliance.expected_retirement_date <= retirement_warning_date,
            NFPAItemCompliance.is_retired_by_age == False,  # noqa: E712
            NFPAItemCompliance.item_id.in_(active_items),
        )
    )
    nearing_retirement = nearing_result.scalar() or 0

    # Overdue inspection (items with next_inspection_due in the past)
    overdue_result = await db.execute(
        select(sa_func.count(InventoryItem.id)).where(
            InventoryItem.organization_id == org_id,
            InventoryItem.next_inspection_due != None,  # noqa: E711
            InventoryItem.next_inspection_due < today,
            InventoryItem.active == True,  # noqa: E712
            InventoryItem.id.in_(
                select(NFPAItemCompliance.item_id).where(
                    NFPAItemCompliance.organization_id == org_id
                )
            ),
        )
    )
    overdue_inspection = overdue_result.scalar() or 0

    # Pending decontamination
    pending_decon_result = await db.execute(
        select(sa_func.count(NFPAExposureRecord.id)).where(
            NFPAExposureRecord.organization_id == org_id,
            NFPAExposureRecord.decon_required == True,  # noqa: E712
            NFPAExposureRecord.decon_completed == False,  # noqa: E712
            NFPAExposureRecord.item_id.in_(active_items),
        )
    )
    pending_decon = pending_decon_result.scalar() or 0

    # Unique ensembles
    ensemble_result = await db.execute(
        select(sa_func.count(sa_func.distinct(NFPAItemCompliance.ensemble_id))).where(
            NFPAItemCompliance.organization_id == org_id,
            NFPAItemCompliance.ensemble_id != None,  # noqa: E711
            NFPAItemCompliance.item_id.in_(active_items),
        )
    )
    ensembles_count = ensemble_result.scalar() or 0

    return {
        "total_nfpa_items": total_nfpa,
        "nearing_retirement": nearing_retirement,
        "overdue_inspection": overdue_inspection,
        "pending_decon": pending_decon,
        "ensembles_count": ensembles_count,
    }


@router.get("/nfpa/retirement-due")
async def get_nfpa_retirement_due(
    days_ahead: int = Query(180, ge=1, le=730),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """List items approaching NFPA 10-year retirement deadline."""
    from datetime import timedelta

    org_id = str(current_user.organization_id)
    today = await resolve_org_today(db, org_id)
    cutoff = today + timedelta(days=days_ahead)

    result = await db.execute(
        select(NFPAItemCompliance, InventoryItem)
        .join(InventoryItem, NFPAItemCompliance.item_id == InventoryItem.id)
        .where(
            NFPAItemCompliance.organization_id == org_id,
            NFPAItemCompliance.expected_retirement_date != None,  # noqa: E711
            NFPAItemCompliance.expected_retirement_date <= cutoff,
            NFPAItemCompliance.is_retired_by_age == False,  # noqa: E712
            InventoryItem.active == True,  # noqa: E712
        )
        .order_by(NFPAItemCompliance.expected_retirement_date)
    )

    items = []
    for compliance, item in result.all():
        items.append(
            {
                "item_id": item.id,
                "item_name": item.name,
                "serial_number": item.serial_number,
                "manufacture_date": (
                    compliance.manufacture_date.isoformat()
                    if compliance.manufacture_date
                    else None
                ),
                "expected_retirement_date": (
                    compliance.expected_retirement_date.isoformat()
                    if compliance.expected_retirement_date
                    else None
                ),
                "days_remaining": (
                    (compliance.expected_retirement_date - today).days
                    if compliance.expected_retirement_date
                    else None
                ),
                "ensemble_id": compliance.ensemble_id,
            }
        )

    return {"items": items, "total": len(items)}


# ============================================
# WebSocket — Real-Time Inventory Updates
# ============================================


@router.websocket("/ws")
async def inventory_websocket(
    websocket: WebSocket,
):
    """
    WebSocket endpoint for real-time inventory change notifications.

    Authentication: the httpOnly ``access_token`` cookie, which browsers send
    with the handshake. A ``?token=`` query parameter is not accepted: a
    bearer token in a URL is written to proxy and server access logs, where
    anyone who reads them can replay it until it expires.

    Events pushed to clients:
        { "type": "inventory_changed", "action": "...", "data": {...} }

    Actions: item_created, item_updated, item_assigned, item_unassigned,
             item_checked_out, item_checked_in, distribute_items, batch_return,
             pool_issued, pool_returned, item_retired, write_off_reviewed
    """
    allowed_origins = settings.ALLOWED_ORIGINS
    if isinstance(allowed_origins, str):
        allowed_origins = [
            origin.strip() for origin in allowed_origins.split(",") if origin.strip()
        ]
    if not is_websocket_origin_allowed(
        websocket.headers.get("origin"),
        websocket.headers.get("host"),
        allowed_origins,
    ):
        await websocket.close(code=1008, reason="Origin not allowed")
        return

    # Accept the WebSocket upgrade first so that close codes are delivered
    # to the client.  Without accept(), Starlette sends a bare HTTP 403
    # which the browser surfaces as a generic error (no close code).
    await websocket.accept()

    token = websocket.cookies.get("access_token")
    if not token:
        from loguru import logger

        logger.warning("Inventory WS rejected: no access_token cookie")
        await websocket.close(code=4001, reason="Missing token")
        return

    # Authenticate through AuthService so the socket honors the SAME checks as
    # every HTTP request: token type must be "access" (a refresh token can't be
    # used here), a matching server-side UserSession must exist (so logout /
    # password-change / refresh-rotation immediately revoke the socket), and the
    # session's expiry / idle-timeout are enforced. A bare decode_token() would
    # accept any signed, unexpired token — including revoked or refresh tokens.
    try:
        from app.core.database import async_session_factory
        from app.services.auth_service import AuthService

        async with async_session_factory() as db:
            auth_service = AuthService(db)
            user = await auth_service.get_user_from_token(token)
            if not user:
                await websocket.close(code=4001, reason="Invalid or revoked session")
                return
            # get_current_user applies this to every HTTP request; a socket
            # never passes through it.
            station = auth_service.sign_in.station if auth_service.sign_in else None
            if station is not None and not station_allows(
                station.areas, "GET", websocket.url.path
            ):
                await websocket.close(code=4003, reason="Not open on this station")
                return
            if station is None and await in_station_browser(db, websocket):
                await websocket.close(code=4001, reason="Not signed in here")
                return
            org_id = user.organization_id
            # The stream names which member is issued, assigned or checked out
            # which item. Reading another member's gear is inventory.manage
            # only (INV-9), and both pages that open this socket are already
            # gated on it, so nobody else has a reason to hold one open.
            may_watch = _has_permission(
                "inventory.manage", _collect_user_permissions(user)
            )

            # The router's module gate stands aside for WebSocket handshakes
            # (see get_request_enabled_modules), so the switch is enforced
            # here, once the user and therefore the organization are known.
            enabled = (
                await OrganizationService(db).get_enabled_modules(org_id)
            ).enabled_modules
    except Exception:
        await websocket.close(code=4001, reason="Invalid or expired token")
        return

    if "inventory" not in enabled:
        # 4003 is final on the client: useInventoryWebSocket does not retry it.
        await websocket.close(code=4003, reason="Inventory module is not enabled")
        return

    if not may_watch:
        # 4003 is final on the client, so a refused caller does not retry.
        await websocket.close(code=4003, reason="Requires inventory.manage")
        return

    if not await ws_manager.connect(websocket, org_id):
        # Org is at its connection cap; connect() already closed the socket.
        return
    try:
        while True:
            # Keep alive — clients can send pings or we just wait
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        ws_manager.disconnect(websocket, org_id)


# ============================================
# Size Variant Quick-Create
# ============================================


@router.post(
    "/items/create-variants",
    response_model=SizeVariantCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_size_variants(
    data: SizeVariantCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create multiple pool items from a base name with size/color variants.

    E.g. "Dept Polo" with sizes ["S", "M", "L", "XL"] and colors ["Navy", "White"]
    creates 8 items: "Dept Polo — S — Navy", "Dept Polo — S — White", etc.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    try:
        items, variant_group_id, skipped_count = await service.create_size_variants(
            organization_id=current_user.organization_id,
            created_by=current_user.id,
            base_name=data.base_name,
            sizes=list(data.sizes),
            colors=data.colors,
            styles=list(data.styles) if data.styles is not None else None,
            create_variant_group=data.create_variant_group,
            category_id=data.category_id,
            quantity_per_variant=data.quantity_per_variant,
            replacement_cost=data.replacement_cost,
            purchase_price=data.purchase_price,
            unit_of_measure=data.unit_of_measure,
            location_id=data.location_id,
            storage_area_id=data.storage_area_id,
            station=data.station,
            notes=data.notes,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(str(e)),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_variants_created",
        event_category="inventory",
        severity="info",
        event_data={
            "base_name": data.base_name,
            "sizes": data.sizes,
            "colors": data.colors,
            "styles": data.styles,
            "count": len(items),
            "skipped": skipped_count,
            "variant_group_id": variant_group_id,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return SizeVariantCreateResponse(
        created_count=len(items),
        skipped_count=skipped_count,
        items=[InventoryItemResponse.model_validate(i) for i in items],
        variant_group_id=variant_group_id,
    )


# ============================================
# Bulk Issuance
# ============================================


@router.post(
    "/items/{item_id}/bulk-issue",
    response_model=BulkIssuanceResponse,
    status_code=status.HTTP_201_CREATED,
)
async def bulk_issue_from_pool(
    item_id: UUID,
    data: BulkIssuanceRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Issue a pool item to multiple members at once.

    Useful for new recruit onboarding or uniform distribution.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    targets = [
        {
            "user_id": t.user_id,
            "quantity": t.quantity,
            "issue_reason": t.issue_reason,
        }
        for t in data.targets
    ]

    results = await service.bulk_issue_from_pool(
        item_id=item_id,
        targets=targets,
        organization_id=current_user.organization_id,
        issued_by=current_user.id,
        idempotency_key=data.idempotency_key,
    )

    successful = sum(1 for r in results if r["success"])
    failed = len(results) - successful

    await log_audit_event(
        db=db,
        event_type="inventory_bulk_issued",
        event_category="inventory",
        severity="info",
        event_data={
            "item_id": str(item_id),
            "total_targets": len(targets),
            "successful": successful,
            "failed": failed,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "bulk_issued",
        {"item_id": str(item_id), "count": successful},
    )

    return BulkIssuanceResponse(
        item_id=item_id,
        total=len(results),
        successful=successful,
        failed=failed,
        results=[
            BulkIssuanceResultItem(
                user_id=r["user_id"],
                success=r["success"],
                issuance_id=r.get("issuance_id"),
                error=r.get("error"),
            )
            for r in results
        ],
    )


# ============================================
# Issuance Allowances
# ============================================


@router.get("/allowances", response_model=List[IssuanceAllowanceResponse])
async def list_allowances(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """List all issuance allowances for the organization."""
    result = await db.execute(
        select(IssuanceAllowance).where(
            IssuanceAllowance.organization_id == str(current_user.organization_id)
        )
    )
    allowances = result.scalars().all()
    return [IssuanceAllowanceResponse.model_validate(a) for a in allowances]


@router.post(
    "/allowances",
    response_model=IssuanceAllowanceResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_allowance(
    data: IssuanceAllowanceCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Create an issuance allowance (e.g. 3 polo shirts/year per firefighter)."""
    # XC-1: an allowance keyed on another organization's category or position
    # would never match one of our issuances, so the cap it promises would
    # silently not apply.
    try:
        await assert_in_org(
            db,
            InventoryCategory,
            data.category_id,
            current_user.organization_id,
            label="category",
        )
        await assert_in_org(
            db,
            Position,
            data.role_id,
            current_user.organization_id,
            allow_none=True,
            label="position",
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )

    # One allowance per category and position. The category row is locked so two
    # requests are judged in turn; the unique key alone does not cover "all
    # members", whose position is NULL.
    await db.execute(
        select(InventoryCategory.id)
        .where(
            InventoryCategory.id == str(data.category_id),
            InventoryCategory.organization_id == str(current_user.organization_id),
        )
        .with_for_update()
    )
    taken = await db.scalar(
        select(IssuanceAllowance.id)
        .where(
            IssuanceAllowance.organization_id == str(current_user.organization_id),
            IssuanceAllowance.category_id == str(data.category_id),
            (
                IssuanceAllowance.role_id == str(data.role_id)
                if data.role_id
                else IssuanceAllowance.role_id.is_(None)
            ),
        )
        .limit(1)
        .with_for_update()
    )
    if taken:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "This category already has an allowance for "
                f"{'that position' if data.role_id else 'all members'}. "
                "Edit that one instead."
            ),
        )

    allowance = IssuanceAllowance(
        organization_id=str(current_user.organization_id),
        category_id=str(data.category_id),
        role_id=str(data.role_id) if data.role_id else None,
        max_quantity=data.max_quantity,
        period_type=data.period_type,
        created_by=str(current_user.id),
    )
    db.add(allowance)
    await db.commit()
    await db.refresh(allowance)

    await log_audit_event(
        db=db,
        event_type="issuance_allowance_created",
        event_category="inventory",
        severity="info",
        event_data={
            "allowance_id": allowance.id,
            "category_id": str(data.category_id),
            "role_id": str(data.role_id) if data.role_id else None,
            "max_quantity": data.max_quantity,
            "period_type": data.period_type,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return IssuanceAllowanceResponse.model_validate(allowance)


@router.put("/allowances/{allowance_id}", response_model=IssuanceAllowanceResponse)
async def update_allowance(
    allowance_id: UUID,
    data: IssuanceAllowanceUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Update an issuance allowance."""
    result = await db.execute(
        select(IssuanceAllowance)
        .where(IssuanceAllowance.id == str(allowance_id))
        .where(IssuanceAllowance.organization_id == str(current_user.organization_id))
    )
    allowance = result.scalar_one_or_none()
    if not allowance:
        raise HTTPException(status_code=404, detail="Allowance not found")

    if data.max_quantity is not None:
        allowance.max_quantity = data.max_quantity
    if data.period_type is not None:
        allowance.period_type = data.period_type
    if data.is_active is not None:
        allowance.is_active = data.is_active

    await db.commit()
    await db.refresh(allowance)

    await log_audit_event(
        db=db,
        event_type="issuance_allowance_updated",
        event_category="inventory",
        severity="info",
        event_data={
            "allowance_id": str(allowance_id),
            "fields_updated": list(data.model_dump(exclude_unset=True).keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return IssuanceAllowanceResponse.model_validate(allowance)


@router.delete("/allowances/{allowance_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_allowance(
    allowance_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Delete an issuance allowance."""
    result = await db.execute(
        select(IssuanceAllowance)
        .where(IssuanceAllowance.id == str(allowance_id))
        .where(IssuanceAllowance.organization_id == str(current_user.organization_id))
    )
    allowance = result.scalar_one_or_none()
    if not allowance:
        raise HTTPException(status_code=404, detail="Allowance not found")

    await db.delete(allowance)
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="issuance_allowance_deleted",
        event_category="inventory",
        severity="info",
        event_data={"allowance_id": str(allowance_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.get(
    "/allowances/check/{user_id}/{category_id}",
    response_model=AllowanceCheckResponse,
)
async def check_member_allowance(
    user_id: UUID,
    category_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Check a member's remaining issuance allowance for a category.

    Members can check their own allowance. Quartermasters (inventory.manage)
    can check any member's, as on the departure clearance route.

    **Authentication required**
    """
    # INV-8: inventory.view is baseline, so it let any member read a
    # colleague's issuance history by category.
    _require_self_or_quartermaster(user_id, current_user)
    service = InventoryService(db)
    # Resolve the member's highest-priority position for role-specific allowances
    role_id = await service._get_primary_role_id(user_id, current_user.organization_id)
    check = await service.check_allowance(
        user_id=user_id,
        category_id=category_id,
        organization_id=current_user.organization_id,
        role_id=role_id,
    )
    return AllowanceCheckResponse(
        category_id=category_id,
        max_quantity=check["max_quantity"],
        issued_this_period=check["issued_this_period"],
        remaining=check["remaining"],
        period_type=check["period_type"],
    )


# ============================================
# Cost Recovery (Charge for Lost/Damaged)
# ============================================


@router.put(
    "/issuances/{issuance_id}/charge",
    response_model=ItemIssuanceResponse,
)
async def update_issuance_charge(
    issuance_id: UUID,
    data: IssuanceChargeRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Record a cost-recovery charge on an issuance (for lost/damaged items).

    Set charge_status to "charged" to bill the member, or "waived" to forgive.
    A charge needs an amount. Changing one already applied, including back to
    "pending", needs a reason, which the audit log keeps, and the amount that
    was on screen; if the charge has changed since, the answer is 409.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    try:
        success, error = await service.update_issuance_charge(
            issuance_id=issuance_id,
            organization_id=current_user.organization_id,
            charge_status=data.charge_status,
            charge_amount=data.charge_amount,
            reason=data.reason,
            expected_amount=data.expected_amount,
            actor=current_user,
        )
    except IssuanceChargeChangedError as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
        )

    if not success:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or "Unknown error"),
        )

    # The org filter is redundant — update_issuance_charge above resolves the
    # issuance in-org and the handler 400s otherwise — and is here so the
    # re-read is not a by-id query kept safe only by what happened earlier in
    # the handler (CLAUDE.md pitfall #14).
    result = await db.execute(
        select(ItemIssuance)
        .where(ItemIssuance.id == str(issuance_id))
        .where(ItemIssuance.organization_id == str(current_user.organization_id))
    )
    issuance = result.scalar_one()
    return ItemIssuanceResponse.model_validate(issuance)


# ============================================
# Charge Management Endpoints
# ============================================


@router.get(
    "/charges",
    response_model=ChargeManagementResponse,
)
async def get_charges(
    charge_status: Optional[str] = Query(None, description="Filter by charge status"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    List all issuances with active charges (pending/charged/waived) for admin management.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    data = await service.get_charges(
        organization_id=current_user.organization_id,
        charge_status_filter=charge_status,
    )

    return ChargeManagementResponse(
        items=[IssuanceChargeListItem(**item) for item in data["items"]],
        total=data["total"],
        total_pending=data["total_pending"],
        total_charged=data["total_charged"],
        total_waived=data["total_waived"],
    )


# ============================================
# Return Request Endpoints
# ============================================


@router.post(
    "/return-requests",
    response_model=ReturnRequestResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_return_request(
    data: ReturnRequestCreate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Submit a return request for quartermaster review.

    Members use this to declare intent to return equipment. The quartermaster
    is told, and must approve before the actual return is processed.

    **Authentication required**
    """
    service = InventoryService(db)
    request_obj, error = await service.create_return_request(
        organization_id=current_user.organization_id,
        requester_id=current_user.id,
        return_type=data.return_type,
        item_id=data.item_id,
        assignment_id=data.assignment_id,
        issuance_id=data.issuance_id,
        checkout_id=data.checkout_id,
        quantity_returning=data.quantity_returning,
        reported_condition=data.reported_condition,
        member_notes=data.member_notes,
    )

    if not request_obj:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or "Unknown error"),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_return_requested",
        event_category="inventory",
        severity="info",
        event_data={
            "return_request_id": str(request_obj.id),
            "item_id": str(data.item_id),
            "return_type": data.return_type,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    background_tasks.add_task(
        send_return_notice_submitted,
        str(current_user.organization_id),
        str(request_obj.id),
    )

    # Build response with requester name
    resp = ReturnRequestResponse.model_validate(request_obj)
    resp.requester_name = current_user.display_name
    return resp


@router.get(
    "/return-requests",
    response_model=List[ReturnRequestResponse],
)
async def list_return_requests(
    # Typed as the enum so an unknown status is a 422 naming the valid values,
    # not a ValueError raised from the service's enum conversion as a 500.
    request_status: Optional[ReturnRequestStatus] = Query(None, alias="status"),
    mine_only: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List return requests. Members see their own; admins see all.

    **Authentication required**
    """
    service = InventoryService(db)

    # Non-managers may only ever see their own return requests, regardless of
    # the mine_only flag; only inventory.manage holders may list all members'.
    can_manage = _has_permission(
        "inventory.manage", _collect_user_permissions(current_user)
    )
    requester_id = None if (can_manage and not mine_only) else current_user.id

    requests = await service.get_return_requests(
        organization_id=current_user.organization_id,
        status_filter=request_status,
        requester_id=requester_id,
    )

    result = []
    for req in requests:
        resp = ReturnRequestResponse.model_validate(req)
        # Enrich with names
        if req.requester:
            resp.requester_name = req.requester.display_name
        if req.reviewer:
            resp.reviewer_name = req.reviewer.display_name
        result.append(resp)

    return result


@router.put(
    "/return-requests/{request_id}/review",
    response_model=Dict[str, Any],
)
async def review_return_request(
    request_id: UUID,
    data: ReturnRequestReview,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Approve or deny a return request. On approval, the actual return is executed.
    ``inspected`` completes a notice a direct return already marked received,
    recording the inspection without moving stock again.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    success, error = await service.review_return_request(
        request_id=request_id,
        organization_id=current_user.organization_id,
        reviewer_id=current_user.id,
        status=data.status,
        review_notes=data.review_notes,
        observed_condition=data.observed_condition,
        verified_identifier=data.verified_identifier,
        received_quantity=data.received_quantity,
        follow_up=data.follow_up,
    )

    if not success:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=sanitize_error_message(error or "Unknown error"),
        )

    await log_audit_event(
        db=db,
        event_type="inventory_return_reviewed",
        event_category="inventory",
        severity="info",
        event_data={
            "return_request_id": str(request_id),
            "decision": data.status,
            "observed_condition": data.observed_condition,
            "received_quantity": data.received_quantity,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await _publish_inventory_event(
        str(current_user.organization_id),
        "return_request_reviewed",
        {"request_id": str(request_id), "status": data.status},
    )

    return {
        "id": str(request_id),
        "status": data.status,
        "message": f"Return request {data.status}",
    }


# ============================================
# Issuance History Endpoint
# ============================================


@router.get(
    "/users/{user_id}/issuance-history",
    response_model=List[ItemIssuanceResponse],
)
async def get_user_issuance_history(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get full issuance history (active + returned) for a member.

    Members can view their own history. Quartermasters
    (inventory.manage) can view any member's.

    **Authentication required**
    """
    _require_self_or_quartermaster(user_id, current_user)

    service = InventoryService(db)
    issuances = await service.get_user_issuance_history(
        user_id=user_id,
        organization_id=current_user.organization_id,
    )
    return [ItemIssuanceResponse.model_validate(iss) for iss in issuances]


# ------------------------------------------------------------------
# Reorder Requests
# ------------------------------------------------------------------


def _reorder_response(req) -> ReorderRequestResponse:
    """Serialize a reorder request with the names behind its ids.

    Relationships are read out of ``__dict__`` rather than by attribute: a
    just-created request has none of them loaded, and touching one would
    trigger a lazy load, which raises under asyncio. A missing key means the
    caller did not eager-load it, so the name is simply left unset.
    """
    resp: ReorderRequestResponse = ReorderRequestResponse.model_validate(req)
    resp.quantity_outstanding = max(
        0, req.quantity_requested - (req.quantity_received or 0)
    )
    requester = req.__dict__.get("requester")
    if requester is not None:
        resp.requester_name = requester.display_name
    approver = req.__dict__.get("approver")
    if approver is not None:
        resp.approver_name = approver.display_name
    vendor = req.__dict__.get("vendor_record")
    if vendor is not None:
        resp.vendor_name = vendor.name
    return resp


@router.get("/reorder-requests", response_model=list[ReorderRequestResponse])
async def list_reorder_requests(
    status: str | None = Query(None, description="Filter by status"),
    urgency: str | None = Query(None, description="Filter by urgency"),
    search: str | None = Query(None, description="Search by item name"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    List reorder requests for the organization.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    requests = await service.list_reorder_requests(
        organization_id=current_user.organization_id,
        status=status,
        urgency=urgency,
        search=search,
    )
    return [_reorder_response(req) for req in requests]


@router.get("/reorder-requests/{request_id}", response_model=ReorderRequestResponse)
async def get_reorder_request(
    request_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Get a single reorder request.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    req = await service.get_reorder_request(request_id, current_user.organization_id)
    if not req:
        raise HTTPException(status_code=404, detail="Reorder request not found")
    return _reorder_response(req)


@router.post(
    "/reorder-requests",
    response_model=ReorderRequestResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_reorder_request(
    data: ReorderRequestCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create a new reorder request.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    reorder, error = await service.create_reorder_request(
        organization_id=current_user.organization_id,
        data=data.model_dump(exclude_unset=True),
        requested_by=current_user.id,
    )
    if error or reorder is None:
        raise HTTPException(status_code=400, detail=sanitize_error_message(error or ""))
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="reorder_request_created",
        event_category="inventory",
        severity="info",
        event_data={
            "resource_type": "reorder_request",
            "resource_id": str(reorder.id),
            "item_name": reorder.item_name,
            "quantity": reorder.quantity_requested,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    return _reorder_response(reorder)


@router.post(
    "/reorder-requests/{request_id}/transition", response_model=ReorderRequestResponse
)
async def transition_reorder_request(
    request_id: UUID,
    data: ReorderTransitionRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    service = InventoryService(db)
    payload = data.model_dump(exclude_unset=True)
    reorder, error = await service.transition_reorder_request(
        request_id, current_user.organization_id, payload, current_user.id
    )
    if error:
        raise HTTPException(
            status_code=409 if "another user" in error else 400,
            detail=sanitize_error_message(error),
        )
    await log_audit_event(
        db=db,
        event_type="reorder_status_transition",
        event_category="inventory",
        severity="info",
        event_data={
            "resource_type": "reorder_request",
            "resource_id": str(reorder.id),
            "action": data.action,
            "status": reorder.status.value,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )
    await db.commit()
    return _reorder_response(
        await service.get_reorder_request(
            request_id, current_user.organization_id, True
        )
    )


@router.post(
    "/reorder-requests/{request_id}/correct-status",
    response_model=ReorderRequestResponse,
)
async def correct_reorder_status(
    request_id: UUID,
    data: ReorderCorrectionRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    service = InventoryService(db)
    reorder, error = await service.correct_reorder_status(
        request_id, current_user.organization_id, data.model_dump()
    )
    if error:
        raise HTTPException(
            status_code=409 if "another user" in error else 400,
            detail=sanitize_error_message(error),
        )
    await log_audit_event(
        db=db,
        event_type="reorder_status_corrected",
        event_category="inventory",
        severity="warning",
        event_data={
            "resource_type": "reorder_request",
            "resource_id": str(reorder.id),
            "status": data.status,
            "reason": data.reason,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )
    await db.commit()
    return _reorder_response(
        await service.get_reorder_request(
            request_id, current_user.organization_id, True
        )
    )


@router.post(
    "/reorder-requests/{request_id}/receipts", response_model=ReorderRequestResponse
)
async def receive_reorder_stock(
    request_id: UUID,
    data: ReorderReceiptCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    service = InventoryService(db)
    reorder, error = await service.receive_reorder(
        request_id, current_user.organization_id, data.model_dump(), current_user.id
    )
    if error:
        raise HTTPException(
            status_code=409 if ("already" in error or "another user" in error) else 400,
            detail=sanitize_error_message(error),
        )
    await log_audit_event(
        db=db,
        event_type="reorder_stock_received",
        event_category="inventory",
        severity="info",
        event_data={
            "resource_type": "reorder_request",
            "resource_id": str(reorder.id),
            "quantity": data.quantity,
            "idempotency_key": data.idempotency_key,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )
    await db.commit()
    return _reorder_response(
        await service.get_reorder_request(
            request_id, current_user.organization_id, True
        )
    )


@router.patch("/reorder-requests/{request_id}", response_model=ReorderRequestResponse)
async def update_reorder_request(
    request_id: UUID,
    data: ReorderRequestUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Update a reorder request (status, vendor info, costs, etc.).

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    reorder, error = await service.update_reorder_request(
        request_id=request_id,
        organization_id=current_user.organization_id,
        data=data.model_dump(exclude_unset=True),
        current_user_id=current_user.id,
    )
    if error or reorder is None:
        raise HTTPException(status_code=400, detail=sanitize_error_message(error or ""))
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="reorder_request_updated",
        event_category="inventory",
        severity="info",
        event_data={
            "resource_type": "reorder_request",
            "resource_id": str(reorder.id),
            "status": (
                reorder.status.value
                if hasattr(reorder.status, "value")
                else reorder.status
            ),
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    return _reorder_response(reorder)


@router.delete("/reorder-requests/{request_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_reorder_request(
    request_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Delete a pending reorder request.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    error = await service.delete_reorder_request(
        request_id, current_user.organization_id
    )
    if error:
        raise HTTPException(status_code=400, detail=sanitize_error_message(error))
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="reorder_request_deleted",
        event_category="inventory",
        severity="info",
        event_data={
            "resource_type": "reorder_request",
            "resource_id": str(request_id),
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )


# ============================================
# Variant Group Endpoints
# ============================================


@router.get("/variant-groups", response_model=List[ItemVariantGroupResponse])
async def list_variant_groups(
    active_only: bool = Query(True),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    List all variant groups.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    groups = await service.get_variant_groups(
        current_user.organization_id, active_only=active_only
    )
    return [ItemVariantGroupResponse.model_validate(g) for g in groups]


@router.post(
    "/variant-groups",
    response_model=ItemVariantGroupResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_variant_group(
    data: ItemVariantGroupCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create a variant group for grouping pool item variants.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    group, error = await service.create_variant_group(
        organization_id=current_user.organization_id,
        data=data.model_dump(),
        created_by=UUID(current_user.id),
    )
    if error:
        raise HTTPException(status_code=400, detail=sanitize_error_message(error))
    await db.commit()
    await db.refresh(group)
    payload = ItemVariantGroupResponse.model_validate(group)
    await log_audit_event(
        db=db,
        event_type="variant_group_created",
        event_category="inventory",
        severity="info",
        event_data={
            "resource_type": "variant_group",
            "resource_id": str(payload.id),
            "name": payload.name,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )
    return payload


@router.get(
    "/variant-groups/{group_id}",
    response_model=ItemVariantGroupDetailResponse,
)
async def get_variant_group(
    group_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Get a variant group with its member items.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    group = await service.get_variant_group_by_id(
        group_id, current_user.organization_id
    )
    if not group:
        raise HTTPException(status_code=404, detail="Variant group not found")
    response = ItemVariantGroupDetailResponse.model_validate(group)
    # A retired size is not stock: it would sit in the matrix as a red zero.
    response.items = [item for item in response.items if item.active]
    return response


@router.patch(
    "/variant-groups/{group_id}",
    response_model=ItemVariantGroupResponse,
)
async def update_variant_group(
    group_id: UUID,
    data: ItemVariantGroupUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Update a variant group.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    updates = data.model_dump(exclude_unset=True)
    group, error = await service.update_variant_group(
        group_id,
        current_user.organization_id,
        updates,
    )
    if error or group is None:
        raise HTTPException(
            status_code=400,
            detail=sanitize_error_message(error or "Variant group not found"),
        )
    await db.commit()
    await db.refresh(group)
    if "name" in updates:
        # A rename also rewrites the product segment of every member item's
        # name, so it is recorded and broadcast like any other item edit.
        await log_audit_event(
            db=db,
            event_type="inventory_variant_group_renamed",
            event_category="inventory",
            severity="info",
            event_data={"variant_group_id": str(group.id), "name": group.name},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await _publish_inventory_event(
            str(current_user.organization_id),
            "variant_group_renamed",
            {"variant_group_id": str(group.id)},
        )
    return ItemVariantGroupResponse.model_validate(group)


@router.delete("/variant-groups/{group_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_variant_group(
    group_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Delete (deactivate) a variant group.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    success, error = await service.delete_variant_group(
        group_id, current_user.organization_id
    )
    if not success:
        raise HTTPException(status_code=400, detail=sanitize_error_message(error or ""))

    await log_audit_event(
        db=db,
        event_type="variant_group_deleted",
        event_category="inventory",
        severity="info",
        event_data={"resource_type": "variant_group", "resource_id": str(group_id)},
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )


# ============================================
# Equipment Kit Endpoints
# ============================================


@router.get("/kits", response_model=List[EquipmentKitResponse])
async def list_equipment_kits(
    active_only: bool = Query(True),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    List all equipment kit templates.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    kits = await service.get_equipment_kits(
        current_user.organization_id, active_only=active_only
    )
    responses = []
    for kit in kits:
        payload = EquipmentKitResponse.model_validate(kit)
        payload.item_count = len(kit.line_items or [])
        responses.append(payload)
    return responses


@router.post(
    "/kits",
    response_model=EquipmentKitDetailResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_equipment_kit(
    data: EquipmentKitCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create an equipment kit template.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    kit, error = await service.create_equipment_kit(
        organization_id=current_user.organization_id,
        data=data.model_dump(),
        created_by=UUID(current_user.id),
    )
    if error or kit is None:
        raise HTTPException(status_code=400, detail=sanitize_error_message(error or ""))
    await db.commit()
    # Re-fetch with relationships
    kit = await service.get_equipment_kit_by_id(
        UUID(kit.id), current_user.organization_id
    )
    payload = EquipmentKitDetailResponse.model_validate(kit)
    payload.item_count = len(payload.line_items)
    await log_audit_event(
        db=db,
        event_type="equipment_kit_created",
        event_category="inventory",
        severity="info",
        event_data={
            "resource_type": "equipment_kit",
            "resource_id": str(payload.id),
            "name": payload.name,
            "item_count": payload.item_count,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )
    return payload


# Declared before /kits/{kit_id}: that route would otherwise claim the path and
# reject "product-options" as an invalid UUID.
@router.get("/kits/product-options", response_model=List[KitProductOptionResponse])
async def list_kit_product_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    The catalog grouped into products, for choosing what a kit line issues.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    return await service.get_kit_product_options(current_user.organization_id)


@router.get("/kits/{kit_id}", response_model=EquipmentKitDetailResponse)
async def get_equipment_kit(
    kit_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Get a kit with its items.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    service = InventoryService(db)
    kit = await service.get_equipment_kit_by_id(kit_id, current_user.organization_id)
    if not kit:
        raise HTTPException(status_code=404, detail="Equipment kit not found")
    return EquipmentKitDetailResponse.model_validate(kit)


@router.patch("/kits/{kit_id}", response_model=EquipmentKitResponse)
async def update_equipment_kit(
    kit_id: UUID,
    data: EquipmentKitUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Update a kit's metadata and optionally replace its line items.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    kit, error = await service.update_equipment_kit(
        kit_id,
        current_user.organization_id,
        data.model_dump(exclude_unset=True),
    )
    if error:
        raise HTTPException(status_code=400, detail=sanitize_error_message(error))
    await db.commit()
    kit = await service.get_equipment_kit_by_id(kit_id, current_user.organization_id)
    payload = EquipmentKitResponse.model_validate(kit)
    payload.item_count = len(kit.line_items or []) if kit else 0
    await log_audit_event(
        db=db,
        event_type="equipment_kit_updated",
        event_category="inventory",
        severity="info",
        event_data={
            "resource_type": "equipment_kit",
            "resource_id": str(kit_id),
            "name": payload.name,
            "fields_updated": sorted(data.model_dump(exclude_unset=True)),
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )
    return payload


@router.delete("/kits/{kit_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_equipment_kit(
    kit_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Delete (deactivate) an equipment kit template.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    success, error = await service.delete_equipment_kit(
        kit_id, current_user.organization_id
    )
    if not success:
        raise HTTPException(status_code=400, detail=sanitize_error_message(error or ""))

    await log_audit_event(
        db=db,
        event_type="equipment_kit_deleted",
        event_category="inventory",
        severity="info",
        event_data={"resource_type": "equipment_kit", "resource_id": str(kit_id)},
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )


@router.get("/kits/{kit_id}/issue-plan", response_model=KitIssuePlanResponse)
async def get_kit_issue_plan(
    kit_id: UUID,
    user_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Preview a kit issue: each line sized from the member's size preferences.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    plan, error = await service.get_kit_issue_plan(
        kit_id, user_id, current_user.organization_id
    )
    if error or plan is None:
        raise HTTPException(status_code=404, detail=sanitize_error_message(error or ""))
    return plan


@router.post("/kits/{kit_id}/issue/{user_id}")
async def issue_kit_to_member(
    kit_id: UUID,
    user_id: UUID,
    body: KitIssueRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Issue all items in a kit to a member.

    The body carries the quartermaster's size choices per line;
    lines left out are issued in the member's recorded size. It can also name
    optional lines to skip. `lines_left_out` in the response names the optional
    lines that could not be issued, such as one with no stock.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    selections = {str(line): str(item) for line, item in body.selections.items()}
    left_out: list[str] = []
    items_issued, error = await service.issue_kit_to_member(
        kit_id=kit_id,
        user_id=user_id,
        organization_id=current_user.organization_id,
        issued_by=UUID(current_user.id),
        selections=selections,
        idempotency_key=body.idempotency_key,
        skipped_lines={str(line) for line in body.skipped_lines},
        left_out=left_out,
    )
    if error:
        raise HTTPException(status_code=400, detail=sanitize_error_message(error))
    await db.commit()

    if service.repeated_request:
        return {"message": "Kit issued successfully", "items_issued": items_issued}

    await log_audit_event(
        db=db,
        event_type="kit_issued",
        event_category="inventory",
        severity="info",
        event_data={
            "resource_type": "equipment_kit",
            "resource_id": str(kit_id),
            "target_user_id": str(user_id),
            "items_count": items_issued,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    return {
        "message": "Kit issued successfully",
        "items_issued": items_issued,
        "lines_left_out": left_out,
    }


# ============================================
# Member Size Preferences Endpoints
# ============================================


@router.get(
    "/members/{user_id}/size-preferences",
    response_model=MemberSizePreferencesResponse | None,
)
async def get_member_size_preferences(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get a member's size preferences, or ``null`` if they have none saved.

    Members can view their own sizes. Quartermasters (inventory.manage) can
    view any member's, as on the departure clearance route.

    A member with no sizes saved is a normal state, and the quartermaster's
    sizes dialog asks on every opening: a 404 here logged a failed request on
    an ordinary visit. A member the caller cannot see (another department's,
    or no such member) answers ``null`` too, the same answer it gave as a 404
    before, so nothing about them is revealed.

    **Authentication required**
    """
    # INV-9: inventory.view is baseline, so it let any member read a
    # colleague's uniform measurements. This gate must stay ahead of the
    # lookup, so a refused caller learns nothing, not even "none saved".
    _require_self_or_quartermaster(user_id, current_user)
    service = InventoryService(db)
    prefs = await service.get_member_size_preferences(
        user_id, current_user.organization_id
    )
    if not prefs:
        return None
    return MemberSizePreferencesResponse.model_validate(prefs)


@router.put(
    "/members/{user_id}/size-preferences",
    response_model=MemberSizePreferencesResponse,
)
async def upsert_member_size_preferences(
    user_id: UUID,
    data: MemberSizePreferencesCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Create or update a member's size preferences.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    prefs, error = await service.upsert_member_size_preferences(
        user_id=user_id,
        organization_id=current_user.organization_id,
        data=data.model_dump(exclude_unset=True),
    )
    if error:
        raise HTTPException(status_code=400, detail=sanitize_error_message(error))
    await db.commit()
    await db.refresh(prefs)
    return MemberSizePreferencesResponse.model_validate(prefs)


@router.get(
    "/my/size-preferences",
    response_model=MemberSizePreferencesResponse | None,
)
async def get_my_size_preferences(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get the current user's own size preferences, or ``null`` if none are saved.

    A member's own uniform sizes, like the gear issued to them and the
    requests they raise, are their own record — every sibling endpoint behind
    "My Issued Gear" requires only authentication, and these two are
    documented as "self, login required".

    Having no sizes saved is the normal state for a new member, and My Sizes
    asks on every opening: a 404 here logged a failed request on an ordinary
    first visit. The officer-facing read of another member's sizes answers
    the same way.

    **Authentication required**
    """
    service = InventoryService(db)
    prefs = await service.get_member_size_preferences(
        UUID(current_user.id), current_user.organization_id
    )
    if not prefs:
        return None
    return MemberSizePreferencesResponse.model_validate(prefs)


@router.put(
    "/my/size-preferences",
    response_model=MemberSizePreferencesResponse,
)
async def upsert_my_size_preferences(
    data: MemberSizePreferencesCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Create or update the current user's own size preferences.

    Self-scoped like the GET above: the row written is keyed on
    ``current_user``, so this grants no reach over anyone else's sizes. The
    officer-facing endpoints for another member's sizes keep their own gates
    (``inventory.view`` to read, ``inventory.manage`` to write).

    **Authentication required**
    """
    service = InventoryService(db)
    prefs, error = await service.upsert_member_size_preferences(
        user_id=UUID(current_user.id),
        organization_id=current_user.organization_id,
        data=data.model_dump(exclude_unset=True),
    )
    if error:
        raise HTTPException(status_code=400, detail=sanitize_error_message(error))
    await db.commit()
    await db.refresh(prefs)
    return MemberSizePreferencesResponse.model_validate(prefs)


@router.get("/label-preset")
async def get_label_preset(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Get the inventory label-printer preset for the current user's
    highest-priority position (so a role's printer choice follows whoever
    fills it, on any computer). ``preset`` is null when none is saved.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    return await LabelService(db).get_preset(
        user_id=UUID(current_user.id),
        organization_id=current_user.organization_id,
        module="inventory",
    )


@router.put("/label-preset")
async def set_label_preset(
    data: LabelPresetUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """
    Save the inventory label-printer preset for the current user's
    highest-priority position.

    **Authentication required**
    **Requires permission: inventory.view**
    """
    try:
        result = await LabelService(db).set_preset(
            user_id=UUID(current_user.id),
            organization_id=current_user.organization_id,
            module="inventory",
            preset=data.preset,
            custom_width=data.custom_width,
            custom_height=data.custom_height,
            symbology=data.symbology,
            extra_lines=(
                data.extra_lines if "extra_lines" in data.model_fields_set else UNSET
            ),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await db.commit()
    return result


@router.get("/label-setups", response_model=List[LabelSetupResponse])
async def list_label_setups(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    List the organization's saved inventory label print setups.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    return await LabelService(db).list_setups(current_user.organization_id, "inventory")


@router.post("/label-setups", response_model=List[LabelSetupResponse])
async def save_label_setup(
    data: LabelSetupSave,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Save a named inventory label print setup for the whole organization,
    replacing one with the same name. Returns the organization's setups.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    try:
        if data.printer_id is not None:
            # A client-supplied foreign key stored in organization JSON:
            # check it is this organization's printer first (pitfall 14c).
            await LabelPrinterService(db).get_printer(
                data.printer_id, current_user.organization_id
            )
        setups = await LabelService(db).save_setup(
            current_user.organization_id, "inventory", data.model_dump()
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await db.commit()
    return setups


@router.delete("/label-setups/{setup_id}", response_model=List[LabelSetupResponse])
async def delete_label_setup(
    setup_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    Delete one of the organization's saved inventory label print setups.
    Returns the setups that remain.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    setups = await LabelService(db).delete_setup(
        current_user.organization_id, "inventory", setup_id
    )
    if setups is None:
        raise HTTPException(status_code=404, detail="Setup not found")
    await db.commit()
    return setups


# =====================================================================
# Stock Lots (ready replacement stock: lot # + expiration + quantity)
# =====================================================================


@router.get(
    "/items/{item_id}/lots",
    response_model=list[InventoryLotResponse],
)
async def list_item_lots(
    item_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """List ready-stock lots for an item (soonest-to-expire first)."""
    service = InventoryService(db)
    return await service.list_lots(item_id, str(current_user.organization_id))


@router.get(
    "/items/{item_id}/stock-movements",
    response_model=StockMovementListResponse,
)
async def list_item_stock_movements(
    item_id: str,
    skip: int = Query(0, ge=0),
    limit: int = Query(25, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """
    List every change to an item's on-hand stock, newest first

    Names the members stock was issued to, so it is for inventory managers.

    **Authentication required**
    **Requires permission: inventory.manage**
    """
    service = InventoryService(db)
    org_id = str(current_user.organization_id)
    rows, total = await service.list_stock_movements(
        item_id, org_id, skip=skip, limit=limit
    )
    return StockMovementListResponse(items=rows, total=total, skip=skip, limit=limit)


@router.post(
    "/items/{item_id}/lots",
    response_model=InventoryLotResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_item_lot(
    item_id: str,
    data: InventoryLotCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Add a ready-stock lot (lot number, expiration, quantity) to an item."""
    service = InventoryService(db)
    try:
        lot = await service.add_lot(
            item_id=item_id,
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True, exclude={"idempotency_key"}),
            created_by=str(current_user.id),
            idempotency_key=data.idempotency_key,
        )
    except StockRequestKeyReusedError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if lot is None:
        raise HTTPException(status_code=404, detail="Item not found")
    return lot


@router.post(
    "/lots/bulk",
    response_model=list[InventoryLotResponse],
    status_code=status.HTTP_201_CREATED,
)
async def add_lots_bulk(
    data: InventoryLotBulkCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Receive a delivery: add one dated stock lot per item line, in one pass.

    Pre-stocked lots become selectable replacements in the equipment-check
    swap picker, so a crew pulling an expired or used unit has fresh stock to
    put on the truck.
    """
    service = InventoryService(db)
    try:
        return await service.add_lots_bulk(
            organization_id=str(current_user.organization_id),
            entries=[e.model_dump(exclude_unset=True) for e in data.entries],
            created_by=str(current_user.id),
            idempotency_key=data.idempotency_key,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))


@router.patch(
    "/lots/{lot_id}",
    response_model=InventoryLotResponse,
)
async def update_item_lot(
    lot_id: str,
    data: InventoryLotUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
    at_station: AtStation = False,
):
    """Update a stock lot (quantity, expiration, lot number, notes).

    A quantity is sent with ``expected_quantity``, the count it was loaded with;
    409 when the lot has changed since.
    """
    service = InventoryService(db)
    try:
        lot = await service.update_lot(
            lot_id=lot_id,
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
            updated_by=str(current_user.id),
            at_station=at_station,
        )
    except LotQuantityChangedError as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
        )
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=safe_error_detail(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if lot is None:
        raise HTTPException(status_code=404, detail="Lot not found")
    return lot


@router.delete("/lots/{lot_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_item_lot(
    lot_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.manage")),
):
    """Delete a stock lot.

    Refused (409) while it holds units, or when it was received against a
    reorder.
    """
    service = InventoryService(db)
    try:
        deleted = await service.delete_lot(
            lot_id,
            str(current_user.organization_id),
            deleted_by=str(current_user.id),
        )
    except (LotHoldsUnitsError, LotReceivedAgainstReorderError) as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
        )
    if not deleted:
        raise HTTPException(status_code=404, detail="Lot not found")


@router.get(
    "/lots/expiring",
    response_model=list[ExpiringLotResponse],
)
async def list_expiring_lots(
    days_ahead: int = Query(30, ge=1, le=365),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("inventory.view")),
):
    """List in-stock lots expired or expiring within N days, with item name.

    Lots under an active recall follow, whatever their date, flagged
    ``recalled``. The dashboard counts the two apart in the same way.
    """
    service = InventoryService(db)
    org_id = str(current_user.organization_id)
    today = await resolve_org_today(db, org_id)
    expiring = await service.get_expiring_lots(
        org_id, days_ahead, today=today, include_recalled=False
    )
    recalled = await service.get_recalled_shelf_lots(org_id)
    result: list[ExpiringLotResponse] = []
    for lot, item_name, is_recalled in [
        *((lot, name, False) for lot, name in expiring),
        *((lot, name, True) for lot, name in recalled),
    ]:
        days_until = (lot.expiration_date - today).days if lot.expiration_date else None
        result.append(
            ExpiringLotResponse.model_validate(lot, from_attributes=True).model_copy(
                update={
                    "item_name": item_name,
                    "days_until_expiration": days_until,
                    "recalled": is_recalled,
                }
            )
        )
    return result
