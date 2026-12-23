"""
Inventory Pydantic Schemas

Request and response schemas for inventory-related endpoints.
"""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Annotated, Any, Dict, List, Literal, Optional
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from app.models.inventory_stock_movement import StockMovementReason
from app.schemas.base import UTCDateTime, UTCResponseBase
from app.schemas.column_bounds import (
    FLOAT32_MAX,
    INT32_MAX,
    INT32_MIN,
    MONEY_MAX,
)
from app.utils.garment_styles import FIT_VALUES, first_conflicting_axis
from app.utils.item_aliases import normalize_aliases
from app.utils.label_renderer import SHEET_LABELS_PER_PAGE, SYMBOLOGY_CODE128

_response_config = ConfigDict(from_attributes=True)

# Length-bounded free-text input. Caps unbounded user-entered notes/descriptions/
# reasons on request schemas to prevent oversized payloads (DB bloat / abuse).
# Applied to request schemas only; response schemas mirror stored data unchanged.
FreeText = Annotated[str, StringConstraints(max_length=2000)]

# A name that is only spaces is not a name: it stores, lists as a blank row, and
# cannot be found or told apart. Trimmed before the length check so "   " is
# refused the same way "" is.
EntityName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
]


def _blank_identifier_to_none(value: Optional[str]) -> Optional[str]:
    """Trim an item identifier; a blank one means "none".

    serial_number, asset_tag and barcode are unique per organization, and two
    items each carrying "" collide on that constraint exactly as two carrying
    the same real tag would.
    """
    if value is None:
        return None
    return value.strip() or None


def _validate_external_website(value: Optional[str]) -> Optional[str]:
    """Allow only absolute HTTP(S) URLs in user-controlled link targets."""
    if value is None:
        return value
    parsed = urlsplit(value)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        raise ValueError("website must be an absolute HTTP or HTTPS URL")
    return value


# ============================================
# Enum Literal Types
# Mirrors the SQLAlchemy enums in app.models.inventory so that
# Pydantic rejects invalid values at request-parsing time.
# ============================================

ItemTypeLiteral = Literal[
    "uniform",
    "ppe",
    "tool",
    "equipment",
    "vehicle",
    "electronics",
    "consumable",
    "other",
    "medical",
]

ItemConditionLiteral = Literal[
    "excellent", "good", "fair", "poor", "damaged", "out_of_service", "retired"
]

# Subset used in return/check-in flows (no "out_of_service" or "retired")
ReturnConditionLiteral = Literal["excellent", "good", "fair", "poor", "damaged"]

ItemStatusLiteral = Literal[
    "available",
    "assigned",
    "checked_out",
    "in_maintenance",
    "lost",
    "stolen",
    "retired",
]

MaintenanceTypeLiteral = Literal[
    "inspection",
    "repair",
    "cleaning",
    "testing",
    "calibration",
    "replacement",
    "preventive",
    "routine_inspection",
    "advanced_inspection",
    "independent_inspection",
    "advanced_cleaning",
    "decontamination",
]

#: The maintenance types that ARE an inspection.
#:
#: Two rules read this and they must not drift apart: the create validator,
#: which requires a pass/fail result on a completed inspection and forbids one
#: anywhere else, and InventoryService.create_maintenance_record, which lets
#: only these advance an item's ``last_inspection_date`` and the
#: ``next_inspection_due`` derived from it. A repair is service, not an
#: inspection, and must not move an NFPA deadline (CLAUDE.md pitfall #29 — one
#: definition, and the duplicate is a reference to it).
INSPECTION_MAINTENANCE_TYPES = frozenset(
    {
        "inspection",
        "routine_inspection",
        "advanced_inspection",
        "independent_inspection",
    }
)


def is_inspection_type(value: Any) -> bool:
    """Whether a maintenance type is an inspection, given a string OR the enum.

    Both spellings reach this rule. A create payload carries the plain string
    Pydantic validated out of ``MaintenanceTypeLiteral``; a record read back
    from the database carries ``MaintenanceType``, whose ``str()`` is
    ``"MaintenanceType.ROUTINE_INSPECTION"`` and matches nothing. Comparing the
    raw ``str()`` therefore silently answers False for every stored record --
    which would gate out genuine inspections as well as repairs, the failure
    this helper exists to make impossible at the third call site rather than
    the first.
    """
    return getattr(value, "value", value) in INSPECTION_MAINTENANCE_TYPES


AssignmentTypeLiteral = Literal["permanent", "temporary"]

TrackingTypeLiteral = Literal["individual", "pool"]

ClearanceStatusLiteral = Literal[
    "initiated", "in_progress", "completed", "closed_incomplete"
]

ClearanceDispositionLiteral = Literal[
    "pending", "returned", "returned_damaged", "written_off", "waived"
]

# Subset used in resolve-clearance-item (no "pending")
ResolveDispositionLiteral = Literal[
    "returned", "returned_damaged", "written_off", "waived"
]

RequestTypeLiteral = Literal["checkout", "issuance", "purchase", "return"]
RequestStatusLiteral = Literal["pending", "approved", "denied", "fulfilled"]
RequestPriorityLiteral = Literal["low", "normal", "high"]
ReviewStatusLiteral = Literal["approved", "denied"]
RequestedDurationLiteral = Literal["temporary", "ongoing"]
FulfillmentTypeLiteral = Literal["checkout", "assignment", "issuance"]

StorageTypeLiteral = Literal[
    "rack", "shelf", "box", "cabinet", "drawer", "bin", "other"
]

WriteOffReasonLiteral = Literal[
    "lost", "damaged_beyond_repair", "obsolete", "stolen", "other"
]
WriteOffStatusLiteral = Literal["pending", "approved", "denied"]

NFPAInspectionLevelLiteral = Literal["routine", "advanced", "independent"]
ContaminationLevelLiteral = Literal["none", "light", "moderate", "heavy", "gross"]
ExposureTypeLiteral = Literal[
    "structure_fire",
    "vehicle_fire",
    "wildland_fire",
    "hazmat",
    "bloodborne_pathogen",
    "chemical",
    "smoke",
    "other",
]
EnsembleRoleLiteral = Literal["coat", "pants", "helmet", "gloves", "boots", "hood"]
NFPARecommendationLiteral = Literal["pass", "repair", "advanced_cleaning", "retire"]

ClearanceSourceTypeLiteral = Literal["assignment", "checkout", "issuance"]

DepartureTypeLiteral = Literal["dropped_voluntary", "dropped_involuntary", "retired"]

StandardSizeLiteral = Literal[
    "xxs",
    "xs",
    "s",
    "m",
    "l",
    "xl",
    "xxl",
    "xxxl",
    "xxxxl",
    "6",
    "6.5",
    "7",
    "7.5",
    "8",
    "8.5",
    "9",
    "9.5",
    "10",
    "10.5",
    "11",
    "11.5",
    "12",
    "12.5",
    "13",
    "14",
    "15",
    "28",
    "30",
    "32",
    "34",
    "36",
    "38",
    "40",
    "42",
    "44",
    "46",
    "one_size",
    "custom",
]

GarmentStyleLiteral = Literal[
    "short_sleeve",
    "long_sleeve",
    "mens",
    "womens",
    "unisex",
    "v_neck",
    "crew_neck",
    "polo",
    "button_down",
    "quarter_zip",
]

# ============================================
# Vendor Schemas
# ============================================


class InventoryVendorContactBase(BaseModel):
    """Shared fields for a named person at a vendor"""

    name: str = Field(..., min_length=1, max_length=255)
    title: Optional[str] = Field(None, max_length=150)
    email: Optional[str] = Field(None, max_length=255)
    phone: Optional[str] = Field(None, max_length=50)
    phone_extension: Optional[str] = Field(None, max_length=20)
    notes: Optional[FreeText] = None
    is_primary: bool = False


class InventoryVendorContactCreate(InventoryVendorContactBase):
    """Schema for adding a contact to a vendor"""


class InventoryVendorContactUpdate(BaseModel):
    """Schema for updating a vendor contact"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    title: Optional[str] = Field(None, max_length=150)
    email: Optional[str] = Field(None, max_length=255)
    phone: Optional[str] = Field(None, max_length=50)
    phone_extension: Optional[str] = Field(None, max_length=20)
    notes: Optional[FreeText] = None
    is_primary: Optional[bool] = None


class InventoryVendorContactResponse(UTCResponseBase):
    """Schema for a vendor contact response"""

    id: UUID
    organization_id: UUID
    vendor_id: UUID
    name: str
    title: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    phone_extension: Optional[str] = None
    notes: Optional[str] = None
    is_primary: bool = False
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class InventoryVendorBase(BaseModel):
    """Shared vendor fields"""

    name: str = Field(..., min_length=1, max_length=255)
    account_number: Optional[str] = Field(None, max_length=100)
    website: Optional[str] = Field(None, max_length=255)
    phone: Optional[str] = Field(None, max_length=50)
    email: Optional[str] = Field(None, max_length=255)
    fax: Optional[str] = Field(None, max_length=50)
    address_line1: Optional[str] = Field(None, max_length=255)
    address_line2: Optional[str] = Field(None, max_length=255)
    city: Optional[str] = Field(None, max_length=100)
    state: Optional[str] = Field(None, max_length=100)
    postal_code: Optional[str] = Field(None, max_length=20)
    country: Optional[str] = Field(None, max_length=100)
    payment_terms: Optional[str] = Field(None, max_length=100)
    notes: Optional[FreeText] = None
    is_preferred: bool = False

    _website_must_be_http = field_validator("website")(_validate_external_website)


class InventoryVendorCreate(InventoryVendorBase):
    """Schema for creating a vendor, optionally with its contacts in one pass"""

    contacts: List[InventoryVendorContactCreate] = Field(
        default_factory=list, max_length=50
    )


class InventoryVendorUpdate(BaseModel):
    """Schema for updating a vendor"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    account_number: Optional[str] = Field(None, max_length=100)
    website: Optional[str] = Field(None, max_length=255)
    phone: Optional[str] = Field(None, max_length=50)
    email: Optional[str] = Field(None, max_length=255)
    fax: Optional[str] = Field(None, max_length=50)
    address_line1: Optional[str] = Field(None, max_length=255)
    address_line2: Optional[str] = Field(None, max_length=255)
    city: Optional[str] = Field(None, max_length=100)
    state: Optional[str] = Field(None, max_length=100)
    postal_code: Optional[str] = Field(None, max_length=20)
    country: Optional[str] = Field(None, max_length=100)
    payment_terms: Optional[str] = Field(None, max_length=100)
    notes: Optional[FreeText] = None
    is_preferred: Optional[bool] = None
    is_active: Optional[bool] = None

    _website_must_be_http = field_validator("website")(_validate_external_website)


class InventoryVendorResponse(UTCResponseBase):
    """Schema for a vendor response"""

    id: UUID
    organization_id: UUID
    name: str
    account_number: Optional[str] = None
    website: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    fax: Optional[str] = None
    address_line1: Optional[str] = None
    address_line2: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    postal_code: Optional[str] = None
    country: Optional[str] = None
    payment_terms: Optional[str] = None
    notes: Optional[str] = None
    is_preferred: bool = False
    is_active: bool = True
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None

    contacts: List[InventoryVendorContactResponse] = []
    # Populated by the API: how much of the catalog came from this vendor, and
    # what is still on order with them.
    item_count: int = 0
    open_reorder_count: int = 0
    total_purchase_value: Optional[Decimal] = None

    model_config = _response_config


class UnlinkedVendorName(UTCResponseBase):
    """A supplier name typed onto rows that were never attached to a vendor."""

    name: str
    item_count: int = 0
    reorder_count: int = 0

    model_config = _response_config


class VendorAttachNameRequest(BaseModel):
    """Attach every row carrying this typed-in name to a vendor."""

    name: str = Field(..., min_length=1, max_length=255)


class VendorAttachNameResult(UTCResponseBase):
    """What the attach touched."""

    items_linked: int = 0
    reorders_linked: int = 0

    model_config = _response_config


class VendorMergeRequest(BaseModel):
    """Fold `source_vendor_id` into the vendor named in the path."""

    source_vendor_id: UUID


class VendorMergeResult(UTCResponseBase):
    """What the merge moved, and between which two vendors."""

    items_moved: int = 0
    reorders_moved: int = 0
    contacts_moved: int = 0
    # Named so the confirmation can say what happened rather than echo ids.
    merged_name: str
    vendor_name: str

    model_config = _response_config


# ============================================
# Category Schemas
# ============================================


class InventoryCategoryBase(BaseModel):
    """Base inventory category schema"""

    name: EntityName
    description: Optional[FreeText] = None
    item_type: ItemTypeLiteral
    parent_category_id: Optional[UUID] = None
    requires_assignment: bool = False
    requires_serial_number: bool = False
    requires_maintenance: bool = False
    low_stock_threshold: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    nfpa_tracking_enabled: bool = False
    allow_self_checkout: bool = False
    self_checkout_loan_days: Optional[int] = Field(None, ge=1, le=365)
    metadata: Optional[Dict[str, Any]] = None


class InventoryCategoryCreate(InventoryCategoryBase):
    """Schema for creating a new inventory category"""


class InventoryCategoryUpdate(BaseModel):
    """Schema for updating an inventory category"""

    name: Optional[EntityName] = None
    description: Optional[FreeText] = None
    item_type: Optional[ItemTypeLiteral] = None
    parent_category_id: Optional[UUID] = None
    requires_assignment: Optional[bool] = None
    requires_serial_number: Optional[bool] = None
    requires_maintenance: Optional[bool] = None
    low_stock_threshold: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    nfpa_tracking_enabled: Optional[bool] = None
    allow_self_checkout: Optional[bool] = None
    self_checkout_loan_days: Optional[int] = Field(None, ge=1, le=365)
    metadata: Optional[Dict[str, Any]] = None
    active: Optional[bool] = None


class InventoryCategoryResponse(InventoryCategoryBase):
    """Schema for inventory category response"""

    id: UUID
    organization_id: UUID
    active: bool
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None
    # Override: DB column is "extra_data"; SQLAlchemy reserves "metadata" as a class attr
    metadata: Optional[Dict[str, Any]] = Field(None, validation_alias="extra_data")
    # Active items filed here. Set by the medical category list only; other
    # lists leave it empty rather than report a count they did not take.
    item_count: Optional[int] = None
    # An active sibling (same parent and domain) has the same name, trimmed and
    # case-folded. Only duplicates stored before names were checked can be in
    # this state; the gear and medical category lists set it, other responses
    # leave it false.
    duplicate_name: bool = False

    model_config = ConfigDict(from_attributes=True, populate_by_name=True)


class UncountedPosition(BaseModel):
    """A truck position whose stock is assumed at target: nobody counted it."""

    template_item_id: str
    # The vehicle, when the checklist names one; None for a template written
    # for an apparatus type, which has no single truck to open.
    apparatus_id: Optional[str] = None
    where: str


class MedicalExpiringStockRow(BaseModel):
    """A medical supply expiring soon, on a shelf or aboard an apparatus.

    ``where`` is the storage path for a shelf lot and the checklist's own
    naming ("Medic 1 › Main Compartment › Jump Bag") for truck stock, so the
    one list says where to go to pull it.
    """

    key: str
    location: Literal["shelf", "apparatus"]
    inventory_item_id: str
    item_name: Optional[str] = None
    item_size: Optional[str] = None
    # The shelf lot, or the checklist position the units sit in.
    lot_id: Optional[str] = None
    template_item_id: Optional[str] = None
    # The apparatus the units are aboard, when the checklist names one.
    apparatus_id: Optional[str] = None
    lot_number: Optional[str] = None
    expiration_date: Optional[date] = None
    days_until_expiration: Optional[int] = None
    quantity: int = 0
    where: Optional[str] = None
    # Under an active recall of its lot number: pull it, whatever its date.
    recalled: bool = False


class LotRecallCreate(BaseModel):
    """Record a manufacturer's recall of one lot number of one supply."""

    inventory_item_id: str = Field(..., min_length=1, max_length=36)
    lot_number: str = Field(..., min_length=1, max_length=100)
    reason: Optional[str] = Field(None, max_length=1000)

    @field_validator("lot_number")
    @classmethod
    def _lot_number_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Enter the recalled lot number")
        return value.strip()


class LotRecallLift(BaseModel):
    """Why a recall no longer applies (entered in error, or cleared)."""

    note: str = Field(..., min_length=1, max_length=1000)

    @field_validator("note")
    @classmethod
    def _note_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Say why the recall is lifted")
        return value.strip()


class LotRecallResponse(BaseModel):
    """A recall, with what of the lot is still to be pulled."""

    id: str
    inventory_item_id: str
    item_name: Optional[str] = None
    item_size: Optional[str] = None
    lot_number: str
    reason: Optional[str] = None
    recalled_at: Optional[datetime] = None
    lifted_at: Optional[datetime] = None
    lift_note: Optional[str] = None
    # Units still carrying the number: in the stock room, and aboard trucks.
    units_on_shelf: int = 0
    units_aboard: int = 0


class MedicalStorageRoom(BaseModel):
    """A room or place a supply can be filed under."""

    id: str
    name: str


class MedicalStorageAreaOption(BaseModel):
    """An active storage area, with its room and readable path resolved."""

    id: str
    name: str
    label: Optional[str] = None
    storage_type: Optional[str] = None
    parent_id: Optional[str] = None
    location_id: Optional[str] = None
    location_name: Optional[str] = None
    # "Cabinet B › Shelf 2": the area's own name last.
    path: str


class MedicalStorageOptionsResponse(BaseModel):
    """What the medical supply form can file a supply under."""

    rooms: List[MedicalStorageRoom] = Field(default_factory=list)
    areas: List[MedicalStorageAreaOption] = Field(default_factory=list)


class InventoryCategoryDeleteResult(BaseModel):
    """What a permanent category delete did"""

    category_name: str
    items_moved: int
    moved_to_name: Optional[str] = None


# ============================================
# Guided Setup Schemas
# ============================================


class InventorySetupStatus(BaseModel):
    """Record counts backing the guided inventory setup workflow"""

    rooms: int
    storage_areas: int
    categories: int
    items: int
    is_complete: bool


class CategoryPresetResponse(BaseModel):
    """A starter category the setup workflow can create in one step"""

    key: str
    name: str
    description: str
    item_type: ItemTypeLiteral
    requires_assignment: bool
    requires_serial_number: bool
    requires_maintenance: bool
    nfpa_tracking_enabled: bool
    low_stock_threshold: Optional[int] = None
    # True when the organization already has a category by this name, so the
    # workflow can show it as done rather than offering a duplicate.
    exists: bool = False


class CategoryPresetApplyRequest(BaseModel):
    """Schema for creating a batch of starter categories"""

    keys: List[str] = Field(..., min_length=1, max_length=50)


class CategoryPresetApplyResponse(BaseModel):
    """Result of applying starter categories"""

    created: List[InventoryCategoryResponse]
    # Names that already existed and were left untouched.
    skipped: List[str] = []


# ============================================
# Item Schemas
# ============================================


class InventoryItemBase(BaseModel):
    """Base inventory item schema"""

    category_id: Optional[UUID] = None
    name: EntityName
    description: Optional[FreeText] = None
    manufacturer: Optional[str] = Field(None, max_length=255)
    model_number: Optional[str] = Field(None, max_length=255)
    also_called: Optional[List[str]] = None
    serial_number: Optional[str] = Field(None, max_length=255)
    asset_tag: Optional[str] = Field(None, max_length=255)
    barcode: Optional[str] = Field(None, max_length=255)
    purchase_date: Optional[date] = None
    purchase_price: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    purchase_order: Optional[str] = Field(None, max_length=255)
    # Legacy free-text name; `vendor_id` is the tracked link and takes priority
    # in the UI wherever both are set.
    vendor: Optional[str] = Field(None, max_length=255)
    vendor_id: Optional[UUID] = None
    warranty_expiration: Optional[date] = None
    expected_lifetime_years: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    current_value: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    replacement_cost: Optional[Decimal] = Field(
        None, ge=0, le=MONEY_MAX, description="Cost to charge for lost/damaged item"
    )
    size: Optional[str] = Field(None, max_length=50)
    color: Optional[str] = Field(None, max_length=50)
    weight: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    location_id: Optional[UUID] = None
    storage_location: Optional[str] = Field(None, max_length=255)
    storage_area_id: Optional[UUID] = None
    station: Optional[str] = Field(None, max_length=100)
    condition: ItemConditionLiteral = "good"
    status: ItemStatusLiteral = "available"
    status_notes: Optional[FreeText] = None
    tracking_type: TrackingTypeLiteral = "individual"
    quantity: int = Field(default=1, ge=0, le=INT32_MAX)
    unit_of_measure: Optional[str] = Field(None, max_length=50)
    reorder_point: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    # Kept on the apparatus only; see InventoryItem.apparatus_only.
    apparatus_only: bool = False
    inspection_interval_days: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    min_rank_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    restricted_to_positions: Optional[List[str]] = None
    notes: Optional[FreeText] = None
    custom_fields: Optional[Dict[str, Any]] = None
    attachments: Optional[List[str]] = None
    standard_size: Optional[StandardSizeLiteral] = None
    style: Optional[GarmentStyleLiteral] = None
    # The garment's full style. The ten GarmentStyle values are four orthogonal
    # axes (sleeve / fit / neckline / closure), so one shirt carries several;
    # `style` above is the derived primary, kept for readers that predate this.
    style_attributes: Optional[List[GarmentStyleLiteral]] = None
    variant_group_id: Optional[UUID] = None

    @field_validator("serial_number", "asset_tag", "barcode")
    @classmethod
    def _settle_identifier(cls, value: Optional[str]) -> Optional[str]:
        return _blank_identifier_to_none(value)

    @field_validator("style_attributes")
    @classmethod
    def _one_style_per_axis(cls, value: Optional[List[str]]) -> Optional[List[str]]:
        """Reject two attributes from one axis at the boundary, not silently.

        "Short Sleeve AND Long Sleeve" is not a garment. Dropping one quietly
        would store something the caller never asked for, so this answers 422
        naming the axis instead. The variant builder cannot produce this — it
        emits one per axis by construction — but a hand-written API call can.
        """
        if value is None:
            return None
        conflict = first_conflicting_axis(value)
        if conflict:
            raise ValueError(f"Only one {conflict} style may be set on an item")
        return value

    @field_validator("also_called")
    @classmethod
    def _settle_also_called(cls, value: Optional[List[str]]) -> Optional[List[str]]:
        return normalize_aliases(value)


class InventoryItemCreate(InventoryItemBase):
    """Schema for creating a new inventory item"""


class InventoryItemBulkEntry(BaseModel):
    """One line of a pasted or imported list of catalog items.

    Deliberately a small subset of the full create schema. This path exists to
    get names into the catalog fast — the detail that matters per item is
    edited afterwards, on the item, where there is room for it.
    """

    name: EntityName
    description: Optional[FreeText] = None
    category_id: Optional[UUID] = None
    unit_of_measure: Optional[str] = Field(None, max_length=50)
    quantity: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    reorder_point: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    tracking_type: Optional[TrackingTypeLiteral] = None


class InventoryItemBulkCreate(BaseModel):
    """A list of catalog items entered in one pass."""

    entries: List[InventoryItemBulkEntry] = Field(..., min_length=1, max_length=500)


class InventoryItemBulkResult(BaseModel):
    """What a bulk create wrote, and what it left alone."""

    created: int = 0
    # Names already in the catalog. Reported rather than rejected so re-pasting
    # a list that grew by two lines does the obvious thing.
    skipped: List[str] = []
    item_ids: List[UUID] = []


class InventoryItemUpdate(BaseModel):
    """Schema for updating an inventory item"""

    category_id: Optional[UUID] = None
    name: Optional[EntityName] = None
    description: Optional[FreeText] = None
    manufacturer: Optional[str] = Field(None, max_length=255)
    model_number: Optional[str] = Field(None, max_length=255)
    also_called: Optional[List[str]] = None
    serial_number: Optional[str] = Field(None, max_length=255)
    asset_tag: Optional[str] = Field(None, max_length=255)
    barcode: Optional[str] = Field(None, max_length=255)
    purchase_date: Optional[date] = None
    purchase_price: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    purchase_order: Optional[str] = Field(None, max_length=255)
    vendor: Optional[str] = Field(None, max_length=255)
    vendor_id: Optional[UUID] = None
    warranty_expiration: Optional[date] = None
    expected_lifetime_years: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    current_value: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    replacement_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    size: Optional[str] = Field(None, max_length=50)
    color: Optional[str] = Field(None, max_length=50)
    weight: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    location_id: Optional[UUID] = None
    storage_location: Optional[str] = Field(None, max_length=255)
    storage_area_id: Optional[UUID] = None
    station: Optional[str] = Field(None, max_length=100)
    condition: Optional[ItemConditionLiteral] = None
    status: Optional[ItemStatusLiteral] = None
    status_notes: Optional[FreeText] = None
    tracking_type: Optional[TrackingTypeLiteral] = None
    quantity: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    # The count the editor loaded. Sent with ``quantity``, it refuses the write
    # when stock was issued or received while the form was open. Not a column.
    expected_quantity: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    unit_of_measure: Optional[str] = Field(None, max_length=50)
    reorder_point: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    apparatus_only: Optional[bool] = None
    last_inspection_date: Optional[date] = None
    next_inspection_due: Optional[date] = None
    inspection_interval_days: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    min_rank_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    restricted_to_positions: Optional[List[str]] = None
    notes: Optional[FreeText] = None
    custom_fields: Optional[Dict[str, Any]] = None
    attachments: Optional[List[str]] = None
    standard_size: Optional[StandardSizeLiteral] = None
    style: Optional[GarmentStyleLiteral] = None
    style_attributes: Optional[List[GarmentStyleLiteral]] = None
    variant_group_id: Optional[UUID] = None
    active: Optional[bool] = None

    @field_validator("serial_number", "asset_tag", "barcode")
    @classmethod
    def _settle_identifier(cls, value: Optional[str]) -> Optional[str]:
        return _blank_identifier_to_none(value)

    @field_validator("style_attributes")
    @classmethod
    def _one_style_per_axis(cls, value: Optional[List[str]]) -> Optional[List[str]]:
        """See InventoryItemBase._one_style_per_axis."""
        if value is None:
            return None
        conflict = first_conflicting_axis(value)
        if conflict:
            raise ValueError(f"Only one {conflict} style may be set on an item")
        return value

    @field_validator("also_called")
    @classmethod
    def _settle_also_called(cls, value: Optional[List[str]]) -> Optional[List[str]]:
        return normalize_aliases(value)


class InventoryItemResponse(InventoryItemBase):
    """Schema for inventory item response"""

    id: UUID
    organization_id: UUID
    assigned_to_user_id: Optional[UUID] = None
    # Set by the detail endpoint, which eager-loads the holder. The list
    # endpoints leave it None rather than joining a user per row.
    assigned_to_name: Optional[str] = None
    # Name of the linked vendor, filled in by the endpoints that eager-load it.
    # Falls back to the legacy free-text `vendor` in the UI when unset.
    vendor_name: Optional[str] = None
    assigned_date: Optional[datetime] = None
    quantity_issued: int = 0
    last_inspection_date: Optional[date] = None
    next_inspection_due: Optional[date] = None
    active: bool
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None

    # When a label was last confirmed printed for this item, and by whom. Null
    # means it needs one — including after its barcode value changed.
    label_printed_at: Optional[datetime] = None
    label_printed_by: Optional[UUID] = None
    # Who confirmed that label, by name. Set only by the detail endpoint and
    # only for callers who manage inventory, like assigned_to_name.
    label_printed_by_name: Optional[str] = None

    # Ready units across the item's in-date stock lots, and whether it is
    # stocked that way at all. Lots and `quantity` are separate ledgers, so a
    # consumable kept as dated stock has a `quantity` nothing maintains; a
    # display that shows only that column reports a stale number. Null when
    # the item has no lots — there is nothing to prefer over `quantity`.
    lot_stock: Optional[int] = None
    is_lot_stocked: bool = False
    # The soonest expiry among units still in stock (expired ones included),
    # on the shelf or aboard an apparatus, and its distance from the
    # department's today; then which of the two it is and where ("Medic 1 ›
    # Jump Bag", or the storage path). Set by the medical supply list only;
    # other lists leave all four empty.
    next_expiration_date: Optional[date] = None
    days_until_next_expiration: Optional[int] = None
    next_expiration_location: Optional[Literal["shelf", "apparatus"]] = None
    next_expiration_where: Optional[str] = None
    # Where it is: "Station 1 › Supply Room › Shelf 2" from the item's room
    # and storage area, and how many apparatus checklists carry it. Set by the
    # medical supply list only; other lists leave both empty.
    storage_path: Optional[str] = None
    apparatus_count: Optional[int] = None
    # Each apparatus position carrying it, as the checklist names it:
    # "Medic 1 › Main Compartment › Jump Bag". Medical supply list only.
    apparatus_places: Optional[List[str]] = None
    # In-date units on the trucks, how many positions entered that figure at
    # their target because nobody has counted them, and whether the supply is
    # at or below its reorder point on shelf plus trucks — the server's call,
    # so the list cannot disagree with the Low stock tile it opens from.
    # Medical supply list only.
    apparatus_stock: Optional[int] = None
    apparatus_uncounted: Optional[int] = None
    # The positions behind apparatus_uncounted, named as the checklist names
    # them, with the vehicle to open to count each. Medical supply list only.
    apparatus_uncounted_places: Optional[List[UncountedPosition]] = None
    is_low_stock: Optional[bool] = None

    # The requesting member's own pin position, 0-based, or null when they
    # have not pinned this item. Personal to the caller: two members reading
    # the same item see different values here, by design.
    pin_position: Optional[int] = None

    # The group this row was filed under, when the request asked for a
    # grouping. Reported by the server rather than re-derived in the browser:
    # colour keys lower-cased, location follows a COALESCE, item_type lives on
    # the category, and an enum keys to its value — a client reproducing any of
    # those can drift, and a header whose key misses its rows shows no count.
    group_key: Optional[str] = None

    model_config = _response_config


class InventoryItemPinResponse(UTCResponseBase):
    """One entry in a member's pinned shortlist."""

    id: UUID
    item_id: UUID
    position: int
    created_at: datetime

    model_config = _response_config


class ItemPinReorder(BaseModel):
    """A full replacement order for the caller's pinned shortlist.

    Must list every pinned item, not just the ones that moved -- a partial
    list is indistinguishable from a stale tab dropping a pin, so the service
    rejects it rather than guessing.
    """

    ordered_item_ids: List[str] = Field(
        ..., description="Every pinned item id, front of the list first"
    )


# ============================================
# Inventory Lot (ready stock) Schemas
# ============================================


class InventoryItemCreateIfAbsentResult(UTCResponseBase):
    """A catalog row plus whether this call is what put it there.

    ``created=False`` means the name was already on file and the caller is
    being handed the existing row to link — not an error, and the outcome that
    keeps one item from becoming two.
    """

    model_config = _response_config

    item: InventoryItemResponse
    created: bool


class InventoryLotBase(BaseModel):
    """Shared fields for a stock lot of a consumable item."""

    lot_number: Optional[str] = Field(None, max_length=100)
    expiration_date: Optional[date] = None
    quantity: int = Field(0, ge=0, le=INT32_MAX)
    received_date: Optional[date] = None
    notes: Optional[FreeText] = None


class StockRequestKey(BaseModel):
    """The key a client repeats when it resends the same stock change.

    64 characters, not the column's 100: a batch adds each line's number.
    """

    idempotency_key: str = Field(
        ...,
        min_length=1,
        max_length=64,
        description="Unique per change; a resend with the same key applies once",
    )


class InventoryLotCreate(StockRequestKey, InventoryLotBase):
    """Schema for adding a stock lot to an item."""


class InventoryLotBulkEntry(InventoryLotBase):
    """One line of a received shipment: which item, and the lot it arrived as."""

    inventory_item_id: str
    # A received line with no units is a data-entry slip, not an empty lot: the
    # base schema's 0 default is right for "I am tracking this lot but have
    # none left", and wrong for goods coming through the door.
    quantity: int = Field(..., ge=1, le=INT32_MAX)


class InventoryLotBulkCreate(StockRequestKey):
    """A whole delivery entered at once, one lot per item line."""

    entries: List[InventoryLotBulkEntry] = Field(..., min_length=1, max_length=200)


class InventoryLotUpdate(BaseModel):
    """Schema for updating a stock lot (partial)."""

    lot_number: Optional[str] = Field(None, max_length=100)
    expiration_date: Optional[date] = None
    quantity: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    expected_quantity: Optional[int] = Field(
        None,
        ge=0,
        le=INT32_MAX,
        description="The quantity the editor loaded; required with quantity",
    )
    received_date: Optional[date] = None
    notes: Optional[FreeText] = None

    @model_validator(mode="after")
    def _quantity_names_what_it_replaces(self) -> "InventoryLotUpdate":
        if self.quantity is not None and self.expected_quantity is None:
            raise ValueError(
                "Send expected_quantity, the quantity you loaded, with quantity"
            )
        return self


class InventoryLotResponse(InventoryLotBase):
    """Schema for a stock lot response."""

    id: UUID
    organization_id: UUID
    inventory_item_id: UUID
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None
    # Set by the lists of an item's lots: an active recall names this number.
    recalled: bool = False

    model_config = _response_config


class ExpiringLotResponse(InventoryLotResponse):
    """A stock lot nearing expiration, with its item name for display."""

    item_name: Optional[str] = None
    # Set by the medical route only; gear lots leave it empty.
    item_size: Optional[str] = None
    days_until_expiration: Optional[int] = None
    # Under an active recall: listed whatever its date, and counted apart.
    recalled: bool = False


class StockMovementResponse(UTCResponseBase):
    """One change to an on-hand count. ``lot_id`` is empty for the item's own."""

    id: UUID
    lot_id: Optional[UUID] = None
    lot_number: Optional[str] = None
    reason: StockMovementReason
    quantity_before: int
    quantity_after: int
    # Who it was issued to or came back from; empty once that member is deleted.
    member_name: Optional[str] = None
    # Who made the change; empty when no path named one, or they were deleted.
    actor_name: Optional[str] = None
    detail: Optional[str] = None
    moved_at: datetime

    model_config = _response_config


class StockMovementListResponse(BaseModel):
    """A page of an item's stock ledger, newest first."""

    items: List[StockMovementResponse]
    total: int
    skip: int
    limit: int


# ============================================
# Assignment Schemas
# ============================================


class ItemAssignmentBase(BaseModel):
    """Base assignment schema"""

    assignment_type: AssignmentTypeLiteral = "permanent"
    assignment_reason: Optional[FreeText] = None
    expected_return_date: Optional[UTCDateTime] = None


def _require_future_return(value: Optional[datetime], field: str) -> None:
    if value is None:
        raise ValueError(f"{field} is required for a temporary assignment")
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    if value <= datetime.now(timezone.utc):
        raise ValueError(f"{field} must be in the future")


class ItemAssignmentCreate(ItemAssignmentBase):
    """Schema for creating an assignment"""

    item_id: UUID
    user_id: UUID

    @model_validator(mode="after")
    def validate_return_date(self):
        # A temporary assignment is defined by the date it is due back: one
        # without a date is indistinguishable from a permanent one on every
        # screen that lists it. A permanent assignment carrying a date would
        # show a "Due" line for gear that is never coming back, so the date is
        # refused there rather than silently stored.
        if self.assignment_type == "temporary":
            _require_future_return(self.expected_return_date, "expected_return_date")
        elif self.expected_return_date is not None:
            raise ValueError(
                "expected_return_date applies only to a temporary assignment"
            )
        return self


class ItemAssignmentResponse(ItemAssignmentBase):
    """Schema for assignment response"""

    id: UUID
    organization_id: UUID
    item_id: UUID
    user_id: UUID
    assigned_date: datetime
    returned_date: Optional[datetime] = None
    assigned_by: Optional[UUID] = None
    returned_by: Optional[UUID] = None
    return_condition: Optional[ItemConditionLiteral] = None
    return_notes: Optional[str] = None
    is_active: bool
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class UnassignItemRequest(BaseModel):
    """Schema for unassigning an item"""

    return_condition: Optional[ReturnConditionLiteral] = None
    return_notes: Optional[FreeText] = None


# ============================================
# Pool Item Issuance Schemas
# ============================================


class ItemIssuanceCreate(StockRequestKey):
    """Schema for issuing units from a pool item to a member"""

    user_id: UUID
    quantity: int = Field(
        default=1, ge=1, description="Number of units to issue", le=INT32_MAX
    )
    issue_reason: Optional[FreeText] = None
    override_allowance: bool = Field(
        default=False,
        description="Bypass the member's per-category issuance allowance cap",
    )


class ItemIssuanceReturnRequest(StockRequestKey):
    """Schema for returning issued units back to the pool"""

    return_condition: Optional[ReturnConditionLiteral] = None
    return_notes: Optional[FreeText] = None
    quantity_returned: Optional[int] = Field(
        None,
        ge=1,
        description="Partial return; defaults to full issuance quantity",
        le=INT32_MAX,
    )


ChargeStatusLiteral = Literal["none", "pending", "charged", "waived"]
AllowancePeriodLiteral = Literal["annual", "career", "one_time"]


class ItemIssuanceResponse(UTCResponseBase):
    """Schema for issuance record response"""

    id: UUID
    organization_id: UUID
    item_id: UUID
    user_id: UUID
    quantity_issued: int
    issued_at: datetime
    returned_at: Optional[datetime] = None
    issued_by: Optional[UUID] = None
    returned_by: Optional[UUID] = None
    issue_reason: Optional[str] = None
    return_condition: Optional[ItemConditionLiteral] = None
    return_notes: Optional[str] = None
    is_returned: bool
    unit_cost_at_issuance: Optional[Decimal] = None
    charge_status: Optional[str] = "none"
    charge_amount: Optional[Decimal] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Check-Out Schemas
# ============================================


class CheckOutRecordBase(BaseModel):
    """Base checkout record schema"""

    expected_return_at: Optional[UTCDateTime] = None
    checkout_reason: Optional[FreeText] = None


class CheckOutCreate(CheckOutRecordBase):
    """Schema for checking out an item"""

    item_id: UUID
    user_id: UUID

    @field_validator("expected_return_at")
    @classmethod
    def _return_date_in_future(cls, value: Optional[datetime]) -> Optional[datetime]:
        if value is not None:
            _require_future_return(value, "expected_return_at")
        return value


class CheckInRequest(BaseModel):
    """Schema for checking in an item"""

    return_condition: ReturnConditionLiteral
    damage_notes: Optional[FreeText] = None


class CheckoutExtendRequest(BaseModel):
    """Schema for extending a checkout's return date"""

    expected_return_at: UTCDateTime

    @field_validator("expected_return_at")
    @classmethod
    def _return_date_within_bounds(cls, v: datetime) -> datetime:
        # UTCDateTime has already made v an aware UTC value.
        now = datetime.now(timezone.utc)
        if v <= now:
            raise ValueError("expected_return_at must be in the future")
        if v > now + timedelta(days=365):
            raise ValueError(
                "expected_return_at cannot be more than 1 year in the future"
            )
        return v


class CheckOutRecordResponse(CheckOutRecordBase):
    """Schema for checkout record response"""

    id: UUID
    organization_id: UUID
    item_id: UUID
    user_id: UUID
    checked_out_at: datetime
    checked_in_at: Optional[datetime] = None
    checked_out_by: Optional[UUID] = None
    checked_in_by: Optional[UUID] = None
    checkout_condition: Optional[ItemConditionLiteral] = None
    return_condition: Optional[ItemConditionLiteral] = None
    damage_notes: Optional[str] = None
    is_returned: bool
    is_overdue: bool
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Maintenance Schemas
# ============================================


class NFPAInspectionDetailCreate(BaseModel):
    """NFPA inspection detail fields — included when creating a maintenance record for NFPA items"""

    inspection_level: NFPAInspectionLevelLiteral
    thermal_damage: Optional[bool] = None
    moisture_barrier: Optional[bool] = None
    seam_integrity: Optional[bool] = None
    reflective_trim: Optional[bool] = None
    closure_systems: Optional[bool] = None
    liner_integrity: Optional[bool] = None
    contamination_level: Optional[ContaminationLevelLiteral] = None
    facepiece_seal: Optional[bool] = None
    regulator_function: Optional[bool] = None
    cylinder_pressure: Optional[float] = Field(None, ge=-FLOAT32_MAX, le=FLOAT32_MAX)
    low_air_alarm: Optional[bool] = None
    recommendation: Optional[NFPARecommendationLiteral] = None


class MaintenanceRecordBase(BaseModel):
    """Base maintenance record schema"""

    maintenance_type: MaintenanceTypeLiteral
    scheduled_date: Optional[date] = None
    completed_date: Optional[date] = None
    next_due_date: Optional[date] = None
    performed_by: Optional[UUID] = None
    vendor_name: Optional[str] = Field(None, max_length=255)
    cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    condition_before: Optional[ItemConditionLiteral] = None
    condition_after: Optional[ItemConditionLiteral] = None
    description: Optional[FreeText] = None
    parts_replaced: Optional[List[str]] = None
    parts_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    labor_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    passed: Optional[bool] = None
    notes: Optional[FreeText] = None
    issues_found: Optional[List[str]] = None
    attachments: Optional[List[str]] = None
    is_completed: bool = False
    # Optional NFPA inspection details (included when creating for NFPA-tracked items)
    nfpa_inspection: Optional[NFPAInspectionDetailCreate] = None


class MaintenanceRecordCreate(MaintenanceRecordBase):
    """Schema for creating a maintenance record"""

    item_id: UUID

    @model_validator(mode="after")
    def validate_maintenance_workflow(self):
        """Keep scheduling, inspection, and completion records internally consistent."""
        # Normalized once: the field may arrive as the validated string or as
        # the MaintenanceType enum, and `str()` on the latter yields
        # "MaintenanceType.REPAIR", which matches no rule below.
        maintenance_type = getattr(
            self.maintenance_type, "value", self.maintenance_type
        )
        is_inspection = is_inspection_type(self.maintenance_type)

        if not self.description or not self.description.strip():
            raise ValueError("Task description or performed work is required")
        if (
            not self.is_completed
            and not self.scheduled_date
            and maintenance_type != "repair"
        ):
            raise ValueError("Due date is required for scheduled work")
        if self.completed_date and not self.is_completed:
            raise ValueError("Completion date is only allowed for completed work")
        if self.is_completed and not self.completed_date:
            raise ValueError("Completion date is required for completed work")
        if is_inspection and self.is_completed and self.passed is None:
            raise ValueError("A pass/fail result is required for inspections")
        if not is_inspection and self.passed is not None:
            raise ValueError("Pass/fail result is only allowed for inspections")
        return self


class MaintenanceRecordUpdate(BaseModel):
    """Schema for updating a maintenance record"""

    maintenance_type: Optional[MaintenanceTypeLiteral] = None
    scheduled_date: Optional[date] = None
    completed_date: Optional[date] = None
    next_due_date: Optional[date] = None
    performed_by: Optional[UUID] = None
    vendor_name: Optional[str] = Field(None, max_length=255)
    cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    condition_before: Optional[ItemConditionLiteral] = None
    condition_after: Optional[ItemConditionLiteral] = None
    description: Optional[FreeText] = None
    parts_replaced: Optional[List[str]] = None
    parts_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    labor_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    passed: Optional[bool] = None
    notes: Optional[FreeText] = None
    issues_found: Optional[List[str]] = None
    attachments: Optional[List[str]] = None
    is_completed: Optional[bool] = None


class MaintenanceRecordResponse(MaintenanceRecordBase):
    """Schema for maintenance record response"""

    id: UUID
    organization_id: UUID
    item_id: UUID
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None
    # The service history prints who did the work. Without a name the record
    # showed "By: a8c2c854-7bb9-…", the raw user id.
    performed_by_name: Optional[str] = None

    model_config = _response_config


# ============================================
# Summary & Reporting Schemas
# ============================================


class LowStockItemDetail(BaseModel):
    """Schema for an individual item in a low stock category"""

    # Additive (W41-5): lets a reorder raised from the alert link the item.
    id: Optional[UUID] = None
    name: str
    quantity: int


class LowStockItem(BaseModel):
    """Schema for low stock alert"""

    category_id: UUID
    category_name: str
    item_type: ItemTypeLiteral
    current_stock: int
    threshold: int
    items: List[LowStockItemDetail] = []


class InventorySummary(BaseModel):
    """Schema for overall inventory summary"""

    total_items: int
    items_by_status: Dict[str, int]
    items_by_condition: Dict[str, int]
    #: Active item counts per ``ItemType``, medical excluded, keyed by the enum
    #: value. Defaulted rather than required: this route also serves
    #: ``get_user_inventory_summary`` to members, whose payload has no such
    #: key, and a required field would turn that into a 500 on a page they are
    #: entitled to. An empty mapping means "no breakdown for this caller",
    #: never "no items".
    items_by_type: Dict[str, int] = Field(default_factory=dict)
    #: Active non-medical items, counted as *rows* so the figure matches the
    #: listing at ``/inventory/items``, which excludes medical stock. Defaulted
    #: for the same reason as ``items_by_type`` above; 0 means "not reported
    #: for this caller".
    non_medical_items: int = 0
    total_value: float
    active_checkouts: int
    overdue_checkouts: int
    maintenance_due_count: int


class LocationInventorySummary(BaseModel):
    """Schema for inventory summary per location"""

    location_id: Optional[UUID] = None
    location_name: str
    item_count: int
    total_quantity: int
    total_value: float


class UserInventoryItem(UTCResponseBase):
    """Schema for user's assigned item"""

    assignment_id: UUID
    item_id: UUID
    item_name: str
    serial_number: Optional[str] = None
    asset_tag: Optional[str] = None
    condition: ItemConditionLiteral
    assigned_date: datetime
    category_name: Optional[str] = None
    quantity: int = 1


class UserCheckoutItem(UTCResponseBase):
    """Schema for user's checked out item"""

    checkout_id: UUID
    item_id: UUID
    item_name: str
    checked_out_at: datetime
    expected_return_at: Optional[datetime] = None
    is_overdue: bool


class UserIssuedItem(UTCResponseBase):
    """Schema for a pool item issued to a user"""

    issuance_id: UUID
    item_id: UUID
    item_name: str
    quantity_issued: int
    issued_at: datetime
    size: Optional[str] = None
    category_name: Optional[str] = None


class UserInventoryResponse(BaseModel):
    """Schema for user's complete inventory view"""

    permanent_assignments: List[UserInventoryItem]
    active_checkouts: List[UserCheckoutItem]
    issued_items: List[UserIssuedItem] = []


class MemberInventorySummary(BaseModel):
    """Summary of a single member's inventory holdings"""

    user_id: UUID
    username: str
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    preferred_name: Optional[str] = None
    # Legal first + last. display_name is the name the member goes by.
    full_name: Optional[str] = None
    display_name: Optional[str] = None
    membership_number: Optional[str] = None
    permanent_count: int = 0
    checkout_count: int = 0
    issued_count: int = 0
    overdue_count: int = 0
    total_items: int = 0


class MembersInventoryListResponse(BaseModel):
    """Response listing all members with inventory summary"""

    members: List[MemberInventorySummary]
    total: int


class ItemRetireRequest(BaseModel):
    """Schema for retiring an item"""

    notes: Optional[FreeText] = None


class ItemBulkRetireRequest(BaseModel):
    """Retire several items at once, with one note for all of them."""

    # Capped like a received delivery: a selection larger than a page of the
    # list is not something anyone ticked by hand.
    item_ids: List[UUID] = Field(..., min_length=1, max_length=200)
    notes: Optional[FreeText] = None


class ItemBulkRetireFailure(BaseModel):
    """One item a bulk retire left in place, and why."""

    item_id: str
    error: str


class ItemBulkRetireResult(BaseModel):
    """What a bulk retire did, item by item."""

    retired: List[str]
    failed: List[ItemBulkRetireFailure]


class ItemGroupCount(BaseModel):
    """One bucket of a grouped items list, counted over the whole filtered set.

    Split by availability because the list nests groups inside its Available
    and Unavailable sections, so one dimension value can head two sections
    with different tallies.
    """

    key: Optional[str] = None
    # None when the item has no value on this dimension -- no colour recorded,
    # no category. The UI shows that bucket as "Unspecified"; it is a real
    # group, not an absence of one.
    label: Optional[str] = None
    available_count: int = 0
    unavailable_count: int = 0


class ItemsListResponse(BaseModel):
    """Schema for paginated items list"""

    items: List[InventoryItemResponse]
    total: int
    skip: int
    limit: int
    # Present only when the request asked for a grouping. Counts cover every
    # matching item, not the returned page, so a collapsed group header states
    # a total rather than however much happened to load.
    groups: List[ItemGroupCount] = []


# ============================================
# Departure Clearance Schemas
# ============================================


class DepartureClearanceCreate(BaseModel):
    """Schema for initiating a departure clearance"""

    user_id: UUID
    departure_type: Optional[DepartureTypeLiteral] = None
    return_deadline_days: int = Field(default=14, ge=1, le=90)
    notes: Optional[FreeText] = None


class ClearanceLineItemResponse(UTCResponseBase):
    """Schema for a single clearance line item"""

    id: UUID
    clearance_id: UUID
    source_type: ClearanceSourceTypeLiteral
    source_id: UUID
    item_id: Optional[UUID] = None
    item_name: str
    item_serial_number: Optional[str] = None
    item_asset_tag: Optional[str] = None
    item_value: Optional[float] = None
    quantity: int
    disposition: ClearanceDispositionLiteral
    return_condition: Optional[ItemConditionLiteral] = None
    resolved_at: Optional[datetime] = None
    resolved_by: Optional[UUID] = None
    resolution_notes: Optional[str] = None
    created_at: datetime

    model_config = _response_config


class DepartureClearanceResponse(UTCResponseBase):
    """Schema for departure clearance response"""

    id: UUID
    organization_id: UUID
    user_id: UUID
    status: ClearanceStatusLiteral
    total_items: int
    items_cleared: int
    items_outstanding: int
    total_value: float
    value_outstanding: float
    initiated_at: datetime
    completed_at: Optional[datetime] = None
    return_deadline: Optional[datetime] = None
    initiated_by: Optional[UUID] = None
    completed_by: Optional[UUID] = None
    departure_type: Optional[DepartureTypeLiteral] = None
    notes: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    line_items: List[ClearanceLineItemResponse] = []
    # Filled by GET /clearances/{id} so the clearance screen can name the
    # member without a second, member-scoped lookup.
    member_name: Optional[str] = None

    model_config = _response_config


class ResolveClearanceItemRequest(BaseModel):
    """Schema for resolving (returning/writing off) a clearance line item"""

    disposition: ResolveDispositionLiteral = Field(
        ..., description="One of: returned, returned_damaged, written_off, waived"
    )
    return_condition: Optional[ReturnConditionLiteral] = None
    resolution_notes: Optional[FreeText] = None


class CompleteClearanceRequest(BaseModel):
    """Schema for completing/closing a clearance"""

    force_close: bool = Field(
        default=False,
        description="If True, close with status 'closed_incomplete' even if items are outstanding",
    )
    notes: Optional[FreeText] = None


# ============================================
# Barcode Scan & Quick-Action Schemas
# ============================================


class ScanLookupResponse(BaseModel):
    """Response from scanning/looking up an item by barcode, serial, or asset tag"""

    item: InventoryItemResponse
    matched_field: str  # "barcode", "serial_number", or "asset_tag"
    matched_value: str


class StorageAreaScanHit(BaseModel):
    """A storage area whose label barcode is exactly the scanned code (INV-8)."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    barcode: str
    storage_type: StorageTypeLiteral
    location_id: Optional[UUID] = None


class ScanLookupListResponse(BaseModel):
    """Response from searching items by partial barcode, serial, or asset tag"""

    results: List[ScanLookupResponse]
    total: int
    # Additive: a shelf label resolves to its storage area rather than to
    # nothing. ``total`` still counts item results only.
    storage_areas: List[StorageAreaScanHit] = Field(default_factory=list)


class BatchScanItem(BaseModel):
    """A single scanned item in a batch operation"""

    code: str = Field(
        ..., description="Barcode, serial number, or asset tag that was scanned"
    )
    item_id: Optional[UUID] = Field(
        default=None, description="Item ID for direct lookup (bypasses code search)"
    )
    quantity: int = Field(
        default=1, ge=1, description="Quantity (for pool items)", le=INT32_MAX
    )
    operation: Literal[
        "permanent_assignment", "temporary_assignment", "temporary_loan"
    ] = Field(
        ...,
        description="Operation for individually tracked items; pool items follow issuance policy",
    )
    expected_return_at: Optional[UTCDateTime] = Field(
        default=None,
        description=(
            "Required expected return date for a temporary assignment or a "
            "temporary loan"
        ),
    )

    @model_validator(mode="after")
    def validate_temporary_loan(self):
        if self.operation == "temporary_loan":
            if self.expected_return_at is None:
                raise ValueError("expected_return_at is required for a temporary loan")
            now = datetime.now(timezone.utc)
            expected = self.expected_return_at
            if expected.tzinfo is None:
                expected = expected.replace(tzinfo=timezone.utc)
            if expected <= now:
                raise ValueError("expected_return_at must be in the future")
        elif self.operation == "temporary_assignment":
            _require_future_return(self.expected_return_at, "expected_return_at")
        return self


class DistributeItemsRequest(StockRequestKey):
    """Request to distribute multiple scanned items to a member at once."""

    user_id: UUID
    items: List[BatchScanItem] = Field(..., min_length=1)
    reason: Optional[FreeText] = None


class DistributeItemsResultItem(BaseModel):
    """Result for a single distributed item."""

    code: str
    item_name: str
    item_id: str
    # "permanent_assignment", "temporary_assignment", "temporary_loan" or "issued"
    action: str
    success: bool
    error: Optional[str] = None
    conflict: Optional["InventoryHoldingConflict"] = None


class InventoryHoldingConflict(BaseModel):
    """The active chain-of-custody record that prevented distribution."""

    holder_id: UUID
    holder_name: str
    holding_type: Literal["assignment", "checkout"]
    record_id: UUID
    held_since: datetime
    expected_return_date: Optional[datetime] = None


class InventoryTransferRequest(BaseModel):
    """Explicit, confirmed transfer of an already-held individual item."""

    item_id: UUID
    new_holder_id: UUID
    current_holder_id: UUID
    current_record_id: UUID
    holding_type: Literal["assignment", "checkout"]
    return_condition: ReturnConditionLiteral
    transfer_reason: FreeText
    immediate: bool


class InventoryTransferResponse(BaseModel):
    item_id: UUID
    old_record_id: UUID
    # None when the item came back unserviceable and was quarantined instead of
    # handed on.
    new_record_id: Optional[UUID] = None
    old_holder_id: UUID
    new_holder_id: UUID
    holding_type: Literal["assignment", "checkout"]
    quarantined: bool = False


class DistributeItemsResponse(BaseModel):
    """Response from an item distribution operation."""

    user_id: UUID
    total_scanned: int
    successful: int
    failed: int
    results: List[DistributeItemsResultItem]


class BatchReturnItem(BaseModel):
    """A single scanned item being returned"""

    code: str = Field(..., description="Barcode, serial number, or asset tag")
    item_id: Optional[UUID] = Field(
        default=None, description="Item ID for direct lookup (bypasses code search)"
    )
    return_condition: ReturnConditionLiteral = Field(
        default="good", description="Condition at return"
    )
    damage_notes: Optional[FreeText] = None
    quantity: int = Field(
        default=1, ge=1, description="Quantity returned (for pool items)", le=INT32_MAX
    )


class BatchReturnRequest(StockRequestKey):
    """Request to return multiple scanned items from a member at once"""

    user_id: UUID
    items: List[BatchReturnItem] = Field(..., min_length=1)
    notes: Optional[FreeText] = None


class BatchReturnResultItem(BaseModel):
    """Result for a single item in a batch return"""

    code: str
    item_name: str
    item_id: str
    action: str  # "unassigned", "checked_in", "returned_to_pool"
    success: bool
    error: Optional[str] = None


class BatchReturnResponse(BaseModel):
    """Response from a batch return operation"""

    user_id: UUID
    total_scanned: int
    successful: int
    failed: int
    results: List[BatchReturnResultItem]


class LabelGenerateRequest(BaseModel):
    """Schema for generating barcode label PDFs"""

    item_ids: List[UUID] = Field(
        ...,
        min_length=1,
        max_length=500,
        description="Item UUIDs to generate labels for (max 500)",
    )
    label_format: str = Field(
        default="letter",
        description="Label format: letter, dymo_30252, dymo_30256, dymo_30334, dymo_30336, rollo_4x6, rollo_2x1, thermal_1x1, or custom",
    )
    custom_width: Optional[float] = Field(
        None,
        ge=0.5,
        le=8,
        description="Width in inches (0.5-8; required for custom format)",
    )
    custom_height: Optional[float] = Field(
        None,
        ge=0.5,
        le=11,
        description="Height in inches (0.5-11; required for custom format)",
    )
    auto_rotate: Optional[bool] = Field(
        None,
        description="Rotate landscape labels to match roll-fed printer feed direction. "
        "None uses the format's default (True for Rollo/generic, False for Dymo).",
    )
    extra_lines: Optional[List[str]] = Field(
        None,
        description="Optional extra fields to print on labels: "
        "'location', 'category', 'condition'. Space permitting.",
    )
    symbology: str = Field(
        SYMBOLOGY_CODE128,
        max_length=20,
        description="Barcode symbology: 'code128' (default) or 'qr'",
    )
    start_position: int = Field(
        1,
        ge=1,
        le=SHEET_LABELS_PER_PAGE,
        description="Sheet formats only: the 1-based position on the first "
        "sheet to start at, so a partly used sheet can be reused. Rolls "
        "ignore it.",
    )


class LabelMarkPrintedRequest(BaseModel):
    """Confirm that labels came off the printer for these items."""

    item_ids: List[UUID] = Field(
        ...,
        min_length=1,
        max_length=500,
        description="Item UUIDs whose labels printed correctly (max 500)",
    )


class LabelMarkPrintedResponse(BaseModel):
    """How many of the requested items were marked as labelled."""

    marked: int


class PutAwayRequest(BaseModel):
    """Items scanned onto one storage area."""

    item_ids: List[UUID] = Field(
        ...,
        min_length=1,
        max_length=500,
        description="Item UUIDs to file under the storage area (max 500)",
    )


class PutAwaySkipped(BaseModel):
    """An item the put-away left where it was, and why."""

    item_id: UUID
    name: str
    reason: str


class PutAwayResponse(BaseModel):
    """What a put-away changed. Ids outside the organization are only counted."""

    storage_area_id: UUID
    moved: List[UUID] = []
    already_here: List[UUID] = []
    skipped: List[PutAwaySkipped] = []
    not_found: int = 0


# ============================================
# Equipment Request Schemas
# ============================================


class EquipmentRequestCreate(BaseModel):
    """Schema for creating an equipment request"""

    item_name: str = Field(..., min_length=1, max_length=255)
    item_id: Optional[UUID] = None
    category_id: Optional[UUID] = None
    quantity: int = Field(default=1, ge=1, le=INT32_MAX)
    requested_duration: RequestedDurationLiteral
    priority: RequestPriorityLiteral = Field(default="normal")
    reason: Optional[FreeText] = None
    requested_size: Optional[str] = Field(
        default=None,
        max_length=50,
        description=(
            "Size the member asked for. Set independently of item_id: a size "
            "the department does not stock has no catalog row to point at, "
            "and the request is how the quartermaster learns it is needed."
        ),
    )


class RequestableVariant(BaseModel):
    """One size/colour/style of a requestable product."""

    item_id: Optional[str] = None
    size: Optional[str] = None
    size_label: Optional[str] = None
    color: Optional[str] = None
    style: Optional[str] = None
    style_attributes: Optional[List[str]] = None
    style_label: Optional[str] = None
    available: int = 0


class RequestableProduct(BaseModel):
    """A product a member can request, with its sizes collapsed into one entry."""

    key: str
    name: str
    description: Optional[str] = None
    category_id: Optional[str] = None
    category_name: Optional[str] = None
    tracking_type: str
    has_sizes: bool = False
    size_field: Optional[str] = None
    member_size: Optional[str] = None
    suggested_size: Optional[str] = None
    # The variant to preselect, as a whole identity. `suggested_size` keeps its
    # meaning and shape — a size alone cannot choose between a men's and a
    # women's polo of the same size, which is exactly the choice the style axes
    # made visible.
    suggested_variant: Optional[RequestableVariant] = None
    total_available: int = 0
    variants: List[RequestableVariant] = Field(default_factory=list)


class RequestableCategory(BaseModel):
    """A category filter offered on the request form."""

    id: str
    name: str


class RequestableCatalogResponse(BaseModel):
    """Products a member may request, plus the categories to browse them by."""

    products: List[RequestableProduct] = Field(default_factory=list)
    categories: List[RequestableCategory] = Field(default_factory=list)


class FulfillmentOption(BaseModel):
    """One catalog row offered in the fulfil picker, already judged."""

    item_id: str
    name: str
    identifier: Optional[str] = None
    size: Optional[str] = None
    size_label: Optional[str] = None
    status: Optional[str] = None
    tracking_type: Optional[str] = None
    available: int = 0
    compatible: bool = True
    matches_requested_size: bool = False


class FulfillmentOptionsResponse(BaseModel):
    """What the quartermaster may fulfil one request with.

    The judgements travel with the rows rather than being re-derived in the
    browser, because a client copy of the size-alias table and the unissuable
    status/condition sets drifted from the service twice.
    """

    request_id: str
    requested_size: Optional[str] = None
    quantity: int = 1
    suggested_item_id: Optional[str] = None
    requested_size_available: bool = False
    can_fulfill_now: bool = False
    truncated: bool = False
    options: List[FulfillmentOption] = Field(default_factory=list)


class EquipmentRequestReview(BaseModel):
    """Schema for reviewing an equipment request"""

    status: ReviewStatusLiteral = Field(..., description="approved or denied")
    review_notes: Optional[FreeText] = None
    # "Approve & fulfill now" approves and issues seconds apart; it passes
    # False so the member hears once, when the item is issued, rather than
    # twice. Every other caller keeps the default.
    notify_member: bool = Field(
        True, description="Tell the requester about this decision"
    )


class EquipmentRequestFulfill(BaseModel):
    """Schema for fulfilling an approved equipment request.

    ``item_id`` is optional when the request already references a specific
    item; supply it to fulfill a generic (description-only) request with a
    concrete item. ``override_allowance`` lets a quartermaster exceed the
    member's per-category cap when issuing a pool item.
    """

    fulfillment_type: FulfillmentTypeLiteral
    item_id: Optional[UUID] = None
    quantity: Optional[int] = Field(default=None, ge=1, le=INT32_MAX)
    expected_return_at: Optional[UTCDateTime] = None
    override_allowance: bool = False
    substitution_override_reason: Optional[FreeText] = Field(
        default=None,
        description="Required justification when fulfilling with an item outside the requested item/category",
    )

    # INV2-43: the same rule CheckOutCreate applies. Neither checkout_item nor
    # assign_item_to_user checks the date, so a fulfilment dated yesterday made
    # a loan that was overdue the moment it existed. Only the two methods that
    # store the date check it: an issuance ignores it.
    @model_validator(mode="after")
    def _return_date_in_future(self) -> "EquipmentRequestFulfill":
        if self.expected_return_at is not None and self.fulfillment_type in (
            "checkout",
            "assignment",
        ):
            _require_future_return(self.expected_return_at, "expected_return_at")
        return self


# ============================================
# Storage Area Schemas
# ============================================


class StorageAreaCreate(BaseModel):
    """Schema for creating a storage area"""

    name: str = Field(..., min_length=1, max_length=255)
    label: Optional[str] = Field(None, max_length=100)
    description: Optional[FreeText] = None
    storage_type: StorageTypeLiteral
    parent_id: Optional[UUID] = None
    location_id: Optional[UUID] = None
    barcode: Optional[str] = Field(None, max_length=255)
    sort_order: int = Field(0, ge=INT32_MIN, le=INT32_MAX)


class StorageAreaUpdate(BaseModel):
    """Schema for updating a storage area"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    label: Optional[str] = Field(None, max_length=100)
    description: Optional[FreeText] = None
    storage_type: Optional[StorageTypeLiteral] = None
    parent_id: Optional[UUID] = None
    location_id: Optional[UUID] = None
    barcode: Optional[str] = Field(None, max_length=255)
    sort_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    is_active: Optional[bool] = None


class StorageAreaResponse(UTCResponseBase):
    """Schema for storage area response"""

    id: UUID
    organization_id: UUID
    name: str
    label: Optional[str] = None
    description: Optional[str] = None
    storage_type: StorageTypeLiteral
    parent_id: Optional[UUID] = None
    location_id: Optional[UUID] = None
    barcode: Optional[str] = None
    sort_order: int = 0
    is_active: bool = True
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None
    # Populated by the API for tree views
    children: List["StorageAreaResponse"] = []
    item_count: int = 0
    location_name: Optional[str] = None
    parent_name: Optional[str] = None

    model_config = _response_config


# ============================================
# Write-Off Schemas
# ============================================


class WriteOffRequestCreate(BaseModel):
    """Create a write-off request"""

    item_id: UUID
    reason: WriteOffReasonLiteral
    description: FreeText


class WriteOffReview(BaseModel):
    """Approve or deny a write-off request"""

    status: ReviewStatusLiteral
    review_notes: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)
    ]
    acknowledgement: bool = False
    expected_item_status: Optional[str] = None
    expected_holder_signature: Optional[str] = None


class WriteOffRequestResponse(UTCResponseBase):
    """Write-off request response"""

    id: str
    item_id: Optional[str] = None
    item_name: str
    item_serial_number: Optional[str] = None
    item_asset_tag: Optional[str] = None
    item_value: Optional[float] = None
    reason: WriteOffReasonLiteral
    description: str
    status: WriteOffStatusLiteral
    requested_by: Optional[str] = None
    requester_name: Optional[str] = None
    reviewed_by: Optional[str] = None
    reviewer_name: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    review_notes: Optional[str] = None
    clearance_id: Optional[str] = None
    clearance_record: Optional[str] = None
    current_holder: Optional[str] = None
    current_status: Optional[str] = None
    replacement_value: Optional[float] = None
    linked_charge_record: Optional[str] = None
    open_maintenance_record: Optional[str] = None
    active_assignment_count: int = 0
    active_checkout_count: int = 0
    active_issuance_count: int = 0
    acknowledgement_required: bool = False
    acknowledgement_threshold: Optional[float] = None
    holder_signature: Optional[str] = None
    created_at: Optional[datetime] = None

    model_config = _response_config


# ============================================
# NFPA 1851/1852 Compliance Schemas
# ============================================


class NFPAComplianceCreate(BaseModel):
    """Schema for creating an NFPA compliance record"""

    manufacture_date: Optional[date] = None
    first_in_service_date: Optional[date] = None
    expected_retirement_date: Optional[date] = None
    retirement_reason: Optional[str] = Field(None, max_length=255)
    ensemble_id: Optional[str] = Field(None, max_length=36)
    ensemble_role: Optional[EnsembleRoleLiteral] = None
    # SCBA fields
    cylinder_manufacture_date: Optional[date] = None
    cylinder_expiration_date: Optional[date] = None
    hydrostatic_test_date: Optional[date] = None
    hydrostatic_test_due: Optional[date] = None
    flow_test_date: Optional[date] = None
    flow_test_due: Optional[date] = None
    contamination_level: Optional[ContaminationLevelLiteral] = None


class NFPAComplianceUpdate(BaseModel):
    """Schema for updating an NFPA compliance record"""

    manufacture_date: Optional[date] = None
    first_in_service_date: Optional[date] = None
    expected_retirement_date: Optional[date] = None
    retirement_reason: Optional[str] = Field(None, max_length=255)
    is_retired_by_age: Optional[bool] = None
    ensemble_id: Optional[str] = Field(None, max_length=36)
    ensemble_role: Optional[EnsembleRoleLiteral] = None
    cylinder_manufacture_date: Optional[date] = None
    cylinder_expiration_date: Optional[date] = None
    hydrostatic_test_date: Optional[date] = None
    hydrostatic_test_due: Optional[date] = None
    flow_test_date: Optional[date] = None
    flow_test_due: Optional[date] = None
    contamination_level: Optional[ContaminationLevelLiteral] = None


class NFPAComplianceResponse(UTCResponseBase):
    """Schema for NFPA compliance record response"""

    id: UUID
    item_id: UUID
    organization_id: UUID
    manufacture_date: Optional[date] = None
    first_in_service_date: Optional[date] = None
    expected_retirement_date: Optional[date] = None
    retirement_reason: Optional[str] = None
    is_retired_by_age: bool = False
    ensemble_id: Optional[str] = None
    ensemble_role: Optional[EnsembleRoleLiteral] = None
    cylinder_manufacture_date: Optional[date] = None
    cylinder_expiration_date: Optional[date] = None
    hydrostatic_test_date: Optional[date] = None
    hydrostatic_test_due: Optional[date] = None
    flow_test_date: Optional[date] = None
    flow_test_due: Optional[date] = None
    contamination_level: Optional[ContaminationLevelLiteral] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class NFPAExposureRecordCreate(BaseModel):
    """Schema for logging an NFPA exposure event"""

    exposure_type: ExposureTypeLiteral
    exposure_date: date
    incident_number: Optional[str] = Field(None, max_length=100)
    description: Optional[FreeText] = None
    decon_required: bool = False
    decon_completed: bool = False
    decon_completed_date: Optional[date] = None
    decon_method: Optional[str] = Field(None, max_length=255)
    user_id: Optional[UUID] = None


class NFPAExposureDeconComplete(BaseModel):
    """Schema for recording that an exposure's decontamination was done"""

    decon_completed_date: date
    decon_method: Optional[str] = Field(None, max_length=255)


class NFPAExposureRecordResponse(UTCResponseBase):
    """Schema for NFPA exposure record response"""

    id: UUID
    item_id: UUID
    organization_id: UUID
    exposure_type: ExposureTypeLiteral
    exposure_date: date
    incident_number: Optional[str] = None
    description: Optional[str] = None
    decon_required: bool
    decon_completed: bool
    decon_completed_date: Optional[date] = None
    decon_method: Optional[str] = None
    user_id: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class NFPASummaryResponse(BaseModel):
    """Dashboard summary for NFPA compliance"""

    total_nfpa_items: int = 0
    nearing_retirement: int = 0
    overdue_inspection: int = 0
    pending_decon: int = 0
    ensembles_count: int = 0


# ============================================
# Size Variant Quick-Create Schemas
# ============================================


class SizeVariantCreate(BaseModel):
    """Create multiple pool items from a base item with different sizes/colors/styles."""

    base_name: str = Field(
        ...,
        min_length=1,
        max_length=200,
        description="Base name, e.g. 'Dept Polo'. Size appended automatically.",
    )
    sizes: List[StandardSizeLiteral] = Field(
        ...,
        min_length=1,
        description='Sizes to create, e.g. ["s", "m", "l", "xl", "xxl"]. Also '
        "accepts boot/glove numerics and waist sizes.",
    )
    colors: Optional[List[Annotated[str, Field(max_length=50)]]] = Field(
        None,
        description="Colors to create variants for (creates size×color matrix). "
        "If empty, only size variants are created. Free text by design — a "
        "department stocks whatever its supplier sells — but folded into the "
        "spelling already in use for that colour.",
    )
    styles: Optional[List[GarmentStyleLiteral]] = Field(
        None,
        description="Garment styles to create variants for (creates size×style "
        "or size×color×style matrix). If empty, styles are omitted.",
    )
    category_id: Optional[UUID] = None
    quantity_per_variant: int = Field(
        default=0, ge=0, description="Starting quantity for each variant", le=INT32_MAX
    )
    replacement_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    purchase_price: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    tracking_type: TrackingTypeLiteral = "pool"
    unit_of_measure: Optional[str] = Field(None, max_length=50)
    location_id: Optional[UUID] = None
    storage_area_id: Optional[UUID] = None
    station: Optional[str] = Field(None, max_length=100)
    notes: Optional[FreeText] = None
    create_variant_group: bool = Field(
        default=True,
        description="Automatically create a variant group and link all items to it.",
    )

    @field_validator("sizes", mode="before")
    @classmethod
    def _accept_any_casing(cls, value: Any) -> Any:
        """Lowercase before the Literal sees the value, and dedupe.

        Constraining `sizes` without this would be a breaking change: the
        service lowercased only for its enum lookup and stored the raw string,
        so `["L"]` has always worked and would suddenly 422. It also left the
        two columns disagreeing in case — `size="L"` beside
        `standard_size=StandardSize.L` — which this settles on one spelling.

        Dedupe here rather than in the service so `["m", "M"]` is one size
        rather than two identical items.
        """
        if not isinstance(value, list):
            return value
        settled: List[Any] = []
        for entry in value:
            item = entry.strip().lower() if isinstance(entry, str) else entry
            if item not in settled:
                settled.append(item)
        return settled


class SizeVariantCreateResponse(BaseModel):
    """Response from creating size variants."""

    created_count: int
    # Combinations already stocked under this product and therefore left alone.
    # Additive: a client that ignores it sees exactly the previous shape.
    skipped_count: int = 0
    items: List[InventoryItemResponse]
    variant_group_id: Optional[UUID] = None


# ============================================
# Bulk Issuance Schemas
# ============================================


class BulkIssuanceTarget(BaseModel):
    """A single member + quantity in a bulk issuance."""

    user_id: UUID
    quantity: int = Field(default=1, ge=1, le=INT32_MAX)
    issue_reason: Optional[FreeText] = None


class BulkIssuanceRequest(StockRequestKey):
    """Issue a pool item to multiple members at once."""

    targets: List[BulkIssuanceTarget] = Field(
        ...,
        min_length=1,
        description="Members to issue to",
    )


class BulkIssuanceResultItem(BaseModel):
    """Result for one member in a bulk issuance."""

    user_id: UUID
    success: bool
    issuance_id: Optional[UUID] = None
    error: Optional[str] = None


class BulkIssuanceResponse(BaseModel):
    """Response from a bulk issuance operation."""

    item_id: UUID
    total: int
    successful: int
    failed: int
    results: List[BulkIssuanceResultItem]


# ============================================
# Issuance Allowance Schemas
# ============================================


class IssuanceAllowanceCreate(BaseModel):
    """Create an issuance allowance for a category."""

    category_id: UUID
    role_id: Optional[UUID] = Field(
        None, description="Role this applies to. NULL = all members."
    )
    # 0 is a deliberate setting: "none may be issued" for this role/category.
    # It is distinct from having no allowance row, which leaves issuance uncapped.
    max_quantity: int = Field(
        ..., ge=0, description="Max units per period", le=INT32_MAX
    )
    period_type: AllowancePeriodLiteral = "annual"


class IssuanceAllowanceUpdate(BaseModel):
    """Update an issuance allowance."""

    max_quantity: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    period_type: Optional[AllowancePeriodLiteral] = None
    is_active: Optional[bool] = None


class IssuanceAllowanceResponse(UTCResponseBase):
    """Issuance allowance response."""

    id: UUID
    organization_id: UUID
    category_id: UUID
    role_id: Optional[UUID] = None
    max_quantity: int
    period_type: str
    is_active: bool
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None
    # Enriched by API
    category_name: Optional[str] = None
    role_name: Optional[str] = None

    model_config = _response_config


class AllowanceCheckResponse(BaseModel):
    """Check a member's remaining allowance for a category."""

    category_id: UUID
    category_name: Optional[str] = None
    max_quantity: int
    issued_this_period: int
    remaining: int
    period_type: str


# ============================================
# Cost Recovery Schemas
# ============================================


class IssuanceChargeRequest(BaseModel):
    """Record a cost-recovery charge for a lost/damaged issued item."""

    charge_status: ChargeStatusLiteral = Field(
        ..., description="Set to 'charged' or 'waived'"
    )
    charge_amount: Optional[Decimal] = Field(
        None,
        ge=0,
        description=(
            "Amount to charge. Defaults to today's value for units still out, "
            "and to the cost when issued for units returned"
        ),
        le=MONEY_MAX,
    )
    reason: Optional[FreeText] = Field(
        None, description="Required to change a charge already applied"
    )
    expected_amount: Optional[Decimal] = Field(
        None,
        ge=0,
        le=MONEY_MAX,
        description=(
            "Required to change a charge already applied: its amount as shown "
            "to the officer. Refused with 409 if the charge is now another amount"
        ),
    )


class IssuanceChargeListItem(UTCResponseBase):
    """Summary of an issuance with charge info for the admin charge management view."""

    issuance_id: UUID
    item_id: UUID
    item_name: str
    user_id: UUID
    user_name: str
    quantity_issued: int
    issued_at: datetime
    returned_at: Optional[datetime] = None
    is_returned: bool
    return_condition: Optional[str] = None
    unit_cost_at_issuance: Optional[Decimal] = None
    # What to charge unless the officer enters another figure.
    suggested_charge: Optional[Decimal] = None
    charge_status: str = "none"
    charge_amount: Optional[Decimal] = None

    model_config = _response_config


class ChargeManagementResponse(BaseModel):
    """Response for the charge management listing."""

    items: List[IssuanceChargeListItem]
    total: int
    total_pending: Decimal = Decimal("0.00")
    total_charged: Decimal = Decimal("0.00")
    total_waived: int = 0


# ============================================
# Return Request Schemas
# ============================================

ReturnRequestTypeLiteral = Literal["assignment", "issuance", "checkout"]
ReturnRequestStatusLiteral = Literal[
    "requested", "received", "inspected", "denied", "completed"
]
# "inspected" completes a notice a direct return already marked received
# (W39-5); it records the inspection and moves no stock.
ReturnReviewStatusLiteral = Literal["received", "denied", "inspected"]


class ReturnRequestCreate(BaseModel):
    """Member creates a return request."""

    return_type: ReturnRequestTypeLiteral
    item_id: UUID
    assignment_id: Optional[UUID] = None
    issuance_id: Optional[UUID] = None
    checkout_id: Optional[UUID] = None
    quantity_returning: int = Field(default=1, ge=1, le=INT32_MAX)
    reported_condition: ReturnConditionLiteral = "good"
    member_notes: Optional[FreeText] = None


class ReturnRequestReview(BaseModel):
    """Quartermaster denies the request, physically receives the item, or
    inspects gear that already came back through another return."""

    status: ReturnReviewStatusLiteral = Field(
        ...,
        description=(
            "received or denied for a requested notice; inspected for one a "
            "direct return already marked received"
        ),
    )
    review_notes: Optional[FreeText] = None
    observed_condition: Optional[ReturnConditionLiteral] = Field(
        None,
        description="Condition independently observed during receipt or inspection",
    )
    verified_identifier: Optional[str] = Field(None, max_length=255)
    received_quantity: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    follow_up: Literal["auto", "none", "maintenance", "charge_review", "write_off"] = (
        "auto"
    )


class ReturnRequestResponse(UTCResponseBase):
    """Response for a return request."""

    id: UUID
    organization_id: UUID
    requester_id: UUID
    requester_name: Optional[str] = None
    return_type: ReturnRequestTypeLiteral
    item_id: UUID
    item_name: str
    assignment_id: Optional[UUID] = None
    issuance_id: Optional[UUID] = None
    checkout_id: Optional[UUID] = None
    quantity_returning: int
    reported_condition: str
    member_notes: Optional[str] = None
    status: ReturnRequestStatusLiteral
    reviewed_by: Optional[UUID] = None
    reviewer_name: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    review_notes: Optional[str] = None
    observed_condition: Optional[str] = None
    verified_identifier: Optional[str] = None
    received_quantity: Optional[int] = None
    follow_up_type: Optional[str] = None
    follow_up_id: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Reorder Request Schemas
# ============================================

ReorderStatusLiteral = Literal[
    "pending", "approved", "ordered", "partially_received", "received", "cancelled"
]
ReorderUrgencyLiteral = Literal["low", "normal", "high", "critical"]


class ReorderRequestCreate(BaseModel):
    """Schema for creating a reorder request"""

    item_id: Optional[UUID] = None
    category_id: Optional[UUID] = None
    item_name: str = Field(..., min_length=1, max_length=255)
    quantity_requested: int = Field(default=1, ge=1, le=INT32_MAX)
    vendor: Optional[str] = Field(None, max_length=255)
    vendor_contact: Optional[str] = Field(None, max_length=255)
    vendor_id: Optional[UUID] = None
    estimated_unit_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    expected_delivery_date: Optional[date] = None
    urgency: ReorderUrgencyLiteral = "normal"
    notes: Optional[FreeText] = None


class ReorderRequestUpdate(BaseModel):
    """Schema for updating a reorder request"""

    # W41-5: link (or relink) the inventory item, which receiving requires.
    # Refused once stock has been received against the current link.
    item_id: Optional[UUID] = None
    # Null clears the category; a non-null id must belong to the caller's org
    # (checked by the service, as on create).
    category_id: Optional[UUID] = None
    item_name: Optional[str] = Field(None, min_length=1, max_length=255)
    quantity_requested: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    quantity_received: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    vendor: Optional[str] = Field(None, max_length=255)
    vendor_contact: Optional[str] = Field(None, max_length=255)
    vendor_id: Optional[UUID] = None
    estimated_unit_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    actual_unit_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    purchase_order_number: Optional[str] = Field(None, max_length=255)
    expected_delivery_date: Optional[date] = None
    status: Optional[ReorderStatusLiteral] = None
    urgency: Optional[ReorderUrgencyLiteral] = None
    notes: Optional[FreeText] = None


class ReorderTransitionRequest(BaseModel):
    """A normal workflow transition. expected_version prevents stale writes."""

    action: Literal["approve", "mark_ordered", "cancel", "close_short"]
    expected_version: int = Field(..., ge=1, le=INT32_MAX)
    vendor_id: Optional[UUID] = None
    vendor: Optional[str] = Field(None, max_length=255)
    purchase_order_number: Optional[str] = Field(None, max_length=255)


class ReorderCorrectionRequest(BaseModel):
    status: ReorderStatusLiteral
    reason: str = Field(..., min_length=3, max_length=2000)
    expected_version: int = Field(..., ge=1, le=INT32_MAX)


class ReorderReceiptCreate(BaseModel):
    quantity: int = Field(..., gt=0, le=INT32_MAX)
    expected_version: int = Field(..., ge=1, le=INT32_MAX)
    idempotency_key: str = Field(..., min_length=1, max_length=100)
    lot_number: Optional[str] = Field(None, max_length=100)
    storage_location: str = Field(..., min_length=1, max_length=255)
    unit_cost: Decimal = Field(..., ge=0, le=MONEY_MAX)
    expiration_date: Optional[date] = None
    confirm_over_receipt: bool = False


class ReorderRequestResponse(UTCResponseBase):
    """Schema for reorder request response"""

    id: UUID
    organization_id: UUID
    item_id: Optional[UUID] = None
    category_id: Optional[UUID] = None
    item_name: str
    quantity_requested: int
    quantity_received: int = 0
    quantity_outstanding: int = 0
    version: int = 1
    vendor: Optional[str] = None
    vendor_contact: Optional[str] = None
    vendor_id: Optional[UUID] = None
    # Name of the linked vendor; the endpoints fill this in so the list does not
    # have to resolve every id itself.
    vendor_name: Optional[str] = None
    estimated_unit_cost: Optional[Decimal] = None
    actual_unit_cost: Optional[Decimal] = None
    purchase_order_number: Optional[str] = None
    expected_delivery_date: Optional[date] = None
    status: ReorderStatusLiteral
    urgency: ReorderUrgencyLiteral
    notes: Optional[str] = None
    requested_by: Optional[UUID] = None
    requester_name: Optional[str] = None
    approved_by: Optional[UUID] = None
    approver_name: Optional[str] = None
    approved_at: Optional[datetime] = None
    ordered_at: Optional[datetime] = None
    received_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Variant Group Schemas
# ============================================


class ItemVariantGroupCreate(BaseModel):
    """Schema for creating a variant group (groups pool items by product)"""

    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[FreeText] = None
    category_id: Optional[UUID] = None
    base_price: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    base_replacement_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    unit_of_measure: Optional[str] = Field(None, max_length=50)


class ItemVariantGroupUpdate(BaseModel):
    """Schema for updating a variant group"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[FreeText] = None
    category_id: Optional[UUID] = None
    base_price: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    base_replacement_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    unit_of_measure: Optional[str] = Field(None, max_length=50)
    active: Optional[bool] = None


class ItemVariantGroupResponse(UTCResponseBase):
    """Schema for variant group response"""

    id: UUID
    organization_id: UUID
    name: str
    description: Optional[str] = None
    category_id: Optional[UUID] = None
    base_price: Optional[Decimal] = None
    base_replacement_cost: Optional[Decimal] = None
    unit_of_measure: Optional[str] = None
    active: bool
    created_at: datetime
    updated_at: datetime
    # Set by the list endpoint only: the group's active items, and how many of
    # them have nothing on the shelf.
    item_count: Optional[int] = None
    out_of_stock_count: Optional[int] = None

    model_config = _response_config


class ItemVariantGroupDetailResponse(ItemVariantGroupResponse):
    """Variant group with its member items"""

    items: List[InventoryItemResponse] = []

    model_config = _response_config


# ============================================
# Equipment Kit Schemas
# ============================================


class EquipmentKitItemCreate(BaseModel):
    """Schema for an item entry within a kit"""

    item_id: Optional[UUID] = None
    category_id: Optional[UUID] = None
    item_name: str = Field(..., min_length=1, max_length=255)
    quantity: int = Field(default=1, ge=1, le=INT32_MAX)
    size_selectable: bool = False
    optional: bool = False


class EquipmentKitCreate(BaseModel):
    """Schema for creating an equipment kit template"""

    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[FreeText] = None
    restricted_to_roles: Optional[List[str]] = None
    min_rank_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    line_items: List[EquipmentKitItemCreate] = Field(
        ..., min_length=1, description="At least one item in the kit"
    )


class EquipmentKitUpdate(BaseModel):
    """Schema for updating an equipment kit"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[FreeText] = None
    restricted_to_roles: Optional[List[str]] = None
    min_rank_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    active: Optional[bool] = None
    line_items: Optional[List[EquipmentKitItemCreate]] = Field(
        default=None, min_length=1
    )


class EquipmentKitItemResponse(BaseModel):
    """Schema for kit item response"""

    id: UUID
    kit_id: UUID
    item_id: Optional[UUID] = None
    category_id: Optional[UUID] = None
    item_name: str
    quantity: int
    size_selectable: bool = False
    optional: bool = False
    sort_order: int = 0

    model_config = _response_config


class EquipmentKitResponse(UTCResponseBase):
    """Schema for equipment kit response"""

    id: UUID
    organization_id: UUID
    name: str
    description: Optional[str] = None
    restricted_to_roles: Optional[List[str]] = None
    min_rank_order: Optional[int] = None
    active: bool
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None
    # The list card reports how many items a kit holds. The full line items are
    # only on the detail response, so the count travels on its own.
    item_count: int = 0

    model_config = _response_config


class EquipmentKitDetailResponse(EquipmentKitResponse):
    """Kit with its line items"""

    line_items: List[EquipmentKitItemResponse] = []

    model_config = _response_config


class KitProductVariantResponse(BaseModel):
    """One size/colour/style of a product a kit line can hand out."""

    item_id: str
    # Every row of this variant, so a line stored against any one of them is
    # recognised as this variant (several serialized units share one).
    item_ids: List[str] = []
    label: str
    size_label: Optional[str] = None
    available: int = 0


class KitProductOptionResponse(BaseModel):
    """A catalog product, sizes collapsed, as the kit editor offers it."""

    key: str
    name: str
    category_id: Optional[str] = None
    category_name: Optional[str] = None
    has_sizes: bool = False
    variants: List[KitProductVariantResponse] = []


class KitIssuePlanLine(BaseModel):
    """One kit line as it would be issued to a specific member."""

    line_id: str
    item_name: str
    quantity: int
    optional: bool = False
    size_selectable: bool = False
    # False when the line names no catalog item, or its item is gone. The
    # quartermaster picks one, and a required line must have one.
    issuable: bool = True
    # What a pick is limited to, when the line names a category.
    category_id: Optional[str] = None
    # The member's recorded size for this kind of garment, if any.
    member_size: Optional[str] = None
    # The row that would be issued; None means a size must be chosen.
    selected_item_id: Optional[str] = None
    variants: List[KitProductVariantResponse] = []


class KitIssuePlanResponse(BaseModel):
    """Every line of a kit, sized for the member it is about to be issued to."""

    kit_id: str
    user_id: str
    lines: List[KitIssuePlanLine] = []


class KitIssueRequest(StockRequestKey):
    """Optional quartermaster size choices when issuing a kit.

    Maps a kit line id to the inventory row chosen for it. Lines left out use
    the member's recorded size.
    """

    selections: Dict[UUID, UUID] = Field(default_factory=dict)
    # Optional lines this member does not need. Naming a required one is
    # refused.
    skipped_lines: List[UUID] = Field(default_factory=list)


# ============================================
# Member Size Preferences Schemas
# ============================================


# Derived from the fit axis rather than retyped, so the vocabulary has one
# source. `GarmentStyleLiteral` above is a hand-kept mirror of the model enum;
# this is deliberately not a sixth copy of the same three words.
GarmentFitLiteral = Literal[FIT_VALUES]  # type: ignore[valid-type]


class MemberSizePreferencesCreate(BaseModel):
    """Schema for creating/setting member size preferences"""

    shirt_size: Optional[str] = Field(None, max_length=20)
    # Deprecated; still accepted so an older client does not start 422-ing.
    shirt_style: Optional[str] = Field(None, max_length=30)
    garment_fit: Optional[GarmentFitLiteral] = None
    pant_waist: Optional[str] = Field(None, max_length=10)
    pant_inseam: Optional[str] = Field(None, max_length=10)
    jacket_size: Optional[str] = Field(None, max_length=20)
    boot_size: Optional[str] = Field(None, max_length=10)
    boot_width: Optional[str] = Field(None, max_length=10)
    glove_size: Optional[str] = Field(None, max_length=10)
    hat_size: Optional[str] = Field(None, max_length=10)
    custom_sizes: Optional[Dict[str, Any]] = None


class MemberSizePreferencesResponse(UTCResponseBase):
    """Schema for member size preferences response"""

    id: UUID
    organization_id: UUID
    user_id: UUID
    shirt_size: Optional[str] = None
    shirt_style: Optional[str] = None
    garment_fit: Optional[str] = None
    pant_waist: Optional[str] = None
    pant_inseam: Optional[str] = None
    jacket_size: Optional[str] = None
    boot_size: Optional[str] = None
    boot_width: Optional[str] = None
    glove_size: Optional[str] = None
    hat_size: Optional[str] = None
    custom_sizes: Optional[Dict[str, Any]] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class LabelPresetUpdate(BaseModel):
    """Request body for saving a position's inventory label-printer preset."""

    preset: str = Field(min_length=1, max_length=50)
    custom_width: Optional[float] = Field(None, ge=0.5, le=8)
    custom_height: Optional[float] = Field(None, ge=0.5, le=11)
    symbology: str = Field(SYMBOLOGY_CODE128, max_length=20)
    # What prints besides the code. Omitted leaves the saved choice alone;
    # null clears it. Bounded like the shared label print request.
    extra_lines: Optional[List[Annotated[str, StringConstraints(max_length=100)]]] = (
        Field(None, max_length=20)
    )


class LabelSetupSave(BaseModel):
    """A named print setup to save for the whole organization.

    Saving under a name that already exists (in any case) replaces that setup.
    """

    name: str = Field(min_length=1, max_length=40)
    preset: str = Field(min_length=1, max_length=50)
    custom_width: Optional[float] = Field(None, ge=0.5, le=8)
    custom_height: Optional[float] = Field(None, ge=0.5, le=11)
    symbology: str = Field(SYMBOLOGY_CODE128, max_length=20)
    extra_lines: List[Annotated[str, StringConstraints(max_length=100)]] = Field(
        default_factory=list, max_length=20
    )
    copies: int = Field(1, ge=1, le=50)
    printer_id: Optional[str] = Field(None, min_length=1, max_length=36)

    @field_validator("name")
    @classmethod
    def _name_not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("A setup needs a name")
        return value


class LabelSetupResponse(LabelSetupSave):
    id: str


# ============================================
# Impact Planner
# Helps the quartermaster size up a prospective new issue (e.g. a new
# jacket for a subset of members): who fits the chosen category, the
# sizes they need, and who already holds a comparable item.
# ============================================

# The member size field whose value drives the "size needed" report.
# Mirrors the columns on MemberSizePreferences.
SizeFieldLiteral = Literal["shirt", "pant", "jacket", "boot", "glove", "hat"]


class ImpactPlannerRequest(BaseModel):
    """Filter criteria describing the subset of members to plan an issue for.

    All filters are ANDed together; each multi-value filter matches any of
    its values (OR within the field). When ``statuses`` is omitted the
    analysis is limited to active members, since planning a new issue almost
    always targets the current active roster.
    """

    statuses: Optional[List[str]] = None
    membership_types: Optional[List[str]] = None
    ranks: Optional[List[str]] = None
    stations: Optional[List[str]] = None
    position_ids: Optional[List[UUID]] = None
    # When set, each member is flagged with whether they already hold an
    # active item in this category (assignment or pool issuance).
    related_category_id: Optional[UUID] = None
    # When set, each member's needed size for this garment type is reported
    # and rolled up into a size breakdown for purchasing.
    size_field: Optional[SizeFieldLiteral] = None
    # When set (with size_field), per-size demand is netted against the
    # available on-hand stock in this category to compute the quantity to buy.
    stock_category_id: Optional[UUID] = None
    # When True (with related_category_id), members whose only held items are
    # worn out or past NFPA retirement count as needing a replacement.
    replacement_aware: bool = False
    # When True (with stock_category_id), members at/over their issuance
    # allowance for that category are flagged before a bulk issue.
    allowance_aware: bool = False


class ImpactPlannerMember(BaseModel):
    """A single member in the impact analysis result."""

    user_id: UUID
    full_name: Optional[str] = None
    membership_number: Optional[str] = None
    rank: Optional[str] = None
    station: Optional[str] = None
    status: Optional[str] = None
    membership_type: Optional[str] = None
    # Contact fields are populated only when the caller may view contact info.
    email: Optional[str] = None
    phone: Optional[str] = None
    needed_size: Optional[str] = None
    has_size_on_file: bool = False
    has_related_item: bool = False
    needs_replacement: bool = False
    over_allowance: bool = False
    related_item_names: List[str] = []


class ImpactPlannerSizeBreakdown(BaseModel):
    """Per-size rollup used to plan a purchase quantity.

    ``on_hand`` and ``shortfall`` are populated only when the request nets
    demand against a stock category (``stock_category_id`` + ``size_field``).
    ``unit_cost``/``estimated_cost`` are populated when that category has
    priced items.
    """

    size: str
    total: int
    needing: int
    on_hand: Optional[int] = None
    # Still to arrive on open reorders; the shortfall is net of it.
    on_order: Optional[int] = None
    shortfall: Optional[int] = None
    unit_cost: Optional[float] = None
    estimated_cost: Optional[float] = None


class ImpactPlannerResponse(BaseModel):
    """Aggregated impact analysis for the selected member subset."""

    total_members: int
    members_with_related_item: int
    members_needing_item: int
    members_needing_replacement: int = 0
    members_missing_sizes: int
    members_over_allowance: int = 0
    replacement_aware: bool = False
    allowance_aware: bool = False
    size_field: Optional[str] = None
    size_breakdown: List[ImpactPlannerSizeBreakdown] = []
    stock_checked: bool = False
    total_to_purchase: Optional[int] = None
    cost_estimated: bool = False
    estimated_total_cost: Optional[float] = None
    members: List[ImpactPlannerMember]


class ImpactPlannerOption(BaseModel):
    """A selectable value/label pair for a planner filter dropdown."""

    value: str
    label: str


class ImpactPlannerCategoryOption(BaseModel):
    """An inventory category that can be used as the 'related item' filter."""

    id: UUID
    name: str
    item_type: Optional[str] = None


class ImpactPlannerPositionOption(BaseModel):
    """A corporate position/role that can be used to filter members."""

    id: UUID
    name: str


class ImpactPlannerOptionsResponse(BaseModel):
    """Filter options for building an impact-planner query."""

    statuses: List[ImpactPlannerOption]
    membership_types: List[ImpactPlannerOption]
    ranks: List[ImpactPlannerOption]
    stations: List[str]
    positions: List[ImpactPlannerPositionOption]
    categories: List[ImpactPlannerCategoryOption]
    size_fields: List[ImpactPlannerOption]


class ImpactPlanCreate(BaseModel):
    """Create a saved, named impact-planner scenario."""

    name: str = Field(min_length=1, max_length=255)
    description: Optional[FreeText] = None
    filters: ImpactPlannerRequest


class ImpactPlanUpdate(BaseModel):
    """Update a saved impact-planner scenario."""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[FreeText] = None
    filters: Optional[ImpactPlannerRequest] = None


class ImpactPlanResponse(UTCResponseBase):
    """A saved impact-planner scenario."""

    id: UUID
    organization_id: UUID
    name: str
    description: Optional[str] = None
    filters: Dict[str, Any]
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class ImpactPlannerReorderRequest(ImpactPlannerRequest):
    """Generate reorder requests from an impact plan's per-size shortfall.

    Reuses the analysis filters and requires both ``size_field`` and
    ``stock_category_id`` so a shortfall can be computed; one reorder is
    created per size with a positive shortfall. The vendor/urgency/notes are
    applied to every created reorder.
    """

    vendor: Optional[str] = Field(None, max_length=255)
    vendor_id: Optional[UUID] = None
    urgency: ReorderUrgencyLiteral = "normal"
    notes: Optional[FreeText] = None


class ImpactPlannerIssueRequest(ImpactPlannerRequest):
    """Bulk-issue on-hand pool stock to the members a plan says need it.

    Reuses the analysis filters; requires ``size_field`` and
    ``stock_category_id`` so members can be matched to sized stock.
    """

    reason: Optional[FreeText] = None


class ImpactPlannerIssuedItem(BaseModel):
    """A member who was issued an item by the bulk action."""

    user_id: UUID
    name: Optional[str] = None
    item_name: str
    size: str


class ImpactPlannerSkippedItem(BaseModel):
    """A member who could not be issued, with the reason why."""

    user_id: UUID
    name: Optional[str] = None
    reason: str


class ImpactPlannerIssueResponse(BaseModel):
    """Summary of a bulk issue run from an impact plan."""

    issued_count: int
    skipped_count: int
    issued: List[ImpactPlannerIssuedItem]
    skipped: List[ImpactPlannerSkippedItem]


class ImpactPlannerNotifiedMember(BaseModel):
    """A member notified to submit their sizes."""

    user_id: UUID
    name: Optional[str] = None


class ImpactPlannerRequestSizesResponse(BaseModel):
    """Summary of a request-sizes run from an impact plan."""

    notified_count: int
    # Asked in the last week, so not asked again by this run.
    already_asked_count: int = 0
    members: List[ImpactPlannerNotifiedMember]


class ImpactPlannerReorderResultItem(BaseModel):
    """A single reorder request created from the plan."""

    id: UUID
    item_name: str
    size: str
    quantity_requested: int


class ImpactPlannerReorderResponse(BaseModel):
    """Summary of reorder requests created from an impact plan."""

    created_count: int
    total_quantity: int
    # Members whose size is unknown can't be reordered and are surfaced here.
    skipped_unknown_size: int
    reorder_requests: List[ImpactPlannerReorderResultItem]
